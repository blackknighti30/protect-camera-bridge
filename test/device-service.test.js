'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createDeviceService = require('../src/onvif/device-service');

function createServer(overrides = {}) {
    return {
        config: {
            name: 'TrackMixWide',
            hostname: '192.168.1.97',
            mac: '1A:11:B0:00:00:01',
            dev: 'ens33',
            ports: { server: 8081 }
        },
        profiles: [{}, {}],
        ptz: null,
        ...overrides
    };
}

test('GetCapabilities advertises device and media endpoints', () => {
    const service = createDeviceService(createServer()).Device;
    const response = service.GetCapabilities({ Category: 'All' });

    assert.equal(
        response.Capabilities.Device.XAddr,
        'http://192.168.1.97:8081/onvif/device_service'
    );
    assert.equal(
        response.Capabilities.Media.XAddr,
        'http://192.168.1.97:8081/onvif/media_service'
    );
    assert.equal(
        response.Capabilities.Media.Extension.ProfileCapabilities.MaximumNumberOfProfiles,
        2
    );
    assert.equal(
        response.Capabilities.Event.XAddr,
        'http://192.168.1.97:8081/onvif/events_service'
    );
    assert.equal(response.Capabilities.Event.WSPullPointSupport, true);
    assert.equal(response.Capabilities.PTZ, undefined);
});

test('GetCapabilities advertises PTZ only when PTZ is enabled', () => {
    const service = createDeviceService(createServer({ ptz: {} })).Device;
    const response = service.GetCapabilities({ Category: 'PTZ' });

    assert.deepEqual(response.Capabilities, {
        PTZ: {
            XAddr: 'http://192.168.1.97:8081/onvif/ptz_service'
        }
    });
});

test('GetServices includes the PTZ service conditionally', () => {
    const withoutPtz = createDeviceService(createServer()).Device.GetServices({});
    const withPtz = createDeviceService(createServer({ ptz: {} })).Device.GetServices({});

    assert.equal(withoutPtz.Service.length, 3);
    assert.equal(withPtz.Service.length, 4);
    assert.equal(
        withoutPtz.Service[2].Namespace,
        'http://www.onvif.org/ver10/events/wsdl'
    );
    assert.equal(withPtz.Service[3].Namespace, 'http://www.onvif.org/ver20/ptz/wsdl');
});

test('GetNetworkInterfaces returns configured network identity', () => {
    const service = createDeviceService(createServer()).Device;
    const response = service.GetNetworkInterfaces({});

    assert.equal(response.NetworkInterfaces.attributes.token, 'eth0');
    assert.equal(response.NetworkInterfaces.Info.Name, 'ens33');
    assert.equal(response.NetworkInterfaces.Info.HwAddress, '1A:11:B0:00:00:01');
    assert.equal(response.NetworkInterfaces.IPv4.Config.Manual.Address, '192.168.1.97');
});
