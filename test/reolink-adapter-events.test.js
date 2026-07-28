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
    let publisher;
    let closed = false;

    adapter.motion.start = callback => {
        publisher = callback;
    };
    adapter.motion.close = async () => {
        closed = true;
    };
    adapter.ptz.close = async () => {};

    const publish = () => {};
    adapter.startEvents(publish);

    assert.equal(publisher, publish);

    await adapter.close();
    assert.equal(closed, true);
});
