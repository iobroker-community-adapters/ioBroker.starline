'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { VehicleCommands } = require('./load')('commands');
const { OpenApiError } = require('./load')('client');

describe('position-only vehicle commands', () => {
    let runtime, commands, values;
    const cmd_id = 'A'.repeat(32);
    const key = name => `devices.123.commands.${name}`;
    const value = name => values.get(key(name))?.val;
    beforeEach(async () => {
        values = new Map();
        runtime = {
            adapter: {
                config: { openApiPositionRequestsEnabled: true },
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
                controls: sinon.stub().resolves({ update_position: {} }),
                updatePosition: sinon.stub().resolves({ cmd_id, status: 1 }),
                positionCommandStatus: sinon.stub().resolves({ cmd_id, status: 2 }),
                budget: { snapshot: () => ({ remaining: 100 }) },
            },
            pollDevice: sinon.stub().resolves(),
            schedule: sinon.stub(),
            failure: sinon.stub().resolves(),
        };
        runtime.adapter.clearTimeout = sinon.stub();
        commands = new VehicleCommands(runtime);
        await commands.initialize([{ device_id: 123 }]);
    });
    afterEach(() => commands.stop());
    it('sends one position request, waits for completion and then reads the device', async () => {
        await commands.execute('123');
        sinon.assert.calledOnceWithExactly(runtime.client.updatePosition, '123');
        sinon.assert.calledOnceWithExactly(runtime.client.positionCommandStatus, '123', cmd_id);
        sinon.assert.calledOnceWithExactly(runtime.pollDevice, '123');
        assert.equal(value('status'), 'SUCCEEDED');
        assert.equal(value('providerStatus'), 2);
        assert.equal(value('updatePosition'), false);
    });
    it('keeps acceptance pending until the provider confirms execution', async () => {
        runtime.options.commandWait.callsFake(async () => {
            assert.equal(value('status'), 'PENDING');
            sinon.assert.notCalled(runtime.pollDevice);
        });
        await commands.execute('123');
    });
    it('ignores unknown devices without issuing requests', async () => {
        await commands.execute('456');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('never sends when the option is disabled, including stale writable objects', async () => {
        runtime.adapter.config.openApiPositionRequestsEnabled = false;
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'DISABLED');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('fails closed when the capability disappears before sending', async () => {
        runtime.client.controls.resolves({ arm: {} });
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'UNSUPPORTED');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('does not treat a malformed capability entry as permission to send', async () => {
        runtime.client.controls.resolves({ update_position: null });
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'UNSUPPORTED');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('does not expose a writable button for unsupported devices', async () => {
        runtime.client.controls.resolves({});
        await commands.initialize([{ device_id: 456 }]);
        assert.equal(values.get('devices.456.commands.updatePosition').common.write, false);
        await commands.execute('456');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('rejects concurrent and rapid repeated requests without sending twice', async () => {
        /** @type {any} */
        let finish;
        runtime.client.updatePosition.callsFake(
            () =>
                new Promise(resolve => {
                    finish = resolve;
                }),
        );
        const first = commands.execute('123');
        while (!finish) {
            await Promise.resolve();
        }
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'BUSY');
        finish({ cmd_id, status: 2 });
        await first;
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'COOLDOWN');
        sinon.assert.calledOnce(runtime.client.updatePosition);
    });
    it('reserves quota for status checks and a data read before submitting', async () => {
        runtime.client.budget.snapshot = () => ({ remaining: 11 });
        await commands.execute('123');
        assert.equal(value('lastRejection'), 'INSUFFICIENT_COMMAND_BUDGET');
        sinon.assert.notCalled(runtime.client.updatePosition);
    });
    it('does not retry or fall back after an uncertain POST result', async () => {
        runtime.client.updatePosition.rejects(new OpenApiError('NETWORK_ERROR'));
        await commands.execute('123');
        assert.equal(value('status'), 'UNKNOWN');
        assert.equal(value('lastError'), 'NETWORK_ERROR');
        sinon.assert.calledOnce(runtime.client.updatePosition);
        sinon.assert.notCalled(runtime.client.positionCommandStatus);
    });
    it('does not follow a different command returned while the vehicle is busy', async () => {
        runtime.client.updatePosition.rejects(new OpenApiError('COMMAND_CONFLICT'));
        await commands.execute('123');
        assert.equal(value('status'), 'CONFLICT');
        sinon.assert.notCalled(runtime.client.positionCommandStatus);
    });
    it('bounds pending command checks and leaves the outcome unknown', async () => {
        runtime.client.positionCommandStatus.resolves({ cmd_id, status: 1 });
        await commands.execute('123');
        assert.equal(runtime.client.positionCommandStatus.callCount, 6);
        assert.equal(value('status'), 'UNKNOWN_TIMEOUT');
        sinon.assert.calledOnce(runtime.client.updatePosition);
        sinon.assert.notCalled(runtime.pollDevice);
    });
    for (const [status, label] of [
        [0, 'UNKNOWN'],
        [3, 'DEVICE_ERROR'],
        [4, 'OFFLINE'],
        [5, 'DEVICE_TIMEOUT'],
        [6, 'EXPIRED'],
    ]) {
        it(`reports provider status ${status} as ${label} without claiming success`, async () => {
            runtime.client.updatePosition.resolves({ cmd_id, status });
            await commands.execute('123');
            assert.equal(value('status'), label);
            sinon.assert.notCalled(runtime.pollDevice);
        });
    }
    it('preserves confirmed success when the following data read fails', async () => {
        runtime.pollDevice.rejects(new OpenApiError('NETWORK_ERROR'));
        await commands.execute('123');
        assert.equal(value('status'), 'SUCCEEDED');
        assert.equal(value('dataRefreshError'), 'NETWORK_ERROR');
    });
    it('never replays an interrupted command on restart', async () => {
        values.set(key('status'), { val: 'PENDING' });
        values.set(key('updatePosition'), { val: true, ack: false });
        const restarted = new VehicleCommands(runtime);
        await restarted.initialize([{ device_id: 123 }]);
        assert.equal(value('status'), 'UNKNOWN_RESTART');
        assert.equal(value('updatePosition'), false);
        sinon.assert.notCalled(runtime.client.updatePosition);
        restarted.stop();
    });
    it('does not poll or read the vehicle after shutdown', async () => {
        runtime.options.commandWait.callsFake(async () => {
            runtime.stopped = true;
            commands.stop();
        });
        await commands.execute('123');
        sinon.assert.notCalled(runtime.client.positionCommandStatus);
        sinon.assert.notCalled(runtime.pollDevice);
    });
});
