'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ReolinkAdapter = require('../src/camera/reolink/reolink-adapter');

function createLogger() {
    return {
        debug() {},
        info() {},
        error() {}
    };
}

function createConfig() {
    return {
        enabled: true,
        host: '192.168.1.99',
        username: 'admin',
        password: 'password',
        channel: 0
    };
}

test('Reolink adapter starts and closes its motion controller', async () => {
    const adapter = new ReolinkAdapter(createLogger(), createConfig());
    const publishers = [];
    let motionClosed = false;
    let analyticsClosed = false;

    adapter.motion.start = callback => {
        publishers.push(callback);
    };
    adapter.analytics.start = callback => {
        publishers.push(callback);
    };
    adapter.motion.close = async () => {
        motionClosed = true;
    };
    adapter.analytics.close = async () => {
        analyticsClosed = true;
    };
    adapter.ptz.close = async () => {};

    const publish = () => {};
    adapter.startEvents(publish);

    assert.deepEqual(publishers, [publish, publish]);

    await adapter.close();
    assert.equal(motionClosed, true);
    assert.equal(analyticsClosed, true);
});
