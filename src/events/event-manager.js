'use strict';

const crypto = require('node:crypto');

const EventQueue = require('./event-queue');
const buildNotification = require('./notification-builder');

const DEFAULT_SUBSCRIPTION_SECONDS = 60;
const MAX_SUBSCRIPTIONS = 8;

function parseDurationSeconds(value, fallback = DEFAULT_SUBSCRIPTION_SECONDS) {
    if (typeof value !== 'string')
        return fallback;

    const match = /^PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(value.trim());
    if (!match)
        return fallback;

    const minutes = Number(match[1] || 0);
    const seconds = Number(match[2] || 0);
    const total = minutes * 60 + seconds;

    return Number.isFinite(total) && total > 0 ? total : fallback;
}

module.exports = function createEventManager(server, dependencies = {}) {
    const now = dependencies.now || (() => new Date());
    const createId = dependencies.createId || (() => crypto.randomUUID());
    const notificationBuilder =
        dependencies.notificationBuilder ||
        ((event) => buildNotification(event, { now }));

    const subscriptions = new Map();

    function endpoint() {
        return `http://${server.config.hostname}:${server.config.ports.server}/onvif/events_service`;
    }

    function expiration(seconds) {
        return new Date(now().getTime() + seconds * 1000);
    }

    function cleanupExpired() {
        const currentTime = now();

        for (const [id, subscription] of subscriptions) {
            if (subscription.terminationTime <= currentTime)
                subscriptions.delete(id);
        }
    }

    function get(id) {
        cleanupExpired();
        return id ? subscriptions.get(String(id)) || null : null;
    }

    return {
        MAX_SUBSCRIPTIONS,

        subscribe(options = {}) {
            cleanupExpired();

            if (subscriptions.size >= MAX_SUBSCRIPTIONS)
                throw new Error('Maximum number of pull-point subscriptions reached');

            const seconds = parseDurationSeconds(options.initialTerminationTime);
            const id = createId();
            const terminationTime = expiration(seconds);

            subscriptions.set(id, {
                id,
                terminationTime,
                queue: new EventQueue()
            });

            return {
                id,
                address: endpoint(),
                currentTime: now(),
                terminationTime
            };
        },

        pull(id, limit) {
            const subscription = get(id);
            if (!subscription)
                return null;

            return {
                currentTime: now(),
                terminationTime: subscription.terminationTime,
                messages: subscription.queue.pull(limit)
            };
        },

        renew(id, duration) {
            const subscription = get(id);
            if (!subscription)
                throw new Error('Unknown pull-point subscription');

            subscription.terminationTime = expiration(
                parseDurationSeconds(duration)
            );

            return {
                currentTime: now(),
                terminationTime: subscription.terminationTime
            };
        },

        unsubscribe(id) {
            return subscriptions.delete(String(id));
        },

        publish(event) {
            cleanupExpired();
            const notification = notificationBuilder(event);

            for (const subscription of subscriptions.values())
                subscription.queue.enqueue(notification);

            return subscriptions.size;
        },

        subscriptionCount() {
            cleanupExpired();
            return subscriptions.size;
        },

        getSubscription(id) {
            return get(id);
        }
    };
};

module.exports.parseDurationSeconds = parseDurationSeconds;
module.exports.MAX_SUBSCRIPTIONS = MAX_SUBSCRIPTIONS;
