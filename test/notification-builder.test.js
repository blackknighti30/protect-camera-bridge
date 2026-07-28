'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const EVENT_TYPES = require('../src/events/event-types');
const buildNotification = require('../src/events/notification-builder');

test('notification builder converts motion state to an ONVIF message', () => {
    const notification = buildNotification({
        type: EVENT_TYPES.MOTION,
        state: true,
        sourceToken: 'wide',
        utcTime: '2026-07-28T02:00:00.000Z'
    });

    assert.equal(
        notification.Topic.$value,
        'tns1:RuleEngine/CellMotionDetector/Motion'
    );
    assert.equal(
        notification.Message.Message.attributes.UtcTime,
        '2026-07-28T02:00:00.000Z'
    );
    assert.deepEqual(notification.Message.Message.Data.SimpleItem, [
        {
            attributes: {
                Name: 'State',
                Value: true
            }
        }
    ]);
});

test('notification builder rejects unsupported event types', () => {
    assert.throws(
        () => buildNotification({ type: 'unknown', state: true }),
        /Unsupported event type/
    );
});
