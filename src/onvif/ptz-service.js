'use strict';

module.exports = function createPtzService(server) {
    return {
                PTZ: {
                    GetServiceCapabilities: () => ({ Capabilities: { attributes: { EFlip: false, Reverse: false, GetCompatibleConfigurations: true, MoveStatus: true, StatusPosition: true } } }),
                    GetNodes: () => ({ PTZNode: [server.getPtzNode()] }),
                    GetNode: () => ({ PTZNode: server.getPtzNode() }),
                    GetConfigurations: () => ({ PTZConfiguration: [server.ptzConfiguration] }),
                    GetConfiguration: () => ({ PTZConfiguration: server.ptzConfiguration }),
                    GetCompatibleConfigurations: () => ({ PTZConfiguration: [server.ptzConfiguration] }),
                    GetConfigurationOptions: () => ({ PTZConfigurationOptions: server.getPtzConfigurationOptions() }),
                    GetStatus: (args, callback) => {
                        if (!server.ptz)
                            return callback(new Error('PTZ is disabled'));

                        server.ptz.integrateMovement();
                        const position = {
                            pan: server.ptz.lastPan,
                            tilt: server.ptz.lastTilt,
                            zoom: server.ptz.lastZoom
                        };

                        const response = {
                            PTZStatus: {
                                Position: {
                                    PanTilt: { attributes: {
                                        x: position.pan,
                                        y: position.tilt,
                                        space: 'http://www.onvif.org/ver10/tptz/PanTiltSpaces/PositionGenericSpace'
                                    } },
                                    Zoom: { attributes: {
                                        x: position.zoom,
                                        space: 'http://www.onvif.org/ver10/tptz/ZoomSpaces/PositionGenericSpace'
                                    } }
                                },
                                MoveStatus: {
                                    PanTilt: server.ptz.moving ? 'MOVING' : 'IDLE',
                                    Zoom: server.ptz.moving ? 'MOVING' : 'IDLE'
                                },
                                UtcTime: new Date().toISOString(),
                                Error: ''
                            }
                        };

                        server.ptz.captureMappedPreset(position)
                            .then(() => callback(null, response))
                            .catch(error => {
                                server.logger.error(`PTZ: native preset capture failed: ${error.message}`);
                                callback(null, response);
                            });
                    },
                    GetPresets: (args, callback) => {
                        if (!server.ptz)
                            return callback(new Error('PTZ is disabled'));

                        server.ptz.getPresets()
                            .then(presets => {
                                callback(null, {
                                    Preset: presets.map(preset => {
                                        const mapping = server.ptz.presetMap.find(
                                            entry => entry.id === preset.id
                                        );

                                        const result = {
                                            attributes: {
                                                token: preset.token
                                            },
                                            Name: preset.name
                                        };

                                        if (mapping) {
                                            result.PTZPosition = {
                                                PanTilt: {
                                                    attributes: {
                                                        x: mapping.pan,
                                                        y: mapping.tilt,
                                                        space: 'http://www.onvif.org/ver10/tptz/PanTiltSpaces/PositionGenericSpace'
                                                    }
                                                },
                                                Zoom: {
                                                    attributes: {
                                                        x: mapping.zoom,
                                                        space: 'http://www.onvif.org/ver10/tptz/ZoomSpaces/PositionGenericSpace'
                                                    }
                                                }
                                            };
                                        }

                                        return result;
                                    })
                                });
                            })
                            .catch(error => {
                                server.logger.error(
                                    `PTZ: GetPresets failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },

                    GotoPreset: (args, callback) => {
                        if (!server.ptz)
                            return callback(new Error('PTZ is disabled'));

                        const presetToken =
                            args && args.PresetToken !== undefined
                                ? args.PresetToken
                                : undefined;

                        const speedValue =
                            args &&
                            args.Speed &&
                            args.Speed.PanTilt
                                ? server.ptz.speedForVelocity({
                                    x: Number(
                                        (
                                            args.Speed.PanTilt.$ ||
                                            args.Speed.PanTilt.attributes ||
						                    args.Speed.PanTilt
						                ).x || 0
				                    ),
				                    y: Number(
				                    (
						                args.Speed.PanTilt.$ ||
						                args.Speed.PanTilt.attributes ||
						                args.Speed.PanTilt
					                ).y || 0
				                ),
				                z: 0
			                })
		                : undefined;
                        server.ptz.gotoPreset(presetToken, speedValue)
                            .then(() => callback(null, {}))
                            .catch(error => {
                                server.logger.error(
                                    `PTZ: GotoPreset failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },

                    AbsoluteMove: (args, callback) => {
                        if (!server.ptz)
                            return callback(new Error('PTZ is disabled'));

                        const position = args && args.Position ? args.Position : {};
                        const panTilt = position.PanTilt || {};
                        const zoom = position.Zoom || {};

                        const panTiltAttributes =
                            panTilt.$ ||
                            panTilt.attributes ||
                            panTilt;

                        const zoomAttributes =
                            zoom.$ ||
                            zoom.attributes ||
                            zoom;

                        const requestedPosition = {
                            pan: Number(panTiltAttributes.x || 0),
                            tilt: Number(panTiltAttributes.y || 0),
                            zoom: Number(zoomAttributes.x || 0)
                        };

                        server.logger.debug(
                            `PTZ: AbsoluteMove requested ` +
                            `pan=${requestedPosition.pan}, ` +
                            `tilt=${requestedPosition.tilt}, ` +
                            `zoom=${requestedPosition.zoom}`
                        );

                        server.ptz.absoluteMove(requestedPosition)
                            .then(() => callback(null, {}))
                            .catch(error => {
                                server.logger.error(
                                    `PTZ: AbsoluteMove failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },

                    ContinuousMove: (args, callback) => {
                        if (!server.ptz) return callback(new Error('PTZ is disabled'));
                        server.ptz.continuousMove(args).then(() => callback(null, {})).catch(error => { server.logger.error(`PTZ: ContinuousMove failed: ${error.message}`); callback(error); });
                    },
                    Stop: (args, callback) => {
                        if (!server.ptz) return callback(new Error('PTZ is disabled'));
                        server.ptz.stop().then(() => callback(null, {})).catch(error => { server.logger.error(`PTZ: Stop failed: ${error.message}`); callback(error); });
                    }
                }
            };
};
