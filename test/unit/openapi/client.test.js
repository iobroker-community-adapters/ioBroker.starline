'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { createHash } = require('node:crypto');
const { StarlineOpenApiClient, RequestBudget, OpenApiError, AuthChallenge, DAY } = require('./load')('client');

const credentials = {
    appId: 'app-test',
    appSecret: 'secret-test',
    login: 'test@example.invalid',
    password: 'password-test',
};
const reply = (data, headers = {}, status = 200) =>
    new Response(JSON.stringify(data), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    });

describe('Open API client using stubbed HTTP', () => {
    let fetch;
    let client;
    beforeEach(() => {
        fetch = sinon.stub();
        client = new StarlineOpenApiClient({ credentials, fetch });
    });
    afterEach(() => client.close());

    function successfulLogin() {
        fetch.onCall(0).resolves(reply({ state: 1, desc: { code: 'code-test' } }));
        fetch.onCall(1).resolves(reply({ state: 1, desc: { token: 'app-token-test' } }));
        fetch.onCall(2).resolves(reply({ state: 1, desc: { user_token: 'user-token-test' } }));
        fetch
            .onCall(3)
            .resolves(reply({ code: 200, user_id: '100' }, { 'set-cookie': 'slnet=session-test; Path=/; HttpOnly' }));
    }
    it('authenticates app and user with documented hashes and a separate session cookie', async () => {
        successfulLogin();
        await client.authenticate();
        const digest = value => createHash('md5').update(value).digest('hex');
        assert.equal(new URL(fetch.firstCall.args[0]).searchParams.get('secret'), digest(credentials.appSecret));
        assert.equal(
            new URL(fetch.secondCall.args[0]).searchParams.get('secret'),
            digest(credentials.appSecret + 'code-test'),
        );
        const body = new URLSearchParams(fetch.thirdCall.args[1].body);
        assert.equal(body.get('pass'), createHash('sha1').update(credentials.password).digest('hex'));
        assert.equal(fetch.thirdCall.args[1].headers.token, 'app-token-test');
        assert.equal(client.cookie, 'slnet=session-test');
        assert.equal(client.userId, '100');
    });
    it('does not report a renewal when the user token is rejected', async () => {
        successfulLogin();
        const onRenewed = sinon.spy();
        client = new StarlineOpenApiClient({ credentials, fetch, onRenewed });
        await client.authenticate();
        client.sessionExpires = 0;
        fetch.onCall(4).resolves(reply({ code: 401 }));
        await assert.rejects(client.deviceData('123'), { code: 'AUTH_REQUIRED' });
        sinon.assert.notCalled(onRenewed);
    });
    it('never sends a request for incomplete credentials', async () => {
        client.credentials = { ...credentials, appSecret: '' };
        await assert.rejects(client.authenticate(), { message: 'MISSING_CREDENTIALS' });
        sinon.assert.notCalled(fetch);
    });
    it('stops at MFA and can continue without creating another app token', async () => {
        successfulLogin();
        fetch.onCall(2).resolves(reply({ state: 2, desc: { phone: '***60' } }));
        await assert.rejects(client.authenticate(), { message: 'MFA_REQUIRED' });
        fetch.onCall(3).resolves(reply({ state: 1, desc: { user_token: 'user-token-test' } }));
        fetch.onCall(4).resolves(reply({ code: 200, user_id: '100' }, { 'set-cookie': 'slnet=session-test; Path=/' }));
        await client.authenticate({ mfaCode: '123456' });
        assert.equal(new URLSearchParams(fetch.getCall(3).args[1].body).get('smsCode'), '123456');
        assert.equal(fetch.callCount, 5);
    });
    it('keeps the CAPTCHA sid in memory and only exposes a StarLine HTTPS image URL', async () => {
        successfulLogin();
        fetch.onCall(2).resolves(
            reply({
                state: 0,
                desc: { captchaSid: 'sid-test', captchaImg: 'http://id.starline.ru/apiV3/captcha/test' },
            }),
        );
        try {
            await client.authenticate();
            throw new Error('Expected challenge');
        } catch (error) {
            if (!(error instanceof AuthChallenge)) {
                throw error;
            }
            assert.equal(/** @type {{code: string}} */ (error).code, 'CAPTCHA_REQUIRED');
            assert.equal(/** @type {{image: string}} */ (error).image, 'https://id.starline.ru/apiV3/captcha/test');
        }
        fetch.onCall(3).resolves(reply({ state: 1, desc: { user_token: 'user-token-test' } }));
        fetch.onCall(4).resolves(reply({ code: 200, user_id: '100' }, { 'set-cookie': 'slnet=session-test' }));
        await client.authenticate({ captchaCode: 'abcd' });
        const form = new URLSearchParams(fetch.getCall(3).args[1].body);
        assert.equal(form.get('captchaSid'), 'sid-test');
        assert.equal(form.get('captchaCode'), 'abcd');
    });
    it('does not forward arbitrary CAPTCHA URLs to the admin UI', async () => {
        successfulLogin();
        fetch
            .onCall(2)
            .resolves(reply({ state: 0, desc: { captchaSid: 'sid', captchaImg: 'https://other.invalid/image' } }));
        try {
            await client.authenticate();
            throw new Error('Expected challenge');
        } catch (error) {
            if (!(error instanceof AuthChallenge)) {
                throw error;
            }
            assert.equal(/** @type {{image: string}} */ (error).image, '');
        }
    });
    it('does not retry rejected app credentials', async () => {
        fetch.resolves(reply({ state: 0, desc: { message: 'Error secret' } }));
        await assert.rejects(client.authenticate(), { message: 'APP_AUTH_FAILED' });
        sinon.assert.calledOnce(fetch);
    });
    it('rejects a login without a usable session cookie', async () => {
        successfulLogin();
        fetch.onCall(3).resolves(reply({ code: 200, user_id: '100' }));
        await assert.rejects(client.authenticate(), { message: 'SESSION_COOKIE_MISSING' });
    });
    it('combines official device inventories and never mixes website cookies into requests', async () => {
        client.cookie = 'slnet=independent';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch
            .onCall(0)
            .resolves(reply({ code: 200, data: { devices: [{ device_id: 123 }, null, { device_id: '../bad' }] } }));
        fetch.onCall(1).resolves(reply({ code: 200, devices: [], shared_devices: [] }));
        assert.deepEqual(await client.listDevices(), [{ device_id: 123 }]);
        assert.equal(fetch.firstCall.args[0], 'https://developer.starline.ru/json/v1/user/100/deviceList');
        assert.equal(fetch.secondCall.args[0], 'https://developer.starline.ru/json/v2/user/100/user_info');
        assert.equal(fetch.firstCall.args[1].headers.Cookie, 'slnet=independent');
        assert.equal(fetch.secondCall.args[1].headers.Cookie, 'slnet=independent');
    });
    it('discovers older owned and shared devices when the modern inventory is empty', async () => {
        client.cookie = 'slnet=x';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch.onCall(0).resolves(reply({ code: 200, data: { devices: [] } }));
        fetch.onCall(1).resolves(
            reply({
                code: 200,
                devices: [{ device_id: 123 }],
                shared_devices: [null, { device_id: '456' }, { device_id: '../bad' }],
            }),
        );
        assert.deepEqual(await client.listDevices(), [{ device_id: 123 }, { device_id: '456' }]);
    });
    it('keeps devices from both inventories and deduplicates numeric IDs', async () => {
        client.cookie = 'slnet=x';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch.onCall(0).resolves(reply({ code: 200, data: { devices: [{ device_id: 123, alias: 'modern' }] } }));
        fetch.onCall(1).resolves(
            reply({
                code: 200,
                devices: [{ device_id: '123' }, { device_id: 456 }],
                shared_devices: [{ device_id: 456 }, { device_id: 789 }],
            }),
        );
        assert.deepEqual(await client.listDevices(), [
            { device_id: 123, alias: 'modern' },
            { device_id: 456 },
            { device_id: 789 },
        ]);
    });
    it('does not silently ignore malformed owned or shared device inventories', async () => {
        client.cookie = 'slnet=x';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch.onCall(0).resolves(reply({ code: 200, data: { devices: [] } }));
        fetch.onCall(1).resolves(reply({ code: 200, devices: [] }));
        await assert.rejects(client.listDevices(), { message: 'INVALID_DEVICE_LIST' });
    });
    it('does not turn a malformed device list into a successful empty list', async () => {
        client.cookie = 'slnet=x';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch.resolves(reply({ code: 200, data: {} }));
        await assert.rejects(client.listDevices(), { message: 'INVALID_DEVICE_LIST' });
    });
    it('invalidates an expired session instead of repeatedly using it', async () => {
        client.cookie = 'slnet=x';
        client.userId = '100';
        client.sessionExpires = Date.now() + DAY;
        fetch.resolves(reply({ code: 401 }));
        await assert.rejects(client.listDevices(), { message: 'AUTH_REQUIRED' });
        assert.equal(client.cookie, '');
    });
    it('does not leak URLs or provider errors containing credentials', async () => {
        fetch.rejects(new Error('secret-test password-test https://id.starline.ru/?secret=hash'));
        await assert.rejects(client.authenticate(), { message: /^NETWORK_ERROR$/ });
    });
    it('stops before using a nonnumeric device identifier', async () => {
        await assert.rejects(client.deviceData('../123'), { message: 'INVALID_DEVICE_ID' });
        sinon.assert.notCalled(fetch);
    });
    it('returns a quota error on HTTP 429', async () => {
        fetch.resolves(reply({}, {}, 429));
        await assert.rejects(client.authenticate(), { message: 'RATE_LIMITED' });
    });
    it('rejects calls after shutdown without any network traffic', async () => {
        client.close();
        await assert.rejects(client.request('id.starline.ru', '/test'), { message: 'STOPPED' });
        sinon.assert.notCalled(fetch);
    });
});

