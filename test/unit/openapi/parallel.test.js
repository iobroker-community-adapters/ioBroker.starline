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
        if (path.endsWith('/ctrls_library')) {
            return reply({
                code: 200,
                controls: {
                    update_position: {},
                    getbalance: {},
                    webasto: {},
                    arm: {},
                    poke: {},
                    valet: {},
                    arm_quiet: {},
                    hfree: {},
                    disarm_trunk: {},
                    ign: {},
                    panic: {},
                    shock_bpass: {},
                    tilt_bpass: {},
                    add_sens_bpass: {},
                    out: {},
                    dvr: {},
                    hijack: {},
                    flex_1: {},
                    flex_2: {},
                    flex_3: {},
                    flex_4: {},
                    flex_5: {},
                    flex_6: {},
                    flex_7: {},
                    flex_8: {},
                    flex_9: {},
                },
            });
        }
        if (path.endsWith('/async') && options.method === 'POST') {
            return reply({
                code: 200,
                device_id: '123',
                ...JSON.parse(options.body),
                cmd_id: 'C'.repeat(32),
                status: 2,
            });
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
    it('keeps the OpenAPI card read-only even when its security buttons are enabled', async () => {
        adapter.config.openApiSecurityCommandsEnabled = true;
        await adapter.trigger('ready');
        await settle();
        assert.equal(adapter.objects['openapi.devices.123.commands.arm'].common.write, true);
        adapter.sendTo.resetHistory();
        await adapter.trigger('message', {
            _id: 1,
            command: 'dm:loadDevices',
            from: 'system.adapter.admin.0',
            callback: { id: 1 },
        });
        await settle();
        const cards = adapter.sendTo.args.flatMap(args => args[2].add ?? []);
        const web = cards.find(card => card.id === 'car');
        const api = cards.find(card => card.id === 'openapi.devices.123');
        assert.ok(web.actions.length);
        assert.ok(!api.actions?.length);
    });

    it('rejects web component commands for an OpenAPI path without sending to either service', async () => {
        adapter.config.openApiSecurityCommandsEnabled = true;
        await adapter.trigger('ready');
        await settle();
        adapter.sendTo.resetHistory();
        https.request.resetHistory();
        fetch.resetHistory();
        await adapter.trigger('message', {
            command: 'setArmed',
            message: { vehicle: 'openapi.devices.123', armed: true },
            from: 'system.adapter.web.0',
            callback: { id: 1 },
        });
        await settle();
        sinon.assert.calledOnce(adapter.sendTo);
        assert.deepEqual(adapter.sendTo.firstCall.args[2], { error: 'INVALID_REQUEST' });
        sinon.assert.notCalled(https.request);
        sinon.assert.notCalled(fetch);
    });

    it('routes all opt-in commands through OpenAPI only, resetting each button', async () => {
        Object.assign(adapter.config, {
            openApiPositionRequestsEnabled: true,
            openApiBalanceRequestsEnabled: true,
            openApiHeaterCommandsEnabled: true,
            openApiSecurityCommandsEnabled: true,
            openApiHornEnabled: true,
            openApiQuietSecurityEnabled: true,
            openApiHandsFreeEnabled: true,
            openApiTrunkEnabled: true,
            openApiServiceModeEnabled: true,
            openApiEngineEnabled: true,
            openApiSim2Enabled: true,
            openApiPanicEnabled: true,
            openApiShockBypassEnabled: true,
            openApiTiltBypassEnabled: true,
            openApiExtraBypassEnabled: true,
            openApiAuxOutputEnabled: true,
            openApiRecorderEnabled: true,
            openApiAntiHijackEnabled: true,
            openApiFlex1Enabled: true,
            openApiFlex2Enabled: true,
            openApiFlex3Enabled: true,
            openApiFlex4Enabled: true,
            openApiFlex5Enabled: true,
            openApiFlex6Enabled: true,
            openApiFlex7Enabled: true,
            openApiFlex8Enabled: true,
            openApiFlex9Enabled: true,
            openApiEmergencyPin: '0123',
        });
        await adapter.trigger('ready');
        await settle();
        const webCount = https.request.callCount;
        for (const [action, type, value] of [
            ['updatePosition', 'update_position', 1],
            ['requestBalance', 'getbalance', 1],
            ['heaterOn', 'webasto', 1],
            ['heaterOff', 'webasto', 0],
            ['arm', 'arm', 1],
            ['soundHorn', 'poke', 1],
            ['serviceModeOn', 'valet', 1],
            ['serviceModeOff', 'valet', 0],
            ['armQuiet', 'arm_quiet', 1],
            ['disarmQuiet', 'arm_quiet', 0],
            ['handsFreeOn', 'hfree', 1],
            ['handsFreeOff', 'hfree', 0],
            ['disarmTrunk', 'disarm_trunk', 1],
            ['disarm', 'arm', 0],
            ['engineStart', 'ign', 1],
            ['engineStop', 'ign', 0],
            ['requestBalanceSim2', 'getbalance', 2],
            ['panic', 'panic', 1],
            ['shockBypass', 'shock_bpass', 1],
            ['tiltBypass', 'tilt_bpass', 1],
            ['extraBypass', 'add_sens_bpass', 1],
            ['auxOutputOn', 'out', 1],
            ['auxOutputOff', 'out', 0],
            ['recorderOn', 'dvr', 1],
            ['recorderOff', 'dvr', 0],
            ['antiHijackOn', 'hijack', 1],
            ['antiHijackOff', 'hijack', 0],
            ['flex1', 'flex_1', 1],
            ['flex2', 'flex_2', 1],
            ['flex3', 'flex_3', 1],
            ['flex4', 'flex_4', 1],
            ['flex5', 'flex_5', 1],
            ['flex6', 'flex_6', 1],
            ['flex7', 'flex_7', 1],
            ['flex8', 'flex_8', 1],
            ['flex9', 'flex_9', 1],
        ]) {
            await adapter.trigger('stateChange', 'starline.0.openapi.devices.123.commands.' + action, {
                val: true,
                ack: false,
            });
            const posts = fetch
                .getCalls()
                .filter(call => call.args[1].method === 'POST' && new URL(call.args[0]).pathname.endsWith('/async'));
            assert.deepEqual(JSON.parse(posts.at(-1).args[1].body), {
                type,
                value,
                ...(type === 'hijack' ? { variables: { pin_code: '0123' } } : {}),
            });
            assert.equal(adapter.states['openapi.devices.123.commands.' + action].val, false);
            assert.equal(adapter.states['openapi.devices.123.commands.status'].val, 'SUCCEEDED');
        }
        assert.equal(fetch.getCalls().filter(call => new URL(call.args[0]).pathname.endsWith('/async')).length, 36);
        assert.equal(https.request.callCount, webCount);
    });
    it('does not replay any stale unacknowledged command while starting', async () => {
        Object.assign(adapter.config, {
            openApiPositionRequestsEnabled: true,
            openApiBalanceRequestsEnabled: true,
            openApiHeaterCommandsEnabled: true,
            openApiSecurityCommandsEnabled: true,
            openApiHornEnabled: true,
            openApiQuietSecurityEnabled: true,
            openApiHandsFreeEnabled: true,
            openApiTrunkEnabled: true,
            openApiServiceModeEnabled: true,
            openApiEngineEnabled: true,
            openApiSim2Enabled: true,
            openApiPanicEnabled: true,
            openApiShockBypassEnabled: true,
            openApiTiltBypassEnabled: true,
            openApiExtraBypassEnabled: true,
            openApiAuxOutputEnabled: true,
            openApiRecorderEnabled: true,
            openApiAntiHijackEnabled: true,
            openApiFlex1Enabled: true,
            openApiFlex2Enabled: true,
            openApiFlex3Enabled: true,
            openApiFlex4Enabled: true,
            openApiFlex5Enabled: true,
            openApiFlex6Enabled: true,
            openApiFlex7Enabled: true,
            openApiFlex8Enabled: true,
            openApiFlex9Enabled: true,
            openApiEmergencyPin: '0123',
        });
        const actions = [
            'engineStart',
            'engineStop',
            'requestBalanceSim2',
            'panic',
            'shockBypass',
            'tiltBypass',
            'extraBypass',
            'auxOutputOn',
            'auxOutputOff',
            'recorderOn',
            'recorderOff',
            'antiHijackOn',
            'antiHijackOff',
            'flex1',
            'flex2',
            'flex3',
            'flex4',
            'flex5',
            'flex6',
            'flex7',
            'flex8',
            'flex9',
            'updatePosition',
            'requestBalance',
            'heaterOn',
            'heaterOff',
            'arm',
            'armQuiet',
            'disarmQuiet',
            'handsFreeOn',
            'handsFreeOff',
            'disarmTrunk',
            'soundHorn',
            'serviceModeOn',
            'serviceModeOff',
            'disarm',
        ];
        for (const action of actions) {
            adapter.states['openapi.devices.123.commands.' + action] = { val: true, ack: false };
        }
        adapter.states['openapi.devices.123.commands.status'] = { val: 'PENDING', ack: true };
        await adapter.trigger('ready');
        await settle();
        for (const action of actions) {
            assert.equal(adapter.states['openapi.devices.123.commands.' + action].val, false);
        }
        assert.equal(adapter.states['openapi.devices.123.commands.status'].val, 'UNKNOWN_RESTART');
        assert.equal(fetch.getCalls().filter(call => new URL(call.args[0]).pathname.endsWith('/async')).length, 0);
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
