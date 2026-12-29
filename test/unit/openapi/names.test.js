'use strict';
const assert = require('node:assert/strict');
const load = require('./load');
const { displayName } = load('../state-names');
const { STATES, CONTROL_ACTIONS } = load('../objects');
const { COMMANDS } = load('command-types');
const { mapDevice } = load('mapping');
describe('state name migration', () => {
    it('keeps every translation dictionary complete in the compiled package', () => {
        const english = load('../i18n/en.json');
        for (const language of Object.keys(displayName('alias', undefined, 'alias', 'alias'))) {
            const translations = load('../i18n/' + language + '.json');
            assert.deepEqual(Object.keys(translations).sort(), Object.keys(english).sort());
            for (const value of Object.values(translations)) assert.ok(value.trim() && !value.includes(' · '));
        }
    });
    it('recognizes the transposed coordinate defaults from 1.2.0 only on the matching paths', () => {
        const key = 'position.latitude';
        const translate = name => displayName(key, name, STATES[key].name, 'car.' + key);
        assert.equal(translate('Координаты долготы').de, 'Breitengrad');
        assert.equal(translate('My GPS'), 'My GPS');
        assert.equal(
            displayName('position.longitude', 'Координаты широты', 'Longitude', 'car.position.longitude').de,
            'Längengrad',
        );
    });
    it('keeps units and value meanings separate from names', () => {
        const { webMetadata } = load('../state-names');
        assert.equal(webMetadata('shortParking').unit, 'min');
        assert.equal(webMetadata('longParking').unit, 'min');
        assert.equal(webMetadata('position.s').unit, 'km/h');
        assert.deepEqual(webMetadata('status').states, { 1: 'Online', 2: 'Offline' });
        assert.deepEqual(webMetadata('position.s', { unit: 'custom' }), {});
        assert.deepEqual(webMetadata('battery', { desc: 'custom' }), {});
        assert.equal(webMetadata('battery').unit, undefined);
        assert.match(webMetadata('battery').desc.en, /voltage.*%/);
    });
    it('covers every Web and OpenAPI vehicle state and action in eleven languages and is idempotent', () => {
        const keys = [
            ...Object.keys(STATES),
            ...Object.keys(CONTROL_ACTIONS).map(k => 'control.' + k),
            ...mapDevice({}).map(f => 'devices.123.' + f.key),
        ];
        for (const [action, def] of Object.entries(COMMANDS)) {
            for (const k of [action, def.supported, action + 'LastRequestedAt']) keys.push('devices.123.commands.' + k);
        }
        for (const key of keys) {
            const name = displayName(key, key, key, key);
            assert.deepEqual(Object.keys(name).sort(), [
                'de',
                'en',
                'es',
                'fr',
                'it',
                'nl',
                'pl',
                'pt',
                'ru',
                'uk',
                'zh-cn',
            ]);
            for (const label of Object.values(name)) assert.ok(label.trim() && !label.includes('_'), key);
            assert.equal(displayName(key, name, key, key), name);
            assert.equal(displayName(key, 'Custom', key, key), 'Custom');
        }
    });
    it('keeps quiet actions distinct from ordinary commands and indicators', () => {
        const text = key => displayName('devices.123.commands.' + key, undefined, key, key).de;
        assert.equal(text('arm'), 'Scharfschalten');
        assert.equal(text('armQuiet'), 'Lautlos scharfschalten');
        assert.match(text('armQuietSupported'), /Lautlos scharfschalten.*unterstützt/);
        assert.match(text('disarmQuietLastRequestedAt'), /Lautlos unscharfschalten.*Letzte Anfrage/);
    });
});
