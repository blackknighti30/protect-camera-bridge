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

// Prevent multiple ONVIF server instances from binding the same endpoint.
// Startup can be reached through more than one initialization path.
const activeHttpEndpoints = new Map();

function startHttpServer(server) {
    const endpointKey = `${server.config.hostname}:${server.config.ports.server}`;
    const existingServer = activeHttpEndpoints.get(endpointKey);

    if (existingServer) {
        server.logger.warn(
            `SERVER: ${server.config.name} - duplicate HTTP startup skipped for ${endpointKey}`
        );
        return existingServer;
    }


    const soap = require('soap');

    server.server = http.createServer((request, response) => {
        const remoteAddress = request.socket?.remoteAddress || 'unknown';
        const remotePort = request.socket?.remotePort || 'unknown';

        server.logger.debug(
            `HTTP: ${request.method} ${request.url} from ${remoteAddress}:${remotePort} ` +
            `content-type=${request.headers['content-type'] || '-'} ` +
            `soapaction=${request.headers.soapaction || '-'}`
        );

        response.on('finish', () => {
            server.logger.debug(
                `HTTP: ${request.method} ${request.url} completed with ${response.statusCode}`
            );
        });

        response.on('close', () => {
            if (!response.writableEnded) {
                server.logger.error(
                    `HTTP: ${request.method} ${request.url} connection closed before response completed`
                );
            }
        });

        try {
            return handleHttpRequest(request, response);
        } catch (error) {
            server.logger.error(
                `HTTP: unhandled request exception: ${error?.stack || error}`
            );

            if (!response.headersSent) {
                response.statusCode = 500;
                response.setHeader('Content-Type', 'text/plain; charset=utf-8');
            }

            if (!response.writableEnded)
                response.end('Internal Server Error');
        }
    });

    // Gate listen() immediately: Node marks listening asynchronously, so checking
    // server.listening is not sufficient to prevent two same-tick bind attempts.
    let listenStarted = false;
    const originalListen = server.server.listen.bind(server.server);

    server.server.listen = (...args) => {
        if (listenStarted) {
            server.logger.warn(
                `SERVER: ${server.config.name} - duplicate HTTP listen suppressed for ${endpointKey}`
            );
            return server.server;
        }

        listenStarted = true;
        server.logger.debug(
            `SERVER: ${server.config.name} - starting HTTP listen for ${endpointKey}`
        );

        return originalListen(...args);
    };

    // Claim the endpoint before SOAP initialization so any re-entrant startup
    // path sees the in-progress server and cannot create a second listener.
    activeHttpEndpoints.set(endpointKey, server.server);

    server.server.on('clientError' , (error, socket) => {
        server.logger.error(
            `HTTP: client parser error from ${socket.remoteAddress || 'unknown'}:` +
            `${socket.remotePort || 'unknown'}: ${error?.stack || error}`
        );

        if (socket.writable)
            socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    });

    server.server.on('error', error => {
        server.logger.error(`HTTP: server error: ${error?.stack || error}`);
    });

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

    // All SOAP endpoints are attached; request the one permitted socket bind.
    server.server.once('listening', () => {
        server.logger.info(
            `SERVER: ${server.config.name} - HTTP listening on ${endpointKey}`
        );
    });

    server.server.once('close', () => {
        if (activeHttpEndpoints.get(endpointKey) === server.server)
            activeHttpEndpoints.delete(endpointKey);
    });

    server.server.listen(server.config.ports.server, server.config.hostname);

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
