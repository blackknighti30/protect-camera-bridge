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
    const action = process.argv[3];
    const id = Number(process.argv[4]);
    const name = process.argv[5] || 'ChatGPTTest';

    if (!['set', 'delete'].includes(action))
        throw new Error('Usage: set <id> <name> | delete <id>');

    const document = YAML.parse(fs.readFileSync(configPath, 'utf8'));
    const config = findPtzConfig(document);

    const logger = {
        debug: console.error,
        info: console.error,
        error: console.error
    };

    const ptz = new ReolinkPtz(logger, config);

    const value = {
        PtzPreset: {
            channel: config.channel,
            enable: action === 'set' ? 1 : 0,
            id,
            name
        }
    };

    const result = await ptz.sendApiCommand('SetPtzPreset', value);

    console.log(JSON.stringify(result, null, 2));
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
