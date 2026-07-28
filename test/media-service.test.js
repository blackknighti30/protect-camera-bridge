'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createMediaService = require('../src/onvif/media-service');

function createServer(snapshot = null) {
    return {
        config: {
            hostname: '192.168.1.97',
            ports: {
                server: 8081,
                snapshot: 80,
                rtsp: 8554
            },
            highQuality: {
                snapshot,
                rtsp: '/wide'
            }
        },
        profiles: [{ attributes: { token: 'profile_0' } }],
        videoSource: { attributes: { token: 'video_source_0' } }
    };
}

test('GetProfiles and GetVideoSources expose server state', () => {
    const server = createServer();
    const service = createMediaService(server).Media;

    assert.strictEqual(service.GetProfiles({}).Profiles, server.profiles);
    assert.deepEqual(service.GetVideoSources({}).VideoSources, [server.videoSource]);
});

test('GetSnapshotUri uses the local fallback endpoint', () => {
    const service = createMediaService(createServer()).Media;
    const response = service.GetSnapshotUri({});

    assert.equal(response.MediaUri.Uri, 'http://192.168.1.97:8081/snapshot.png');
    assert.equal(response.MediaUri.Timeout, 'PT30S');
});

test('GetSnapshotUri uses the configured camera snapshot endpoint', () => {
    const service = createMediaService(createServer('/cgi-bin/api.cgi?cmd=Snap')).Media;
    const response = service.GetSnapshotUri({});

    assert.equal(
        response.MediaUri.Uri,
        'http://192.168.1.97:80/cgi-bin/api.cgi?cmd=Snap'
    );
});

test('GetStreamUri returns the proxied RTSP endpoint', () => {
    const service = createMediaService(createServer()).Media;
    const response = service.GetStreamUri({});

    assert.equal(response.MediaUri.Uri, 'rtsp://192.168.1.97:8554/wide');
});
