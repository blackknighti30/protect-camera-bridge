'use strict';

const ReolinkAdapter = require('./reolink/reolink-adapter');

const ADAPTERS = Object.freeze({
    reolink: ReolinkAdapter
});

class CameraFactory {
    static create(logger, config) {
        if (!config || config.enabled !== true)
            return null;

        // Existing configurations predate adapters and contain no explicit
        // type. Preserve that behavior by treating them as Reolink cameras.
        const type = String(config.adapter || config.type || 'reolink')
            .trim()
            .toLowerCase();

        const Adapter = ADAPTERS[type];

        if (!Adapter) {
            const supported = Object.keys(ADAPTERS).join(', ');
            throw new Error(
                `Unsupported camera adapter: ${type}. Supported adapters: ${supported}`
            );
        }

        return new Adapter(logger, config);
    }
}

module.exports = CameraFactory;
