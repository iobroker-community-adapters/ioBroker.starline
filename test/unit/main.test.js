'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { loadAdapter, settle, starlineServer, fullDevice } = require('./helpers');

describe('adapter lifecycle without a StarLine connection', () => {
    let createAdapter;
    let instances;
    let https;

    beforeEach(() => {
        ({ createAdapter, instances, https } = loadAdapter());
    });

    afterEach(() => {
        sinon.assert.notCalled(https.request);
    });

    it('exports a factory that keeps the ioBroker instance options', () => {
        const adapter = createAdapter({ instance: 3 });
        assert.equal(adapter, instances[0]);
        assert.equal(adapter.options.instance, 3);
        assert.equal(adapter.options.name, 'starline');
    });

    it('reports missing credentials without contacting StarLine', async () => {
        const adapter = createAdapter();
        await adapter.trigger('ready');
        sinon.assert.calledOnceWithExactly(adapter.log.error, 'Error! Is not set LOGIN and PASSWORD!');
    });

    it('does not resend acknowledged control updates as vehicle commands', async () => {
        const adapter = createAdapter();
        await adapter.trigger('stateChange', 'starline.0.car.control.ign', { val: true, ack: true });
        sinon.assert.notCalled(adapter.getStateAsync);
    });

    it('ignores deleted states and missing state identifiers', async () => {
        const adapter = createAdapter();
        await adapter.trigger('stateChange', 'starline.0.car.control.ign', null);
        await adapter.trigger('stateChange', null, { val: true, ack: false });
        sinon.assert.notCalled(adapter.getStateAsync);
    });

    it('ignores writes outside the control channel', async () => {
        const adapter = createAdapter();
        await adapter.trigger('stateChange', 'starline.0.car.battery', { val: 12, ack: false });
        sinon.assert.notCalled(adapter.getStateAsync);
    });

    it('does not send a command when its device identifier is missing', async () => {
        const adapter = createAdapter();
        await adapter.trigger('stateChange', 'starline.0.car.control.ign', { val: true, ack: false });
        sinon.assert.calledOnceWithExactly(adapter.getStateAsync, 'car.device_id');
        sinon.assert.notCalled(adapter.setStateAsync);
    });

    it('clears its timers and calls the unload callback exactly once', async () => {
        const adapter = createAdapter();
        const callback = sinon.stub();
        await adapter.trigger('unload', callback);
        sinon.assert.calledWithExactly(adapter.log.debug, 'cleaned everything up...');
        sinon.assert.calledOnceWithExactly(callback);
    });

    it('still calls the unload callback when logging fails', async () => {
        const adapter = createAdapter();
        adapter.log.debug = sinon.stub().throws(new Error('Logger unavailable'));
        const callback = sinon.stub();
        await adapter.trigger('unload', callback);
        sinon.assert.calledOnceWithExactly(callback);
    });
});

