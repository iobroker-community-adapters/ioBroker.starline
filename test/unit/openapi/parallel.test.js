'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { loadAdapter, settle, starlineServer, fullDevice } = require('../helpers');

const credentials = {
    openApiAppId: 'app',
    openApiAppSecret: 'secret',
    openApiLogin: 'own-login',
    openApiPassword: 'own-password',
};
const reply = (data, headers = {}) =>
    new Response(JSON.stringify(data), {
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    });
function apiServer() {
    return sinon.stub().callsFake(async (url, options) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/getCode')) {
            return reply({ state: 1, desc: { code: 'code' } });
        }
        if (path.endsWith('/getToken')) {
            return reply({ state: 1, desc: { token: 'token' } });
        }
        if (path.endsWith('/login')) {
            assert.equal(new URLSearchParams(options.body).get('login'), 'own-login');
            return reply({ state: 1, desc: { user_token: 'user-token' } });
        }
        if (path.endsWith('/auth.slid')) {
            return reply({ code: 200, user_id: 100 }, { 'set-cookie': 'slnet=own-cookie' });
        }
        if (path.endsWith('/deviceList')) {
            return reply({ code: 200, data: { devices: [{ device_id: 123 }] } });
        }
        if (path.endsWith('/user_info')) {
            return reply({ code: 200, devices: [], shared_devices: [] });
        }
        if (path.endsWith('/data')) {
            assert.equal(options.method, 'GET');
            assert.equal(options.headers.Cookie, 'slnet=own-cookie');
            return reply({ code: 200, data: { state: { arm: false }, position: { x: 8.5, y: 48.1 } } });
        }
        throw new Error('Unexpected OpenAPI endpoint');
    });
}

