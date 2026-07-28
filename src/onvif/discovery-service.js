'use strict';

const udpSocket = require('../net/udp-socket');

function defaultParseDiscoveryMessage(message, callback) {
    const xml2js = require('xml2js');

    xml2js.parseString(message.toString(), {
        tagNameProcessors: [xml2js.processors.stripPrefix]
    }, callback);
}

function defaultCreateMessageId() {
    return require('node-uuid').v1();
}

module.exports = function startDiscovery(server, dependencies = {}) {
    const createSocket = dependencies.createSocket || udpSocket.createSocket;
    const parseDiscoveryMessage =
        dependencies.parseDiscoveryMessage || defaultParseDiscoveryMessage;
    const createMessageId =
        dependencies.createMessageId || defaultCreateMessageId;

    server.discoveryMessageNo = 0;
    server.discoverySocket = createSocket({ type: 'udp4', reuseAddr: true });

    server.discoverySocket.on('message', (message, remote) => {
        server.logger.debug(
            `SERVER: ${server.config.name} - Discovery request from ` +
            `${remote.address}:${remote.port}`
        );

        parseDiscoveryMessage(message, (err, result) => {
            if (
                err ||
                !result ||
                !result.Envelope ||
                !result.Envelope.Header ||
                !result.Envelope.Header[0] ||
                !result.Envelope.Header[0].MessageID
            ) {
                server.logger.debug(
                    `SERVER: ${server.config.name} - Ignoring invalid discovery packet ` +
                    `from ${remote.address}:${remote.port}`
                );
                return;
            }

            const probeUuid = result.Envelope.Header[0].MessageID[0];
            let probeType = '';

            try {
                probeType = result.Envelope.Body[0].Probe[0].Types[0];
            } catch (err) {
                probeType = '';
            }

            if (typeof probeType === 'object')
                probeType = probeType._;

            if (probeType !== '' &&
                probeType.indexOf('NetworkVideoTransmitter') === -1)
                return;

            const response =
                `<?xml version="1.0" encoding="UTF-8"?>
                <SOAP-ENV:Envelope xmlns:SOAP-ENV="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">
                    <SOAP-ENV:Header>
                        <wsa:MessageID>uuid:${createMessageId()}</wsa:MessageID>
                        <wsa:RelatesTo>${probeUuid}</wsa:RelatesTo>
                        <wsa:To SOAP-ENV:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</wsa:To>
                        <wsa:Action SOAP-ENV:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches</wsa:Action>
                        <d:AppSequence SOAP-ENV:mustUnderstand="true" MessageNumber="${server.discoveryMessageNo}" InstanceId="1234567890"/>
                    </SOAP-ENV:Header>
                    <SOAP-ENV:Body>
                        <d:ProbeMatches>
                            <d:ProbeMatch>
                                <wsa:EndpointReference>
                                    <wsa:Address>urn:uuid:${server.config.uuid}</wsa:Address>
                                </wsa:EndpointReference>
                                <d:Types>dn:NetworkVideoTransmitter</d:Types>
                                <d:Scopes>
                                    onvif://www.onvif.org/type/video_encoder
                                    onvif://www.onvif.org/type/ptz
                                    onvif://www.onvif.org/hardware/onvif
                                    onvif://www.onvif.org/name/${server.config.name}
                                    onvif://www.onvif.org/location/
                                </d:Scopes>
                                <d:XAddrs>http://${server.config.hostname}:${server.config.ports.server}/onvif/device_service</d:XAddrs>
                                <d:MetadataVersion>1</d:MetadataVersion>
                            </d:ProbeMatch>
                        </d:ProbeMatches>
                    </SOAP-ENV:Body>
                </SOAP-ENV:Envelope>`;

            server.discoveryMessageNo++;

            const responseBuffer = Buffer.from(response);
            const responseSocket = createSocket('udp4');

            return responseSocket.send(
                responseBuffer,
                0,
                responseBuffer.length,
                remote.port,
                remote.address
            );
        });
    });

    server.discoverySocket.bind(3702, () => {
        server.discoverySocket.addMembership(
            '239.255.255.250',
            server.config.hostname
        );
    });

    return server.discoverySocket;
};
