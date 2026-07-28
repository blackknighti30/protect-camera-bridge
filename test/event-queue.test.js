'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const EventQueue = require('../src/events/event-queue');

test('event queue preserves order and honors pull limits', () => {
    const queue = new EventQueue();

    queue.enqueue('first');
    queue.enqueue('second');
    queue.enqueue('third');

    assert.deepEqual(queue.pull(2), ['first', 'second']);
    assert.equal(queue.size(), 1);
    assert.deepEqual(queue.pull(10), ['third']);
    assert.equal(queue.size(), 0);
});

test('event queue clear removes pending messages', () => {
    const queue = new EventQueue();

    queue.enqueue('message');
    queue.clear();

    assert.equal(queue.size(), 0);
});
