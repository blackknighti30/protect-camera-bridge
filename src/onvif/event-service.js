'use strict';

function logEventCall(name, args) {
    try {
        console.log(
            `EVENTS SOAP: ${name} ${JSON.stringify(args || {})}`
        );
    } catch (error) {
        console.log(`EVENTS SOAP: ${name} [unserializable arguments]`);
    }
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

module.exports = function createEventService(server) {
    if (!server.events)
        throw new Error('Event manager is not configured');

    return {
        Event: {
            GetServiceCapabilities: () => ({
                Capabilities: {
                    attributes: {
                        WSSubscriptionPolicySupport: false,
                        WSPullPointSupport: true,
                        WSPausableSubscriptionManagerInterfaceSupport: false,
                        MaxNotificationProducers: 1,
                        MaxPullPoints: server.events.MAX_SUBSCRIPTIONS,
                        PersistentNotificationStorage: false
                    }
                }
            }),

            GetEventProperties: (args = {}) => {
                logEventCall('GetEventProperties', args);
                return ({
                TopicNamespaceLocation: [
                    'http://www.onvif.org/onvif/ver10/topics/topicns.xml'
                ],
                FixedTopicSet: true,
                TopicSet: {
                    RuleEngine: {
                        CellMotionDetector: {
                            Motion: {
                                _attributes: {
                                    'wstop:topic': 'true'
                                }
                            }
                        }
                    },},
                TopicExpressionDialect: [
                    'http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet'
                ],
                MessageContentFilterDialect: [
                    'http://www.onvif.org/tev/messageContentFilter/ItemFilter'
                ],
                MessageContentSchemaLocation: [
                    'http://www.onvif.org/onvif/ver10/schema/onvif.xsd'
                ]
                });
            },

            CreatePullPointSubscription: (args = {}) => {
                logEventCall('CreatePullPointSubscription', args);
                const subscription = server.events.subscribe({
                    initialTerminationTime: args.InitialTerminationTime
                });

                return {
                    SubscriptionReference: {
                        Address: subscription.address,
                        ReferenceParameters: {
                            SubscriptionId: subscription.id
                        }
                    },
                    CurrentTime: subscription.currentTime.toISOString(),
                    TerminationTime:
                        subscription.terminationTime.toISOString()
                };
            },

            PullMessages: (args = {}) => {
                logEventCall('PullMessages', args);
                const requestedId = getSubscriptionId(args);
                const resolvedId =
                    server.events.resolveSubscriptionId(requestedId) ||
                    server.events.ensureSubscription();

                if (!requestedId && resolvedId)
                    console.log(
                        `EVENTS SOAP: using current subscription ${resolvedId}`
                    );

                const result = server.events.pull(
                    resolvedId,
                    args.MessageLimit
                );
                const currentTime = new Date();

                if (!result) {
                    return {
                        CurrentTime: currentTime.toISOString(),
                        TerminationTime: currentTime.toISOString(),
                        NotificationMessage: []
                    };
                }

                return {
                    CurrentTime: result.currentTime.toISOString(),
                    TerminationTime: result.terminationTime.toISOString(),
                    NotificationMessage: result.messages
                };
            },

            Renew: (args = {}) => {
                logEventCall('Renew', args);
                const result = server.events.renew(
                    server.events.resolveSubscriptionId(
                        getSubscriptionId(args)
                    ) || server.events.ensureSubscription(),
                    args.TerminationTime
                );

                return {
                    CurrentTime: result.currentTime.toISOString(),
                    TerminationTime: result.terminationTime.toISOString()
                };
            },

            Unsubscribe: (args = {}) => {
                logEventCall('Unsubscribe', args);
                const requestedId = getSubscriptionId(args);

                if (requestedId)
                    server.events.unsubscribe(requestedId);
                else
                    console.log(
                        'EVENTS SOAP: ignored Unsubscribe without subscription id'
                    );

                return {};
            },

            SetSynchronizationPoint: (args = {}) => {
                logEventCall('SetSynchronizationPoint', args);
                return {};
            }
        }
    };
};
