'use strict';

const CameraAdapter = require('../camera-adapter');
const ReolinkPtz = require('../../reolink-ptz');
const ReolinkClient = require('./reolink-client');

/**
 * Reolink camera-family adapter.
 *
 * For this first migration step, the adapter deliberately wraps the existing
 * ReolinkPtz implementation unchanged. HTTP/client extraction and event
 * support can therefore be introduced in later commits without altering the
 * ONVIF service contract or current preset behavior.
 */
class ReolinkAdapter extends CameraAdapter {
    constructor(logger, config) {
        super(logger, config);

        this.client = new ReolinkClient(logger, config);
        this.ptz = config.enabled === true
            ? new ReolinkPtz(logger, config, this.client)
            : null;
    }

    get type() {
        return 'reolink';
    }

    getPtzController() {
        return this.ptz;
    }

    close() {
        if (this.ptz && typeof this.ptz.close === 'function')
            return Promise.resolve(this.ptz.close());

        return Promise.resolve();
    }
}

module.exports = ReolinkAdapter;
