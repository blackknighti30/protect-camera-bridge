const soap = require('soap');
const http = require('http');
const url = require('url');
const fs = require('fs');
const logger = require('simple-node-logger');

const { getIp4FromMac } = require('./net-tools')
const CameraFactory = require('./camera/camera-factory')
const createPtzService = require('./onvif/ptz-service')
const createMediaService = require('./onvif/media-service')
const createDeviceService = require('./onvif/device-service')
const startDiscovery = require('./onvif/discovery-service')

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
            DeviceService: createDeviceService(this),
            
            PTZService: createPtzService(this),

            MediaService: createMediaService(this)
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
        return startDiscovery(this);
    }

    getHostname() {
        return this.config.hostname;
    }
};