describe('adapter with a simulated StarLine server', () => {
    /**
     * Starts an adapter with credentials against the simulated server.
     *
     * @param {any} server answers of starlineServer()
     */
    async function start(server) {
        const { createAdapter } = loadAdapter({ https: server });
        const adapter = createAdapter();
        adapter.config = { login: 'user', password: 'secret', interval: '30000' };
        await adapter.trigger('ready');
        await settle();
        return adapter;
    }

    it('logs in, writes the vehicle data and schedules the next update', async () => {
        const server = starlineServer({ result: 1, answer: { skey: 'key', devices: [fullDevice()] } });
        const adapter = await start(server);

        assert.deepEqual(
            server.calls.slice(0, 3).map(call => `${call.method} ${call.path.split('?')[0]}`),
            ['GET /', 'POST /rest/security/login', 'GET /device'],
        );
        const login = server.calls[1];
        assert.deepEqual(JSON.parse(login.body), { username: 'user', rememberMe: true, password: 'secret' });
        assert.equal(login.headers.cookie, 'PHPSESSID=session1; lang=ru;');
        assert.match(server.calls[2].headers.Cookie, /PHPSESSID=session2; userAgentId=token1;/);

        assert.deepEqual(adapter.states['info.connection'], { val: true, ack: true });
        assert.equal(adapter.states['car.alias'].val, 'car');
        assert.equal(adapter.states['car.skey'].val, 'key');
        assert.equal(adapter.states['car.balance'].val, 150.5);
        assert.equal(adapter.states['car._controls'].val, '["arm","ign"]');
        assert.equal(adapter.states['car.car_state.arm'].val, true);
        assert.equal(adapter.states['car.position.longitude'].val, 44.0);
        assert.equal(adapter.states['car.position.latitude'].val, 56.3);
        assert.equal(adapter.objects['car.battery'].common.role, 'state');
        assert.equal(adapter.objects['car.position.longitude'].common.role, 'value.gps.longitude');
        assert.equal(adapter.objects['car.position.latitude'].common.role, 'value.gps.latitude');

        // a new vehicle gets its control states
        assert.equal(Object.keys(adapter.objects).filter(id => id.startsWith('car.control.')).length, 13);
        assert.deepEqual(adapter.states['car.control.arm'], { val: false, ack: true });

        // the interval stored as a string by the old settings page still works
        const [poll] = adapter.pendingTimers();
        assert.equal(poll.ms, 30000);
    });

    it('updates the seven Web state types in place and preserves custom names and history', async () => {
        const device = { ...fullDevice(), showInsuranceEvents: 1, services: { control: 1, settings: 0 } };
        const server = starlineServer({ result: 1, answer: { devices: [device] } });
        const adapter = loadAdapter({ https: server }).createAdapter();
        adapter.config = { login: 'user', password: 'secret' };
        const expected = {
            device_id: 12345,
            shared_for_me: false,
            showInsuranceEvents: true,
            'position.longitude': 44,
            'position.latitude': 56.3,
            'services.control': 1,
            'services.settings': 0,
        };
        const custom = { 'history.0': { enabled: true } };
        for (const key of Object.keys(expected)) {
            adapter.objects['car.' + key] = { type: 'state', common: { type: 'string', name: 'My ' + key, custom } };
        }
        await adapter.trigger('ready');
        await settle();
        for (const [key, value] of Object.entries(expected)) {
            const id = 'car.' + key;
            const common = adapter.objects[id].common;
            assert.equal(common.type, typeof value, id);
            assert.equal(common.name, 'My ' + key);
            assert.deepEqual(common.custom, custom);
            assert.deepEqual(adapter.states[id], { val: value, ack: true }, id);
        }
    });

    it('reads numeric strings and encoded flags without losing zero or false', async () => {
        const device = {
            ...fullDevice(),
            device_id: '12345',
            shared_for_me: '1',
            showInsuranceEvents: '0',
            position: { x: '0', y: '-12.5' },
            services: { control: '1', settings: '0' },
        };
        const adapter = await start(starlineServer({ result: 1, answer: { devices: [device] } }));
        assert.equal(adapter.states['car.device_id'].val, 12345);
        assert.equal(adapter.states['car.shared_for_me'].val, true);
        assert.equal(adapter.states['car.showInsuranceEvents'].val, false);
        assert.equal(adapter.states['car.position.longitude'].val, 0);
        assert.equal(adapter.states['car.position.latitude'].val, -12.5);
        assert.equal(adapter.states['car.services.control'].val, 1);
        assert.equal(adapter.states['car.services.settings'].val, 0);
    });

    it('does not turn blank or invalid Web data into measurements', async () => {
        const device = {
            ...fullDevice(),
            device_id: '1e3',
            shared_for_me: 'unknown',
            showInsuranceEvents: 2,
            position: { x: '  ', y: 'Infinity' },
            services: { control: null, settings: {} },
        };
        const adapter = await start(starlineServer({ result: 1, answer: { devices: [device] } }));
        for (const key of [
            'device_id',
            'shared_for_me',
            'showInsuranceEvents',
            'position.longitude',
            'position.latitude',
            'services.control',
            'services.settings',
        ]) {
            assert.equal(adapter.states['car.' + key].val, null, key);
        }
    });

    it('logs in again after 10 minutes when the answer cannot be parsed', async () => {
        const server = starlineServer({}, { 'GET /device?': { body: '<html>maintenance</html>' } });
        const adapter = await start(server);

        sinon.assert.calledWithMatch(adapter.log.error, /^Parse error DATA/);
        assert.deepEqual(adapter.states['info.connection'], { val: false, ack: true });
        const [reAuth] = adapter.pendingTimers();
        assert.equal(reAuth.ms, 600000);
    });

    it('logs in again after 10 minutes when the answer does not end in time', async () => {
        const controller = new AbortController();
        const timeout = sinon.stub(AbortSignal, 'timeout').returns(controller.signal);
        try {
            const server = starlineServer({}, { 'GET /device?': { body: '{"result":', hang: true } });
            const adapter = await start(server);
            sinon.assert.alwaysCalledWithExactly(timeout, 60000);
            assert.deepEqual(adapter.pendingTimers(), []);

            controller.abort(new Error('timeout'));
            await settle();
            sinon.assert.calledWithMatch(adapter.log.error, /^Error: get_data - Error: timeout/);
            assert.deepEqual(adapter.states['info.connection'], { val: false, ack: true });
            assert.deepEqual(
                adapter.pendingTimers().map(timer => timer.ms),
                [600000],
            );
        } finally {
            timeout.restore();
        }
    });

    it('logs in again after 10 minutes when the connection breaks during the answer', async () => {
        const broken = new Error('aborted');
        const server = starlineServer({}, { 'GET /device?': { body: '{"result":', broken } });
        const adapter = await start(server);

        sinon.assert.calledWithMatch(adapter.log.error, /^Error: get_data - Error: aborted/);
        assert.deepEqual(
            adapter.pendingTimers().map(timer => timer.ms),
            [600000],
        );
    });

    it('reads the details of each vehicle when the list has no car_state (#224)', async () => {
        const { car_state, car_alr_state, services, position, ...listed } = fullDevice();
        const server = starlineServer(
            { result: 1, answer: { devices: [{ alias: 'car', device_id: 12345, status: 1 }] } },
            {
                'GET /device/12345': {
                    body: JSON.stringify({ ...listed, alias: 'renamed', car_state, car_alr_state, services, position }),
                },
            },
        );
        const adapter = await start(server);

        const details = server.calls.find(call => call.path === '/device/12345');
        assert.match(details.headers.Cookie, /PHPSESSID=session2; userAgentId=token1;/);
        assert.equal(adapter.states['car.alias'].val, 'car');
        assert.equal(adapter.states['car.car_state.arm'].val, true);
        assert.equal(adapter.states['car.car_state.hbrake'].val, true);
        assert.equal(adapter.states['car.position.longitude'].val, 44.0);
        assert.equal(adapter.states['car.services.control'].val, 1);
        assert.equal(adapter.states['car.battery'].val, 12.6);
        assert.equal(adapter.objects['renamed.alias'], undefined);
        sinon.assert.neverCalledWithMatch(adapter.log.error, /Parse error/);
        assert.equal(adapter.pendingTimers()[0].ms, 30000);
    });

    it('does not read details when the list still contains them', async () => {
        const server = starlineServer({ result: 1, answer: { devices: [fullDevice()] } });
        await start(server);
        assert.equal(server.calls.filter(call => call.path === '/device/12345').length, 0);
    });

    it('writes the data of the list and keeps polling when the details cannot be read', async () => {
        const server = starlineServer(
            { result: 1, answer: { devices: [{ alias: 'car', device_id: 12345, status: 1 }] } },
            { 'GET /device/12345': { statusCode: 500, body: 'error' } },
        );
        const adapter = await start(server);

        sinon.assert.calledWithMatch(adapter.log.error, /^Failed to get detailed data for device car: 500/);
        assert.equal(adapter.states['car.status'].val, 1);
        assert.equal(adapter.states['car.car_state.arm'].val, null);
        assert.deepEqual(adapter.states['info.connection'], { val: true, ack: true });
        assert.equal(adapter.pendingTimers()[0].ms, 30000);
    });

    it('starts one update loop after logging in again', async () => {
        let listRequests = 0;
        const server = starlineServer(
            {},
            {
                'GET /device?': () => {
                    listRequests++;
                    return listRequests === 1
                        ? { statusCode: 500, body: '' }
                        : { body: JSON.stringify({ result: 1, answer: { devices: [fullDevice()] } }) };
                },
            },
        );
        const adapter = await start(server);
        sinon.assert.calledWithExactly(adapter.log.error, 'get_data - response statusCode: 500');

        const [reAuth] = adapter.pendingTimers();
        assert.equal(reAuth.ms, 600000);
        await adapter.runTimer(reAuth);
        await settle();

        assert.equal(listRequests, 2);
        assert.equal(adapter.pendingTimers().length, 1);
        assert.deepEqual(adapter.states['info.connection'], { val: true, ack: true });
    });

    it('subscribes the control states of every vehicle from the start', async () => {
        const server = starlineServer({ result: 1, answer: { devices: [fullDevice('car'), fullDevice('van', 777)] } });
        const adapter = await start(server);

        sinon.assert.calledOnceWithExactly(adapter.subscribeStates, '*.control.*');
        assert.equal(Object.keys(adapter.objects).filter(id => id.startsWith('van.control.')).length, 13);

        // the next update does not subscribe again
        await adapter.runTimer(adapter.pendingTimers()[0]);
        await settle();
        sinon.assert.calledOnce(adapter.subscribeStates);
    });

    it('updates the objects once per start and keeps their custom settings', async () => {
        const server = starlineServer({ result: 1, answer: { devices: [fullDevice()] } });
        const { createAdapter } = loadAdapter({ https: server });
        const adapter = createAdapter();
        adapter.config = { login: 'user', password: 'secret', interval: 30000 };
        adapter.objects['car.battery'] = {
            type: 'state',
            common: { name: 'old', custom: { 'history.0': { enabled: true } } },
            native: {},
        };
        await adapter.trigger('ready');
        await settle();
        await adapter.runTimer(adapter.pendingTimers()[0]);
        await settle();

        sinon.assert.notCalled(adapter.setObjectAsync);
        const battery = adapter.extendObjectAsync.getCalls().filter(call => call.args[0] === 'car.battery');
        assert.equal(battery.length, 1);
        assert.deepEqual(adapter.objects['car.battery'].common.custom, { 'history.0': { enabled: true } });
        assert.equal(adapter.objects['car.battery'].common.type, 'number');
        // the second update wrote the states again
        assert.equal(adapter.setStateAsync.getCalls().filter(call => call.args[0] === 'car.battery').length, 2);
    });

    describe('password stored as plain text before encryptedNative', () => {
        /**
         * Starts an adapter whose instance object holds `stored` as password.
         * js-controller gives the adapter `decrypted`, the result of decrypting `stored`.
         *
         * @param {string} stored password in the instance object
         * @param {string} decrypted password in adapter.config
         * @param {string} secret system secret
         */
        async function startWithStoredPassword(stored, decrypted, secret) {
            const server = starlineServer({ result: 1, answer: { devices: [fullDevice()] } });
            const { createAdapter } = loadAdapter({ https: server });
            const adapter = createAdapter();
            adapter.config = { login: 'user', password: decrypted, interval: 30000 };
            adapter.foreignObjects['system.adapter.starline.0'] = { native: { login: 'user', password: stored } };
            adapter.foreignObjects['system.config'] = { native: { secret } };
            await adapter.trigger('ready');
            await settle();
            const login = server.calls.find(call => call.path === '/rest/security/login');
            return { adapter, password: login && JSON.parse(login.body).password };
        }

        const secret = 'a1'.repeat(24);

        it('logs in with the plain text and stores it encrypted', async () => {
            const { adapter, password } = await startWithStoredPassword('secret', '\u0012garbage', secret);
            assert.equal(password, 'secret');
            sinon.assert.calledOnceWithExactly(adapter.updateConfig, { password: 'secret' });
            assert.equal(adapter.foreignObjects['system.adapter.starline.0'].native.password, '$/aes-192-cbc:secret');
        });

        it('leaves an encrypted password alone', async () => {
            const { adapter, password } = await startWithStoredPassword('$/aes-192-cbc:00:11', 'secret', secret);
            assert.equal(password, 'secret');
            sinon.assert.notCalled(adapter.updateConfig);
        });

        it('leaves the password alone with an old secret, which encrypts without prefix', async () => {
            const { adapter, password } = await startWithStoredPassword('0a1b', 'secret', 'short');
            assert.equal(password, 'secret');
            sinon.assert.notCalled(adapter.updateConfig);
        });
    });

    it('sends a command with the device ID and starts the engine with value 1', async () => {
        const server = starlineServer(
            { result: 1, answer: { devices: [fullDevice()] } },
            { 'POST /device/12345/executeCommand': { body: '{"state":1}' } },
        );
        const adapter = await start(server);

        await adapter.trigger('stateChange', 'starline.0.car.control.ign', { val: true, ack: false });
        await settle();

        const command = server.calls.find(call => call.path === '/device/12345/executeCommand');
        assert.equal(command.body, 'action=ign&value=1&password=');
        assert.equal(adapter.states['car.control.ign'].ack, true);
        sinon.assert.calledWithMatch(adapter.log.info, /^It sent command: Device number - 12345/);
    });

    for (const { title, answer, level, message } of [
        {
            title: 'accepts 202 without a body (#115)',
            answer: { statusCode: 202, body: '' },
            level: 'info',
            message: /^It sent command: .* - valet/,
        },
        {
            title: 'accepts 204 without a body (#115)',
            answer: { statusCode: 204, body: '' },
            level: 'info',
            message: /^It sent command: .* - valet/,
        },
        {
            title: 'reports the reason of a rejected command',
            answer: { statusCode: 400, body: '{"status":400,"message":"device.command.execFailed"}' },
            level: 'warn',
            message: /^Error sending command - device\.command\.execFailed \(status 400\)$/,
        },
        {
            title: 'reports the description of a failed command',
            answer: { statusCode: 200, body: '{"state":0,"desc":{"action":["busy"]}}' },
            level: 'info',
            message: /^Error sending command - busy$/,
        },
        {
            title: 'reports an unexpected answer',
            answer: { statusCode: 502, body: '<html>Bad Gateway</html>' },
            level: 'error',
            message: /^Send command\. Unexpected answer \(status 502\)/,
        },
    ]) {
        it(title, async () => {
            const server = starlineServer(
                { result: 1, answer: { devices: [fullDevice()] } },
                { 'POST /device/12345/executeCommand': answer },
            );
            const adapter = await start(server);

            await adapter.trigger('stateChange', 'starline.0.car.control.valet', { val: true, ack: false });
            await settle();

            sinon.assert.calledWithMatch(adapter.log[level], message);
            sinon.assert.neverCalledWithMatch(adapter.log.error, /Parsing error/);
        });
    }
});
