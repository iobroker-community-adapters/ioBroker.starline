'use strict';
const assert = require('node:assert/strict');
const load = require('./load');
const { displayName } = load('../state-names');
const { STATES, CONTROL_ACTIONS } = load('../objects');
const { mapDevice } = load('mapping');
describe('state name migration', () => {
    it('covers every Web and OpenAPI vehicle state and action in eleven languages and is idempotent', () => {
        const keys = [
            ...Object.keys(STATES),
            ...Object.keys(CONTROL_ACTIONS).map(k => 'control.' + k),
            ...mapDevice({}).map(f => 'devices.123.' + f.key),
        ];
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
});
