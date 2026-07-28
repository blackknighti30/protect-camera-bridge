'use strict';

const EVENT_TYPES = require('./event-types');

const TOPICS = Object.freeze({
    [EVENT_TYPES.MOTION]: 'tns1:RuleEngine/CellMotionDetector/Motion',
    [EVENT_TYPES.PERSON]: 'tns1:RuleEngine/MyRuleDetector/PeopleDetect',
    [EVENT_TYPES.VEHICLE]: 'tns1:RuleEngine/MyRuleDetector/VehicleDetect',
    [EVENT_TYPES.PET]: 'tns1:RuleEngine/MyRuleDetector/PetDetect'
});

module.exports = function buildNotification(event, dependencies = {}) {
    if (!event || typeof event !== 'object')
        throw new TypeError('Event must be an object');

    const topic = TOPICS[event.type];
    if (!topic)
        throw new Error(`Unsupported event type: ${event.type}`);

    const now = dependencies.now || (() => new Date());
    const utcTime = event.utcTime
        ? new Date(event.utcTime).toISOString()
        : now().toISOString();

    return {
        Topic: {
            attributes: {
                Dialect: 'http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet'
            },
            $value: topic
        },
        Message: {
            Message: {
                attributes: {
                    UtcTime: utcTime,
                    PropertyOperation: 'Changed'
                },
                Source: {
                    SimpleItem: [
                        {
                            attributes: {
                                Name: 'VideoSourceConfigurationToken',
                                Value: String(event.sourceToken || 'video_source')
                            }
                        }
                    ]
                },
                Data: {
                    SimpleItem: [
                        {
                            attributes: {
                                Name: 'State',
                                Value: Boolean(event.state)
                            }
                        }
                    ]
                }
            }
        }
    };
};
