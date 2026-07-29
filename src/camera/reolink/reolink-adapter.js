'use strict';

const CameraAdapter = require('../camera-adapter');
const ReolinkPtzController = require('./reolink-ptz-controller');
const ReolinkClient = require('./reolink-client');
const ReolinkMotionController = require('./reolink-motion-controller');
const ReolinkAnalyticsController =
    require('./reolink-analytics-controller');

/**
 * Reolink camera-family adapter.
 *
 * For this first migration step, the adapter deliberately wraps the existing
 * ReolinkPtzController implementation unchanged. HTTP/client extraction and event
 * support can therefore be introduced in later commits without altering the
 * ONVIF service contract or current preset behavior.
 */
class ReolinkAdapter extends CameraAdapter {
    constructor(logger, config) {
        super(logger, config);

        this.client = new ReolinkClient(logger, config);
        this.motion = new ReolinkMotionController(
            logger,
            this.client,
            config
        );
        this.analytics = new ReolinkAnalyticsController(
            logger,
            this.client,
            config
        );
        this.ptz = config.enabled === true
            ? new ReolinkPtzController(logger, config, this.client)
            : null;
    }

    get type() {
        return 'reolink';
    }

    getPtzController() {
        return this.ptz;
    }

    async getSnapshot() {
        return this.client.getSnapshot();
    }

    startEvents(publish) {
        this.motion.start(publish);
        this.analytics.start(publish);
    }

    async close() {
        await Promise.all([
            this.motion.close(),
            this.analytics.close()
        ]);
        if (this.ptz && typeof this.ptz.close === 'function')
            await Promise.resolve(this.ptz.close());
    }
}

module.exports = ReolinkAdapter;
