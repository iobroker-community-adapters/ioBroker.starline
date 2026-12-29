'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { loadAdapter, settle, starlineServer, fullDevice } = require('./helpers');
const loadCompiled = require('./openapi/load');
const ioPackage = require('../../io-package.json');

const ADMIN = path.join(__dirname, '..', '..', 'admin');
const manifest = require('../../admin/webcomponents/starline-vehicle.json');
const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];

/** Compiles a source file of the web component that needs no browser */
function loadSource(name) {
    const { outputFiles } = esbuild.buildSync({
        entryPoints: [path.join(__dirname, '..', '..', 'src-webcomponents', name)],
        bundle: true,
        format: 'cjs',
        write: false,
    });
    const module = { exports: /** @type {any} */ ({}) };
    new Function('module', 'exports', outputFiles[0].text)(module, module.exports);
    return module.exports;
}

describe('web component of a vehicle', () => {
    describe('manifest', () => {
        it('is valid and matches its short form in io-package.json', async () => {
            const { checkManifest, checkWebComponentEntries } = await import('@iobroker/web-components');
            assert.equal(checkManifest(manifest), null);
            const read = async file => JSON.parse(fs.readFileSync(path.join(ADMIN, file), 'utf8'));
            assert.deepEqual(await checkWebComponentEntries(/** @type {any} */ (ioPackage.common).webComponents, read), []);
        });

        it('names a module and an icon that exist', () => {
            const folder = path.join(ADMIN, 'webcomponents');
            const module = fs.readFileSync(path.join(folder, manifest.module), 'utf8');
            assert.ok(module.includes(manifest.tag));
            assert.ok(fs.existsSync(path.join(folder, manifest.icon)));
        });

        it('lets the user upload a picture', () => {
            const { type, allowUpload, showToolbar, filterFiles } = manifest.settings.items.image;
            assert.equal(type, 'file');
            // without both the file dialog of admin has no button for the upload
            assert.ok(allowUpload && showToolbar);
            assert.ok(filterFiles.includes('png') && filterFiles.includes('jpg'));
        });

        it('has every text in eleven languages', () => {
            let count = 0;
            const check = value => {
                if (value && typeof value === 'object') {
                    if ('en' in value) {
                        count++;
                        assert.deepEqual(Object.keys(value).sort(), LANGUAGES);
                        assert.ok(Object.values(value).every(text => text.trim()));
                    } else {
                        Object.values(value).forEach(check);
                    }
                }
            };
            check(manifest);
            assert.ok(count > 10);
        });
    });

    describe('helpers', () => {
        const { getImageUrls, getVehicle, isOffline, toFlag } = loadSource('vehicle.ts');
        const MODULE = 'https://example.com/iob/adapter/starline/webcomponents/starline-vehicle.js?v=1';

        it('finds the states of a Web and of an OpenAPI vehicle', () => {
            const web = getVehicle('starline.0.car');
            assert.equal(web.instance, 'starline.0');
            assert.equal(web.path, 'car');
            assert.equal(web.canControl, true);
            assert.equal(web.states.arm, 'starline.0.car.car_state.arm');

            const openApi = getVehicle('starline.1.openapi.devices.123');
            assert.equal(openApi.instance, 'starline.1');
            assert.equal(openApi.path, 'openapi.devices.123');
            assert.equal(openApi.canControl, false);
            assert.equal(openApi.states.arm, 'starline.1.openapi.devices.123.state.arm');

            assert.equal(getVehicle('starline.0.car.car_state.arm').id, 'starline.0.car');
            for (const id of [undefined, '', 'starline.0', 'starline.x.car', 'hue.0.car', 'starline.0.openapi.devices']) {
                assert.equal(getVehicle(id), null, id);
            }
        });

        it('uses only states that the adapter creates', () => {
            const { STATES } = loadCompiled('../objects');
            const { mapDevice } = loadCompiled('mapping');
            const openApi = mapDevice({}).map(field => field.key);
            for (const id of Object.values(getVehicle('starline.0.car').states)) {
                assert.ok(id.slice('starline.0.car.'.length) in STATES, id);
            }
            for (const id of Object.values(getVehicle('starline.0.openapi.devices.1').states)) {
                assert.ok(openApi.includes(id.slice('starline.0.openapi.devices.1.'.length)), id);
            }
        });

        it('does not take an unknown value for false', () => {
            assert.deepEqual([true, 1, false, 0, null, undefined, '', 2].map(toFlag), [
                true,
                true,
                false,
                false,
                null,
                null,
                null,
                null,
            ]);
            assert.deepEqual([1, 2, true, false, null, undefined].map(isOffline), [
                false,
                true,
                false,
                true,
                false,
                false,
            ]);
        });

        it('finds an uploaded picture with web and with admin, also below a path prefix', () => {
            const urls = ['', 'files/'].map(folder => `https://example.com/iob/${folder}0_userdata.0/my%20car%23.png`);
            for (const file of ['0_userdata.0/my car#.png', '/0_userdata.0/my car#.png', '../0_userdata.0/my car#.png']) {
                assert.deepEqual(getImageUrls(file, MODULE), urls);
            }
        });

        it('takes URLs and SVG as they are and no scripts', () => {
            for (const url of ['https://example.com/a.png', 'http://nas/a.png', 'data:image/png;base64,AA==']) {
                assert.deepEqual(getImageUrls(url, MODULE), [url]);
            }
            assert.match(getImageUrls('<svg viewBox="0 0 1 1"/>', MODULE)[0], /^data:image\/svg\+xml,%3Csvg/);
            for (const none of [undefined, ' ', 'javascript:alert(1)', 'data:text/html,x']) {
                assert.deepEqual(getImageUrls(none, MODULE), []);
            }
        });
    });

    describe('messages', () => {
        async function start(answer = { body: '{"state":1}' }) {
            const server = starlineServer(
                { result: 1, answer: { devices: [fullDevice()] } },
                { 'POST /device/': answer },
            );
            const adapter = loadAdapter({ https: server }).createAdapter();
            Object.assign(adapter.config, { login: 'user', password: 'secret', interval: '30000' });
            await adapter.trigger('ready');
            await settle();
            return { adapter, commands: () => server.calls.filter(call => call.path.endsWith('/executeCommand')) };
        }

        async function ask(adapter, command, message) {
            adapter.sendTo.resetHistory();
            await adapter.trigger('message', { command, message, from: 'system.adapter.web.0', callback: { id: 1 } });
            await settle();
            assert.equal(adapter.sendTo.callCount, 1);
            return adapter.sendTo.firstCall.args[2];
        }

        it('lists the vehicles for the settings', async () => {
            const { adapter } = await start();
            const command = manifest.settings.items.vehicle.command;
            assert.deepEqual(await ask(adapter, command, {}), [{ value: 'starline.0.car', label: 'car' }]);
        });

        it('arms and disarms and reports the reason of a failure', async () => {
            const { adapter, commands } = await start();
            assert.deepEqual(await ask(adapter, 'setArmed', { vehicle: 'car', armed: true }), { result: true });
            assert.deepEqual(await ask(adapter, 'setArmed', { vehicle: 'car', armed: false }), { result: true });
            assert.deepEqual(
                commands().map(call => call.body),
                ['action=arm&value=1&password=', 'action=arm&value=0&password='],
            );

            const busy = await start({ body: '{"state":0,"desc":{"action":["busy"]}}' });
            assert.deepEqual(await ask(busy.adapter, 'setArmed', { vehicle: 'car', armed: true }), { error: 'busy' });
        });

        it('sends nothing for an incomplete request or an unknown vehicle', async () => {
            const { adapter, commands } = await start();
            for (const message of [undefined, {}, { vehicle: 'car' }, { vehicle: 'car', armed: 0 }, { vehicle: 'x', armed: false }]) {
                assert.deepEqual(await ask(adapter, 'setArmed', message), { error: 'INVALID_REQUEST' });
            }
            assert.equal(commands().length, 0);
        });
    });
});
