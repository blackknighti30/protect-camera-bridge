const fs = require('fs');
const YAML = require('yaml');
const ReolinkPtz = require('../src/reolink-ptz');

function findPtzConfig(value, visited = new Set()) {
    if (!value || typeof value !== 'object' || visited.has(value))
        return null;

    visited.add(value);

    if (
        typeof value.host === 'string' &&
        typeof value.username === 'string' &&
        typeof value.password === 'string'
    ) {
        return value;
    }

    for (const child of Object.values(value)) {
        const result = findPtzConfig(child, visited);
        if (result) return result;
    }

    return null;
}

async function main() {
    const configPath = process.argv[2] || '/onvif.yaml';
    const document = YAML.parse(fs.readFileSync(configPath, 'utf8'));
    const ptzConfig = findPtzConfig(document);

    if (!ptzConfig)
        throw new Error(`Could not locate PTZ credentials in ${configPath}`);

    const logger = {
        debug: message => console.error(message),
        info: message => console.error(message),
        error: message => console.error(message)
    };

    const ptz = new ReolinkPtz(logger, ptzConfig);
    const token = await ptz.login();

    const payload = [{
        cmd: 'GetPtzPreset',
        action: 0,
        param: {
            channel: ptz.config.channel
        }
    }];

    const response = await ptz.request(
        `/cgi-bin/api.cgi?cmd=GetPtzPreset&token=${encodeURIComponent(token)}`,
        payload
    );

    console.log(JSON.stringify(response, null, 2));
}

main().catch(error => {
    console.error(`Preset probe failed: ${error.message}`);
    process.exitCode = 1;
});
