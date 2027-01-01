'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { VehicleCommands } = require('./load')('commands');
const { StarlineOpenApiClient, OpenApiError, DAY } = require('./load')('client');
const { COMMANDS } = require('./load')('command-types');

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
const cmd_id = 'B'.repeat(32);

describe('independent OpenAPI vehicle actions', () => {
    let runtime, commands, values;
    const value = key => values.get(`devices.123.commands.${key}`)?.val;
    beforeEach(async () => {
        values = new Map();
        runtime = {
            adapter: {
                config: Object.fromEntries(Object.values(COMMANDS).map(action => [action.option, true])),
                getObjectAsync: async id => values.get(id.replace(/^openapi\./, '')),
                getStateAsync: async id => values.get(id.replace(/^openapi\./, '')),
            },
            options: { commandWait: sinon.stub().resolves() },
            clock: () => 1800000000000,
            busy: false,
            stopped: false,
            status: 'CONNECTED',
            state: async (id, val, type, role, q, common) => values.set(id, { val, ack: true, common }),
            client: {
                controls: sinon.stub().resolves({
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
                }),
                sendCommand: sinon.stub().resolves({ cmd_id, status: 1 }),
                commandStatus: sinon.stub().resolves({ cmd_id, status: 2 }),
                budget: { snapshot: () => ({ remaining: 100 }) },
            },
            pollDevice: sinon.stub().resolves(),
            schedule: sinon.stub(),
            failure: sinon.stub().resolves(),
        };
        runtime.adapter.config.openApiEmergencyPin = '0123';
        runtime.adapter.clearTimeout = sinon.stub();
        commands = new VehicleCommands(runtime);
        await commands.initialize([{ device_id: 123 }]);
    });
    it('creates only enabled groups and revokes existing buttons on restart', async () => {
        runtime.adapter.config = { openApiSecurityCommandsEnabled: true };
        runtime.client.controls.resolves({ arm: {}, poke: {} });
        runtime.client.controls.resetHistory();
        await commands.initialize([{ device_id: 456 }]);
        await commands.initialize([{ device_id: 456 }]);
        const prefix = 'devices.456.commands.';
        assert.equal(values.get(prefix + 'arm').common.write, true);
        assert.equal(values.get(prefix + COMMANDS.arm.supported).val, true);
        for (const key of ['armQuiet', 'soundHorn', 'serviceModeOn']) {
            assert.equal(values.has(prefix + COMMANDS[key].supported), false);
            await commands.execute('456', key);
            assert.equal(values.has(prefix + key), false);
        }
        runtime.adapter.config = {};
        const restarted = new VehicleCommands(runtime);
        await restarted.initialize([{ device_id: 456 }]);
        assert.equal(values.get(prefix + 'arm').common.write, false);
        assert.equal(values.get(prefix + 'arm').val, false);
        assert.equal(values.get(prefix + 'status').val, 'DISABLED');
        restarted.stop();
        sinon.assert.calledOnce(runtime.client.controls);
        sinon.assert.notCalled(runtime.client.sendCommand);
    });
    it('keeps unknown support distinct from unsupported and never queries a read-only device', async () => {
        runtime.adapter.config = {};
        runtime.client.controls.resetHistory();
        await commands.initialize([{ device_id: 456 }]);
        sinon.assert.notCalled(runtime.client.controls);
        assert.equal(values.has('devices.456.commands.soundHornSupported'), false);
        runtime.adapter.config.openApiHornEnabled = true;
        runtime.client.controls.rejects(new Error('offline'));
        await commands.initialize([{ device_id: 457 }]);
        assert.equal(values.get('devices.457.commands.soundHornSupported').val, null);
        assert.equal(values.get('devices.457.commands.soundHorn').common.write, false);
        assert.equal(values.get('devices.457.commands.status').val, 'CAPABILITY_ERROR');
        runtime.client.controls.resolves({ poke: {} });
        await commands.initialize([{ device_id: 457 }]);
        await commands.initialize([{ device_id: 457 }]);
        assert.equal(values.get('devices.457.commands.status').val, 'IDLE');
        assert.equal(values.get('devices.457.commands.soundHorn').common.write, true);
        sinon.assert.calledTwice(runtime.client.controls);
        sinon.assert.notCalled(runtime.client.sendCommand);
    });
    afterEach(() => commands.stop());
    for (const key of actions) {
        it(`sends ${key} once, verifies completion, reads data and resets its button`, async () => {
            await commands.execute('123', key);
            const command = COMMANDS[key].variants[0];
            sinon.assert.calledOnceWithExactly(
                runtime.client.sendCommand,
                '123',
                command,
                ...(command.type === 'hijack' ? ['0123'] : []),
            );
            sinon.assert.calledOnceWithExactly(runtime.client.commandStatus, '123', cmd_id, command);
            sinon.assert.calledOnceWithExactly(runtime.pollDevice, '123');
            assert.equal(value(key), false);
            assert.equal(value('lastAction'), key);
            assert.equal(value('lastCommandValue'), command.value);
            assert.equal(value('status'), 'SUCCEEDED');
        });
        it(`enforces the independent ${key} option even for an old writable button`, async () => {
            runtime.adapter.config[COMMANDS[key].option] = false;
            await commands.execute('123', key);
            assert.equal(value('lastRejection'), 'DISABLED');
            sinon.assert.notCalled(runtime.client.sendCommand);
        });
    }
    it('leaves a pending connection recovery timer intact when a button is pressed offline', async () => {
        runtime.timer = {};
        runtime.status = 'API_ERROR';
        await commands.execute('123', 'updatePosition');
        assert.equal(value('lastRejection'), 'NOT_CONNECTED');
        assert.equal(value('updatePosition'), false);
        sinon.assert.notCalled(runtime.adapter.clearTimeout);
        sinon.assert.notCalled(runtime.schedule);
        sinon.assert.notCalled(runtime.client.sendCommand);
    });
    it('lets engineStop interrupt pending tracking without sending the first command again', async () => {
        const waiting = Promise.withResolvers();
        runtime.options.commandWait.onFirstCall().callsFake(() => {
            waiting.resolve(undefined);
            return new Promise(() => {});
        });
        runtime.client.sendCommand.onSecondCall().resolves({ cmd_id: 'C'.repeat(32), status: 2 });
        const start = commands.execute('123', 'engineStart');
        await waiting.promise;
        await commands.execute('123', 'engineStop');
        await start;
        sinon.assert.calledTwice(runtime.client.sendCommand);
        sinon.assert.notCalled(runtime.client.commandStatus);
        assert.equal(value('lastAction'), 'engineStop');
        assert.equal(value('lastCommandId'), 'C'.repeat(32));
        assert.equal(value('status'), 'SUCCEEDED');
        sinon.assert.calledOnce(runtime.pollDevice);
    });
    it('waits for tracking without overlapping submissions', async () => {
        const status = Promise.withResolvers();
        const started = Promise.withResolvers();
        runtime.client.commandStatus.onFirstCall().callsFake(() => {
            started.resolve(undefined);
            return status.promise;
        });
        const first = commands.execute('123', 'heaterOff');
        await started.promise;
        const second = commands.execute('123', 'disarm');
        sinon.assert.calledOnce(runtime.client.sendCommand);
        status.resolve({ cmd_id, status: 2 });
        await Promise.all([first, second]);
        sinon.assert.calledTwice(runtime.client.sendCommand);
        assert.equal(value('lastAction'), 'disarm');
        assert.equal(value('status'), 'SUCCEEDED');
    });
    it('retries transient status reads within the original six checks without replaying the POST', async () => {
        runtime.client.commandStatus.onFirstCall().rejects(new OpenApiError('NETWORK_ERROR'));
        await commands.execute('123', 'heaterOff');
        sinon.assert.calledOnce(runtime.client.sendCommand);
        sinon.assert.calledTwice(runtime.client.commandStatus);
        assert.deepEqual(runtime.client.commandStatus.firstCall.args, runtime.client.commandStatus.secondCall.args);
        assert.equal(value('status'), 'SUCCEEDED');
        assert.equal(value('lastError'), '');
    });
    it('bounds repeated status read failures and reports an unknown outcome', async () => {
        runtime.client.commandStatus.rejects(new OpenApiError('NETWORK_ERROR'));
        await commands.execute('123', 'heaterOn');
        sinon.assert.calledOnce(runtime.client.sendCommand);
        assert.equal(runtime.client.commandStatus.callCount, 6);
        assert.equal(value('status'), 'UNKNOWN_TIMEOUT');
        assert.equal(value('lastError'), 'NETWORK_ERROR');
    });
    it('does not retry a status read after a lost session', async () => {
        runtime.client.commandStatus.rejects(new OpenApiError('AUTH_REQUIRED'));
        await commands.execute('123', 'heaterOn');
        sinon.assert.calledOnce(runtime.client.commandStatus);
        sinon.assert.calledOnce(runtime.failure);
        assert.equal(value('status'), 'UNKNOWN');
    });
    it('can stop heating immediately after a completed start but blocks a repeated start', async () => {
        await commands.execute('123', 'heaterOn');
        await commands.execute('123', 'heaterOff');
        sinon.assert.calledTwice(runtime.client.sendCommand);
        assert.deepEqual(runtime.client.sendCommand.secondCall.args[1], { type: 'webasto', value: 0 });
        await commands.execute('123', 'heaterOn');
        assert.equal(value('lastRejection'), 'COOLDOWN');
        sinon.assert.calledTwice(runtime.client.sendCommand);
        const restarted = new VehicleCommands(runtime);
        await restarted.initialize([{ device_id: 123 }]);
        await restarted.execute('123', 'heaterOn');
        assert.equal(value('lastRejection'), 'COOLDOWN');
        sinon.assert.calledTwice(runtime.client.sendCommand);
        restarted.stop();
    });
    it('does not apply the migrated position cooldown to a preceding balance request', async () => {
        await commands.execute('123', 'requestBalance');
        runtime.client.updatePosition = sinon.stub().resolves({ cmd_id, status: 2 });
        await commands.execute('123');
        sinon.assert.calledOnceWithExactly(runtime.client.updatePosition, '123');
        assert.equal(value('lastAction'), 'updatePosition');
    });
    it('can disarm after a completed arm without a shared direction cooldown', async () => {
        await commands.execute('123', 'arm');
        await commands.execute('123', 'disarm');
        sinon.assert.calledTwice(runtime.client.sendCommand);
        assert.deepEqual(runtime.client.sendCommand.secondCall.args[1], { type: 'arm', value: 0 });
    });
    it('chooses a supported explicit alias before sending and never tries alternatives after POST', async () => {
        runtime.client.controls.resolves({ webasto_off: {} });
        runtime.client.sendCommand.rejects(new OpenApiError('NETWORK_ERROR'));
        await commands.execute('123', 'heaterOff');
        sinon.assert.calledOnceWithExactly(runtime.client.sendCommand, '123', { type: 'webasto_off', value: 1 });
        assert.equal(value('status'), 'UNKNOWN');
        sinon.assert.notCalled(runtime.client.commandStatus);
    });
    it('rejects a conflicting active command without following or resending it', async () => {
        runtime.client.sendCommand.rejects(new OpenApiError('COMMAND_CONFLICT'));
        await commands.execute('123', 'requestBalance');
        assert.equal(value('status'), 'CONFLICT');
        sinon.assert.calledOnce(runtime.client.sendCommand);
        sinon.assert.notCalled(runtime.client.commandStatus);
    });
    it('checks capabilities again and does not infer a stop action from an on-only capability', async () => {
        runtime.client.controls.resolves({ webasto_on: {} });
        await commands.execute('123', 'heaterOff');
        assert.equal(value('lastRejection'), 'UNSUPPORTED');
        sinon.assert.notCalled(runtime.client.sendCommand);
    });
    it('ignores unknown action names and malformed capability entries', async () => {
        await commands.execute('123', 'hijack');
        await commands.execute('123', 'constructor');
        runtime.client.controls.resolves({ getbalance: [] });
        await commands.execute('123', 'requestBalance');
        assert.equal(value('lastRejection'), 'UNSUPPORTED');
        sinon.assert.notCalled(runtime.client.sendCommand);
    });
    it('serializes different vehicle actions with the existing runtime lock', async () => {
        /** @type {any} */
        let finish;
        runtime.client.sendCommand.callsFake(
            () =>
                new Promise(resolve => {
                    finish = resolve;
                }),
        );
        const pending = commands.execute('123', 'requestBalance');
        while (!finish) {
            await Promise.resolve();
        }
        await commands.execute('123', 'heaterOn');
        assert.equal(value('lastRejection'), 'BUSY');
        finish({ cmd_id, status: 2 });
        await pending;
        sinon.assert.calledOnce(runtime.client.sendCommand);
    });
    it('resets every new button on restart without executing any of them', async () => {
        for (const key of actions) {
            values.set(`devices.123.commands.${key}`, { val: true, ack: false });
        }
        values.set('devices.123.commands.status', { val: 'SENDING' });
        const restarted = new VehicleCommands(runtime);
        await restarted.initialize([{ device_id: 123 }]);
        for (const key of actions) {
            assert.equal(value(key), false);
        }
        assert.equal(value('status'), 'UNKNOWN_RESTART');
        sinon.assert.notCalled(runtime.client.sendCommand);
        restarted.stop();
    });
});

