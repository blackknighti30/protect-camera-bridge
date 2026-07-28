'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { handleHttpRequest } = require('../src/onvif/http-server');

function createResponse() {
    return {
        statusCode: null,
        headers: null,
        chunks: [],
        encoding: null,
        writeHead(statusCode, headers) {
            this.statusCode = statusCode;
            this.headers = headers;
        },
        write(chunk) {
            this.chunks.push(Buffer.from(chunk));
        },
        end(chunk, encoding) {
            if (chunk !== undefined)
                this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            this.encoding = encoding || null;
        },
        body() {
            return Buffer.concat(this.chunks);
        }
    };
}

test('unknown HTTP paths return 404', () => {
    const response = createResponse();

    handleHttpRequest({ url: '/missing' }, response);

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.headers, { 'Content-Type': 'text/plain' });
    assert.equal(response.body().toString(), '404 Not Found\n');
});

test('snapshot endpoint returns the bundled PNG', () => {
    const originalCwd = process.cwd();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtsp-to-onvif-'));
    const resourcesDir = path.join(tempDir, 'resources');
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    fs.mkdirSync(resourcesDir);
    fs.writeFileSync(path.join(resourcesDir, 'snapshot.png'), image);

    try {
        process.chdir(tempDir);
        const response = createResponse();

        handleHttpRequest({ url: '/snapshot.png?cache=false' }, response);

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.headers, { 'Content-Type': 'image/png' });
        assert.deepEqual(response.body(), image);
        assert.equal(response.encoding, 'binary');
    } finally {
        process.chdir(originalCwd);
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
