'use strict';

module.exports = function createMediaService(server) {
    return {
        Media: {
            GetProfiles: (args) => {
                return {
                    Profiles: server.profiles
                };
            },

            GetVideoSources: (args) => {
                return {
                    VideoSources: [
                        server.videoSource
                    ]
                };
            },

            GetSnapshotUri: (args) => {
                let uri = `http://${server.config.hostname}:${server.config.ports.server}/snapshot.png`;

                if (server.config.highQuality.snapshot)
                    uri = `http://${server.config.hostname}:${server.config.ports.snapshot}${server.config.highQuality.snapshot}`;

                return {
                    MediaUri: {
                        Uri: uri,
                        InvalidAfterConnect: false,
                        InvalidAfterReboot: false,
                        Timeout: 'PT30S'
                    }
                };
            },

            GetStreamUri: (args) => {
                return {
                    MediaUri: {
                        Uri: `rtsp://${server.config.hostname}:${server.config.ports.rtsp}${server.config.highQuality.rtsp}`,
                        InvalidAfterConnect: false,
                        InvalidAfterReboot: false,
                        Timeout: 'PT30S'
                    }
                };
            }
        }
    };
};
