'use strict';

const http = require('http');

const https = require('https');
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

        return this.requestWithRedirects(options, payload);
    }

    requestWithRedirects(options, payload, redirectCount = 0) {
        const maxRedirects = 5;

        return new Promise((resolve, reject) => {
            const protocol = options.protocol || 'http:';
            const transport = protocol === 'https:' ? https : http;
            const requestOptions = {
                ...options,
                protocol
            };

            if (
                protocol === 'https:' &&
                requestOptions.rejectUnauthorized === undefined
            ) {
                requestOptions.rejectUnauthorized = false;
            }

            const req = transport.request(requestOptions, res => {
                const statusCode = res.statusCode || 0;
                const location = res.headers.location;

                if (
                    [301, 302, 303, 307, 308].includes(statusCode) &&
                    location
                ) {
                    res.resume();

                    if (redirectCount >= maxRedirects)
                        return reject(new Error('Reolink redirect limit exceeded'));

                    const hostname =
                        requestOptions.hostname || requestOptions.host;
                    const port = requestOptions.port
                        ? `:${requestOptions.port}`
                        : '';
                    const currentUrl =
                        `${protocol}//${hostname}${port}` +
                        `${requestOptions.path || '/'}`;
                    const redirectUrl = new URL(location, currentUrl);

                    const redirectedOptions = {
                        ...requestOptions,
                        protocol: redirectUrl.protocol,
                        hostname: redirectUrl.hostname,
                        host: undefined,
                        port: redirectUrl.port || (
                            redirectUrl.protocol === 'https:' ? 443 : 80
                        ),
                        // Reolink may redirect CGI requests to / or /login.html only to force HTTPS.
                        // Keep the original API path or the redirected POST returns HTTP 405.
                        path: redirectUrl.pathname.includes('/cgi-bin/api.cgi')
                            ? `${redirectUrl.pathname}${redirectUrl.search}`
                            : requestOptions.path,
                        method: requestOptions.method || 'POST',
                        headers: {
                            ...requestOptions.headers,
                            host: redirectUrl.host
                        }
                    };

                    return this.requestWithRedirects(
                        redirectedOptions,
                        payload,
                        redirectCount + 1
                    ).then(resolve, reject);
                }

                let responseBody = '';
                res.setEncoding('utf8');

                res.on('data', chunk => {
                    responseBody += chunk;
                });

                res.on('end', () => {
                    if (statusCode < 200 || statusCode >= 300)
                        return reject(
                            new Error(`Reolink HTTP ${statusCode}`)
                        );

                    try {
                        resolve(
                            responseBody ? JSON.parse(responseBody) : null
                        );
                    } catch (error) {
                        reject(
                            new Error(
                                `Invalid Reolink JSON response: ` +
                                `${error.message}`
                            )
                        );
                    }
                });
            });

            req.setTimeout(10000, () => {
                req.destroy(new Error('Reolink request timed out'));
            });

            req.on('error', reject);

            if (payload !== undefined && payload !== null)
                req.write(payload);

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

    async getSnapshot(channel = this.config.channel) {
        const token = await this.login();
        const query = new URLSearchParams({
            cmd: 'Snap',
            channel: String(Number(channel)),
            rs: String(Date.now()),
            token
        });

        return this.requestBinaryWithRedirects({
            hostname: this.config.host,
            port: this.config.port,
            path: `/cgi-bin/api.cgi?${query.toString()}`,
            method: 'GET',
            headers: {
                Accept: 'image/jpeg,image/*;q=0.9,*/*;q=0.1',
                'Cache-Control': 'no-cache'
            }
        });
    }

    requestBinaryWithRedirects(options, redirectCount = 0) {
        const maxRedirects = 5;

        return new Promise((resolve, reject) => {
            const protocol = options.protocol || 'http:';
            const transport = protocol === 'https:' ? https : http;
            const requestOptions = {
                ...options,
                protocol
            };

            if (
                protocol === 'https:' &&
                requestOptions.rejectUnauthorized === undefined
            ) {
                requestOptions.rejectUnauthorized = false;
            }

            const req = transport.request(requestOptions, res => {
                const statusCode = res.statusCode || 0;
                const location = res.headers.location;

                if (
                    [301, 302, 303, 307, 308].includes(statusCode) &&
                    location
                ) {
                    res.resume();

                    if (redirectCount >= maxRedirects) {
                        reject(
                            new Error('Reolink snapshot redirect limit exceeded')
                        );
                        return;
                    }

                    const hostname =
                        requestOptions.hostname || requestOptions.host;
                    const port = requestOptions.port
                        ? `:${requestOptions.port}`
                        : '';
                    const currentUrl =
                        `${protocol}//${hostname}${port}` +
                        `${requestOptions.path || '/'}`;
                    const redirectUrl = new URL(location, currentUrl);

                    const redirectedOptions = {
                        ...requestOptions,
                        protocol: redirectUrl.protocol,
                        hostname: redirectUrl.hostname,
                        host: undefined,
                        port: redirectUrl.port || (
                            redirectUrl.protocol === 'https:' ? 443 : 80
                        ),
                        path: redirectUrl.pathname.includes('/cgi-bin/api.cgi')
                            ? `${redirectUrl.pathname}${redirectUrl.search}`
                            : requestOptions.path,
                        headers: {
                            ...requestOptions.headers,
                            host: redirectUrl.host
                        }
                    };

                    this.requestBinaryWithRedirects(
                        redirectedOptions,
                        redirectCount + 1
                    ).then(resolve, reject);
                    return;
                }

                const chunks = [];
                let length = 0;
                const maximumLength = 20 * 1024 * 1024;

                res.on('data', chunk => {
                    length += chunk.length;

                    if (length > maximumLength) {
                        req.destroy(
                            new Error('Reolink snapshot exceeded 20 MiB')
                        );
                        return;
                    }

                    chunks.push(chunk);
                });

                res.on('end', () => {
                    if (statusCode < 200 || statusCode >= 300) {
                        reject(
                            new Error(`Reolink snapshot HTTP ${statusCode}`)
                        );
                        return;
                    }

                    const data = Buffer.concat(chunks);
                    const isJpeg =
                        data.length >= 4 &&
                        data[0] === 0xff &&
                        data[1] === 0xd8 &&
                        data[data.length - 2] === 0xff &&
                        data[data.length - 1] === 0xd9;

                    if (!isJpeg) {
                        const contentType =
                            res.headers['content-type'] || 'missing';

                        reject(
                            new Error(
                                `Reolink snapshot was not JPEG ` +
                                `(content-type=${contentType}, bytes=${data.length})`
                            )
                        );
                        return;
                    }

                    resolve({
                        data,
                        contentType: 'image/jpeg'
                    });
                });
            });

            req.setTimeout(this.config.timeoutMs, () => {
                req.destroy(
                    new Error('Reolink snapshot request timed out')
                );
            });
            req.on('error', reject);
            req.end();
        });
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
