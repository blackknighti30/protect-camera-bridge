'use strict';

const http = require('http');
const url = require('url');
const fs = require('fs');

function handleHttpRequest(request, response) {
    const action = url.parse(request.url, true).pathname;

    if (action === '/snapshot.png') {
        const image = fs.readFileSync('./resources/snapshot.png');
        response.writeHead(200, { 'Content-Type': 'image/png' });
        response.end(image, 'binary');
    } else {
        response.writeHead(404, { 'Content-Type': 'text/plain' });
        response.write('404 Not Found\n');
        response.end();
    }
}

function startHttpServer(server) {
    const soap = require('soap');

    server.logger.info(`SERVER: ${server.config.name} - HTTP listening on ${server.config.hostname}:${server.config.ports.server}`);

    server.server = http.createServer(handleHttpRequest);
    server.server.listen(server.config.ports.server, server.config.hostname);

    server.deviceService = soap.listen(server.server, {
        path: '/onvif/device_service',
        services: server.onvif,
        xml: fs.readFileSync('./wsdl/device_service.wsdl', 'utf8'),
        forceSoap12Headers: true
    });

    server.mediaService = soap.listen(server.server, {
        path: '/onvif/media_service',
        services: server.onvif,
        xml: fs.readFileSync('./wsdl/media_service.wsdl', 'utf8'),
        forceSoap12Headers: true
    });

    server.eventService = soap.listen(server.server, {
        path: '/onvif/events_service',
        services: server.onvif,
        xml: fs.readFileSync('./wsdl/events_service.wsdl', 'utf8'),
        forceSoap12Headers: true
    });

    if (server.ptz) {
        server.ptzService = soap.listen(server.server, {
            path: '/onvif/ptz_service', services: server.onvif,
            xml: fs.readFileSync('./wsdl/ptz_service.wsdl', 'utf8'), forceSoap12Headers: true
        });
    }
}

function enableDebugOutput(server) {
    const logSoapMessage = (type, data) => {
        console.debug(`SERVER: ${data}`);
    };

    server.deviceService.log = logSoapMessage;
    server.eventService.log = logSoapMessage;
    server.mediaService.log = logSoapMessage;

    if (server.ptzService)
        server.ptzService.log = logSoapMessage;
}

module.exports = {
    handleHttpRequest,
    startHttpServer,
    enableDebugOutput
};
