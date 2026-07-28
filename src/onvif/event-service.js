'use strict';

const crypto = require('node:crypto');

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

function getSubscriptionId(args) {
    if (!args || typeof args !== 'object')
        return null;

    const direct = args.SubscriptionId || args.subscriptionId;
    if (direct)
        return String(direct);

    const reference =
        args.SubscriptionReference ||
        args.ReferenceParameters ||
        args.Header ||
        args.headers;

    if (!reference || typeof reference !== 'object')
        return null;

    const nested =
        reference.SubscriptionId ||
        (reference.ReferenceParameters &&
            reference.ReferenceParameters.SubscriptionId);

    return nested ? String(nested) : null;
}

module.exports = function createEventService(server, dependencies = {}) {
    const now = dependencies.now || (() => new Date());
    const createId = dependencies.createId || (() => crypto.randomUUID());

    if (!server.eventSubscriptions)
        server.eventSubscriptions = new Map();

    function endpoint() {
        return `http://${server.config.hostname}:${server.config.ports.server}/onvif/events_service`;
    }

    function expiration(seconds) {
        return new Date(now().getTime() + seconds * 1000);
    }

    function createSubscription(args = {}) {
        if (server.eventSubscriptions.size >= MAX_SUBSCRIPTIONS)
            throw new Error('Maximum number of pull-point subscriptions reached');

        const seconds = parseDurationSeconds(args.InitialTerminationTime);
        const id = createId();
        const terminationTime = expiration(seconds);

        server.eventSubscriptions.set(id, {
            id,
            terminationTime,
            messages: []
        });

        return {
            SubscriptionReference: {
                Address: endpoint(),
                ReferenceParameters: {
                    SubscriptionId: id
                }
            },
            CurrentTime: now().toISOString(),
            TerminationTime: terminationTime.toISOString()
        };
    }

    function getSubscription(args = {}) {
        const id = getSubscriptionId(args);

        if (id && server.eventSubscriptions.has(id))
            return server.eventSubscriptions.get(id);

        if (server.eventSubscriptions.size === 1)
            return server.eventSubscriptions.values().next().value;

        return null;
    }

    return {
        Event: {
            GetServiceCapabilities: () => ({
                Capabilities: {
                    attributes: {
                        WSSubscriptionPolicySupport: false,
                        WSPullPointSupport: true,
                        WSPausableSubscriptionManagerInterfaceSupport: false,
                        MaxNotificationProducers: 1,
                        MaxPullPoints: MAX_SUBSCRIPTIONS,
                        PersistentNotificationStorage: false
                    }
                }
            }),

            GetEventProperties: () => ({
                TopicNamespaceLocation: [
                    'http://www.onvif.org/onvif/ver10/topics/topicns.xml'
                ],
                FixedTopicSet: true,
                TopicSet: {},
                TopicExpressionDialect: [
                    'http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet'
                ],
                MessageContentFilterDialect: [
                    'http://www.onvif.org/tev/messageContentFilter/ItemFilter'
                ],
                MessageContentSchemaLocation: [
                    'http://www.onvif.org/onvif/ver10/schema/onvif.xsd'
                ]
            }),

            CreatePullPointSubscription: (args) => createSubscription(args),

            PullMessages: (args) => {
                const subscription = getSubscription(args);
                const currentTime = now();

                if (!subscription) {
                    return {
                        CurrentTime: currentTime.toISOString(),
                        TerminationTime: currentTime.toISOString(),
                        NotificationMessage: []
                    };
                }

                const messages = subscription.messages.splice(
                    0,
                    Math.max(0, Number(args && args.MessageLimit) || 0)
                );

                return {
                    CurrentTime: currentTime.toISOString(),
                    TerminationTime: subscription.terminationTime.toISOString(),
                    NotificationMessage: messages
                };
            },

            Renew: (args) => {
                const subscription = getSubscription(args);
                if (!subscription)
                    throw new Error('Unknown pull-point subscription');

                const seconds = parseDurationSeconds(args && args.TerminationTime);
                subscription.terminationTime = expiration(seconds);

                return {
                    CurrentTime: now().toISOString(),
                    TerminationTime: subscription.terminationTime.toISOString()
                };
            },

            Unsubscribe: (args) => {
                const subscription = getSubscription(args);
                if (subscription)
                    server.eventSubscriptions.delete(subscription.id);

                return {};
            },

            SetSynchronizationPoint: () => ({})
        }
    };
};
