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

test('unknown HTTP paths return 404', async () => {
    const response = createResponse();

    await handleHttpRequest({ url: '/missing' }, response);

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.headers, { 'Content-Type': 'text/plain' });
    assert.equal(response.body().toString(), '404 Not Found\n');
});

test('snapshot endpoint returns the bundled PNG without a camera adapter', async () => {
    const originalCwd = process.cwd();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtsp-to-onvif-'));
    const resourcesDir = path.join(tempDir, 'resources');
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    fs.mkdirSync(resourcesDir);
    fs.writeFileSync(path.join(resourcesDir, 'snapshot.png'), image);

    try {
        process.chdir(tempDir);
        const response = createResponse();

        await handleHttpRequest({ url: '/snapshot.png?cache=false' }, response);

        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.headers, { 'Content-Type': 'image/png' });
        assert.deepEqual(response.body(), image);
        assert.equal(response.encoding, 'binary');
    } finally {
        process.chdir(originalCwd);
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('snapshot endpoint returns a live camera JPEG', async () => {
    const image = Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
    const messages = [];
    const response = createResponse();
    const server = {
        camera: {
            async getSnapshot() {
                return {
                    data: image,
                    contentType: 'image/jpeg'
                };
            }
        },
        logger: {
            debug(message) {
                messages.push(message);
            },
            error() {}
        }
    };

    await handleHttpRequest(
        { url: '/snapshot.png?cache=false' },
        response,
        server
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.headers, {
        'Content-Type': 'image/jpeg',
        'Content-Length': image.length,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0'
    });
    assert.deepEqual(response.body(), image);
    assert.equal(response.encoding, null);
    assert.match(messages[0], /served live image\/jpeg/);
});

test('snapshot endpoint returns 502 when live capture fails', async () => {
    const errors = [];
    const response = createResponse();
    const server = {
        camera: {
            async getSnapshot() {
                throw new Error('camera unavailable');
            }
        },
        logger: {
            debug() {},
            error(message) {
                errors.push(message);
            }
        }
    };

    await handleHttpRequest(
        { url: '/snapshot.png' },
        response,
        server
    );

    assert.equal(response.statusCode, 502);
    assert.deepEqual(response.headers, {
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-store'
    });
    assert.equal(response.body().toString(), 'Snapshot unavailable\n');
    assert.match(errors[0], /camera unavailable/);
});
