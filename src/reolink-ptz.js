const http = require('http');
const fs = require('fs');
const path = require('path');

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
        // lastPan/lastTilt/lastZoom represent the estimated current PTZ
        // position in ONVIF GenericSpace (-1..1).
        this.moving = false;
        this.lastPan = 0;
        this.lastTilt = 0;
        this.lastZoom = 0;

        // Current commanded velocity used by the synthetic position model.
        this.velocityPan = 0;
        this.velocityTilt = 0;
        this.velocityZoom = 0;

        this.lastUpdate = Date.now();

        const presetMapConfig = this.config.presetMap || {};
        this.presetMapFile = String(presetMapConfig.file || '/data/preset-map.json');
        this.presetMapFirstId = Number.isInteger(Number(presetMapConfig.firstId))
            ? Number(presetMapConfig.firstId) : 48;
        this.presetMapLastId = Number.isInteger(Number(presetMapConfig.lastId))
            ? Number(presetMapConfig.lastId) : 63;
        this.presetMapCaptureTolerance = Number.isFinite(Number(presetMapConfig.captureTolerance))
            ? Number(presetMapConfig.captureTolerance) : 0.01;
        this.presetMapRecallTolerance = Number.isFinite(Number(presetMapConfig.recallTolerance))
            ? Number(presetMapConfig.recallTolerance) : 0.03;
        this.presetOrphanRecallTolerance = Number.isFinite(
            Number(presetMapConfig.orphanRecallTolerance)
        ) ? Number(presetMapConfig.orphanRecallTolerance) : 0.08;
        this.presetOrphanFile = String(
            presetMapConfig.orphanFile ||
            path.join(path.dirname(this.presetMapFile), 'preset-map-orphans.json')
        );

        this.presetMap = this.loadPresetMap();
        this.presetOrphans = this.loadPresetOrphans();
        
        this.syncPresetMap().catch(error => {
            this.logger.error(
                `PTZ: preset synchronization failed: ${error.message}`
            );
        });
        this.captureArmed = false;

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

    async updatePreset(id, name, enable) {
        return this.sendApiCommand('SetPtzPreset', {
            PtzPreset: {
                channel: this.config.channel,
                enable,
                id,
                name
            }
        });
    }

    async getPresets() {
        const value = await this.sendApiCommand('GetPtzPreset', {
            channel: this.config.channel
        });

        const presets = Array.isArray(value.PtzPreset)
            ? value.PtzPreset
            : [];

        return presets
            .filter(preset => Number(preset.enable) === 1)
            .map(preset => ({
                token: String(preset.id),
                id: Number(preset.id),
                name: String(preset.name || `Preset ${Number(preset.id) + 1}`)
            }));
    }

    gotoPreset(token, speed) {
        const id = Number(token);

        if (!Number.isInteger(id) || id < 0)
            return Promise.reject(new Error(`Invalid preset token: ${token}`));

        const requestedSpeed = Number(speed);
        const presetSpeed = Number.isFinite(requestedSpeed)
            ? Math.max(
                this.config.minSpeed,
                Math.min(this.config.maxSpeed, Math.round(requestedSpeed))
            )
            : this.config.speed;

        return this.enqueue(async () => {
            const presets = await this.getPresets();
            const preset = presets.find(item => item.id === id);

            if (!preset)
                throw new Error(`Preset ${id} does not exist or is not enabled`);

            await this.sendApiCommand('PtzCtrl', {
                channel: this.config.channel,
                op: 'ToPos',
                speed: presetSpeed,
                id
            });

            this.moving = false;
            this.lastPan = 0;
            this.lastTilt = 0;
            this.lastZoom = 0;

            this.logger.debug(
                `PTZ: moved to preset ${id} (${preset.name})`
            );
        });
    }

    async setPreset(name, token) {
        const presetName = String(name || '').trim();

        if (!presetName)
            throw new Error('Preset name is required');

        return this.enqueue(async () => {
            const presets = await this.getPresets();

            let id;

            if (token !== undefined && token !== null && String(token) !== '') {
                id = Number(token);

                if (!Number.isInteger(id) || id < 0)
                    throw new Error(`Invalid preset token: ${token}`);
            } else {
                const enabledIds = new Set(
                    presets.map(preset => preset.id)
                );

                id = 0;

                while (id < 64 && enabledIds.has(id))
                    id += 1;

                if (id >= 64)
                    throw new Error('No available preset slots');
            }

            await this.updatePreset(id, presetName, 1);

            this.logger.debug(
                `PTZ: saved preset ${id} (${presetName})`
            );

            await this.syncPresetMap();

            return String(id);
        });
    }

    async removePreset(token) {
        const id = Number(token);

        if (!Number.isInteger(id) || id < 0)
            throw new Error(`Invalid preset token: ${token}`);

        return this.enqueue(async () => {
            const presets = await this.getPresets();
            const preset = presets.find(item => item.id === id);

            if (!preset)
                throw new Error(`Preset ${id} does not exist or is not enabled`);

            await this.updatePreset(id, preset.name, 0);

            this.logger.debug(
                `PTZ: removed preset ${id} (${preset.name})`
            );

            await this.syncPresetMap();
        });
    }

    loadPresetMap() {
        try {
            if (!fs.existsSync(this.presetMapFile))
                return [];

            const parsed = JSON.parse(fs.readFileSync(this.presetMapFile, 'utf8'));
            if (!Array.isArray(parsed))
                throw new Error('mapping root must be an array');

            return parsed
                .filter(item => item && Number.isInteger(Number(item.id)) &&
                    Number.isFinite(Number(item.pan)) &&
                    Number.isFinite(Number(item.tilt)) &&
                    Number.isFinite(Number(item.zoom)))
                .map(item => ({
                    id: Number(item.id),
                    pan: Number(item.pan),
                    tilt: Number(item.tilt),
                    zoom: Number(item.zoom),
                    name: String(item.name || `UniFi Bridge ${Number(item.id)}`)
                }));
        } catch (error) {
            this.logger.error(`PTZ: unable to load preset map ${this.presetMapFile}: ${error.message}`);
            return [];
        }
    }

    loadPresetOrphans() {
        try {
            if (!fs.existsSync(this.presetOrphanFile))
                return [];

            const parsed = JSON.parse(
                fs.readFileSync(this.presetOrphanFile, 'utf8')
            );

            if (!Array.isArray(parsed))
                throw new Error('orphan mapping root must be an array');

            return parsed
                .filter(item =>
                    item &&
                    Number.isInteger(Number(item.id)) &&
                    Number.isFinite(Number(item.pan)) &&
                    Number.isFinite(Number(item.tilt)) &&
                    Number.isFinite(Number(item.zoom))
                )
                .map(item => ({
                    id: Number(item.id),
                    pan: Number(item.pan),
                    tilt: Number(item.tilt),
                    zoom: Number(item.zoom),
                    name: String(
                        item.name || `UniFi Bridge ${Number(item.id)}`
                    ),
                    removedAt: String(
                        item.removedAt || new Date(0).toISOString()
                    )
                }));
        } catch (error) {
            this.logger.error(
                `PTZ: unable to load preset orphan map ` +
                `${this.presetOrphanFile}: ${error.message}`
            );
            return [];
        }
    }

    savePresetOrphans() {
        const directory = path.dirname(this.presetOrphanFile);
        const temporaryFile = `${this.presetOrphanFile}.tmp`;
        const serialized =
            JSON.stringify(this.presetOrphans, null, 2) + '\n';

        fs.mkdirSync(directory, { recursive: true });

        try {
            if (
                fs.existsSync(this.presetOrphanFile) &&
                fs.readFileSync(this.presetOrphanFile, 'utf8') === serialized
            )
                return false;
        } catch (error) {
            this.logger.warn(
                `PTZ: unable to compare preset orphan map ` +
                `${this.presetOrphanFile}: ${error.message}`
            );
        }

        fs.writeFileSync(temporaryFile, serialized, 'utf8');

        try {
            fs.renameSync(temporaryFile, this.presetOrphanFile);
        } catch (error) {
            if (
                error.code !== 'EBUSY' &&
                error.code !== 'EPERM' &&
                error.code !== 'EXDEV'
            ) {
                try {
                    fs.unlinkSync(temporaryFile);
                } catch (_) {
                    // Preserve the original error.
                }

                throw error;
            }

            fs.copyFileSync(temporaryFile, this.presetOrphanFile);
            fs.unlinkSync(temporaryFile);

            this.logger.debug(
                `PTZ: preset orphan map updated in place because ` +
                `${this.presetOrphanFile} is a mounted file`
            );
        }

        return true;
    }

    removeMatchingOrphans(entry) {
        const originalLength = this.presetOrphans.length;

        this.presetOrphans = this.presetOrphans.filter(orphan =>
            this.presetDistance(orphan, entry) >
                this.presetMapCaptureTolerance
        );

        return this.presetOrphans.length !== originalLength;
    }

    findOrphanedPreset(target) {
        let nearest = null;

        for (const entry of this.presetOrphans) {
            const distance = this.presetDistance(entry, target);

            if (!nearest || distance < nearest.distance)
                nearest = { entry, distance };
        }

        return nearest;
    }

    savePresetMap() {
        const directory = path.dirname(this.presetMapFile);
        const temporaryFile = `${this.presetMapFile}.tmp`;
        const serialized = JSON.stringify(this.presetMap, null, 2) + '\n';

        fs.mkdirSync(directory, { recursive: true });

        // Do not touch the file when the contents are already current.
        try {
            if (fs.existsSync(this.presetMapFile) &&
                fs.readFileSync(this.presetMapFile, 'utf8') === serialized)
                return false;
        } catch (error) {
            this.logger.warn(
                `PTZ: unable to compare preset map ${this.presetMapFile}: ${error.message}`
            );
        }

        // Write beside the destination and atomically rename it into place.
        // This prevents a crash or power loss from leaving truncated JSON.
        fs.writeFileSync(temporaryFile, serialized, 'utf8');
        try {
        fs.renameSync(temporaryFile, this.presetMapFile);
    } catch (error) {
        // Docker cannot rename over a file that is itself a bind-mount
        // target. Fall back to updating the mounted inode in place.
        if (error.code !== 'EBUSY' && error.code !== 'EPERM' &&
            error.code !== 'EXDEV') {
            try {
                fs.unlinkSync(temporaryFile);
            } catch (_) {
                // Preserve the original error.
            }
            throw error;
        }

        fs.copyFileSync(temporaryFile, this.presetMapFile);
        fs.unlinkSync(temporaryFile);

        this.logger.debug(
            `PTZ: preset map updated in place because ${this.presetMapFile} is a mounted file`
        );
    }
        return true;
    }

