'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createEventManager = require('../src/events/event-manager');

function createServer() {
    return {
        config: {
            hostname: '192.168.1.97',
            ports: { server: 8081 }
        }
    };
}

test('event manager creates and renews subscriptions', () => {
    let current = new Date('2026-07-28T01:00:00.000Z');
    const manager = createEventManager(createServer(), {
        now: () => new Date(current),
        createId: () => 'subscription-1'
    });

    const subscription = manager.subscribe({
        initialTerminationTime: 'PT30S'
    });

    assert.equal(subscription.id, 'subscription-1');
    assert.equal(
        subscription.address,
        'http://192.168.1.97:8081/onvif/events_service'
    );
    assert.equal(
        subscription.terminationTime.toISOString(),
        '2026-07-28T01:00:30.000Z'
    );

    current = new Date('2026-07-28T01:00:10.000Z');
    const renewed = manager.renew('subscription-1', 'PT2M');

    assert.equal(
        renewed.terminationTime.toISOString(),
        '2026-07-28T01:02:10.000Z'
    );
});

test('event manager publishes to every active subscription', () => {
    let nextId = 0;
    const manager = createEventManager(createServer(), {
        now: () => new Date('2026-07-28T01:00:00.000Z'),
        createId: () => `subscription-${++nextId}`,
        notificationBuilder: (event) => ({ event })
    });

    manager.subscribe({});
    manager.subscribe({});

    assert.equal(manager.publish({ type: 'motion', state: true }), 2);
    assert.deepEqual(manager.pull('subscription-1', 10).messages, [
        { event: { type: 'motion', state: true } }
    ]);
    assert.deepEqual(manager.pull('subscription-2', 10).messages, [
        { event: { type: 'motion', state: true } }
    ]);
});

test('event manager expires stale subscriptions before publishing', () => {
    let current = new Date('2026-07-28T01:00:00.000Z');
    const manager = createEventManager(createServer(), {
        now: () => new Date(current),
        createId: () => 'subscription-1',
        notificationBuilder: (event) => event
    });

    manager.subscribe({ initialTerminationTime: 'PT1S' });
    current = new Date('2026-07-28T01:00:02.000Z');

    assert.equal(manager.publish({ type: 'motion' }), 0);
    assert.equal(manager.subscriptionCount(), 0);
});

test('event manager unsubscribe removes a subscription', () => {
    const manager = createEventManager(createServer(), {
        createId: () => 'subscription-1'
    });

    manager.subscribe({});

    assert.equal(manager.unsubscribe('subscription-1'), true);
    assert.equal(manager.subscriptionCount(), 0);
});