describe('persistent request budget', () => {
    it('blocks requests at the rolling limit even after restoration', async () => {
        const now = 2 * DAY;
        const persist = sinon.stub().resolves();
        const budget = new RequestBudget({ clock: () => now, limit: 50, history: Array(49).fill(now - 1000), persist });
        await budget.consume();
        await assert.rejects(budget.consume(), { message: 'QUOTA_EXHAUSTED' });
        assert.equal(budget.snapshot().used, 50);
        sinon.assert.calledOnce(persist);
    });
    it('expires old requests without resetting to a calendar day', async () => {
        const now = 2 * DAY;
        const budget = new RequestBudget({ clock: () => now, history: [now - DAY, now - 1] });
        assert.equal(budget.snapshot().used, 1);
    });
    it('does not reset request accounting if the system clock moves backwards', () => {
        const budget = new RequestBudget({ clock: () => DAY, history: [DAY + 1000] });
        assert.equal(budget.snapshot().used, 1);
    });
    it('does not exceed the limit when callers request concurrently', async () => {
        const budget = new RequestBudget({ limit: 50, history: Array(49).fill(Date.now()) });
        const result = await Promise.allSettled([budget.consume(), budget.consume()]);
        assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
    });
    it('does not send a request if quota persistence fails', async () => {
        const fetch = sinon.stub();
        const budget = new RequestBudget({
            persist: async () => {
                throw new OpenApiError('PERSIST_FAILED');
            },
        });
        const client = new StarlineOpenApiClient({ credentials, fetch, budget });
        await assert.rejects(client.authenticate(), { message: 'PERSIST_FAILED' });
        sinon.assert.notCalled(fetch);
    });
});

