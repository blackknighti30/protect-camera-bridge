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
    let currentSubscriptionId = null;

    function endpoint() {
        return `http://${server.config.hostname}:${server.config.ports.server}/onvif/events_service`;
    }

    function expiration(seconds) {
        return new Date(now().getTime() + seconds * 1000);
    }

    function cleanupExpired() {
        const currentTime = now();

        for (const [id, subscription] of subscriptions) {
            if (subscription.terminationTime <= currentTime) {
                subscriptions.delete(id);
                if (currentSubscriptionId === id)
                    currentSubscriptionId = null;
            }
        }
    }

    function resolveSubscriptionId(id) {
        cleanupExpired();

        if (id && subscriptions.has(String(id))) {
            currentSubscriptionId = String(id);
            return currentSubscriptionId;
        }

        if (
            currentSubscriptionId &&
            subscriptions.has(currentSubscriptionId)
        )
            return currentSubscriptionId;

        if (subscriptions.size > 0) {
            currentSubscriptionId =
                Array.from(subscriptions.keys()).at(-1);
            return currentSubscriptionId;
        }

        return null;
    }

    function get(id) {
        const resolvedId = resolveSubscriptionId(id);
        return resolvedId ? subscriptions.get(resolvedId) || null : null;
    }

    function ensureSubscription() {
        const existingId = resolveSubscriptionId(null);
        if (existingId)
            return existingId;

        const seconds = DEFAULT_SUBSCRIPTION_SECONDS;
        const id = createId();
        const terminationTime = expiration(seconds);

        subscriptions.set(id, {
            id,
            terminationTime,
            queue: new EventQueue()
        });
        currentSubscriptionId = id;

        return id;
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
            currentSubscriptionId = id;

            return {
                id,
                address: endpoint(),
                currentTime: now(),
                terminationTime
            };
        },

        pull(id, limit) {
            const subscription = get(id);
            if (!subscription) {
                console.log(
                    `EVENTS QUEUE: pull without subscription id=${id || 'none'}`
                );
                return null;
            }

            const messages = subscription.queue.pull(limit);

            console.log(
                `EVENTS QUEUE: pulled ${messages.length} message(s) ` +
                `from ${subscription.id}`
            );

            return {
                currentTime: now(),
                terminationTime: subscription.terminationTime,
                messages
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
            if (!id)
                return false;

            const resolvedId = String(id);
            const deleted = subscriptions.delete(resolvedId);

            if (currentSubscriptionId === resolvedId)
                currentSubscriptionId = null;

            return deleted;
        },

        publish(event) {
            cleanupExpired();

            let notification;
            try {
                notification = notificationBuilder(event);
            } catch (error) {
                console.error(
                    `EVENTS QUEUE: notification build failed: ${error.message}`
                );
                throw error;
            }

            let queued = 0;
            for (const subscription of subscriptions.values()) {
                subscription.queue.enqueue(notification);
                queued += 1;
            }

            console.log(
                `EVENTS QUEUE: published event to ${queued} subscription(s) ` +
                `${JSON.stringify(event)}`
            );

            if (queued > 0)
                console.log(
                    `EVENTS QUEUE: notification ${JSON.stringify(notification)}`
                );

            return queued;
        },

        getSubscription(id) {
            return get(id);
        },

        resolveSubscriptionId,

        ensureSubscription,

        subscriptionCount() {
            cleanupExpired();
            return subscriptions.size;
        }
    };
};

module.exports.parseDurationSeconds = parseDurationSeconds;
module.exports.MAX_SUBSCRIPTIONS = MAX_SUBSCRIPTIONS;
