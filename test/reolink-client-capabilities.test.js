'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ReolinkClient =
    require('../src/camera/reolink/reolink-client');

function createLogger() {
    return {
        debug() {},
        error() {}
    };
}

function createClient(overrides = {}) {
    return new ReolinkClient(createLogger(), {
        host: '192.168.1.99',
        username: 'admin',
        password: 'password',
        channel: 3,
        ...overrides
    });
}

test('getMotionState delegates to GetMdState using configured channel', async () => {
    const client = createClient();
    const calls = [];

    client.sendApiCommand = async (cmd, param) => {
        calls.push({ cmd, param });
        return { state: 1 };
    };

    const result = await client.getMotionState();

    assert.deepEqual(calls, [
        {
            cmd: 'GetMdState',
            param: { channel: 3 }
        }
    ]);
    assert.deepEqual(result, { state: 1 });
});

test('getMotionState accepts an explicit channel', async () => {
    const client = createClient();
    let received;

    client.sendApiCommand = async (cmd, param) => {
        received = { cmd, param };
        return { state: 0 };
    };

    await client.getMotionState('7');

    assert.deepEqual(received, {
        cmd: 'GetMdState',
        param: { channel: 7 }
    });
});


test('getAiState delegates to GetAiState using configured channel', async () => {
    const client = createClient();
    let received;

    client.sendApiCommand = async (cmd, param) => {
        received = { cmd, param };
        return {
            people: { alarm_state: 1 }
        };
    };

    const result = await client.getAiState();

    assert.deepEqual(received, {
        cmd: 'GetAiState',
        param: { channel: 3 }
    });
    assert.deepEqual(result, {
        people: { alarm_state: 1 }
    });
});

test('getAiState accepts an explicit channel', async () => {
    const client = createClient();
    let received;

    client.sendApiCommand = async (cmd, param) => {
        received = { cmd, param };
        return {};
    };

    await client.getAiState('5');

    assert.deepEqual(received, {
        cmd: 'GetAiState',
        param: { channel: 5 }
    });
});
