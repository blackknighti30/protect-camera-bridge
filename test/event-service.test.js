'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createEventService = require('../src/onvif/event-service');

function createServer() {
    return {
        config: {
            hostname: '192.168.1.97',
            ports: { server: 8081 }
        }
    };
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

test('CreatePullPointSubscription returns the local event endpoint', () => {
    const server = createServer();
    const now = new Date('2026-07-28T01:00:00.000Z');
    const service = createEventService(server, {
        now: () => new Date(now),
        createId: () => 'subscription-1'
    }).Event;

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
    assert.equal(server.eventSubscriptions.size, 1);
});

test('PullMessages returns an empty queue for a new subscription', () => {
    const server = createServer();
    const service = createEventService(server, {
        now: () => new Date('2026-07-28T01:00:00.000Z'),
        createId: () => 'subscription-1'
    }).Event;

    service.CreatePullPointSubscription({});
    const response = service.PullMessages({
        SubscriptionId: 'subscription-1',
        MessageLimit: 10
    });

    assert.deepEqual(response.NotificationMessage, []);
    assert.equal(response.TerminationTime, '2026-07-28T01:01:00.000Z');
});

test('Renew extends an existing subscription', () => {
    const server = createServer();
    let current = new Date('2026-07-28T01:00:00.000Z');
    const service = createEventService(server, {
        now: () => new Date(current),
        createId: () => 'subscription-1'
    }).Event;

    service.CreatePullPointSubscription({});
    current = new Date('2026-07-28T01:00:10.000Z');

    const response = service.Renew({
        SubscriptionId: 'subscription-1',
        TerminationTime: 'PT2M'
    });

    assert.equal(response.TerminationTime, '2026-07-28T01:02:10.000Z');
});

test('Unsubscribe removes an existing subscription', () => {
    const server = createServer();
    const service = createEventService(server, {
        createId: () => 'subscription-1'
    }).Event;

    service.CreatePullPointSubscription({});
    service.Unsubscribe({ SubscriptionId: 'subscription-1' });

    assert.equal(server.eventSubscriptions.size, 0);
});
