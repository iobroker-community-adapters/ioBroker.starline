'use strict';

const assert = require('node:assert/strict');
const sinon = require('sinon');
const { loadAdapter, settle, starlineServer, fullDevice } = require('./helpers');
const jsonConfig = require('../../admin/jsonConfig.json');
const ioPackage = require('../../io-package.json');

const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];
const COMMAND = '/device/12345/executeCommand';

describe('device manager', () => {
    let nextId;

    beforeEach(() => {
        nextId = 1;
    });

    /**
     * Starts an adapter with StarLine Web against the simulated server.
     *
     * @param {any} [answer] answer to a command
     * @param {any[]} [devices] vehicles in the list
     */
    async function start(answer = { body: '{"state":1}' }, devices = [fullDevice()]) {
        const server = starlineServer({ result: 1, answer: { devices } }, { 'POST /device/': answer });
        const adapter = loadAdapter({ https: server }).createAdapter();
        Object.assign(adapter.config, { login: 'user', password: 'secret', interval: '30000' });
        await adapter.trigger('ready');
        await settle();
        return { adapter, server };
    }

    /**
     * Sends a message like admin and returns all answers.
     *
     * @param {any} adapter adapter
     * @param {string} command command of the message
     * @param {any} [message] content of the message
     */
    async function send(adapter, command, message) {
        const _id = nextId++;
        const callback = { id: _id };
        adapter.sendTo.resetHistory();
        await adapter.trigger('message', { _id, command, message, from: 'system.adapter.admin.0', callback });
        await settle();
        return { _id, answers: adapter.sendTo.args.map(args => args[2]) };
    }

    async function loadCards(adapter) {
        const { answers } = await send(adapter, 'dm:loadDevices');
        return answers.flatMap(answer => answer.add ?? []);
    }

    /** Runs an action, closes the message it shows and returns the message and the last answer */
    async function run(adapter, deviceId, actionId) {
        const { _id, answers } = await send(adapter, 'dm:deviceAction', { deviceId, actionId });
        const { answers: last } = await send(adapter, 'dm:actionProgress', { origin: _id });
        return { message: answers[0]?.message, last: last.at(-1) };
    }

    const commands = server => server.calls.filter(call => call.path.endsWith('/executeCommand'));

    it('is declared for admin and has a translated tab', () => {
        assert.equal(ioPackage.common.supportedMessages.deviceManager, true);
        const tab = jsonConfig.items._vehicles;
        assert.equal(tab.items._dm.type, 'deviceManager');
        for (const language of LANGUAGES) {
            assert.ok(require(`../../admin/i18n/${language}.json`)[tab.label], language);
        }
    });

    it('answers the request for the instance', async () => {
        const { adapter } = await start();
        const { answers } = await send(adapter, 'dm:instanceInfo');
        assert.equal(answers[0].apiVersion, 'v3');
        assert.equal(answers[0].identifierLabel.de, 'Geräte-ID');
    });

    it('shows a vehicle with live states', async () => {
        const { adapter } = await start();
        const [card, ...others] = await loadCards(adapter);

        assert.deepEqual(others, []);
        assert.equal(card.id, 'car');
        assert.equal(card.name, 'car');
        assert.equal(card.identifier, '12345');
        assert.equal(card.status.connection.stateId, 'starline.0.car.status');
        assert.equal(card.status.warning.stateId, 'starline.0.car.car_state.alarm');
        assert.deepEqual(
            card.indicators.map(indicator => indicator.value.stateId),
            ['arm', 'door', 'trunk', 'hood'].map(key => `starline.0.car.car_state.${key}`),
        );
        const rows = Object.values(card.customInfo.schema.items);
        assert.deepEqual(
            rows.map(row => row.oid),
            ['car.battery', 'car.ctemp', 'car.etemp', 'car.gsm_lvl', 'car.balance'],
        );
        for (const id of [
            card.status.connection.stateId,
            card.status.warning.stateId,
            ...card.indicators.map(indicator => indicator.value.stateId),
            ...rows.map(row => `starline.0.${row.oid}`),
        ]) {
            assert.ok(adapter.objects[id.replace('starline.0.', '')], `${id} does not exist`);
        }
    });

    it('uses icons that admin can draw and names the open part', async () => {
        const { adapter } = await start();
        const [card] = await loadCards(adapter);
        const icons = [...card.actions, ...card.indicators[0].levels.slice(0, 2)].map(({ icon }) => icon);
        assert.equal(new Set(icons).size, 2);
        for (const icon of icons) {
            const [head, data] = icon.split(',');
            assert.equal(head, 'data:image/svg+xml;base64');
            assert.match(Buffer.from(data, 'base64').toString(), /^<svg .*currentColor.*<\/svg>$/);
        }
        assert.equal(card.indicators[1].text.de, 'Türen: offen');
    });

    it('does not show an unknown status as disarmed', async () => {
        const { adapter } = await start();
        const [card] = await loadCards(adapter);
        const { value, levels, hideIfEmpty } = card.indicators[0];

        assert.equal(hideIfEmpty, false);
        assert.deepEqual(value.mapping, { true: 'armed', 1: 'armed', false: 'disarmed', 0: 'disarmed' });
        // the last level has no condition and takes every other value
        assert.equal(levels.at(-1).value, undefined);
        assert.equal(levels.at(-1).text.en, 'Unknown');
    });

    it('asks for a confirmation with the name of the vehicle before both actions', async () => {
        const { adapter } = await start(undefined, [fullDevice('My $& car')]);
        const [card] = await loadCards(adapter);

        assert.deepEqual(
            card.actions.map(action => action.id),
            ['arm', 'disarm'],
        );
        for (const { confirmation, timeout, disabled } of card.actions) {
            assert.deepEqual(Object.keys(confirmation).sort(), LANGUAGES);
            for (const text of Object.values(confirmation)) {
                assert.ok(text.includes('"My $& car"') && !text.includes('%s'), text);
            }
            // longer than the timeout of the request to StarLine
            assert.ok(timeout > 60_000);
            assert.ok(!disabled);
        }
    });

    it('has no control that changes the vehicle without a confirmation', async () => {
        const { adapter } = await start();
        const [card] = await loadCards(adapter);
        const { answers } = await send(adapter, 'dm:deviceDetails', 'car');

        assert.equal(card.controls, undefined);
        const rows = [card.customInfo.schema, answers[0].schema].flatMap(schema => Object.values(schema.items));
        assert.ok(rows.length > 10);
        for (const row of rows) {
            assert.equal(row.control, 'text', row.oid);
            assert.ok(!row.oid.includes('control'), row.oid);
        }
        const text = oid => rows.find(row => row.oid === oid).falseText.en;
        assert.equal(text('car.car_state.door'), 'closed');
        assert.equal(text('car.car_state.run'), 'No');
    });

    for (const [action, value] of [
        ['arm', 1],
        ['disarm', 0],
    ]) {
        it(`sends the command to ${action}`, async () => {
            const { adapter, server } = await start();
            await loadCards(adapter);
            assert.equal(commands(server).length, 0);

            const { message, last } = await run(adapter, 'car', action);

            assert.deepEqual(
                commands(server).map(call => [call.path, call.body]),
                [[COMMAND, `action=arm&value=${value}&password=`]],
            );
            assert.match(message.en, /accepted/);
            assert.equal(last.result.refresh, 'none');
            // the status comes from the vehicle and is not assumed
            assert.equal(adapter.states['car.car_state.arm'].val, true);
        });
    }

    it('sends the command to the vehicle of the card', async () => {
        const { adapter, server } = await start(undefined, [fullDevice('one', 1), fullDevice('two', 2)]);
        assert.equal((await loadCards(adapter)).length, 2);
        await run(adapter, 'two', 'disarm');
        assert.deepEqual(
            commands(server).map(call => call.path),
            ['/device/2/executeCommand'],
        );
    });

    for (const [title, answer, reason] of [
        ['a rejected command', { body: '{"state":0,"desc":{"action":["busy"]}}' }, /failed: busy$/],
        ['an error status', { statusCode: 400, body: '{"message":"execFailed"}' }, /failed: execFailed \(status 400\)$/],
        ['an unexpected answer', { statusCode: 502, body: '<html>' }, /failed: Unexpected answer \(status 502\)$/],
        ['a broken connection', new Error('ECONNRESET'), /failed: Error: ECONNRESET$/],
    ]) {
        it(`reports ${title}`, async () => {
            const { adapter } = await start(answer);
            await loadCards(adapter);
            const { message, last } = await run(adapter, 'car', 'arm');
            assert.match(message.en, /** @type {RegExp} */ (reason));
            assert.equal(last.result.refresh, 'none');
        });
    }

    it('shows stored vehicles as disconnected and sends nothing without StarLine Web', async () => {
        const { createAdapter, https } = loadAdapter();
        const adapter = createAdapter();
        adapter.states = {
            'car.device_id': { val: 12345 },
            'openapi.devices.123.device_id': { val: '123' },
        };
        const cards = await loadCards(adapter);
        assert.deepEqual(
            cards.map(card => [card.id, card.identifier, card.status.connection]),
            [['car', '12345', 'disconnected']],
        );

        const { message } = await run(adapter, 'car', 'disarm');
        assert.match(message.en, /not sent/);
        sinon.assert.notCalled(https.request);
    });

    it('answers with an empty list when StarLine Web is off and OpenAPI has no vehicles', async () => {
        const adapter = loadAdapter().createAdapter();
        Object.assign(adapter.config, { legacyEnabled: false });
        adapter.states = { 'car.device_id': { val: 12345 } };
        assert.deepEqual(await loadCards(adapter), []);
    });

    it('shows a vehicle of both connections once and an OpenAPI vehicle read only', async () => {
        const { adapter } = await start();
        const ids = ['12345', '777'];
        sinon.stub(adapter.openApi, 'deviceIds').get(() => ids);
        sinon.stub(adapter.openApi, 'connected').get(() => true);
        adapter.states['openapi.devices.777.alias'] = { val: 'Second' };
        adapter.states['openapi.devices.777.common.battery'] = { val: 12.4 };
        adapter.objects['openapi.devices.777.common.battery'] = { type: 'state', common: { name: 'Battery' } };

        const cards = await loadCards(adapter);

        assert.deepEqual(
            cards.map(card => [card.id, card.name]),
            [
                ['car', 'car'],
                ['openapi.devices.777', 'Second'],
            ],
        );
        const card = cards[1];
        assert.ok(!card.actions?.length);
        assert.equal(card.status.connection.stateId, 'starline.0.openapi.devices.777.online');
        assert.equal(card.indicators[0].value.stateId, 'starline.0.openapi.devices.777.state.arm');
        assert.deepEqual(
            Object.values(card.customInfo.schema.items).map(row => row.oid),
            ['openapi.devices.777.common.battery'],
        );
    });

    it('leaves the messages of the OpenAPI settings alone', async () => {
        const { adapter } = await start();
        const { answers } = await send(adapter, 'openApiStatus');
        assert.ok(answers.length <= 1);
        assert.deepEqual(await send(adapter, 'unknown').then(result => result.answers), []);
    });
});
