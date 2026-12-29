'use strict';

// Stand-ins for @iobroker/adapter-core and node:https, so the compiled adapter in build/ runs
// without js-controller and without a connection to StarLine.

const { EventEmitter } = require('node:events');
const path = require('node:path');
const sinon = require('sinon');
const proxyquire = require('proxyquire').noCallThru();

const MAIN = path.join(__dirname, '..', '..', 'build', 'main.js');

/**
 * Creates a replacement for utils.Adapter. Every created adapter is pushed to `instances`.
 */
function createAdapterClass() {
    const instances = [];

    class FakeAdapter extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.name = options.name;
            this.namespace = `${options.name}.0`;
            this.config = { login: '', password: '', interval: 60000 };
            this.log = { debug: sinon.stub(), info: sinon.stub(), warn: sinon.stub(), error: sinon.stub() };
            /** Objects by ID, as the adapter wrote them */
            this.objects = {};
            /** Last state by ID, as the adapter wrote it */
            this.states = {};
            /** Timers created with this.setTimeout */
            this.timers = [];
            this.getStateAsync = sinon.spy(async id => this.states[id] ?? null);
            /** Only patterns with a leading `*.`; the result has full IDs like in js-controller */
            this.getStatesAsync = sinon.spy(async pattern =>
                Object.fromEntries(
                    Object.entries(this.states)
                        .filter(([id]) => id.endsWith(pattern.slice(1)))
                        .map(([id, state]) => [`${this.namespace}.${id}`, state]),
                ),
            );
            this.setStateAsync = sinon.spy(async (id, state) => this._storeState(id, state));
            this.setState = sinon.spy(async (id, val, ack) => this._storeState(id, { val, ack }));
            this.getObjectAsync = sinon.spy(async id => this.objects[id] ?? null);
            this.setObjectAsync = sinon.spy(async (id, obj) => {
                this.objects[id] = obj;
            });
            this.extendObjectAsync = sinon.spy(async (id, obj) => {
                const old = this.objects[id] ?? { common: {}, native: {} };
                this.objects[id] = {
                    ...old,
                    ...obj,
                    common: { ...old.common, ...obj.common },
                    native: { ...old.native, ...obj.native },
                };
            });
            /** Objects of other namespaces by ID, e.g. system.adapter.starline.0 */
            this.foreignObjects = {};
            this.getForeignObjectAsync = sinon.spy(async id => this.foreignObjects[id] ?? null);
            this.updateConfig = sinon.spy(async newConfig => {
                const id = `system.adapter.${this.namespace}`;
                const obj = this.foreignObjects[id] ?? { native: {} };
                // stands for the encryption of js-controller
                const encrypted = { ...newConfig, password: `$/aes-192-cbc:${newConfig.password}` };
                this.foreignObjects[id] = { ...obj, native: { ...obj.native, ...encrypted } };
            });
            this.setObjectNotExistsAsync = sinon.spy(async (id, obj) => {
                this.objects[id] ??= obj;
            });
            this.subscribeStatesAsync = sinon.stub().resolves();
            this.sendTo = sinon.stub();
            this.subscribeStates = sinon.stub();
            this.setTimeout = sinon.spy((callback, ms) => {
                const timer = { callback, ms, cleared: false };
                this.timers.push(timer);
                return timer;
            });
            this.clearTimeout = sinon.spy(timer => {
                if (timer) {
                    timer.cleared = true;
                }
            });
            instances.push(this);
        }

        _storeState(id, state) {
            // like js-controller: a state without val keeps the old value
            const old = this.states[id];
            this.states[id] = 'val' in state ? { ...state } : { ...state, val: old ? old.val : null };
        }

        /** Calls the handler of an event and waits for it */
        async trigger(event, ...args) {
            for (const listener of this.listeners(event)) {
                await listener(...args);
            }
        }

        /** Timers that are neither run nor cleared */
        pendingTimers() {
            return this.timers.filter(timer => !timer.cleared && !timer.done);
        }

        /** Runs a pending timer */
        async runTimer(timer) {
            timer.done = true;
            await timer.callback();
        }
    }

    return { FakeAdapter, instances };
}

/**
 * Creates a replacement for node:https. `respond` gets `{ method, path, headers, body }` and returns
 * `{ statusCode, headers, body }`, or an Error for a failed connection. With `hang: true` the answer never ends,
 * with `broken: Error` the connection breaks after the body.
 *
 * @param {(call: {method: string, path: string, headers: Record<string, unknown>, body: string}) => any} respond
 */
