const soap = require('soap');
const http = require('http');
const url = require('url');
const fs = require('fs');

function handleHttpRequest(request, response) {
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

function startHttpServer(server) {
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
        path: '/onvif/media_service', services: server.onvif,
        xml: fs.readFileSync('./wsdl/media_service.wsdl', 'utf8'), forceSoap12Headers: true
    });
    if (server.ptz) {
        server.ptzService = soap.listen(server.server, {
            path: '/onvif/ptz_service', services: server.onvif,
            xml: fs.readFileSync('./wsdl/ptz_service.wsdl', 'utf8'), forceSoap12Headers: true
        });
    }
}

function enableDebugOutput(server) {
    server.deviceService.log = function(type, data, req){
        console.debug(`SERVER: ${data}`);
        //there is no logger in this context
    };
    server.mediaService.log = function(type, data, req){
        console.debug(`SERVER: ${data}`);
        //there is no logger in this context
    };
    if (server.ptzService) server.ptzService.log = function(type, data, req){ console.debug(`SERVER: ${data}`); };
    // server.deviceService.on('request', (request, methodName) => {
    //     server.logger.debug(`SERVER: ${server.config.name} - DeviceService: ${methodName}`);
    // });

    // server.mediaService.on('request', (request, methodName) => {
    //     server.logger.debug(`SERVER: ${server.config.name} -  MediaService: ${methodName}`);
    // });
}

module.exports = {
    handleHttpRequest,
    startHttpServer,
    enableDebugOutput
};