describe('parallel connections in the compiled TypeScript adapter', () => {
    let adapter;
    let fetch;
    let https;
    let savedFetch;
    beforeEach(() => {
        savedFetch = global.fetch;
        fetch = apiServer();
        global.fetch = fetch;
        https = starlineServer({ result: 1, answer: { devices: [fullDevice()] } });
        adapter = loadAdapter({ https }).createAdapter();
        Object.assign(adapter.config, credentials, {
            openApiEnabled: true,
            login: 'web-login',
            password: 'web-password',
        });
    });
    afterEach(async () => {
        await adapter.trigger('unload', () => {});
        global.fetch = savedFetch;
    });
    it('declares the translated connection name in the instance metadata', () => {
        const obj = require('../../../io-package.json').instanceObjects.find(o => o._id === 'info.connection');
        assert.ok(obj);
        assert.equal(obj.common.name.de, 'Verbunden');
        assert.equal(Object.keys(obj.common.name).length, 11);
    });

    it('migrates only default names in both trees and preserves custom metadata and control values', async () => {
        const api = 'openapi.devices.123.';
        const custom = { en: 'Mine', de: 'Mein Name' };
        const seed = (id, name) => {
            adapter.objects[id] = { type: 'state', common: { name, custom: { history: true } }, native: { marker: 1 } };
        };
        seed('car.alias', 'Camper');
        seed('car.car_state.arm', require('./load')('../objects').STATES['car_state.arm'].name);
        seed('car.control.poke', 'Horn Signal');
        seed('car.control.arm', custom);
        adapter.states['car.control.arm'] = { val: true, ack: true };
        seed(api + 'state.arm', 'state.arm');
        seed(api + 'state.webasto', custom);
        adapter.objects[api + 'state'] = { type: 'channel', common: { name: 'state' }, native: {} };
        await adapter.trigger('ready');
        await settle();
        const label = id => adapter.objects[id].common.name;
        assert.equal(label('car.alias'), 'Camper');
        assert.equal(adapter.objects['car.control.ign'], undefined);
        assert.equal(label('car.car_state.arm').de, 'Alarmanlage scharf');
        assert.deepEqual(label('car.car_state.arm'), label(api + 'state.arm'));
        assert.equal(label('car.control.poke').de, 'Hupen');
        assert.equal(label(api + 'state').de, 'Fahrzeugstatus');
        assert.deepEqual(label('car.control.arm'), custom);
        assert.deepEqual(label(api + 'state.webasto'), custom);
        assert.deepEqual(adapter.states['car.control.arm'], { val: true, ack: true });
        assert.equal(
            adapter.setStateAsync.getCalls().some(call => call.args[0].startsWith('car.control.')),
            false,
        );
        assert.equal(adapter.objects[api + 'state.arm'].native.marker, 1);
        assert.deepEqual(adapter.objects['car.car_state.arm'].common.custom, { history: true });
        assert.equal(
            fetch.getCalls().some(c => c.args[0].toString().endsWith('/async')),
            false,
        );
    });
    it('keeps Web enabled when the new switch is absent and reads both independent state trees', async () => {
        await adapter.trigger('ready');
        await settle();
        assert.equal(adapter.states['info.connection'].val, true);
        assert.equal(adapter.states['openapi.info.connection'].val, true);
        assert.equal(adapter.states['car.car_state.arm'].val, true);
        assert.equal(adapter.states['openapi.devices.123.state.arm'].val, false);
        const login = https.calls.find(call => call.path === '/rest/security/login');
        assert.equal(JSON.parse(login.body).username, 'web-login');
        assert.equal(JSON.parse(login.body).password, 'web-password');
        assert.equal(fetch.callCount, 7);
    });
    it('starts OpenAPI alone without contacting the website or logging missing Web credentials', async () => {
        adapter.config.legacyEnabled = false;
        adapter.config.login = '';
        adapter.config.password = '';
        await adapter.trigger('ready');
        assert.equal(adapter.states['info.connection'].val, true);
        assert.equal(adapter.states['openapi.info.connection'].val, true);
        sinon.assert.notCalled(https.request);
        sinon.assert.notCalled(adapter.log.error);
    });
    it('keeps Web usable when OpenAPI credentials are incomplete', async () => {
        adapter.config.openApiAppSecret = '';
        await adapter.trigger('ready');
        await settle();
        assert.equal(adapter.states['info.connection'].val, false);
        assert.equal(adapter.states['car.car_state.arm'].val, true);
        assert.equal(adapter.states['openapi.info.authStatus'].val, 'MISSING_CREDENTIALS');
        sinon.assert.notCalled(fetch);
    });
    it('reports disconnected when both connections are disabled', async () => {
        adapter.config.legacyEnabled = false;
        adapter.config.openApiEnabled = false;
        await adapter.trigger('ready');
        assert.equal(adapter.states['info.connection'].val, false);
        sinon.assert.notCalled(fetch);
        sinon.assert.notCalled(https.request);
    });
    it('reports a Web login failure even if OpenAPI is connected', async () => {
        adapter.config.password = '';
        await adapter.trigger('ready');
        assert.equal(adapter.states['openapi.info.connection'].val, true);
        assert.equal(adapter.states['info.connection'].val, false);
    });
    it('updates the instance indicator when the only enabled connection fails and reconnects', async () => {
        adapter.config.legacyEnabled = false;
        await adapter.trigger('ready');
        fetch.onCall(fetch.callCount).resolves(reply({ code: 401 }));
        await adapter.trigger('stateChange', 'starline.0.openapi.refresh', { val: true, ack: false });
        assert.equal(adapter.states['info.connection'].val, false);
        const callback = { id: 1, ack: false, time: Date.now(), message: {} };
        await adapter.trigger('message', { command: 'openApiAuthenticate', message: {}, from: 'admin.0', callback });
        await settle();
        assert.equal(adapter.states['info.connection'].val, true);
        sinon.assert.calledWith(adapter.sendTo, 'admin.0', 'openApiAuthenticate', { result: 'CONNECTED' }, callback);
    });
    it('cannot route OpenAPI state writes into the Web command handler', async () => {
        await adapter.trigger('ready');
        await settle();
        const count = https.request.callCount;
        await adapter.trigger('stateChange', 'starline.0.openapi.devices.123.control.arm', { val: true, ack: false });
        await adapter.trigger('stateChange', 'starline.0.openapi.control.arm', { val: true, ack: false });
        assert.equal(https.request.callCount, count);
        assert.equal(fetch.callCount, 7);
        await adapter.trigger('stateChange', 'starline.0.openapi.refresh', { val: true, ack: false });
        assert.equal(fetch.callCount, 8);
        assert.equal(https.request.callCount, count);
    });
    it('keeps controls for a newly discovered Web vehicle named openapi usable', async () => {
        https = starlineServer({ result: 1, answer: { devices: [fullDevice('openapi')] } });
        adapter = loadAdapter({ https }).createAdapter();
        Object.assign(adapter.config, credentials, {
            openApiEnabled: true,
            login: 'web-login',
            password: 'web-password',
        });
        await adapter.trigger('ready');
        await settle();
        const count = https.request.callCount;
        await adapter.trigger('stateChange', 'starline.0.openapi.control.ign', { val: true, ack: false });
        await settle();
        assert.equal(https.request.callCount, count + 1);
        assert.equal(fetch.callCount, 7);
    });
    it('ignores Web controls when Web is disabled and leaves OpenAPI enabled', async () => {
        adapter.config.legacyEnabled = false;
        await adapter.trigger('ready');
        await adapter.trigger('stateChange', 'starline.0.car.control.ign', { val: true, ack: false });
        sinon.assert.notCalled(https.request);
        assert.equal(fetch.callCount, 7);
    });
    it('aborts OpenAPI activity and clears all adapter timers on unload', async () => {
        await adapter.trigger('ready');
        await settle();
        const callback = sinon.stub();
        await adapter.trigger('unload', callback);
        sinon.assert.calledOnce(callback);
        assert.equal(adapter.states['openapi.info.connection'].val, false);
        assert.equal(adapter.states['info.connection'].val, false);
        assert.equal(adapter.pendingTimers().length, 0);
    });
});
