'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { StarlineOpenApiClient, RequestBudget, DAY } = require('./load')('client');

describe('position command HTTP protocol', () => {
    let client, fetch;
    const cmd_id = 'A'.repeat(32);
    const payload = (extra = {}) => ({
        code: 200,
        device_id: '123',
        type: 'update_position',
        value: 1,
        cmd_id,
        status: 1,
        ...extra,
    });
    const reply = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    beforeEach(() => {
        fetch = sinon.stub().callsFake(async () => reply(payload()));
        client = new StarlineOpenApiClient({
            credentials: { appId: '', appSecret: '', login: '', password: '' },
            fetch,
        });
        client.cookie = 'slnet=test';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
    });
    afterEach(() => client.close());
    it('sends only the documented update_position body with the OpenAPI cookie and budget', async () => {
        const persist = sinon.stub().resolves();
        client.budget = new RequestBudget({ persist });
        assert.deepEqual(await client.updatePosition('123'), { cmd_id, status: 1 });
        assert.equal(fetch.firstCall.args[0], 'https://developer.starline.ru/json/v2/device/123/async');
        assert.equal(fetch.firstCall.args[1].method, 'POST');
        assert.deepEqual(JSON.parse(fetch.firstCall.args[1].body), { type: 'update_position', value: 1 });
        assert.equal(fetch.firstCall.args[1].headers.Cookie, 'slnet=test');
        await client.positionCommandStatus('123', cmd_id);
        assert.equal(fetch.secondCall.args[1].method, 'GET');
        assert.equal(client.budget.snapshot().used, 2);
        sinon.assert.calledTwice(persist);
    });
    it('rejects invalid device and command IDs before sending', async () => {
        await assert.rejects(client.updatePosition('../123'), { message: 'INVALID_DEVICE_ID' });
        await assert.rejects(client.positionCommandStatus('123', '../bad'), { message: 'INVALID_COMMAND_ID' });
        sinon.assert.notCalled(fetch);
    });
    for (const extra of [{ type: 'arm' }, { value: 0 }]) {
        it(`rejects a conflicting active command ${JSON.stringify(extra)}`, async () => {
            fetch.resolves(reply(payload(extra)));
            await assert.rejects(client.updatePosition('123'), { message: 'COMMAND_CONFLICT' });
            sinon.assert.calledOnce(fetch);
        });
    }
    for (const extra of [{ device_id: '456' }, { cmd_id: '../bad' }, { status: 9 }, { status: '2' }]) {
        it(`rejects malformed or mismatched results ${JSON.stringify(extra)}`, async () => {
            fetch.resolves(reply(payload(extra)));
            await assert.rejects(client.updatePosition('123'), { message: 'INVALID_COMMAND_RESPONSE' });
        });
    }
    it('rejects a status response for another command ID', async () => {
        fetch.resolves(reply(payload({ cmd_id: 'B'.repeat(32) })));
        await assert.rejects(client.positionCommandStatus('123', cmd_id), { message: 'INVALID_COMMAND_RESPONSE' });
    });
    it('does not retry a command after a network error or leak provider messages', async () => {
        fetch.rejects(new Error('secret account data'));
        await assert.rejects(client.updatePosition('123'), { message: /^NETWORK_ERROR$/ });
        sinon.assert.calledOnce(fetch);
    });
    it('rejects malformed capability responses', async () => {
        fetch.resolves(reply({ code: 200, controls: [] }));
        await assert.rejects(client.controls('123'), { message: 'INVALID_CONTROLS' });
    });
});