function createHttps(respond) {
    const calls = [];
    const request = sinon.spy((options, onResponse) => {
        const req = /** @type {any} */ (new EventEmitter());
        let body = '';
        req.write = chunk => {
            body += chunk;
        };
        req.end = () => {
            const call = { method: options.method, path: options.path, headers: options.headers, body };
            calls.push(call);
            setImmediate(() => {
                const answer = respond(call);
                if (answer instanceof Error) {
                    req.emit('error', answer);
                    return;
                }
                const res = /** @type {any} */ (new EventEmitter());
                res.statusCode = answer.statusCode ?? 200;
                res.headers = answer.headers ?? {};
                onResponse(res);
                options.signal?.addEventListener('abort', () => {
                    if (res.listenerCount('error')) {
                        res.emit('error', options.signal.reason);
                    }
                });
                if (answer.body) {
                    res.emit('data', Buffer.from(answer.body));
                }
                if (answer.hang) {
                    return;
                }
                if (answer.broken) {
                    // like Node.js: without a listener nobody notices
                    if (res.listenerCount('error')) {
                        res.emit('error', answer.broken);
                    }
                    return;
                }
                res.emit('end');
            });
        };
        return req;
    });
    return { request, calls };
}

/**
 * Loads build/main.js with the replacements and returns the factory of the adapter.
 *
 * @param {{ https?: any }} [options]
 */
function loadAdapter(options = {}) {
    const { FakeAdapter, instances } = createAdapterClass();
    const https = options.https ?? createHttps(() => new Error('Unexpected HTTP request in unit test'));
    const createAdapter = proxyquire(MAIN, {
        '@iobroker/adapter-core': { Adapter: FakeAdapter },
        'node:https': { request: https.request },
    });
    return { createAdapter, instances, https };
}

/** Lets pending callbacks and promises run */
async function settle() {
    for (let i = 0; i < 100; i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
}

/** Answers of starline-online.ru for a successful login, `devices` is the answer of GET /device */
function starlineServer(deviceList, extra = {}) {
    return createHttps(call => {
        if (call.method === 'GET' && call.path === '/') {
            return { headers: { 'set-cookie': ['PHPSESSID=session1; path=/'] } };
        }
        if (call.method === 'POST' && call.path === '/rest/security/login') {
            return {
                headers: { 'set-cookie': ['PHPSESSID=session2; path=/', 'userAgentId=token1; path=/'] },
            };
        }
        for (const [prefix, answer] of Object.entries(extra)) {
            if (`${call.method} ${call.path}`.startsWith(prefix)) {
                return typeof answer === 'function' ? answer(call) : answer;
            }
        }
        if (call.method === 'GET' && call.path.startsWith('/device?')) {
            return { body: JSON.stringify(deviceList) };
        }
        return new Error(`Unexpected request ${call.method} ${call.path}`);
    });
}

/** A vehicle in the old format of GET /device, with all groups */
function fullDevice(alias = 'car', deviceId = 12345) {
    return {
        alias,
        device_id: deviceId,
        balance: { active: { value: 150.5 } },
        battery: 12.6,
        fw_version: '2.20.1',
        imei: '351234567890123',
        mayak_temp: 0,
        mon_type: 1,
        type: 2,
        _controls: ['arm', 'ign'],
        reg: '1234',
        rpl_channel: 'channel',
        sn: 'SN1',
        ts_activity: 1700000000,
        shortParking: 5,
        longParking: 60,
        shared_for_me: false,
        showInsuranceEvents: false,
        ctemp: 21,
        etemp: 35,
        gps_lvl: 7,
        gsm_lvl: 4,
        phone: '+70000000000',
        status: 1,
        car_state: {
            add_sens_bpass: false,
            alarm: false,
            arm: true,
            door: false,
            hbrake: true,
            hijack: false,
            hood: false,
            ign: false,
            out: false,
            pbrake: false,
            r_start: false,
            run: false,
            shock_bpass: false,
            tilt_bpass: false,
            trunk: false,
            valet: false,
            webasto: false,
        },
        car_alr_state: {
            add_h: false,
            add_l: false,
            door: false,
            hbrake: false,
            hijack: false,
            hood: false,
            ign: false,
            pbrake: false,
            shock_h: false,
            shock_l: false,
            tilt: false,
            trunk: false,
        },
        services: { control: 1, settings: 1 },
        position: { x: 44.0, y: 56.3, dir: 90, s: 0, sat_qty: 7, ts: 1700000000 },
    };
}

module.exports = { loadAdapter, createHttps, settle, starlineServer, fullDevice };
