const http = require('http');

class ReolinkPtz {
    constructor(logger, config) {
        this.logger = logger;
        this.config = config || {};
        this.token = null;
        this.tokenExpiresAt = 0;
        this.moving = false;
        this.lastPan = 0;
        this.lastTilt = 0;
        this.lastZoom = 0;
    }

    request(path, body) {
        const payload = body ? JSON.stringify(body) : '';
        const options = {
            hostname: this.config.host,
            port: this.config.port || 80,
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
                        return reject(new Error(`Reolink HTTP ${res.statusCode}: ${data}`));
                    try { resolve(JSON.parse(data)); }
                    catch (e) { reject(new Error(`Invalid Reolink JSON: ${e.message}; body=${data}`)); }
                });
            });
            req.setTimeout(this.config.timeoutMs || 5000, () => req.destroy(new Error('Reolink request timed out')));
            req.on('error', reject);
            if (body) req.write(payload);
            req.end();
        });
    }

    async login() {
        const now = Date.now();
        if (this.token && now < this.tokenExpiresAt - 30000) return this.token;
        const response = await this.request('/cgi-bin/api.cgi?cmd=Login', [{
            cmd: 'Login', action: 0,
            param: { User: { userName: this.config.username, password: this.config.password } }
        }]);
        const result = response && response[0];
        if (!result || result.code !== 0 || !result.value || !result.value.Token)
            throw new Error(`Reolink login failed: ${JSON.stringify(response)}`);
        this.token = result.value.Token.name;
        this.tokenExpiresAt = now + Number(result.value.Token.leaseTime || 3600) * 1000;
        return this.token;
    }

    async command(op, speed) {
        let token = await this.login();
        const payload = [{
            cmd: 'PtzCtrl', action: 0,
            param: {
                channel: Number(this.config.channel || 0),
                op,
                ...(speed === undefined ? {} : { speed })
            }
        }];
        const send = () => this.request(`/cgi-bin/api.cgi?cmd=PtzCtrl&token=${encodeURIComponent(token)}`, payload);
        let response = await send();
        let result = response && response[0];
        if (result && result.code === 1 && result.error && result.error.rspCode === -6) {
            this.token = null;
            token = await this.login();
            response = await send();
            result = response && response[0];
        }
        if (!result || result.code !== 0)
            throw new Error(`Reolink PTZ command ${op} failed: ${JSON.stringify(response)}`);
        this.logger.debug(`PTZ: Reolink command ${op} accepted`);
    }

    velocity(args) {
        const velocity = (args && args.Velocity) || {};
        const panTilt = velocity.PanTilt || {};
        const zoom = velocity.Zoom || {};
        const pa = panTilt.$ || panTilt.attributes || panTilt;
        const za = zoom.$ || zoom.attributes || zoom;
        return { x: Number(pa.x || 0), y: Number(pa.y || 0), z: Number(za.x || 0) };
    }

    operation(v) {
        const e = 0.01;
        if (Math.abs(v.z) > e) return v.z > 0 ? 'ZoomInc' : 'ZoomDec';
        if (Math.abs(v.x) <= e && Math.abs(v.y) <= e) return 'Stop';
        if (Math.abs(v.x) > e && Math.abs(v.y) > e) {
            if (v.x > 0 && v.y > 0) return 'RightUp';
            if (v.x > 0 && v.y < 0) return 'RightDown';
            if (v.x < 0 && v.y > 0) return 'LeftUp';
            return 'LeftDown';
        }
        if (Math.abs(v.x) > e) return v.x > 0 ? 'Right' : 'Left';
        return v.y > 0 ? 'Up' : 'Down';
    }

    speed(v) {
        const magnitude = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
        const min = Number(this.config.minSpeed || 1);
        const max = Number(this.config.maxSpeed || 32);
        if (!Number.isFinite(magnitude) || magnitude <= 0) return Number(this.config.speed || 16);
        return Math.max(min, Math.min(max, Math.round(magnitude * max)));
    }

    async continuousMove(args) {
        const v = this.velocity(args);
        const op = this.operation(v);
        this.lastPan = v.x; this.lastTilt = v.y; this.lastZoom = v.z;
        this.moving = op !== 'Stop';
        await this.command(op, op === 'Stop' ? undefined : this.speed(v));
    }

    async stop() {
        this.moving = false;
        this.lastPan = this.lastTilt = this.lastZoom = 0;
        await this.command('Stop');
    }
}

module.exports = ReolinkPtz;
