'use strict';

/**
 * Base contract for camera-family integrations.
 *
 * Adapters expose optional camera capabilities without requiring the ONVIF
 * layer to know which manufacturer implements them. New capabilities should
 * be added only when the core server has a concrete need for them.
 */
class CameraAdapter {
    constructor(logger, config) {
        if (new.target === CameraAdapter)
            throw new Error('CameraAdapter is an abstract class');

        this.logger = logger;
        this.config = config || {};
    }

    get type() {
        throw new Error('Camera adapter type is not implemented');
    }

    /**
     * Return a PTZ controller compatible with the ONVIF PTZ service, or null
     * when the configured camera does not expose PTZ functionality.
     */
    getPtzController() {
        return null;
    }

    /**
     * Return a current camera image, or null when snapshots are unsupported.
     */
    async getSnapshot() {
        return null;
    }

    startEvents() {}

    close() {
        return Promise.resolve();
    }
}

module.exports = CameraAdapter;
