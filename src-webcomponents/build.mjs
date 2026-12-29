// Bundles the web component into admin/webcomponents. Its manifest starline-vehicle.json there is written by hand.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** Texts of src/lib/i18n the element shows */
const WORDS = [
    'battery',
    'ctemp',
    'etemp',
    'door',
    'hood',
    'trunk',
    'dm.accepted',
    'dm.alarm',
    'dm.arm',
    'dm.armConfirm',
    'dm.armed',
    'dm.disarm',
    'dm.disarmConfirm',
    'dm.disarmed',
    'dm.failed',
    'dm.notConnected',
    'dm.open',
    'dm.outdated',
    'dm.unknown',
    'obd.fuel_percent',
    'wc.cancel',
    'wc.chooseVehicle',
    'wc.noAnswer',
    'wc.notRunning',
    'wc.offline',
    'wc.sending',
];

const root = fileURLToPath(new URL('..', import.meta.url));
const words = {};
for (const file of readdirSync(`${root}/src/lib/i18n`)) {
    const dictionary = JSON.parse(readFileSync(`${root}/src/lib/i18n/${file}`, 'utf8'));
    const missing = WORDS.filter(word => !dictionary[word]);
    if (missing.length) {
        throw new Error(`${file} has no text for ${missing.join(', ')}`);
    }
    words[file.replace('.json', '')] = Object.fromEntries(WORDS.map(word => [word, dictionary[word]]));
}

await build({
    entryPoints: [`${root}/src-webcomponents/starline-vehicle.ts`],
    outfile: `${root}/admin/webcomponents/starline-vehicle.js`,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    charset: 'utf8',
    minify: true,
    define: { STARLINE_WORDS: JSON.stringify(words) },
    logLevel: 'warning',
});
