'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createPtzService = require('../src/onvif/ptz-service');

function invoke(method, args = {}) {
    return new Promise((resolve, reject) => {
        method(args, (error, response) => {
            if (error) reject(error);
            else resolve(response);
        });
    });
}

function createLogger() {
    return {
        debug() {},
        error() {}
    };
}

test('configuration methods expose server PTZ state', () => {
    const node = { attributes: { token: 'node' } };
    const configuration = { attributes: { token: 'config' } };
    const options = { Spaces: {} };
    const server = {
        getPtzNode: () => node,
        getPtzConfigurationOptions: () => options,
        ptzConfiguration: configuration
    };
    const service = createPtzService(server).PTZ;

    assert.strictEqual(service.GetNode({}).PTZNode, node);
    assert.deepEqual(service.GetNodes({}).PTZNode, [node]);
    assert.strictEqual(service.GetConfiguration({}).PTZConfiguration, configuration);
    assert.strictEqual(service.GetConfigurationOptions({}).PTZConfigurationOptions, options);
});

test('movement methods report a clear error when PTZ is disabled', async () => {
    const service = createPtzService({ ptz: null, logger: createLogger() }).PTZ;

    await assert.rejects(invoke(service.AbsoluteMove), /PTZ is disabled/);
    await assert.rejects(invoke(service.ContinuousMove), /PTZ is disabled/);
    await assert.rejects(invoke(service.Stop), /PTZ is disabled/);
});

test('AbsoluteMove normalizes ONVIF attributes and delegates to the adapter', async () => {
    let requestedPosition;
    const server = {
        logger: createLogger(),
        ptz: {
            absoluteMove(position) {
                requestedPosition = position;
                return Promise.resolve();
            }
        }
    };
    const service = createPtzService(server).PTZ;

    const response = await invoke(service.AbsoluteMove, {
        Position: {
            PanTilt: { attributes: { x: '0.25', y: '-0.5' } },
            Zoom: { $: { x: '0.75' } }
        }
    });

    assert.deepEqual(requestedPosition, {
        pan: 0.25,
        tilt: -0.5,
        zoom: 0.75
    });
    assert.deepEqual(response, {});
});

test('ContinuousMove and Stop delegate to the PTZ adapter', async () => {
    const calls = [];
    const server = {
        logger: createLogger(),
        ptz: {
            continuousMove(args) {
                calls.push(['continuousMove', args]);
                return Promise.resolve();
            },
            stop() {
                calls.push(['stop']);
                return Promise.resolve();
            }
        }
    };
    const service = createPtzService(server).PTZ;
    const move = { Velocity: { PanTilt: { x: 1 } } };

    await invoke(service.ContinuousMove, move);
    await invoke(service.Stop);

    assert.deepEqual(calls, [
        ['continuousMove', move],
        ['stop']
    ]);
});