describe('OpenAPI answers that do not end', () => {
    /** An answer whose body fails or never ends, whatever happens to the signal */
    const answer = arrayBuffer => ({ status: 200, ok: true, headers: new Headers(), arrayBuffer });

    it('ends with a network error when the body hangs and fetch misses the abort', async () => {
        const fetch = sinon.stub().resolves(answer(() => new Promise(() => {})));
        const client = new StarlineOpenApiClient({ credentials, fetch, timeout: 20 });
        await assert.rejects(client.authenticate(), { message: 'NETWORK_ERROR' });
    });
    it('reports a connection that breaks during the body as network error, not as invalid answer', async () => {
        const fetch = sinon.stub().resolves(answer(() => Promise.reject(new TypeError('terminated'))));
        const client = new StarlineOpenApiClient({ credentials, fetch });
        await assert.rejects(client.authenticate(), { message: 'NETWORK_ERROR' });
    });
    it('still reports an answer that is no JSON as invalid', async () => {
        const fetch = sinon.stub().resolves(answer(async () => new TextEncoder().encode('<html>').buffer));
        const client = new StarlineOpenApiClient({ credentials, fetch });
        await assert.rejects(client.authenticate(), { message: 'INVALID_RESPONSE' });
    });
});

describe('OpenAPI request lifecycle', () => {
    it('aborts an in-flight request without exposing the underlying error', async () => {
        let entered;
        const started = new Promise(resolve => {
            entered = resolve;
        });
        const fetch = sinon.stub().callsFake(
            (_url, options) =>
                new Promise((_resolve, reject) => {
                    options.signal.addEventListener('abort', () => reject(new Error('private URL and token')));
                    entered();
                }),
        );
        const client = new StarlineOpenApiClient({ credentials, fetch });
        const request = client.authenticate();
        await started;
        client.close();
        await assert.rejects(request, { message: 'STOPPED' });
        sinon.assert.calledOnce(fetch);
    });
    it('aborts a request that gets no answer within the timeout', async () => {
        const fetch = sinon.stub().callsFake(
            (_url, options) =>
                new Promise((_resolve, reject) => {
                    options.signal.addEventListener('abort', () => reject(new Error('private URL and token')));
                }),
        );
        const client = new StarlineOpenApiClient({ credentials, fetch, timeout: 20 });
        await assert.rejects(client.authenticate(), { message: 'NETWORK_ERROR' });
        sinon.assert.calledOnce(fetch);
    });
    it('replaces an expired session using the user token, without logging in again', async () => {
        let now = 0;
        const fetch = sinon.stub();
        fetch.onCall(0).resolves(reply({ state: 1, desc: { code: 'code' } }));
        fetch.onCall(1).resolves(reply({ state: 1, desc: { token: 'app-token' } }));
        fetch.onCall(2).resolves(reply({ state: 1, desc: { user_token: 'user-token' } }));
        fetch.onCall(3).resolves(reply({ code: 200, user_id: 100 }, { 'set-cookie': 'slnet=first' }));
        fetch.onCall(4).resolves(reply({ code: 200, user_id: 100 }, { 'set-cookie': 'slnet=renewed' }));
        fetch.onCall(5).resolves(reply({ code: 200, data: { position: {} } }));
        const onRenewed = sinon.spy();
        const client = new StarlineOpenApiClient({ credentials, fetch, clock: () => now, onRenewed });
        try {
            await client.authenticate();
            sinon.assert.notCalled(onRenewed);
            now = DAY;
            await client.deviceData('123');
            sinon.assert.calledOnceWithExactly(onRenewed);
            assert.equal(new URL(fetch.getCall(4).args[0]).pathname, '/json/v2/auth.slid');
            assert.equal(JSON.parse(fetch.getCall(4).args[1].body).slid_token, 'user-token');
            assert.equal(fetch.getCall(5).args[1].headers.Cookie, 'slnet=renewed');
            assert.equal(fetch.callCount, 6);
        } finally {
            client.close();
        }
    });
});
