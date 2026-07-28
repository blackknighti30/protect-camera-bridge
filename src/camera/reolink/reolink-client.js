'use strict';

const http = require('http');

const DEFAULTS = Object.freeze({
    port: 80,
    channel: 0,
    timeoutMs: 5000
});

/**
 * Shared Reolink HTTP/API client.
 *
 * This class owns transport, authentication, token refresh, and generic CGI
 * commands. Camera capabilities such as PTZ, presets, and events remain in
 * their dedicated controllers.
 */
class ReolinkClient {
    constructor(logger, config) {
        this.logger = logger;
        this.config = { ...DEFAULTS, ...(config || {}) };
        this.validateConfig();

        this.token = null;
        this.tokenExpiresAt = 0;
    }

    validateConfig() {
        const required = ['host', 'username', 'password'];
        const missing = required.filter(key =>
            this.config[key] === undefined ||
            this.config[key] === null ||
            this.config[key] === ''
        );

        if (missing.length > 0) {
            throw new Error(
                `Reolink configuration missing required field(s): ${missing.join(', ')}`
            );
        }

        for (const key of ['port', 'channel', 'timeoutMs']) {
            const value = Number(this.config[key]);

            if (!Number.isFinite(value))
                throw new Error(`Reolink configuration field ${key} must be numeric`);

            this.config[key] = value;
        }

        if (this.config.port < 1 || this.config.port > 65535)
            throw new Error('Reolink configuration field port must be between 1 and 65535');
        if (this.config.channel < 0)
            throw new Error('Reolink configuration field channel must be zero or greater');
        if (this.config.timeoutMs < 1)
            throw new Error('Reolink configuration field timeoutMs must be greater than zero');
    }

    request(path, body) {
        const payload = body ? JSON.stringify(body) : '';
        const options = {
            hostname: this.config.host,
            port: this.config.port,
            path,
            method: body ? 'POST' : 'GET',
            headers: body ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
            } : {}
        };

        return new Promise((resolve, reject) => {
            const req = http.request(options, res => {
                let data = '';
                res.setEncoding('utf8');
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    if (res.statusCode < 200 || res.statusCode >= 300)
                        return reject(new Error(`Reolink HTTP ${res.statusCode}`));

                    try {
                        resolve(JSON.parse(data));
                    } catch (error) {
                        reject(new Error(`Invalid Reolink JSON: ${error.message}`));
                    }
                });
            });

            req.setTimeout(
                this.config.timeoutMs,
                () => req.destroy(new Error('Reolink request timed out'))
            );
            req.on('error', reject);
            if (body) req.write(payload);
            req.end();
        });
    }

    async login(force = false) {
        const now = Date.now();

        if (!force && this.token && now < this.tokenExpiresAt - 30000)
            return this.token;

        const response = await this.request('/cgi-bin/api.cgi?cmd=Login', [{
            cmd: 'Login',
            action: 0,
            param: {
                User: {
                    userName: this.config.username,
                    password: this.config.password
                }
            }
        }]);

        const result = response && response[0];

        if (!result || result.code !== 0 || !result.value || !result.value.Token)
            throw new Error('Reolink login failed');

        this.token = result.value.Token.name;
        this.tokenExpiresAt =
            now + Number(result.value.Token.leaseTime || 3600) * 1000;

        return this.token;
    }

    isExpiredToken(result) {
        return Boolean(
            result &&
            result.code === 1 &&
            result.error &&
            result.error.rspCode === -6
        );
    }

    async sendApiCommand(cmd, param) {
        const send = async token => {
            const payload = [{
                cmd,
                action: 0,
                param
            }];

            return this.request(
                `/cgi-bin/api.cgi?cmd=${encodeURIComponent(cmd)}&token=${encodeURIComponent(token)}`,
                payload
            );
        };

        let token = await this.login();
        let response = await send(token);
        let result = response && response[0];

        if (this.isExpiredToken(result)) {
            this.token = null;
            token = await this.login(true);
            response = await send(token);
            result = response && response[0];
        }

        if (!result || result.code !== 0)
            throw new Error(`Reolink API command ${cmd} failed`);

        return result.value || {};
    }

    async getMotionState(channel = this.config.channel) {
        return this.sendApiCommand('GetMdState', {
            channel: Number(channel)
        });
    }

    async getAiState(channel = this.config.channel) {
        return this.sendApiCommand('GetAiState', {
            channel: Number(channel)
        });
    }

    async sendPtzCommand(op, speed) {
        await this.sendApiCommand('PtzCtrl', {
            channel: this.config.channel,
            op,
            ...(speed === undefined ? {} : { speed })
        });

        this.logger.debug(`PTZ: Reolink command ${op} accepted`);
    }
}

module.exports = ReolinkClient;
