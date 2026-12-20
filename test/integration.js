const assert = require('node:assert/strict');
const path = require('node:path');
const { tests } = require('@iobroker/testing');

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite, it }) {
        suite('OpenAPI settings messages', getHarness => {
            it('answers status, login and CAPTCHA requests through the instance messagebox', async function () {
                this.timeout(30000);
                const harness = getHarness();
                await harness.enableSendTo();
                const ready = new Promise(resolve => {
                    harness.on('stateChange', (id, state) => {
                        if (id === 'starline.0.openapi.info.authStatus' && state?.val === 'DISABLED') {
                            resolve(true);
                        }
                    });
                });
                await harness.startAdapterAndWait();
                await ready;
                const send = command => new Promise(resolve => harness.sendTo('starline.0', command, {}, resolve));
                assert.deepEqual(await send('openApiStatus'), { text: 'DISABLED; devices: 0' });
                assert.deepEqual(await send('openApiAuthenticate'), { error: 'DISABLED' });
                assert.deepEqual(await send('openApiCaptcha'), { error: 'NO_CAPTCHA' });
            });
        });
    },
});