describe('allowlisted vehicle command HTTP protocol', () => {
    let client, fetch;
    beforeEach(() => {
        fetch = sinon.stub().callsFake(async (url, options) => {
            const command = options.method === 'POST' ? JSON.parse(options.body) : { type: 'getbalance', value: 1 };
            return new Response(JSON.stringify({ code: 200, device_id: '123', ...command, cmd_id, status: 2 }), {
                headers: { 'content-type': 'application/json' },
            });
        });
        client = new StarlineOpenApiClient({
            credentials: { appId: '', appSecret: '', login: '', password: '' },
            fetch,
        });
        client.cookie = 'slnet=test';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
    });
    afterEach(() => client.close());
    for (const key of actions) {
        for (const command of COMMANDS[key].variants) {
            it(`sends exactly ${JSON.stringify(command)} for ${key}`, async () => {
                assert.deepEqual(await client.sendCommand('123', command, '0123'), { cmd_id, status: 2 });
                assert.equal(fetch.firstCall.args[0], 'https://developer.starline.ru/json/v2/device/123/async');
                assert.deepEqual(
                    JSON.parse(fetch.firstCall.args[1].body),
                    command.type === 'hijack' ? { ...command, variables: { pin_code: '0123' } } : command,
                );
                assert.equal(fetch.firstCall.args[1].headers.Cookie, 'slnet=test');
                sinon.assert.calledOnce(fetch);
            });
        }
    }
    for (const command of [
        { type: 'getbalance', value: 3 },
        { type: 'ign', value: 2 },
        { type: 'flex_10', value: 1 },
        { type: 'panic', value: 0 },
        { type: 'arm_stop', value: 0 },
        { type: 'webasto', value: true },
        null,
    ]) {
        it(`rejects commands outside the implemented actions: ${JSON.stringify(command)}`, async () => {
            await assert.rejects(client.sendCommand('123', command), { message: 'INVALID_COMMAND' });
            sinon.assert.notCalled(fetch);
        });
    }
    it('refuses anti-hijack without a valid PIN before transport', async () => {
        for (const pin of [undefined, '', 'not-a-pin']) {
            await assert.rejects(client.sendCommand('123', { type: 'hijack', value: 1 }, pin), {
                message: 'INVALID_PIN',
            });
        }
        sinon.assert.notCalled(fetch);
    });
    it('requires matching type and direction in subsequent status responses', async () => {
        await assert.rejects(client.commandStatus('123', cmd_id, { type: 'arm', value: 0 }), {
            message: 'COMMAND_CONFLICT',
        });
        sinon.assert.calledOnce(fetch);
    });
});