async syncPresetMap() {
    this.logger.info("PTZ: syncPresetMap() entered");

    const existing = new Map(
        this.presetMap.map(entry => [entry.id, entry])
    );

    const nativePresets = (await this.getPresets())
        .sort((a, b) => a.id - b.id);
    const nativePresetIds = new Set(
        nativePresets.map(preset => preset.id)
    );

    this.logger.info(
        `PTZ: camera returned ${nativePresets.length} native presets`
    );

    const updated = [];
    let orphanMapChanged = false;

    // Record mappings whose native Reolink preset was deleted.
    for (const entry of this.presetMap) {
        if (!nativePresetIds.has(entry.id)) {
            this.logger.info(
                `PTZ: removed stale mapping for native preset ` +
                `${entry.id} (${entry.name})`
            );

            this.presetOrphans = this.presetOrphans.filter(
                orphan => orphan.id !== entry.id
            );

            this.presetOrphans.push({
                id: entry.id,
                name: entry.name,
                pan: entry.pan,
                tilt: entry.tilt,
                zoom: entry.zoom,
                removedAt: new Date().toISOString()
            });

            orphanMapChanged = true;

            this.logger.info(
                `PTZ: recorded orphaned UniFi mapping for native preset ` +
                `${entry.id} (${entry.name})`
            );
        }
    }

    // Preserve mappings for native presets that still exist.
    for (const preset of nativePresets) {
        const current = existing.get(preset.id);

        if (current) {
            current.name = preset.name;

            if (this.removeMatchingOrphans(current))
                orphanMapChanged = true;

            updated.push(current);
        }
    }

    // Allocate synthetic coordinates for newly discovered native presets.
    const newcomers = nativePresets.filter(
        preset => !existing.has(preset.id)
    );

    if (newcomers.length > 0) {
        const usedPan = new Set(
            updated.map(item => item.pan)
        );

        const allocatePan = () => {
            for (let pan = -1.0; pan <= 1.0001; pan += 0.1) {
                const rounded = Number(pan.toFixed(4));

                if (!usedPan.has(rounded)) {
                    usedPan.add(rounded);
                    return rounded;
                }
            }

            return 0;
        };

        for (const preset of newcomers) {
            const entry = {
                id: preset.id,
                name: preset.name,
                pan: allocatePan(),
                tilt: 0,
                zoom: 0
            };

            if (this.removeMatchingOrphans(entry))
                orphanMapChanged = true;

            updated.push(entry);
        }
    }

    updated.sort((a, b) => a.id - b.id);
    this.presetOrphans.sort((a, b) => a.id - b.id);

    this.presetMap = updated;

    const changed = this.savePresetMap();

    if (orphanMapChanged)
        this.savePresetOrphans();

    this.logger.info(
        `PTZ: synchronized ${updated.length} native preset mappings` +
        (changed ? ' (saved)' : ' (unchanged)')
    );

    this.logger.info("PTZ: syncPresetMap() complete");

    return updated;
}

    presetDistance(left, right) {
        const dp = Number(left.pan) - Number(right.pan);
        const dt = Number(left.tilt) - Number(right.tilt);
        const dz = Number(left.zoom) - Number(right.zoom);
        return Math.sqrt(dp * dp + dt * dt + dz * dz);
    }

    findMappedPreset(target) {
        let nearest = null;
        for (const entry of this.presetMap) {
            const distance = this.presetDistance(entry, target);
            if (!nearest || distance < nearest.distance)
                nearest = { entry, distance };
        }
        return nearest;
    }

    captureMappedPreset(target) {
        const requested = this.normalizeAbsoluteTarget(target);
        if (!this.captureArmed)
            return Promise.resolve(null);

        return this.enqueue(async () => {
            if (!this.captureArmed)
                return null;

            const nearest = this.findMappedPreset(requested);
            if (nearest && nearest.distance <= this.presetMapCaptureTolerance) {
                this.captureArmed = false;
                this.logger.debug(`PTZ: position already mapped to native preset ${nearest.entry.id}`);
                return nearest.entry;
            }

            const presets = await this.getPresets();
            const enabledIds = new Set(presets.map(item => item.id));
            let id = null;
            for (let candidate = this.presetMapFirstId; candidate <= this.presetMapLastId; candidate += 1) {
                if (!enabledIds.has(candidate)) {
                    id = candidate;
                    break;
                }
            }

            if (id === null)
                throw new Error(`No free native preset slots in reserved range ${this.presetMapFirstId}-${this.presetMapLastId}`);

            const name = `UniFi Bridge ${id}`;
            await this.updatePreset(id, name, 1);

            const entry = {
                id,
                pan: requested.pan,
                tilt: requested.tilt,
                zoom: requested.zoom,
                name
            };

            const displacedMappings = this.presetMap.filter(
                current => current.id === id
            );

            this.presetMap = this.presetMap.filter(
                current => current.id !== id
            );

            let orphanMapChanged = false;

            for (const displaced of displacedMappings) {
                if (
                    this.presetDistance(displaced, entry) <=
                    this.presetMapCaptureTolerance
                ) {
                    continue;
                }

                this.presetOrphans = this.presetOrphans.filter(
                    orphan =>
                        this.presetDistance(orphan, displaced) >
                        this.presetMapCaptureTolerance
                );

                this.presetOrphans.push({
                    id: displaced.id,
                    name: displaced.name,
                    pan: displaced.pan,
                    tilt: displaced.tilt,
                    zoom: displaced.zoom,
                    removedAt: new Date().toISOString()
                });

                orphanMapChanged = true;

                this.logger.info(
                    `PTZ: native preset ID ${id} was reused; ` +
                    `recorded displaced mapping as orphan ` +
                    `pan=${displaced.pan.toFixed(4)}, ` +
                    `tilt=${displaced.tilt.toFixed(4)}, ` +
                    `zoom=${displaced.zoom.toFixed(4)}`
                );
            }

            this.presetMap.push(entry);

            if (this.removeMatchingOrphans(entry))
                orphanMapChanged = true;

            this.presetMap.sort((a, b) => a.id - b.id);
            this.presetOrphans.sort((a, b) =>
                String(a.removedAt).localeCompare(
                    String(b.removedAt)
                )
            );

            this.savePresetMap();

            if (orphanMapChanged)
                this.savePresetOrphans();

            this.captureArmed = false;

            this.logger.debug(
                `PTZ: captured UniFi position as native preset ${id} ` +
                `pan=${entry.pan.toFixed(4)}, tilt=${entry.tilt.toFixed(4)}, zoom=${entry.zoom.toFixed(4)}`
            );
            return entry;
        });
    }

    clamp(value) {
        return Math.max(-1, Math.min(1, value));
    }

    integrateMovement() {
        const now = Date.now();

        if (!this.moving) {
            this.lastUpdate = now;
            return;
        }

        const elapsed = Math.max(0, (now - this.lastUpdate) / 1000);

        // Calibration constant: estimated GenericSpace units per second
        // at a full-scale ONVIF velocity.
        const rate = 0.20;

        this.lastPan = this.clamp(
            this.lastPan + this.velocityPan * elapsed * rate
        );

        this.lastTilt = this.clamp(
            this.lastTilt + this.velocityTilt * elapsed * rate
        );

        this.lastZoom = this.clamp(
            this.lastZoom + this.velocityZoom * elapsed * rate
        );

        this.lastUpdate = now;
    }

    updateMovementState(velocity, op) {
        this.integrateMovement();

        this.velocityPan = velocity.x;
        this.velocityTilt = velocity.y;
        this.velocityZoom = velocity.z;

        this.moving = op !== OPERATION.STOP;
        this.lastUpdate = Date.now();
    }


    sleep(milliseconds) {
        return new Promise(resolve => setTimeout(resolve, milliseconds));
    }

    normalizeAbsoluteTarget(target) {
        const normalized = {
            pan: Number(target && target.pan),
            tilt: Number(target && target.tilt),
            zoom: Number(target && target.zoom)
        };

        for (const key of ['pan', 'tilt', 'zoom']) {
            if (!Number.isFinite(normalized[key]))
                normalized[key] = 0;

            normalized[key] = this.clamp(normalized[key]);
        }

        return normalized;
    }

    async runTimedCommand(op, speed, durationMs, velocity) {
        if (!Number.isFinite(durationMs) || durationMs <= 0)
            return;

        await this.sendCommand(op, speed);
        this.updateMovementState(velocity, op);

        try {
            await this.sleep(durationMs);
            this.integrateMovement();
        } finally {
            await this.sendCommand(OPERATION.STOP);
            this.integrateMovement();

            this.moving = false;
            this.velocityPan = 0;
            this.velocityTilt = 0;
            this.velocityZoom = 0;
            this.lastUpdate = Date.now();
        }
    }

    absoluteMove(target) {
        const requested = this.normalizeAbsoluteTarget(target);

        return this.enqueue(async () => {
            const nearest = this.findMappedPreset(requested);

            if (!nearest || nearest.distance > this.presetMapRecallTolerance) {
                const orphan = this.findOrphanedPreset(requested);

                if (
                    orphan &&
                    orphan.distance <= this.presetOrphanRecallTolerance
                ) {
                    throw new Error(
                        `UniFi recalled orphaned preset ${orphan.entry.id} ` +
                        `(${orphan.entry.name}); its native Reolink preset ` +
                        `was deleted. Delete this stale preset from ` +
                        `UniFi Protect`
                    );
                }

                throw new Error(
                    `No native preset mapping for requested position ` +
                    `pan=${requested.pan.toFixed(4)}, ` +
                    `tilt=${requested.tilt.toFixed(4)}, ` +
                    `zoom=${requested.zoom.toFixed(4)}`
                );
            }

            const presets = await this.getPresets();
            const nativePreset = presets.find(item => item.id === nearest.entry.id);
            if (!nativePreset)
                throw new Error(`Mapped native preset ${nearest.entry.id} is missing or disabled`);

            await this.sendApiCommand('PtzCtrl', {
                channel: this.config.channel,
                op: 'ToPos',
                speed: this.config.speed,
                id: nearest.entry.id
            });

            this.lastPan = nearest.entry.pan;
            this.lastTilt = nearest.entry.tilt;
            this.lastZoom = nearest.entry.zoom;
            this.moving = false;
            this.velocityPan = 0;
            this.velocityTilt = 0;
            this.velocityZoom = 0;
            this.lastUpdate = Date.now();
            this.captureArmed = false;

            this.logger.debug(
                `PTZ: AbsoluteMove mapped to native preset ${nearest.entry.id} ` +
                `(distance=${nearest.distance.toFixed(6)})`
            );
        });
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
            const hadMovement = this.moving;
            await this.sendCommand(OPERATION.STOP);

            this.integrateMovement();
            this.moving = false;
            this.velocityPan = 0;
            this.velocityTilt = 0;
            this.velocityZoom = 0;
            this.lastUpdate = Date.now();

            if (hadMovement)
                this.captureArmed = true;
        });
    }
}

module.exports = ReolinkPtz;
