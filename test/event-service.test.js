'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createEventManager = require('../src/events/event-manager');
const createEventService = require('../src/onvif/event-service');

function createServer(dependencies = {}) {
    const server = {
        config: {
            hostname: '192.168.1.97',
            ports: { server: 8081 }
        }
    };

    server.events = createEventManager(server, dependencies);
    return server;
}

test('capabilities advertise pull-point support', () => {
    const service = createEventService(createServer()).Event;
    const response = service.GetServiceCapabilities({});

    assert.equal(response.Capabilities.attributes.WSPullPointSupport, true);
    assert.equal(response.Capabilities.attributes.MaxPullPoints, 8);
    assert.equal(
        response.Capabilities.attributes.PersistentNotificationStorage,
        false
    );
});

test('event properties expose the ONVIF concrete topic dialect', () => {
    const service = createEventService(createServer()).Event;
    const response = service.GetEventProperties({});

    assert.equal(response.FixedTopicSet, true);
    assert.deepEqual(response.TopicExpressionDialect, [
        'http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet'
    ]);
});

test('CreatePullPointSubscription delegates to the event manager', () => {
    const server = createServer({
        now: () => new Date('2026-07-28T01:00:00.000Z'),
        createId: () => 'subscription-1'
    });
    const service = createEventService(server).Event;

    const response = service.CreatePullPointSubscription({
        InitialTerminationTime: 'PT30S'
    });

    assert.equal(
        response.SubscriptionReference.Address,
        'http://192.168.1.97:8081/onvif/events_service'
    );
    assert.equal(
        response.SubscriptionReference.ReferenceParameters.SubscriptionId,
        'subscription-1'
    );
    assert.equal(response.TerminationTime, '2026-07-28T01:00:30.000Z');
});

test('PullMessages returns notifications published through the manager', () => {
    const server = createServer({
        now: () => new Date('2026-07-28T01:00:00.000Z'),
        createId: () => 'subscription-1',
        notificationBuilder: (event) => ({ event })
    });
    const service = createEventService(server).Event;

    service.CreatePullPointSubscription({});
    server.events.publish({ type: 'motion', state: true });

    const response = service.PullMessages({
        SubscriptionId: 'subscription-1',
        MessageLimit: 10
    });

    assert.deepEqual(response.NotificationMessage, [
        { event: { type: 'motion', state: true } }
    ]);
});

test('Renew delegates to the event manager', () => {
    let current = new Date('2026-07-28T01:00:00.000Z');
    const server = createServer({
        now: () => new Date(current),
        createId: () => 'subscription-1'
    });
    const service = createEventService(server).Event;

    service.CreatePullPointSubscription({});
    current = new Date('2026-07-28T01:00:10.000Z');

    const response = service.Renew({
        SubscriptionId: 'subscription-1',
        TerminationTime: 'PT2M'
    });

    assert.equal(response.TerminationTime, '2026-07-28T01:02:10.000Z');
});

test('Unsubscribe delegates to the event manager', () => {
    const server = createServer({
        createId: () => 'subscription-1'
    });
    const service = createEventService(server).Event;

    service.CreatePullPointSubscription({});
    service.Unsubscribe({ SubscriptionId: 'subscription-1' });

    assert.equal(server.events.subscriptionCount(), 0);
});
