'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { OpenApiRuntime } = require('./load')('runtime');
const { OpenApiError, AuthChallenge } = require('./load')('client');

describe('independent Open API runtime', () => {
    let adapter;
    let runtime;
    let instances;
    let values;
    let Client;
    beforeEach(() => {
        values = new Map();
        instances = [];
        Client = class {
            constructor(options) {
                this.options = options;
                this.budget = options.budget;
                this.cookie = 'slnet=test';
                this.authenticate = sinon.stub().resolves();
                this.listDevices = sinon.stub().resolves([{ device_id: 123 }]);
                this.controls = sinon.stub().resolves({ valet: {}, webasto: {} });
                this.deviceData = sinon
                    .stub()
                    .resolves({ device_id: '123', alias: 'Test car', common: { battery: 12 }, state: { arm: false } });
                this.close = sinon.stub();
                instances.push(this);
            }
        };
        adapter = {
            namespace: 'starline.0',
            config: {
                openApiEnabled: false,
                login: 'legacy-login',
                password: 'legacy-password',
                openApiAppId: 'own-app',
                openApiAppSecret: 'own-secret',
                openApiLogin: 'own-login',
                openApiPassword: 'own-password',
                openApiPollInterval: 180000,
                openApiRequestBudget: 800,
            },
            getObjectAsync: sinon.stub().resolves(null),
            getStateAsync: sinon.stub().resolves(null),
            setObjectNotExistsAsync: sinon.stub().resolves(),
            extendObjectAsync: sinon.stub().resolves(),
            setStateAsync: async (id, state) => {
                assert.match(id, /^openapi\./);
                values.set(id, state);
            },
            subscribeStatesAsync: sinon.stub().resolves(),
            setTimeout: sinon.spy((callback, ms) => ({ callback, ms })),
            clearTimeout: sinon.stub(),
            sendTo: sinon.stub(),
            log: { info: sinon.stub(), warn: sinon.stub() },
        };
    });
    afterEach(async () => {
        if (runtime) {
            await runtime.stop();
        }
    });
    async function start(enabled = true) {
        adapter.config.openApiEnabled = enabled;
        runtime = new OpenApiRuntime(adapter, { Client });
        await runtime.start();
    }
    it('reports scheduled session renewal without logging session data', async () => {
        await start();
        sinon.assert.notCalled(adapter.log.info);
        instances[0].options.onRenewed();
        sinon.assert.calledOnceWithExactly(adapter.log.info, 'Open API: SESSION_RENEWED');
    });
    it('is disabled by default without constructing a client', async () => {
        await start(false);
        assert.equal(instances.length, 0);
        assert.equal(values.get('openapi.info.authStatus').val, 'DISABLED');
    });
    it('does not reuse legacy credentials when the independent login is missing', async () => {
        adapter.config.openApiLogin = '';
        await start();
        assert.equal(instances.length, 0);
        assert.equal(values.get('openapi.info.authStatus').val, 'MISSING_CREDENTIALS');
    });
    it('writes only the new namespace and stable device identifiers', async () => {
        await start();
        assert.equal(instances[0].options.credentials.login, 'own-login');
        assert.equal(values.get('openapi.info.connection').val, true);
        assert.equal(values.get('openapi.devices.123.state.arm').val, false);
        assert.equal(
            [...values.keys()].some(id => id.includes('Test car')),
            false,
        );
        assert.equal(values.has('info.connection'), false);
    });
    it('refuses to modify an existing conflicting legacy alias', async () => {
        adapter.getObjectAsync.resolves({ native: {} });
        await start();
        assert.equal(runtime.status, 'NAMESPACE_COLLISION');
        assert.equal(values.size, 0);
        assert.equal(runtime.ownsState('starline.0.openapi.control.arm'), false);
    });
    it('detects an existing Web alias even when its parent channel is absent', async () => {
        adapter.getObjectAsync.withArgs('openapi.alias').resolves({ type: 'state', native: {} });
        await start();
        assert.equal(runtime.status, 'NAMESPACE_COLLISION');
        sinon.assert.notCalled(adapter.setObjectNotExistsAsync);
        assert.equal(values.size, 0);
    });
    it('subscribes its own states even if the legacy connection is disabled', async () => {
        adapter.config.legacyEnabled = false;
        await start();
        sinon.assert.calledOnceWithExactly(adapter.subscribeStatesAsync, 'openapi.*');
    });
    it('does not send vehicle commands when someone writes a new control-like state', async () => {
        await start();
        await runtime.handleStateChange('starline.0.openapi.devices.123.control.arm', { val: true, ack: false });
        sinon.assert.calledOnce(instances[0].deviceData);
        sinon.assert.calledOnce(instances[0].authenticate);
    });
    it('does not poll repeatedly for acknowledged refresh states', async () => {
        await start();
        await runtime.handleStateChange('starline.0.openapi.refresh', { val: true, ack: true });
        sinon.assert.calledOnce(instances[0].deviceData);
    });
    it('pauses at MFA and can resume through the independent message handler', async () => {
        const original = Client;
        Client = class extends original {
            constructor(options) {
                super(options);
                this.authenticate.onFirstCall().rejects(new AuthChallenge('mfa'));
            }
        };
        await start();
        assert.equal(runtime.status, 'MFA_REQUIRED');
        assert.equal(runtime.timer, undefined);
        await runtime.handleMessage({
            command: 'openApiAuthenticate',
            message: { mfaCode: '123456' },
            from: 'admin.0',
            callback: {},
        });
        assert.deepEqual(instances[0].authenticate.secondCall.args[0], { mfaCode: '123456', captchaCode: undefined });
        assert.deepEqual(adapter.sendTo.lastCall.args[2], { result: 'CONNECTED' });
    });
    it('rejects malformed persisted quota history instead of silently resetting it', async () => {
        adapter.getStateAsync.resolves({ val: '{bad json' });
        await start();
        assert.equal(runtime.status, 'INVALID_QUOTA_HISTORY');
        assert.equal(instances.length, 0);
    });
    it('contains client failure inside the new connection status', async () => {
        const original = Client;
        Client = class extends original {
            constructor(options) {
                super(options);
                this.authenticate.rejects(new OpenApiError('USER_AUTH_FAILED'));
            }
        };
        await start();
        assert.equal(runtime.status, 'USER_AUTH_FAILED');
        assert.equal(values.has('info.connection'), false);
    });
    async function fireRecovery() {
        assert.equal(runtime.timer.ms, 60000);
        runtime.timer.callback();
        await new Promise(resolve => setImmediate(resolve));
    }
    it('recovers once per lost session and returns to a single regular poll', async () => {
        await start();
        const c = instances[0];
        for (let i = 1; i <= 2; i++) {
            c.deviceData.onCall(c.deviceData.callCount).rejects(new OpenApiError('AUTH_REQUIRED'));
            await runtime.refresh();
            assert.equal(runtime.status, 'AUTH_REQUIRED');
            assert.equal(c.authenticate.callCount, i);
            await fireRecovery();
            assert.equal(c.authenticate.callCount, i + 1);
            assert.equal(adapter.log.info.callCount, i);
            sinon.assert.calledWithExactly(adapter.log.info, 'Open API: SESSION_RECOVERED');
            assert.equal(runtime.status, 'CONNECTED');
            assert.equal(runtime.timer.ms, 180000);
        }
    });
    for (const [code, error] of [
        ['MFA_REQUIRED', new AuthChallenge('mfa')],
        ['CAPTCHA_REQUIRED', new AuthChallenge('captcha', 'image')],
        ['USER_AUTH_FAILED', new OpenApiError('USER_AUTH_FAILED')],
        ['AUTH_REQUIRED', new OpenApiError('AUTH_REQUIRED')],
    ]) {
        it('stops automatic login on ' + code, async () => {
            await start();
            const c = instances[0];
            c.deviceData.rejects(new OpenApiError('AUTH_REQUIRED'));
            c.authenticate.onSecondCall().rejects(error);
            await runtime.refresh();
            await fireRecovery();
            assert.equal(runtime.status, code);
            sinon.assert.notCalled(adapter.log.info);
            assert.equal(runtime.timer, undefined);
            sinon.assert.calledTwice(c.authenticate);
        });
    }
    it('does not loop if the first read after login is also unauthorized', async () => {
        await start();
        const c = instances[0];
        c.deviceData.rejects(new OpenApiError('AUTH_REQUIRED'));
        await runtime.refresh();
        await fireRecovery();
        assert.equal(runtime.status, 'AUTH_REQUIRED');
        assert.equal(runtime.timer, undefined);
        sinon.assert.calledTwice(c.authenticate);
    });
    it('ignores a cancelled recovery even when a later session has also expired', async () => {
        await start();
        const c = instances[0];
        c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
        await runtime.refresh();
        const first = runtime.timer;
        await runtime.authenticate();
        sinon.assert.calledWith(adapter.clearTimeout, first);
        c.deviceData.onCall(c.deviceData.callCount).rejects(new OpenApiError('AUTH_REQUIRED'));
        await runtime.refresh();
        const second = runtime.timer;
        first.callback();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(runtime.timer, second);
        sinon.assert.calledTwice(c.authenticate);
        await runtime.stop();
        second.callback();
        await new Promise(resolve => setImmediate(resolve));
        sinon.assert.calledTwice(c.authenticate);
        sinon.assert.notCalled(adapter.log.info);
    });
    it('serializes recovery with manual login and refresh requests', async () => {
        await start();
        const c = instances[0];
        c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
        await runtime.refresh();
        const login = sinon.promise();
        c.authenticate.onSecondCall().returns(login);
        await fireRecovery();
        assert.equal(runtime.status, 'CONNECTING');
        await runtime.authenticate();
        await runtime.refresh();
        sinon.assert.calledTwice(c.authenticate);
        sinon.assert.calledTwice(c.deviceData);
        sinon.assert.notCalled(adapter.log.info);
        login.resolve(undefined);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(runtime.status, 'CONNECTED');
        sinon.assert.calledThrice(c.deviceData);
        sinon.assert.calledOnceWithExactly(adapter.log.info, 'Open API: SESSION_RECOVERED');
        assert.equal(runtime.timer.ms, 180000);
    });
    for (const code of ['NETWORK_ERROR', 'HTTP_ERROR']) {
        it('repeats the recovery login with a growing delay on ' + code, async () => {
            await start();
            const c = instances[0];
            c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
            c.authenticate.rejects(new OpenApiError(code));
            await runtime.refresh();
            await fireRecovery();
            for (const delay of [60000, 120000, 240000, 480000, 600000, 600000]) {
                assert.equal(runtime.status, code);
                assert.equal(runtime.timer.ms, delay);
                runtime.timer.callback();
                await new Promise(resolve => setImmediate(resolve));
            }
            sinon.assert.notCalled(adapter.log.info);
            c.authenticate.resolves();
            runtime.timer.callback();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(runtime.status, 'CONNECTED');
            sinon.assert.calledOnceWithExactly(adapter.log.info, 'Open API: SESSION_RECOVERED');
            assert.equal(runtime.timer.ms, 180000);
        });
    }
    it('stops repeating the recovery login when StarLine rejects it', async () => {
        await start();
        const c = instances[0];
        c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
        c.authenticate.onSecondCall().rejects(new OpenApiError('NETWORK_ERROR'));
        c.authenticate.onThirdCall().rejects(new OpenApiError('USER_AUTH_FAILED'));
        await runtime.refresh();
        await fireRecovery();
        await fireRecovery();
        assert.equal(runtime.status, 'USER_AUTH_FAILED');
        assert.equal(runtime.timer, undefined);
        sinon.assert.calledThrice(c.authenticate);
    });
    it('continues the recovery after a rate limit and a network failure', async () => {
        await start();
        const c = instances[0];
        c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
        c.cookie = '';
        c.authenticate.onSecondCall().rejects(new OpenApiError('RATE_LIMITED'));
        c.authenticate.onThirdCall().rejects(new OpenApiError('NETWORK_ERROR'));
        await runtime.refresh();
        await fireRecovery();
        assert.equal(runtime.status, 'RATE_LIMITED');
        await fireRecovery();
        assert.equal(runtime.status, 'NETWORK_ERROR');
        await fireRecovery();
        assert.equal(runtime.status, 'CONNECTED');
    });
    it('does not log in again when only the read after the recovery login fails', async () => {
        await start();
        const c = instances[0];
        c.deviceData.onSecondCall().rejects(new OpenApiError('AUTH_REQUIRED'));
        c.deviceData.onThirdCall().rejects(new OpenApiError('NETWORK_ERROR'));
        await runtime.refresh();
        await fireRecovery();
        assert.equal(runtime.status, 'NETWORK_ERROR');
        await fireRecovery();
        assert.equal(runtime.status, 'CONNECTED');
        sinon.assert.calledTwice(c.authenticate);
    });
    for (const code of ['NETWORK_ERROR', 'HTTP_ERROR']) {
        it('repeats the login at the start on ' + code, async () => {
            Client = class extends Client {
                constructor(options) {
                    super(options);
                    this.cookie = '';
                    this.authenticate.onFirstCall().rejects(new OpenApiError(code));
                    this.authenticate.onSecondCall().rejects(new OpenApiError(code));
                }
            };
            await start();
            const c = instances[0];
            assert.equal(runtime.status, code);
            await fireRecovery();
            assert.equal(runtime.status, code);
            assert.equal(runtime.timer.ms, 120000);
            sinon.assert.notCalled(adapter.log.info);
            runtime.timer.callback();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(runtime.status, 'CONNECTED');
            assert.equal(runtime.timer.ms, 180000);
            sinon.assert.calledThrice(c.authenticate);
            sinon.assert.calledOnceWithExactly(adapter.log.info, 'Open API: SESSION_RECOVERED');
        });
    }
    it('does not repeat a manual login without an answer', async () => {
        await start();
        const c = instances[0];
        c.cookie = '';
        c.authenticate.onSecondCall().rejects(new OpenApiError('NETWORK_ERROR'));
        await runtime.authenticate({ mfaCode: '1234' });
        assert.equal(runtime.status, 'NETWORK_ERROR');
        assert.equal(runtime.timer, undefined);
    });
    for (const outcome of ['success', 'failure', 'stop']) {
        it(`waits for the running poll before sending a command: ${outcome}`, async () => {
            adapter.config.openApiHeaterCommandsEnabled = true;
            await start();
            const c = instances[0];
            const read = Promise.withResolvers();
            c.deviceData.onSecondCall().returns(read.promise);
            c.sendCommand = sinon.stub().resolves({ cmd_id: 'B'.repeat(32), status: 2 });
            const poll = runtime.refresh();
            const press = runtime.handleStateChange('starline.0.openapi.devices.123.commands.heaterOff', {
                val: true, ack: false,
            });
            await Promise.resolve();
            sinon.assert.notCalled(c.sendCommand);
            if (outcome === 'stop') {
                await runtime.stop();
            }
            if (outcome === 'failure') {
                read.reject(new OpenApiError('NETWORK_ERROR'));
            } else {
                read.resolve({ device_id: '123', state: { arm: false } });
            }
            await Promise.all([poll, press]);
            assert.equal(c.sendCommand.callCount, outcome === 'success' ? 1 : 0);
            if (outcome === 'failure') {
                assert.equal(runtime.timer.ms, 60000);
            }
        });
    }
    it('recovers a lost session after a command without ever replaying the POST', async () => {
        adapter.config.openApiHeaterCommandsEnabled = true;
        await start();
        const c = instances[0];
        c.sendCommand = sinon.stub().rejects(new OpenApiError('AUTH_REQUIRED'));
        c.authenticate.onSecondCall().rejects(new OpenApiError('NETWORK_ERROR'));
        const id = 'starline.0.openapi.devices.123.commands.heaterOn';
        await runtime.handleStateChange(id, { val: true, ack: false });
        assert.equal(values.get('openapi.devices.123.commands.status').val, 'UNKNOWN');
        assert.equal(runtime.status, 'AUTH_REQUIRED');
        const pending = runtime.timer;
        await runtime.handleStateChange(id, { val: true, ack: false });
        assert.equal(runtime.timer, pending);
        await fireRecovery();
        assert.equal(runtime.status, 'NETWORK_ERROR');
        await fireRecovery();
        assert.equal(runtime.status, 'CONNECTED');
        sinon.assert.calledThrice(c.authenticate);
        sinon.assert.calledOnce(c.sendCommand);
        assert.equal(runtime.timer.ms, 180000);
        assert.equal(values.get('openapi.devices.123.commands.status').val, 'UNKNOWN');
    });
    it('does not request capabilities or send anything with all permissions disabled', async () => {
        await start();
        const c = instances[0];
        c.sendCommand = sinon.stub();
        await runtime.handleStateChange('starline.0.openapi.devices.123.commands.heaterOn', { val: true, ack: false });
        sinon.assert.notCalled(c.controls);
        sinon.assert.notCalled(c.sendCommand);
        assert.equal([...values.keys()].some(id => id.includes('.commands.')), false);
    });
    it('never retries a rejected initial login', async () => {
        Client = class extends Client {
            constructor(options) {
                super(options);
                this.authenticate.rejects(new OpenApiError('AUTH_REQUIRED'));
            }
        };
        await start();
        assert.equal(runtime.timer, undefined);
        sinon.assert.calledOnce(instances[0].authenticate);
    });
    it('clears only its own connection and client at shutdown', async () => {
        await start();
        await runtime.stop();
        assert.equal(values.get('openapi.info.connection').val, false);
        sinon.assert.calledOnce(instances[0].close);
    });
});
