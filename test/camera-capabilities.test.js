'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    resolveCameraCapabilities,
    hasPtzCapability
} = require('../src/camera/camera-capabilities');

test('legacy configurations retain existing Reolink capabilities', () => {
    const capabilities = resolveCameraCapabilities({});

    assert.equal(capabilities.pan, true);
    assert.equal(capabilities.tilt, true);
    assert.equal(capabilities.zoom, true);
    assert.equal(capabilities.presets, true);
    assert.equal(hasPtzCapability(capabilities), true);
});

test('RLC-833A can advertise zoom without pan or tilt', () => {
    const capabilities = resolveCameraCapabilities({
        capabilities: {
            pan: false,
            tilt: false,
            zoom: true,
            presets: false
        }
    });

    assert.equal(capabilities.pan, false);
    assert.equal(capabilities.tilt, false);
    assert.equal(capabilities.zoom, true);
    assert.equal(capabilities.presets, false);
    assert.equal(hasPtzCapability(capabilities), true);
});

test('analytics capabilities can be disabled individually', () => {
    const capabilities = resolveCameraCapabilities({
        capabilities: {
            analytics: {
                pet: false
            }
        }
    });

    assert.equal(capabilities.analytics.person, true);
    assert.equal(capabilities.analytics.vehicle, true);
    assert.equal(capabilities.analytics.pet, false);
});
