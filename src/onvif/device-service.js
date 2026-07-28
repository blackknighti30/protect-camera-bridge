module.exports = function createDeviceService(server) {
    return {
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
                        XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/device_service`,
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
                if (server.ptz && (args.Category === undefined || args.Category == 'All' || args.Category == 'PTZ')) {
                    response.Capabilities['PTZ'] = {
                        XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/ptz_service`
                    };
                }
                if (args.Category === undefined || args.Category == 'All' || args.Category == 'Media') {
                    response.Capabilities['Media'] = {
                        XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/media_service`,
                        StreamingCapabilities: {
                            RTPMulticast: false,
                            RTP_TCP: true,
                            RTP_RTSP_TCP: true,
                            Extension: {}
                        },
                        Extension: {
                            ProfileCapabilities: {
                                MaximumNumberOfProfiles: server.profiles.length
                            }
                        }
                    }
                }


                if (
                    args.Category === undefined ||
                    args.Category == 'All' ||
                    args.Category == 'Events'
                ) {
                    response.Capabilities.Event = {
                        XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/events_service`,
                        WSSubscriptionPolicySupport: false,
                        WSPullPointSupport: true,
                        WSPausableSubscriptionManagerInterfaceSupport: false
                    };
                }

                return response;
            },

            GetServices: (args) => {
                return {
                    Service: [
                        {
                            Namespace: 'http://www.onvif.org/ver10/device/wsdl',
                            XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/device_service`,
                            Version: {
                                Major: 2,
                                Minor: 5,
                            }
                        },
                        {
                            Namespace: 'http://www.onvif.org/ver10/media/wsdl',
                            XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/media_service`,
                            Version: { Major: 2, Minor: 5 }
                        },
                        {
                            Namespace: 'http://www.onvif.org/ver10/events/wsdl',
                            XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/events_service`,
                            Version: { Major: 2, Minor: 6 }
                        },
                        ...(server.ptz ? [{
                            Namespace: 'http://www.onvif.org/ver20/ptz/wsdl',
                            XAddr: `http://${server.config.hostname}:${server.config.ports.server}/onvif/ptz_service`,
                            Version: { Major: 2, Minor: 0 }
                        }] : [])
                    ]
                };
            },

    GetDeviceInformation: (args) => {
        return {
            Manufacturer: 'rtsp-2-onvif',
            Model: server.config.name,
            FirmwareVersion: '1.0.0',
            SerialNumber: `${server.config.name}-0000`,
            HardwareId: `${server.config.name}-1001`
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
        Name: server.config.dev || 'eth0',
        HwAddress: server.config.mac,
        MTU: 1500
    },
    IPv4: {
        Enabled: true,
        Config: {
            Manual: {
                Address: server.config.hostname,
                PrefixLength: 24
            },
            DHCP: false
        }
    }
            }
        };
    },

        }
    };
};
