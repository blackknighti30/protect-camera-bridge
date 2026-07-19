const http = require('http');

const DEFAULTS = Object.freeze({
    port: 80,
    channel: 0,
    speed: 16,
    minSpeed: 1,
    maxSpeed: 32,
    timeoutMs: 5000
});

const OPERATION = Object.freeze({
    STOP: 'Stop',
    UP: 'Up',
    DOWN: 'Down',
    LEFT: 'Left',
    RIGHT: 'Right',
    LEFT_UP: 'LeftUp',
    LEFT_DOWN: 'LeftDown',
    RIGHT_UP: 'RightUp',
    RIGHT_DOWN: 'RightDown',
    ZOOM_IN: 'ZoomInc',
    ZOOM_OUT: 'ZoomDec'
});

class ReolinkPtz {
    constructor(logger, config) {
        this.logger = logger;
        this.config = { ...DEFAULTS, ...(config || {}) };
        this.validateConfig();

        this.token = null;
        this.tokenExpiresAt = 0;

        // Public state consumed by onvif-server.js.
        this.moving = false;
        this.lastPan = 0;
        this.lastTilt = 0;
        this.lastZoom = 0;

        // Serialize CGI operations to avoid overlapping Login/PtzCtrl requests.
        this.commandQueue = Promise.resolve();
    }

    validateConfig() {
        const required = ['host', 'username', 'password'];
        const missing = required.filter(key => this.config[key] === undefined || this.config[key] === null || this.config[key] === '');
        if (missing.length > 0)
            throw new Error(`PTZ configuration missing required field(s): ${missing.join(', ')}`);

        for (const key of ['port', 'channel', 'speed', 'minSpeed', 'maxSpeed', 'timeoutMs']) {
            const value = Number(this.config[key]);
            if (!Number.isFinite(value)) throw new Error(`PTZ configuration field ${key} must be numeric`);
            this.config[key] = value;
        }

        if (this.config.port < 1 || this.config.port > 65535)
            throw new Error('PTZ configuration field port must be between 1 and 65535');
        if (this.config.channel < 0)
            throw new Error('PTZ configuration field channel must be zero or greater');
        if (this.config.minSpeed < 1 || this.config.maxSpeed < this.config.minSpeed)
            throw new Error('PTZ speed range is invalid');
        if (this.config.speed < this.config.minSpeed || this.config.speed > this.config.maxSpeed)
            throw new Error('PTZ default speed must be within minSpeed and maxSpeed');
        if (this.config.timeoutMs < 1)
            throw new Error('PTZ timeoutMs must be greater than zero');
    }

    enqueue(operation) {
        const result = this.commandQueue.then(operation, operation);
        this.commandQueue = result.catch(() => undefined);
        return result;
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

            req.setTimeout(this.config.timeoutMs, () => req.destroy(new Error('Reolink request timed out')));
            req.on('error', reject);
            if (body) req.write(payload);
            req.end();
        });
    }

    async login(force = false) {
        const now = Date.now();
        if (!force && this.token && now < this.tokenExpiresAt - 30000) return this.token;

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
        this.tokenExpiresAt = now + Number(result.value.Token.leaseTime || 3600) * 1000;
        return this.token;
    }

    isExpiredToken(result) {
        return Boolean(result && result.code === 1 && result.error && result.error.rspCode === -6);
    }

    async sendCommand(op, speed) {
        let token = await this.login();
        const payload = [{
            cmd: 'PtzCtrl',
            action: 0,
            param: {
                channel: this.config.channel,
                op,
                ...(speed === undefined ? {} : { speed })
            }
        }];

        const send = currentToken => this.request(
            `/cgi-bin/api.cgi?cmd=PtzCtrl&token=${encodeURIComponent(currentToken)}`,
            payload
        );

        let response = await send(token);
        let result = response && response[0];

        if (this.isExpiredToken(result)) {
            this.token = null;
            token = await this.login(true);
            response = await send(token);
            result = response && response[0];
        }

        if (!result || result.code !== 0)
            throw new Error(`Reolink PTZ command ${op} failed`);

        this.logger.debug(`PTZ: Reolink command ${op} accepted`);
    }

    // Backward-compatible name used by earlier patches or local code.
    command(op, speed) {
        return this.sendCommand(op, speed);
    }

    parseVelocity(args) {
        const velocity = (args && args.Velocity) || {};
        const panTilt = velocity.PanTilt || {};
        const zoom = velocity.Zoom || {};
        const panTiltAttributes = panTilt.$ || panTilt.attributes || panTilt;
        const zoomAttributes = zoom.$ || zoom.attributes || zoom;

        return {
            x: Number(panTiltAttributes.x || 0),
            y: Number(panTiltAttributes.y || 0),
            z: Number(zoomAttributes.x || 0)
        };
    }

    // Backward-compatible alias.
    velocity(args) {
        return this.parseVelocity(args);
    }

    operationForVelocity(velocity) {
        const epsilon = 0.01;

        if (Math.abs(velocity.z) > epsilon)
            return velocity.z > 0 ? OPERATION.ZOOM_IN : OPERATION.ZOOM_OUT;

        if (Math.abs(velocity.x) <= epsilon && Math.abs(velocity.y) <= epsilon)
            return OPERATION.STOP;

        if (Math.abs(velocity.x) > epsilon && Math.abs(velocity.y) > epsilon) {
            if (velocity.x > 0 && velocity.y > 0) return OPERATION.RIGHT_UP;
            if (velocity.x > 0 && velocity.y < 0) return OPERATION.RIGHT_DOWN;
            if (velocity.x < 0 && velocity.y > 0) return OPERATION.LEFT_UP;
            return OPERATION.LEFT_DOWN;
        }

        if (Math.abs(velocity.x) > epsilon)
            return velocity.x > 0 ? OPERATION.RIGHT : OPERATION.LEFT;

        return velocity.y > 0 ? OPERATION.UP : OPERATION.DOWN;
    }

    // Backward-compatible alias.
    operation(velocity) {
        return this.operationForVelocity(velocity);
    }

    speedForVelocity(velocity) {
        const magnitude = Math.max(
            Math.abs(velocity.x),
            Math.abs(velocity.y),
            Math.abs(velocity.z)
        );

        if (!Number.isFinite(magnitude) || magnitude <= 0) return this.config.speed;
        return Math.max(
            this.config.minSpeed,
            Math.min(this.config.maxSpeed, Math.round(magnitude * this.config.maxSpeed))
        );
    }

    // Backward-compatible alias.
    speed(velocity) {
        return this.speedForVelocity(velocity);
    }

    updateMovementState(velocity, op) {
        this.lastPan = velocity.x;
        this.lastTilt = velocity.y;
        this.lastZoom = velocity.z;
        this.moving = op !== OPERATION.STOP;
    }

    continuousMove(args) {
        const velocity = this.parseVelocity(args);
        const op = this.operationForVelocity(velocity);
        const speed = op === OPERATION.STOP ? undefined : this.speedForVelocity(velocity);

        return this.enqueue(async () => {
            await this.sendCommand(op, speed);
            this.updateMovementState(velocity, op);
        });
    }

    stop() {
        return this.enqueue(async () => {
            await this.sendCommand(OPERATION.STOP);
            this.moving = false;
            this.lastPan = 0;
            this.lastTilt = 0;
            this.lastZoom = 0;
        });
    }
}

module.exports = ReolinkPtz;
