'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const startDiscovery = require('../src/onvif/discovery-service');

class FakeSocket extends EventEmitter {
    constructor() {
        super();
        this.bindCalls = [];
        this.membershipCalls = [];
        this.sendCalls = [];
    }

    bind(port, callback) {
        this.bindCalls.push(port);
        if (callback)
            callback();
    }

    addMembership(group, address) {
        this.membershipCalls.push({ group, address });
    }

    send(buffer, offset, length, port, address) {
        this.sendCalls.push({ buffer, offset, length, port, address });
    }
}

function createServer() {
    return {
        config: {
            name: 'TrackMixWide',
            uuid: '11111111-2222-3333-4444-555555555555',
            hostname: '192.168.1.97',
            ports: {
                server: 8081
            }
        },
        logger: {
            debug() {}
        }
    };
}

function discoveryResult(probeType = 'dn:NetworkVideoTransmitter') {
    const probe = {};

    if (probeType !== undefined)
        probe.Types = [probeType];

    return {
        Envelope: {
            Header: [{
                MessageID: ['uuid:probe-message-id']
            }],
            Body: [{
                Probe: [probe]
            }]
        }
    };
}

function createHarness(parseResult = discoveryResult()) {
    const sockets = [];
    const createSocket = options => {
        const socket = new FakeSocket();
        socket.options = options;
        sockets.push(socket);
        return socket;
    };

    const server = createServer();
    startDiscovery(server, {
        createSocket,
        createMessageId: () => 'response-message-id',
        parseDiscoveryMessage: (message, callback) => {
            if (parseResult instanceof Error)
                callback(parseResult);
            else
                callback(null, parseResult);
        }
    });

    return { server, sockets };
}

test('discovery binds and joins the WS-Discovery multicast group', () => {
    const { server, sockets } = createHarness();

    assert.equal(server.discoverySocket, sockets[0]);
    assert.deepEqual(sockets[0].options, { type: 'udp4', reuseAddr: true });
    assert.deepEqual(sockets[0].bindCalls, [3702]);
    assert.deepEqual(sockets[0].membershipCalls, [{
        group: '239.255.255.250',
        address: '192.168.1.97'
    }]);
});

test('invalid discovery messages are ignored', () => {
    const { sockets } = createHarness(new Error('invalid XML'));

    sockets[0].emit(
        'message',
        Buffer.from('<invalid>'),
        { address: '192.168.3.230', port: 40000 }
    );

    assert.equal(sockets.length, 1);
});

test('messages without a WS-Addressing message ID are ignored', () => {
    const { sockets } = createHarness({ Envelope: { Header: [{}] } });

    sockets[0].emit(
        'message',
        Buffer.from('<Envelope/>'),
        { address: '192.168.3.230', port: 40001 }
    );

    assert.equal(sockets.length, 1);
});

test('unrelated probe types do not receive a response', () => {
    const { sockets } = createHarness(discoveryResult('dn:Device'));

    sockets[0].emit(
        'message',
        Buffer.from('<Probe/>'),
        { address: '192.168.3.230', port: 40002 }
    );

    assert.equal(sockets.length, 1);
});

test('a video transmitter probe receives the configured identity and XAddr', () => {
    const { server, sockets } = createHarness();

    sockets[0].emit(
        'message',
        Buffer.from('<Probe/>'),
        { address: '192.168.3.230', port: 46282 }
    );

    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].sendCalls.length, 1);

    const send = sockets[1].sendCalls[0];
    const response = send.buffer.toString();

    assert.equal(send.port, 46282);
    assert.equal(send.address, '192.168.3.230');
    assert.match(response, /uuid:response-message-id/);
    assert.match(response, /<wsa:RelatesTo>uuid:probe-message-id<\/wsa:RelatesTo>/);
    assert.match(response, /urn:uuid:11111111-2222-3333-4444-555555555555/);
    assert.match(
        response,
        /http:\/\/192\.168\.1\.97:8081\/onvif\/device_service/
    );
    assert.match(response, /onvif:\/\/www\.onvif\.org\/name\/TrackMixWide/);
    assert.equal(server.discoveryMessageNo, 1);
});

test('an omitted probe type is treated as a generic ONVIF probe', () => {
    const { sockets } = createHarness(discoveryResult(undefined));

    sockets[0].emit(
        'message',
        Buffer.from('<Probe/>'),
        { address: '192.168.3.230', port: 40003 }
    );

    assert.equal(sockets.length, 2);
    assert.equal(sockets[1].sendCalls.length, 1);
});

test('discovery response message numbers increment', () => {
    const { server, sockets } = createHarness();
    const remote = { address: '192.168.3.230', port: 40004 };

    sockets[0].emit('message', Buffer.from('<Probe/>'), remote);
    sockets[0].emit('message', Buffer.from('<Probe/>'), remote);

    assert.equal(server.discoveryMessageNo, 2);
    assert.equal(sockets.length, 3);

    const firstResponse = sockets[1].sendCalls[0].buffer.toString();
    const secondResponse = sockets[2].sendCalls[0].buffer.toString();

    assert.match(firstResponse, /MessageNumber="0"/);
    assert.match(secondResponse, /MessageNumber="1"/);
});
