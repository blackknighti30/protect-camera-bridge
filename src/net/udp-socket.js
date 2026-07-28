'use strict';

const dgram = require('dgram');

function createSocket(options) {
    return dgram.createSocket(options);
}

module.exports = {
    createSocket
};
