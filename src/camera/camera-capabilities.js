'use strict';

const DEFAULT_CAPABILITIES = Object.freeze({
    pan: true,
    tilt: true,
    zoom: true,
    presets: true,
    motion: true,
    analytics: Object.freeze({
        person: true,
        vehicle: true,
        pet: true
    })
});

function booleanValue(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}

function resolveCameraCapabilities(config = {}) {
    const supplied = config.capabilities || {};
    const analytics = supplied.analytics || {};

    return {
        pan: booleanValue(supplied.pan, DEFAULT_CAPABILITIES.pan),
        tilt: booleanValue(supplied.tilt, DEFAULT_CAPABILITIES.tilt),
        zoom: booleanValue(supplied.zoom, DEFAULT_CAPABILITIES.zoom),
        presets: booleanValue(supplied.presets, DEFAULT_CAPABILITIES.presets),
        motion: booleanValue(supplied.motion, DEFAULT_CAPABILITIES.motion),
        analytics: {
            person: booleanValue(
                analytics.person,
                DEFAULT_CAPABILITIES.analytics.person
            ),
            vehicle: booleanValue(
                analytics.vehicle,
                DEFAULT_CAPABILITIES.analytics.vehicle
            ),
            pet: booleanValue(
                analytics.pet,
                DEFAULT_CAPABILITIES.analytics.pet
            )
        }
    };
}

function hasPtzCapability(capabilities) {
    return Boolean(
        capabilities &&
        (capabilities.pan || capabilities.tilt || capabilities.zoom)
    );
}

module.exports = {
    DEFAULT_CAPABILITIES,
    resolveCameraCapabilities,
    hasPtzCapability
};
