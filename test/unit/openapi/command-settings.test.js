'use strict';

const assert = require('node:assert/strict');
const { COMMANDS } = require('./load')('command-types');
const manifest = require('../../../io-package.json');
const panel = require('../../../admin/jsonConfig.json').items.openApiCommands;

describe('OpenAPI command settings', () => {
    it('keeps every action opt-in and protects the emergency PIN', () => {
        assert.equal(Object.keys(COMMANDS).length, 36);
        for (const { option } of Object.values(COMMANDS)) {
            assert.equal(manifest.native[option], false, option);
            assert.equal(panel.items[option].type, 'checkbox');
            assert.equal(panel.items[option].default, false);
        }
        const pin = 'openApiEmergencyPin';
        assert.equal(panel.items[pin].type, 'password');
        assert.equal(panel.items[pin].encrypted, true);
        assert.equal(manifest.native[pin], '');
        assert.ok(manifest.protectedNative.includes(pin));
        assert.ok(manifest.encryptedNative.includes(pin));
    });

    it('translates the command panel and connection instructions in all eleven languages', () => {
        for (const language of ['en', 'de', 'ru', 'uk', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'zh-cn']) {
            const labels = require('../../../admin/i18n/' + language + '.json');
            for (const key of [panel.label, 'openApiConnectionHint', ...Object.values(panel.items).map(f => f.label)]) {
                assert.ok(labels[key]?.trim(), language + ' ' + key);
            }
        }
    });
});
