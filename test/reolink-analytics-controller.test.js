'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const EVENT_TYPES = require('../src/events/event-types');
const ReolinkAnalyticsController =
    require('../src/camera/reolink/reolink-analytics-controller');

function createLogger() {
    return {
        error() {}
    };
}

test('normalizes Reolink AI state variants', () => {
    const normalize = ReolinkAnalyticsController.normalizeAiState;

    assert.deepEqual(
        normalize({
            people: { alarm_state: 1 },
            vehicle: { alarm_state: 0 },
            dog_cat: { alarm_state: 'true' }
        }),
        {
            [EVENT_TYPES.PERSON]: true,
            [EVENT_TYPES.VEHICLE]: false,
            [EVENT_TYPES.PET]: true
        }
    );

    assert.deepEqual(
        normalize({
            AiState: {
                person: { state: false },
                car: { detected: true },
                pet: 'off'
            }
        }),
        {
            [EVENT_TYPES.PERSON]: false,
            [EVENT_TYPES.VEHICLE]: true,
            [EVENT_TYPES.PET]: false
        }
    );
});

test('publishes only AI state transitions after initialization', async () => {
    const states = [
        {
            people: { alarm_state: 0 },
            vehicle: { alarm_state: 0 },
            dog_cat: { alarm_state: 0 }
        },
        {
            people: { alarm_state: 1 },
            vehicle: { alarm_state: 0 },
            dog_cat: { alarm_state: 1 }
        },
        {
            people: { alarm_state: 1 },
            vehicle: { alarm_state: 1 },
            dog_cat: { alarm_state: 0 }
        }
    ];

    const client = {
        async getAiState(channel) {
            assert.equal(channel, 2);
            return states.shift();
        }
    };

    const published = [];
    const controller = new ReolinkAnalyticsController(
        createLogger(),
        client,
        {
            channel: 2,
            events: {
                sourceToken: 'wide'
            }
        }
    );

    controller.running = true;
    controller.publish = event => published.push(event);

    await controller.poll();
    await controller.poll();
    await controller.poll();

    assert.deepEqual(published, [
        {
            type: EVENT_TYPES.PERSON,
            state: true,
            sourceToken: 'wide'
        },
        {
            type: EVENT_TYPES.PET,
            state: true,
            sourceToken: 'wide'
        },
        {
            type: EVENT_TYPES.VEHICLE,
            state: true,
            sourceToken: 'wide'
        },
        {
            type: EVENT_TYPES.PET,
            state: false,
            sourceToken: 'wide'
        }
    ]);
});

test('prevents overlapping AI polls', async () => {
    let resolveRequest;
    let calls = 0;

    const controller = new ReolinkAnalyticsController(
        createLogger(),
        {
            getAiState() {
                calls += 1;
                return new Promise(resolve => {
                    resolveRequest = resolve;
                });
            }
        }
    );

    controller.running = true;
    controller.publish = () => {};

    const first = controller.poll();
    await Promise.resolve();
    const second = controller.poll();

    assert.equal(calls, 1);

    resolveRequest({});
    await Promise.all([first, second]);
});

test('AI polling can be disabled in configuration', () => {
    let scheduled = false;

    const controller = new ReolinkAnalyticsController(
        createLogger(),
        {},
        {
            events: {
                aiEnabled: false
            }
        },
        {
            setInterval() {
                scheduled = true;
            }
        }
    );

    controller.start(() => {});

    assert.equal(controller.running, false);
    assert.equal(scheduled, false);
});
