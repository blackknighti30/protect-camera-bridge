'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const EVENT_TYPES = require('../src/events/event-types');
const ReolinkMotionController =
    require('../src/camera/reolink/reolink-motion-controller');

function createLogger() {
    return {
        debug() {},
        error() {}
    };
}

test('normalizes Reolink motion state responses', () => {
    const normalize = ReolinkMotionController.normalizeMotionState;

    assert.equal(normalize({ state: 1 }), true);
    assert.equal(normalize({ State: 'false' }), false);
    assert.equal(normalize('on'), true);
    assert.equal(normalize(0), false);
});

test('publishes only motion state transitions after initialization', async () => {
    const states = [{ state: 0 }, { state: 0 }, { state: 1 }, { state: 0 }];
    const client = {
        async sendApiCommand(cmd, param) {
            assert.equal(cmd, 'GetMdState');
            assert.deepEqual(param, { channel: 2 });
            return states.shift();
        }
    };
    const published = [];
    const controller = new ReolinkMotionController(
        createLogger(),
        client,
        {
            channel: 2,
            events: {
                sourceToken: 'wide',
                pollIntervalMs: 1000
            }
        }
    );

    controller.running = true;
    controller.publish = event => published.push(event);

    await controller.poll();
    await controller.poll();
    await controller.poll();
    await controller.poll();

    assert.deepEqual(published, [
        {
            type: EVENT_TYPES.MOTION,
            state: true,
            sourceToken: 'wide'
        },
        {
            type: EVENT_TYPES.MOTION,
            state: false,
            sourceToken: 'wide'
        }
    ]);
});

test('prevents overlapping motion polls', async () => {
    let resolveRequest;
    let calls = 0;
    const client = {
        sendApiCommand() {
            calls += 1;
            return new Promise(resolve => {
                resolveRequest = resolve;
            });
        }
    };
    const controller = new ReolinkMotionController(
        createLogger(),
        client
    );

    controller.running = true;
    controller.publish = () => {};

    const first = controller.poll();
    await Promise.resolve();
    const second = controller.poll();

    assert.equal(calls, 1);

    resolveRequest({ state: 0 });
    await Promise.all([first, second]);
});

test('start schedules polling and close clears the timer', async () => {
    let scheduled;
    let cleared;
    const timer = { unrefCalled: false, unref() { this.unrefCalled = true; } };
    const controller = new ReolinkMotionController(
        createLogger(),
        {
            async sendApiCommand() {
                return { state: 0 };
            }
        },
        {},
        {
            setInterval(callback, interval) {
                scheduled = { callback, interval };
                return timer;
            },
            clearInterval(value) {
                cleared = value;
            }
        }
    );

    controller.start(() => {});
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(scheduled.interval, 1000);
    assert.equal(timer.unrefCalled, true);

    await controller.close();

    assert.equal(cleared, timer);
    assert.equal(controller.running, false);
});
