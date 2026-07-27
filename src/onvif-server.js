const soap = require('soap');
const http = require('http');
const dgram = require('dgram');
const xml2js = require('xml2js');
const uuid = require('node-uuid');
const url = require('url');
const fs = require('fs');
const logger = require('simple-node-logger');

const { getIp4FromMac } = require('./net-tools')
const CameraFactory = require('./camera/camera-factory')

process.on('uncaughtException', err => {
    console.error('UNCAUGHT EXCEPTION:');
    console.error(err && err.stack ? err.stack : err);
});

process.on('unhandledRejection', err => {
    console.error('UNHANDLED REJECTION:');
    console.error(err && err.stack ? err.stack : err);
});

Date.prototype.stdTimezoneOffset = function () {
    let jan = new Date(this.getFullYear(), 0, 1);
    let jul = new Date(this.getFullYear(), 6, 1);
    return Math.max(jan.getTimezoneOffset(), jul.getTimezoneOffset());
}

Date.prototype.isDstObserved = function () {
    return this.getTimezoneOffset() < this.stdTimezoneOffset();
}

module.exports = class OnvifServer {
    constructor(logger, config) {
        this.config = config;
        this.logger = logger;

        this.config.hostname = getIp4FromMac(logger, this.config.mac);
        if (!this.config.hostname)
            return -1;

        this.videoSource = {
            attributes: {
                token: 'video_src_token'
            },
            Framerate: this.config.highQuality.framerate,
            Resolution: { Width: this.config.highQuality.width, Height: this.config.highQuality.height }
        };

        this.profiles = [
            {
                Name: 'MainStream',
                attributes: {
                    token: 'main_stream'
                },
                VideoSourceConfiguration: {
                    Name: 'VideoSource',
                    UseCount: 2,
                    attributes: {
                        token: 'video_src_config_token'
                    },
                    SourceToken: 'video_src_token',
                    Bounds: { attributes: { x: 0, y: 0, width: this.config.highQuality.width, height: this.config.highQuality.height } }
                },
                VideoEncoderConfiguration: {
                    attributes: {
                        token: 'encoder_hq_config_token'
                    },
                    Name: 'CardinalHqCameraConfiguration',
                    UseCount: 1,
                    Encoding: 'H264',
                    Resolution: {
                        Width: this.config.highQuality.width,
                        Height: this.config.highQuality.height
                    },
                    Quality: this.config.highQuality.quality,
                    RateControl: {
                        FrameRateLimit: this.config.highQuality.framerate,
                        EncodingInterval: 1,
                        BitrateLimit: this.config.highQuality.bitrate
                    },
                    H264: {
                        GovLength: this.config.highQuality.framerate,
                        H264Profile: 'Main'
                    },
                    SessionTimeout: 'PT1000S'
                }
            }
        ];


        this.camera = null;
        if (this.config.ptz && this.config.ptz.enabled === true) {
            this.camera = CameraFactory.create(this.logger, this.config.ptz);
            this.ptz = this.camera.getPtzController();
            this.ptzConfiguration = {
                attributes: { token: 'ptz_config_token' },
                Name: 'TrackMixPTZ', UseCount: this.profiles.length,
                NodeToken: 'ptz_node_token',
                DefaultContinuousPanTiltVelocitySpace: 'http://www.onvif.org/ver10/tptz/PanTiltSpaces/VelocityGenericSpace',
                DefaultContinuousZoomVelocitySpace: 'http://www.onvif.org/ver10/tptz/ZoomSpaces/VelocityGenericSpace',
                DefaultPTZTimeout: 'PT5S'
            };
            for (const profile of this.profiles) profile.PTZConfiguration = this.ptzConfiguration;
        }

        this.onvif = {
            DeviceService: {
                Device: {
                    GetSystemDateAndTime: (args) => {
                        let now = new Date();

                        let offset = now.getTimezoneOffset();
                        let abs_offset = Math.abs(offset);
                        let hrs_offset = Math.floor(abs_offset / 60);
                        let mins_offset = (abs_offset % 60);
                        let tz = 'UTC' + (offset < 0 ? '-' : '+') + hrs_offset + (mins_offset === 0 ? '' : ':' + mins_offset);

                        return {
                            SystemDateAndTime: {
                                DateTimeType: 'NTP',
                                DaylightSavings: now.isDstObserved(),
                                TimeZone: {
                                    TZ: tz
                                },
                                UTCDateTime: {
                                    Time: { Hour: now.getUTCHours(), Minute: now.getUTCMinutes(), Second: now.getUTCSeconds() },
                                    Date: { Year: now.getUTCFullYear(), Month: now.getUTCMonth() + 1, Day: now.getUTCDate() }
                                },
                                LocalDateTime: {
                                    Time: { Hour: now.getHours(), Minute: now.getMinutes(), Second: now.getSeconds() },
                                    Date: { Year: now.getFullYear(), Month: now.getMonth() + 1, Day: now.getDate() }
                                },
                                Extension: {}
                            }
                        };
                    },

                    GetCapabilities: (args) => {
                        let response = {
                            Capabilities: {}
                        };

                        if (args.Category === undefined || args.Category == 'All' || args.Category == 'Device') {
                            response.Capabilities['Device'] = {
                                XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/device_service`,
                                Network: {
                                    IPFilter: false,
                                    ZeroConfiguration: false,
                                    IPVersion6: false,
                                    DynDNS: false,
                                    Extension: {
                                        Dot11Configuration: false,
                                        Extension: {}
                                    }
                                },
                                System: {
                                    DiscoveryResolve: false,
                                    DiscoveryBye: false,
                                    RemoteDiscovery: false,
                                    SystemBackup: false,
                                    SystemLogging: false,
                                    FirmwareUpgrade: false,
                                    SupportedVersions: {
                                        Major: 2,
                                        Minor: 5
                                    },
                                    Extension: {
                                        HttpFirmwareUpgrade: false,
                                        HttpSystemBackup: false,
                                        HttpSystemLogging: false,
                                        HttpSupportInformation: false,
                                        Extension: {}
                                    }
                                },
                                IO: {
                                    InputConnectors: 0,
                                    RelayOutputs: 1,
                                    Extension: {
                                        Auxiliary: false,
                                        AuxiliaryCommands: '',
                                        Extension: {}
                                    }
                                },
                                Security: {
                                    'TLS1.1': false,
                                    'TLS1.2': false,
                                    OnboardKeyGeneration: false,
                                    AccessPolicyConfig: false,
                                    'X.509Token': false,
                                    SAMLToken: false,
                                    KerberosToken: false,
                                    RELToken: false,
                                    Extension: {
                                        'TLS1.0': false,
                                        Extension: {
                                            Dot1X: false,
                                            RemoteUserHandling: false
                                        }
                                    }
                                },
                                Extension: {}
                            };
                        }
                        if (this.ptz && (args.Category === undefined || args.Category == 'All' || args.Category == 'PTZ')) {
                            response.Capabilities['PTZ'] = {
                                XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/ptz_service`
                            };
                        }
                        if (args.Category === undefined || args.Category == 'All' || args.Category == 'Media') {
                            response.Capabilities['Media'] = {
                                XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/media_service`,
                                StreamingCapabilities: {
                                    RTPMulticast: false,
                                    RTP_TCP: true,
                                    RTP_RTSP_TCP: true,
                                    Extension: {}
                                },
                                Extension: {
                                    ProfileCapabilities: {
                                        MaximumNumberOfProfiles: this.profiles.length
                                    }
                                }
                            }
                        }

                        return response;
                    },

                    GetServices: (args) => {
                        return {
                            Service: [
                                {
                                    Namespace: 'http://www.onvif.org/ver10/device/wsdl',
                                    XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/device_service`,
                                    Version: {
                                        Major: 2,
                                        Minor: 5,
                                    }
                                },
                                {
                                    Namespace: 'http://www.onvif.org/ver10/media/wsdl',
                                    XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/media_service`,
                                    Version: { Major: 2, Minor: 5 }
                                },
                                ...(this.ptz ? [{
                                    Namespace: 'http://www.onvif.org/ver20/ptz/wsdl',
                                    XAddr: `http://${this.config.hostname}:${this.config.ports.server}/onvif/ptz_service`,
                                    Version: { Major: 2, Minor: 0 }
                                }] : [])
                            ]
                        };
                    },

GetDeviceInformation: (args) => {
    return {
        Manufacturer: 'rtsp-2-onvif',
        Model: this.config.name,
        FirmwareVersion: '1.0.0',
        SerialNumber: `${this.config.name}-0000`,
        HardwareId: `${this.config.name}-1001`
    };
},

GetNetworkInterfaces: (args) => {
    return {
        NetworkInterfaces: {
            attributes: {
                token: 'eth0'
            },
            Enabled: true,
            Info: {
                Name: this.config.dev || 'eth0',
                HwAddress: this.config.mac,
                MTU: 1500
            },
            IPv4: {
                Enabled: true,
                Config: {
                    Manual: {
                        Address: this.config.hostname,
                        PrefixLength: 24
                    },
                    DHCP: false
                }
            }
        }
    };
},

                }
            },
            
            PTZService: {
                PTZ: {
                    GetServiceCapabilities: () => ({ Capabilities: { attributes: { EFlip: false, Reverse: false, GetCompatibleConfigurations: true, MoveStatus: true, StatusPosition: true } } }),
                    GetNodes: () => ({ PTZNode: [this.getPtzNode()] }),
                    GetNode: () => ({ PTZNode: this.getPtzNode() }),
                    GetConfigurations: () => ({ PTZConfiguration: [this.ptzConfiguration] }),
                    GetConfiguration: () => ({ PTZConfiguration: this.ptzConfiguration }),
                    GetCompatibleConfigurations: () => ({ PTZConfiguration: [this.ptzConfiguration] }),
                    GetConfigurationOptions: () => ({ PTZConfigurationOptions: this.getPtzConfigurationOptions() }),
                    GetStatus: (args, callback) => {
                        if (!this.ptz)
                            return callback(new Error('PTZ is disabled'));

                        this.ptz.integrateMovement();
                        const position = {
                            pan: this.ptz.lastPan,
                            tilt: this.ptz.lastTilt,
                            zoom: this.ptz.lastZoom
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
                                    PanTilt: this.ptz.moving ? 'MOVING' : 'IDLE',
                                    Zoom: this.ptz.moving ? 'MOVING' : 'IDLE'
                                },
                                UtcTime: new Date().toISOString(),
                                Error: ''
                            }
                        };

                        this.ptz.captureMappedPreset(position)
                            .then(() => callback(null, response))
                            .catch(error => {
                                this.logger.error(`PTZ: native preset capture failed: ${error.message}`);
                                callback(null, response);
                            });
                    },
                    GetPresets: (args, callback) => {
                        if (!this.ptz)
                            return callback(new Error('PTZ is disabled'));

                        this.ptz.getPresets()
                            .then(presets => {
                                callback(null, {
                                    Preset: presets.map(preset => {
                                        const mapping = this.ptz.presetMap.find(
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
                                this.logger.error(
                                    `PTZ: GetPresets failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },

                    GotoPreset: (args, callback) => {
                        if (!this.ptz)
                            return callback(new Error('PTZ is disabled'));

                        const presetToken =
                            args && args.PresetToken !== undefined
                                ? args.PresetToken
                                : undefined;

                        const speedValue =
                            args &&
                            args.Speed &&
                            args.Speed.PanTilt
                                ? this.ptz.speedForVelocity({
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
                        this.ptz.gotoPreset(presetToken, speedValue)
                            .then(() => callback(null, {}))
                            .catch(error => {
                                this.logger.error(
                                    `PTZ: GotoPreset failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },
                    
                    AbsoluteMove: (args, callback) => {
                        if (!this.ptz)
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

                        this.logger.debug(
                            `PTZ: AbsoluteMove requested ` +
                            `pan=${requestedPosition.pan}, ` +
                            `tilt=${requestedPosition.tilt}, ` +
                            `zoom=${requestedPosition.zoom}`
                        );

                        this.ptz.absoluteMove(requestedPosition)
                            .then(() => callback(null, {}))
                            .catch(error => {
                                this.logger.error(
                                    `PTZ: AbsoluteMove failed: ${error.message}`
                                );
                                callback(error);
                            });
                    },
                    
                    ContinuousMove: (args, callback) => {
                        if (!this.ptz) return callback(new Error('PTZ is disabled'));
                        this.ptz.continuousMove(args).then(() => callback(null, {})).catch(error => { this.logger.error(`PTZ: ContinuousMove failed: ${error.message}`); callback(error); });
                    },
                    Stop: (args, callback) => {
                        if (!this.ptz) return callback(new Error('PTZ is disabled'));
                        this.ptz.stop().then(() => callback(null, {})).catch(error => { this.logger.error(`PTZ: Stop failed: ${error.message}`); callback(error); });
                    }
                }
            },

            MediaService: {
                Media: {
                    GetProfiles: (args) => {
                        return {
                            Profiles: this.profiles
                        };
                    },

                    GetVideoSources: (args) => {
                        return {
                            VideoSources: [
                                this.videoSource
                            ]
                        };
                    },

                    GetSnapshotUri: (args) => {
                        let uri = `http://${this.config.hostname}:${this.config.ports.server}/snapshot.png`;

                        if (this.config.highQuality.snapshot)
                            uri = `http://${this.config.hostname}:${this.config.ports.snapshot}${this.config.highQuality.snapshot}`;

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
                                Uri: `rtsp://${this.config.hostname}:${this.config.ports.rtsp}${this.config.highQuality.rtsp}`,
                                InvalidAfterConnect: false,
                                InvalidAfterReboot: false,
                                Timeout: 'PT30S'
                            }
                        };
                    }
                }
            }
        };
    }

    getPtzNode() {
        return {
            attributes: { token: 'ptz_node_token', FixedHomePosition: false },
            Name: 'TrackMix PTZ Node',
            SupportedPTZSpaces: {
                ContinuousPanTiltVelocitySpace: [{ URI: 'http://www.onvif.org/ver10/tptz/PanTiltSpaces/VelocityGenericSpace', XRange: { Min: -1, Max: 1 }, YRange: { Min: -1, Max: 1 } }],
                ContinuousZoomVelocitySpace: [{ URI: 'http://www.onvif.org/ver10/tptz/ZoomSpaces/VelocityGenericSpace', XRange: { Min: -1, Max: 1 } }]
            },
            MaximumNumberOfPresets: 0,
            HomeSupported: false
        };
    }

    getPtzConfigurationOptions() {
        return { Spaces: this.getPtzNode().SupportedPTZSpaces, PTZTimeout: { Min: 'PT0S', Max: 'PT60S' } };
    }

    listen(request, response) {
        let action = url.parse(request.url, true).pathname;
        if (action == '/snapshot.png') {
            let image = fs.readFileSync('./resources/snapshot.png');
            response.writeHead(200, { 'Content-Type': 'image/png' });
            response.end(image, 'binary');
        } else {
            response.writeHead(404, { 'Content-Type': 'text/plain' });
            response.write('404 Not Found\n');
            response.end();
        }
    }

    startHttpServer() {
        this.logger.info(`SERVER: ${this.config.name} - HTTP listening on ${this.config.hostname}:${this.config.ports.server}`);

        this.server = http.createServer(this.listen);
        this.server.listen(this.config.ports.server, this.config.hostname);

        this.deviceService = soap.listen(this.server, {
            path: '/onvif/device_service',
            services: this.onvif,
            xml: fs.readFileSync('./wsdl/device_service.wsdl', 'utf8'),
            forceSoap12Headers: true
        });
       

        this.mediaService = soap.listen(this.server, {
            path: '/onvif/media_service', services: this.onvif,
            xml: fs.readFileSync('./wsdl/media_service.wsdl', 'utf8'), forceSoap12Headers: true
        });
        if (this.ptz) {
            this.ptzService = soap.listen(this.server, {
                path: '/onvif/ptz_service', services: this.onvif,
                xml: fs.readFileSync('./wsdl/ptz_service.wsdl', 'utf8'), forceSoap12Headers: true
            });
        }
        
    }

    enableDebugOutput() {
        this.deviceService.log = function(type, data, req){
            console.debug(`SERVER: ${data}`);
            //there is no logger in this context
        };
        this.mediaService.log = function(type, data, req){
            console.debug(`SERVER: ${data}`);
            //there is no logger in this context
        };
        if (this.ptzService) this.ptzService.log = function(type, data, req){ console.debug(`SERVER: ${data}`); };
        // this.deviceService.on('request', (request, methodName) => {
        //     this.logger.debug(`SERVER: ${this.config.name} - DeviceService: ${methodName}`);
        // });

        // this.mediaService.on('request', (request, methodName) => {
        //     this.logger.debug(`SERVER: ${this.config.name} -  MediaService: ${methodName}`);
        // });
    }

    startDiscovery() {
        this.discoveryMessageNo = 0;
        this.discoverySocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

        this.discoverySocket.on('message', (message, remote) => {

            this.logger.debug(`SERVER: ${this.config.name} - Discovery request from ${remote.address}:${remote.port}`);

            xml2js.parseString(message.toString(), {
                tagNameProcessors: [xml2js.processors.stripPrefix]
            }, (err, result) => {
                if (
                    err ||
                    !result ||
                    !result.Envelope ||
                    !result.Envelope.Header ||
                    !result.Envelope.Header[0] ||
                    !result.Envelope.Header[0].MessageID
                ) {
                    this.logger.debug(
                        `SERVER: ${this.config.name} - Ignoring invalid discovery packet from ${remote.address}:${remote.port}`
                    );
                    return;
                }

                let probeUuid = result.Envelope.Header[0].MessageID[0];
                let probeType = '';
                try {
                    probeType = result['Envelope']['Body'][0]['Probe'][0]['Types'][0];
                } catch (err) {
                    probeType = '';
                }

                if (typeof probeType === 'object')
                    probeType = probeType._;

                if (probeType === '' || probeType.indexOf('NetworkVideoTransmitter') > -1) {
                    let response =
                        `<?xml version="1.0" encoding="UTF-8"?>
                        <SOAP-ENV:Envelope xmlns:SOAP-ENV="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">
                            <SOAP-ENV:Header>
                                <wsa:MessageID>uuid:${uuid.v1()}</wsa:MessageID>
                                <wsa:RelatesTo>${probeUuid}</wsa:RelatesTo>
                                <wsa:To SOAP-ENV:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</wsa:To>
                                <wsa:Action SOAP-ENV:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches</wsa:Action>
                                <d:AppSequence SOAP-ENV:mustUnderstand="true" MessageNumber="${this.discoveryMessageNo}" InstanceId="1234567890"/>
                            </SOAP-ENV:Header>
                            <SOAP-ENV:Body>
                                <d:ProbeMatches>
                                    <d:ProbeMatch>
                                        <wsa:EndpointReference>
                                            <wsa:Address>urn:uuid:${this.config.uuid}</wsa:Address>
                                        </wsa:EndpointReference>
                                        <d:Types>dn:NetworkVideoTransmitter</d:Types>
                                        <d:Scopes>
                                            onvif://www.onvif.org/type/video_encoder
                                            onvif://www.onvif.org/type/ptz
                                            onvif://www.onvif.org/hardware/onvif
                                            onvif://www.onvif.org/name/${this.config.name}
                                            onvif://www.onvif.org/location/
                                        </d:Scopes>
                                        <d:XAddrs>http://${this.config.hostname}:${this.config.ports.server}/onvif/device_service</d:XAddrs>
                                        <d:MetadataVersion>1</d:MetadataVersion>
                                    </d:ProbeMatch>
                                </d:ProbeMatches>
                            </SOAP-ENV:Body>
                        </SOAP-ENV:Envelope>`;

                    this.discoveryMessageNo++;
                    let responseBuffer = Buffer.from(response);
                    return dgram.createSocket('udp4').send(responseBuffer, 0, responseBuffer.length, remote.port, remote.address);
                }
            });
        });

        this.discoverySocket.bind(3702, () => {
            return this.discoverySocket.addMembership('239.255.255.250', this.config.hostname);
        });
    }

    getHostname() {
        return this.config.hostname;
    }
};
