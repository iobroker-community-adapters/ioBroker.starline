/*
 * ioBroker adapter for StarLine car alarm systems, using the web interface of starline-online.ru
 */
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import * as https from 'node:https';
import { stringify } from 'node:querystring';

import * as utils from '@iobroker/adapter-core';

import { StarlineDeviceManagement, type Vehicle, type VehicleHost } from './lib/device-management';
import { CONTROL_ACTIONS, STATES } from './lib/objects';
import { OpenApiRuntime } from './lib/openapi/runtime';
import { displayName, webMetadata } from './lib/state-names';

const HOST = 'starline-online.ru';
/** Polling interval when the configured one is not a positive number */
const DEFAULT_INTERVAL = 10_000;
/** Wait time before logging in again after an error */
const REAUTH_DELAY = 600_000;
/** Wait time between a command and the next data update */
const REFRESH_AFTER_COMMAND = 10_000;

/** Longest time for one request, including its whole answer */
const REQUEST_TIMEOUT = 60_000;

/** Prefix of values that js-controller encrypted with a current system secret */
const ENCRYPTED_PREFIX = '$/aes-192-cbc:';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 6.1; WOW64; rv:44.0) Gecko/20100101 Firefox/44.0';

interface HttpResponse {
    statusCode: number;
    headers: IncomingHttpHeaders;
    body: string;
}

/** One vehicle in the answer of `GET /device` */
interface StarlineDevice {
    alias: string;
    balance?: { active?: { value?: unknown } } | null;
    [field: string]: unknown;
}

/** Answer of `GET /device` */
interface DeviceListResponse {
    result?: number;
    answer: {
        skey?: string;
        error?: string;
        devices: StarlineDevice[];
    };
}

/** Answer of a command; many commands answer 202 or 204 without a body */
interface CommandResponse {
    state?: unknown;
    desc?: { action?: string[] };
    /** e.g. "device.command.execFailed" with status 400 */
    message?: string;
}

/**
 * Sends one HTTPS request to StarLine and collects the answer. Rejects when the answer is not complete in time
 * or the connection breaks, otherwise the update loop would wait forever.
 *
 * @param path path of the request
 * @param method HTTP method
 * @param headers request headers
 * @param body request body
 */
function request(
    path: string,
    method: 'GET' | 'POST',
    headers: OutgoingHttpHeaders,
    body?: string,
): Promise<HttpResponse> {
    return new Promise((resolve, reject) => {
        const signal = AbortSignal.timeout(REQUEST_TIMEOUT);
        const req = https.request({ hostname: HOST, port: 443, path, method, headers, signal }, res => {
            let data = '';
            // without this listener, Node.js drops the error of a connection that breaks during the answer
            res.on('error', reject);
            res.on('data', (chunk: Buffer) => {
                data += chunk.toString();
            });
            res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body: data }));
        });
        req.on('error', reject);
        if (body !== undefined) {
            req.write(body);
        }
        req.end();
    });
}

/**
 * Converts a value of StarLine into a state value: objects become JSON, `undefined` stays `undefined`.
 *
 * @param value value from StarLine
 */
function toStateValue(value: unknown): ioBroker.StateValue | undefined {
    if (value === undefined || value === null) {
        return value;
    }
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    return JSON.stringify(value);
}

/**
 * StarLine can send numbers as strings. Empty fields must not become zero.
 *
 * @param value Web field
 */
function webNumber(value: unknown): number | null | undefined {
    if (value === undefined) {
        return undefined;
    }
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

/**
 * Decodes Web flags without treating the string '0' as true.
 *
 * @param value Web field
 */
function webFlag(value: unknown): boolean | null | undefined {
    if (value === true || value === 1 || value === '1' || value === 'true') {
        return true;
    }
    if (value === false || value === 0 || value === '0' || value === 'false') {
        return false;
    }
    return value === undefined ? undefined : null;
}

/**
 * Reads a field of a group like `car_state`; `undefined` when the group is missing.
 *
 * @param group group of the device data
 * @param field name of the field
 */
function readField(group: unknown, field: string): unknown {
    return group && typeof group === 'object' ? (group as Record<string, unknown>)[field] : undefined;
}

class Starline extends utils.Adapter implements VehicleHost {
    /** Answers the `dm:` messages of the device manager in admin; it registers its own message handler */
    public readonly deviceManagement: StarlineDeviceManagement;
    /** Session cookie PHPSESSID */
    private sesId = '';
    /** Login cookie userAgentId */
    private userAgentId = '';
    /** Headers of the last answer as JSON, for debugging */
    private header = '';
    private pollInterval = DEFAULT_INTERVAL;
    /** Vehicles whose control states were checked since the start */
    private readonly knownVehicles = new Set<string>();
    /** Alias and StarLine ID of the vehicles in the last answer of StarLine Web */
    private webVehicles: Map<string, string> | undefined;
    /** IDs of the state objects written since the start */
    private readonly knownObjects = new Set<string>();
    private openApi: OpenApiRuntime | undefined;
    private webConnected = false;
    private openApiConnected = false;
    private unloading = false;
    private reloadTimer: ioBroker.Timeout | undefined;
    private reAuthTimer: ioBroker.Timeout | undefined;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'starline',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('message', message => {
            void this.openApi?.handleMessage(message).catch(() => this.log.warn('Open API: MESSAGE_ERROR'));
            void this.onWebComponentMessage(message);
        });
        this.deviceManagement = new StarlineDeviceManagement(this);
    }

    /**
     * Starts the login when user and password are set.
     */
    private async onReady(): Promise<void> {
        await this.migratePassword();
        this.openApi = new OpenApiRuntime(this, {
            onConnectionChange: async connected => {
                if (this.openApiConnected !== connected) {
                    this.openApiConnected = connected;
                    await this.updateInstanceConnection();
                }
            },
        });
        await this.updateInstanceConnection();
        if (this.config.legacyEnabled !== false && this.config.login && this.config.password) {
            const interval = Number(this.config.interval);
            this.pollInterval = interval > 0 ? interval : DEFAULT_INTERVAL;
            // the commands of all vehicles, also of those added later
            this.subscribeStates('*.control.*');
            void this.gotoWeb();
        } else if (this.config.legacyEnabled !== false) {
            this.log.error('Error! Is not set LOGIN and PASSWORD!');
        }
        await this.openApi.start().catch(() => this.log.warn('Open API: START_ERROR'));
    }

    /**
     * Up to version 1.2 the password was stored as plain text. With `password` in encryptedNative,
     * js-controller decrypts that plain text into garbage when the adapter starts, and js-controller does
     * not encrypt existing values when an adapter adds encryptedNative.
     * When the stored value is not encrypted, use it and store it encrypted.
     */
    private async migratePassword(): Promise<void> {
        try {
            const instance = await this.getForeignObjectAsync(`system.adapter.${this.namespace}`);
            const stored: unknown = instance?.native?.password;
            if (typeof stored !== 'string' || !stored || stored.startsWith(ENCRYPTED_PREFIX)) {
                return;
            }
            const systemConfig = await this.getForeignObjectAsync('system.config');
            const secret: unknown = systemConfig?.native?.secret;
            if (typeof secret !== 'string' || !/^[0-9a-f]{48}$/.test(secret)) {
                // with an old secret, encrypted values have no prefix and look like plain text
                return;
            }
            this.config.password = stored;
            this.log.info('The password is stored encrypted from now on');
            // encrypts all attributes of encryptedNative; js-controller restarts the instance afterwards
            await this.updateConfig({ password: stored });
        } catch (e) {
            this.log.warn(`Cannot check whether the password is stored encrypted: ${String(e)}`);
        }
    }

    /**
     * Lists the vehicles of all enabled connections. A vehicle of both connections is listed once, with
     * StarLine Web, which handles commands from the vehicle cards and the web component.
     */
    public async getVehicles(): Promise<Vehicle[]> {
        const vehicles: Vehicle[] = [];
        if (this.config.legacyEnabled !== false) {
            for (const [alias, deviceId] of this.webVehicles ?? (await this.getStoredWebVehicles())) {
                vehicles.push({ deviceId, path: alias, name: alias, source: 'web', connected: this.webConnected });
            }
        }
        for (const deviceId of this.openApi?.deviceIds ?? []) {
            if (vehicles.some(vehicle => vehicle.deviceId === deviceId)) {
                continue;
            }
            const path = `openapi.devices.${deviceId}`;
            const alias = await this.getStateAsync(`${path}.alias`);
            const name = String(alias?.val || deviceId);
            vehicles.push({ deviceId, path, name, source: 'openApi', connected: !!this.openApi?.connected });
        }
        return vehicles;
    }

    /** Reads the vehicles of StarLine Web from the states, as long as StarLine has not answered since the start. */
    private async getStoredWebVehicles(): Promise<Map<string, string>> {
        const result = new Map<string, string>();
        for (const [id, state] of Object.entries(await this.getStatesAsync('*.device_id'))) {
            const [alias, key] = id.slice(this.namespace.length + 1).split('.');
            if (key === 'device_id' && state?.val) {
                result.set(alias, String(state.val));
            }
        }
        return result;
    }

    /**
     * Arms or disarms a vehicle with StarLine Web. Resolves with the reason when StarLine did not accept the command.
     *
     * @param deviceId ID of the vehicle at StarLine
     * @param armed whether to arm or to disarm
     */
    public async setArmed(deviceId: string, armed: boolean): Promise<string | undefined> {
        if (this.config.legacyEnabled === false || !this.webConnected || this.unloading) {
            return 'NOT_CONNECTED';
        }
        // 1 and 0 like the VIS widget
        return this.sendCommand(parseInt(deviceId, 10), 'arm', armed ? 1 : 0);
    }

    /**
     * Answers the web component `iob-starline-vehicle`: `getVehicles` for its settings, `setArmed` for its buttons.
     *
     * @param message message with `{ vehicle, armed }` for `setArmed`; `vehicle` is the `path` of a vehicle
     */
    private async onWebComponentMessage(message: ioBroker.Message): Promise<void> {
        if (message.command !== 'getVehicles' && message.command !== 'setArmed') {
            return;
        }
        let answer: unknown;
        try {
            const vehicles = await this.getVehicles();
            if (message.command === 'getVehicles') {
                answer = vehicles.map(({ path, name, source }) => ({
                    value: `${this.namespace}.${path}`,
                    label: source === 'web' ? name : `${name} (Open API)`,
                }));
            } else {
                const { vehicle: path, armed } = (message.message ?? {}) as { vehicle?: unknown; armed?: unknown };
                const vehicle = vehicles.find(item => item.source === 'web' && item.path === path);
                if (!vehicle || typeof armed !== 'boolean') {
                    answer = { error: 'INVALID_REQUEST' };
                } else {
                    const error = await this.setArmed(vehicle.deviceId, armed);
                    answer = error ? { error } : { result: true };
                }
            }
        } catch (e) {
            answer = { error: String(e) };
        }
        if (message.callback) {
            this.sendTo(message.from, message.command, answer, message.callback);
        }
    }

    /** Reports whether all enabled connections are available. */
    private async updateInstanceConnection(): Promise<void> {
        const webEnabled = this.config.legacyEnabled !== false;
        const apiEnabled = this.config.openApiEnabled === true;
        const connected =
            !this.unloading &&
            (webEnabled || apiEnabled) &&
            (!webEnabled || this.webConnected) &&
            (!apiEnabled || this.openApiConnected);
        await this.setStateAsync('info.connection', { val: connected, ack: true });
    }

    /**
     * Clears all timers.
     *
     * @param callback - must be called under any circumstances
     */
    private async onUnload(callback: () => void): Promise<void> {
        this.clearTimeout(this.reloadTimer);
        this.clearTimeout(this.reAuthTimer);
        this.unloading = true;
        try {
            await Promise.all([this.openApi?.stop(), this.updateInstanceConnection()]);
            this.log.debug('cleaned everything up...');
        } catch {
            this.log.warn('Open API: STOP_ERROR');
        } finally {
            callback();
        }
    }

    /**
     * Sends a command when a state below `<alias>.control.` is written.
     *
     * @param id - state ID
     * @param state - state object
     */
    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!id || !state || state.ack) {
            return;
        }
        if (this.openApi?.ownsState(id)) {
            await this.openApi.handleStateChange(id, state);
            return;
        }
        if (this.config.legacyEnabled === false) {
            return;
        }
        const parts = id.split('.');
        if (parts[3] !== 'control') {
            return;
        }
        const alias = parts[2];
        const action = parts[4];
        let value = state.val;
        try {
            const deviceState = await this.getStateAsync(`${alias}.device_id`);
            if (deviceState) {
                const deviceId = parseInt(String(deviceState.val), 10);
                await this.setStateAsync(`${alias}.control.${action}`, { ack: true });
                if (action === 'ign' && value) {
                    value = 1;
                }
                void this.sendCommand(deviceId, action, value);
            }
        } catch {
            // like before: no device ID, no command
        }
        this.log.info(`stateChange ${id} - ${JSON.stringify(state)}`);
    }

    /**
     * Opens the start page to get a session cookie.
     */
    private async gotoWeb(): Promise<void> {
        let res: HttpResponse;
        try {
            res = await request('/', 'GET', {
                Host: HOST,
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3',
                Connection: 'keep-alive',
            });
        } catch (e) {
            this.log.error(`Error: goto_web - ${String(e)}`);
            this.reAuth();
            return;
        }
        this.log.debug(`goto_web - response from the server statusCode: ${res.statusCode}`);
        if (this.getSesId(res.headers, false)) {
            this.log.debug(`goto_web-cookie: ${this.header}`);
            this.log.debug(`auth_web (sesId)${this.sesId}`);
            await this.authWeb();
        }
    }

    /**
     * Logs in with user and password.
     */
    private async authWeb(): Promise<void> {
        const postData = JSON.stringify({
            username: this.config.login,
            rememberMe: true,
            password: this.config.password,
        });
        let res: HttpResponse;
        try {
            res = await request(
                '/rest/security/login',
                'POST',
                {
                    'user-Agent':
                        'Mozilla/5.0 (Windows NT 6.1; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/88.0.4324.104 Safari/537.36',
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    origin: `https://${HOST}`,
                    'accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7,de;q=0.6',
                    'content-type': 'application/json',
                    'x-requested-with': 'XMLHttpRequest',
                    referer: `https://${HOST}/`,
                    cookie: `PHPSESSID=${this.sesId}; lang=ru;`,
                    'content-Length': Buffer.byteLength(postData),
                },
                postData,
            );
        } catch (e) {
            this.log.error(`Error: auth_web - ${String(e)}`);
            this.reAuth();
            return;
        }
        this.log.debug(`auth_web - response from the server statusCode: ${res.statusCode}`);
        // Before, the callback ran after each cookie: after a second login the old userAgentId was still set,
        // so two update loops started, and they doubled again with every further login.
        if (this.getSesId(res.headers, true) && this.userAgentId && this.sesId) {
            this.log.debug(`auth_web-cookie: ${this.header}`);
            this.log.debug(`get_data (phpsesid) ${this.sesId}`);
            this.log.debug(`get_data (token) ${this.userAgentId}`);
            this.webConnected = true;
            await this.updateInstanceConnection();
            await this.getData();
        }
    }

    /**
     * Reads the list of vehicles with their data.
     */
    private async getData(): Promise<void> {
        const timestamp = String(Date.now() / 1000).replace('.', '');
        let res: HttpResponse;
        try {
            res = await request(`/device?tz=360&_=${timestamp}`, 'GET', {
                Host: HOST,
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3',
                Referer: `https://${HOST}/site/map`,
                Cookie: `PHPSESSID=${this.sesId}; userAgentId=${this.userAgentId}; lang=ru;`,
                Connection: 'keep-alive',
            });
        } catch (e) {
            this.log.error(`Error: get_data - ${String(e)}`);
            this.reAuth();
            return;
        }
        this.log.debug(`get_data - response from the server statusCode: ${res.statusCode}`);
        if (res.statusCode === 200) {
            this.log.debug(`Received data:${res.body}`);
            await this.parseData(res.body);
        } else {
            this.log.error(`get_data - response statusCode: ${res.statusCode}`);
            this.reAuth();
        }
    }

    /**
     * Writes the data of all vehicles and schedules the next update.
     *
     * @param body answer of `GET /device`
     */
    private async parseData(body: string): Promise<void> {
        try {
            const result = JSON.parse(body) as DeviceListResponse;
            if (result.result) {
                this.webVehicles = new Map(
                    result.answer.devices.map(device => [device.alias, String(device.device_id)]),
                );
                for (const listed of result.answer.devices) {
                    this.log.debug(`device- ${listed.alias}`);
                    // Since 2025 the list contains no car_state, position etc. any more (#224)
                    const device = listed.car_state ? listed : await this.getDeviceDetails(listed);
                    await this.writeDevice(device, result.answer.skey);
                }
                this.log.info(`Data received restart in ${this.pollInterval / 1000} sec.`);
                this.reloadTimer = this.setTimeout(() => void this.getData(), this.pollInterval);
            }
            if (result.result === 0) {
                // CONSTRUCTION - maintenance on the site
                this.error(`Error get Parse Data:${result.answer.error}`);
            }
        } catch {
            this.log.error(`Parse error DATA${JSON.stringify(body)}`);
            this.reAuth();
        }
    }

    /**
     * Reads the details of a vehicle (car_state, car_alr_state, services, position, ...) with `GET /device/<id>`
     * and merges them into its entry of the list. Returns the entry of the list when that fails.
     *
     * @param listed entry of the vehicle in the answer of `GET /device`
     */
    private async getDeviceDetails(listed: StarlineDevice): Promise<StarlineDevice> {
        let res: HttpResponse;
        try {
            res = await request(`/device/${String(listed.device_id)}`, 'GET', {
                Host: HOST,
                'User-Agent': USER_AGENT,
                Accept: 'application/json, text/javascript, */*; q=0.01',
                'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3',
                Referer: `https://${HOST}/site/map`,
                Cookie: `PHPSESSID=${this.sesId}; userAgentId=${this.userAgentId}; lang=ru;`,
                Connection: 'keep-alive',
                'X-Requested-With': 'XMLHttpRequest',
            });
        } catch (e) {
            this.log.error(`Error getting detailed data for device ${listed.alias}: ${String(e)}`);
            return listed;
        }
        if (res.statusCode !== 200) {
            this.log.error(`Failed to get detailed data for device ${listed.alias}: ${res.statusCode}`);
            return listed;
        }
        try {
            const details = JSON.parse(res.body) as Record<string, unknown>;
            this.log.debug(`Received detailed data for ${listed.alias}: ${res.body}`);
            // the alias of the list stays, it is part of the object IDs
            return { ...listed, ...details, alias: listed.alias };
        } catch (e) {
            this.log.error(`Error parsing detailed device data: ${e instanceof Error ? e.message : String(e)}`);
            return listed;
        }
    }

    /**
     * Writes all states of one vehicle.
     *
     * @param device data of the vehicle
     * @param skey skey of the answer
     */
    private async writeDevice(device: StarlineDevice, skey: string | undefined): Promise<void> {
        if (!this.knownVehicles.has(device.alias)) {
            await this.checkControlObjects(device.alias);
            this.knownVehicles.add(device.alias);
        }
        for (const key of Object.keys(STATES)) {
            await this.writeState(device.alias, key, this.readValue(key, device, skey));
        }
    }

    /**
     * Reads the value of one state from the data of a vehicle; `undefined` when StarLine did not send it.
     *
     * @param key key in STATES
     * @param device data of the vehicle
     * @param skey skey of the answer
     */
    private readValue(key: string, device: StarlineDevice, skey: string | undefined): unknown {
        switch (key) {
            case 'skey':
                return skey;
            case 'balance':
                return device.balance ? device.balance.active?.value : device.balance;
            case 'device_id': {
                // Web commands use this ID. Do not reinterpret a hex or exponential string as a different ID.
                const id = device.device_id;
                if (typeof id === 'string' && !/^\d+$/.test(id)) {
                    return null;
                }
                const value = webNumber(id);
                return value === undefined || Number.isSafeInteger(value) ? value : null;
            }
            case 'shared_for_me':
            case 'showInsuranceEvents':
                return webFlag(device[key]);
            case 'services.control':
                return webNumber(readField(device.services, 'control'));
            case 'services.settings':
                return webNumber(readField(device.services, 'settings'));
            case 'position.longitude':
                return webNumber(readField(device.position, 'x'));
            case 'position.latitude':
                return webNumber(readField(device.position, 'y'));
        }
        const [group, field] = key.split('.');
        if (field === undefined) {
            return device[group];
        }
        return readField(device[group], field);
    }

    /**
     * Writes the value of one state. Creates or updates its object once per start; extendObject keeps
     * settings like common.custom, which setObject on every update replaced.
     *
     * @param alias alias of the vehicle
     * @param key key in STATES
     * @param value value from StarLine
     */
    private async writeState(alias: string, key: string, value: unknown): Promise<void> {
        const id = `${alias}.${key}`;
        if (!this.knownObjects.has(id)) {
            const definition = STATES[key];
            const previous = await this.getObjectAsync(id);
            await this.extendObjectAsync(id, {
                type: 'state',
                common: {
                    ...webMetadata(key, previous?.type === 'state' ? previous.common : undefined),
                    name: displayName(key, previous?.common.name, definition.name || id, id),
                    type: definition.type,
                    role: definition.role,
                    read: definition.read,
                    write: definition.write,
                },
                native: {},
            });
            this.knownObjects.add(id);
        }
        const val = toStateValue(value);
        await this.setStateAsync(id, val === undefined ? { ack: true } : { val, ack: true });
    }

    /**
     * Creates controls for new vehicles and migrates existing names without resetting commands.
     *
     * @param alias alias of the vehicle
     */
    private async checkControlObjects(alias: string): Promise<void> {
        const existingVehicle = await this.getObjectAsync(`${alias}.alias`);
        for (const [action, definition] of Object.entries(CONTROL_ACTIONS)) {
            const id = `${alias}.control.${action}`;
            const old = await this.getObjectAsync(id);
            if (!old && existingVehicle) {
                continue;
            }
            const name = displayName(`control.${action}`, old?.common.name, definition.name || action, id);
            if (!old) {
                await this.extendObjectAsync(id, { type: 'state', common: { ...definition, name }, native: {} });
                await this.setStateAsync(id, { val: false, ack: true });
            } else if (old.type === 'state' && name !== old.common.name) {
                await this.extendObjectAsync(id, { common: { name } });
            }
        }
    }

    /**
     * Logs in again after 10 minutes.
     */
    private reAuth(): void {
        this.webConnected = false;
        void this.updateInstanceConnection().catch(() =>
            this.log.warn('Could not update the instance connection state'),
        );
        this.log.error('Re-authorization, and receiving data in 10 minutes.');
        // only one pending login, also when several requests fail at the same time
        this.clearTimeout(this.reAuthTimer);
        this.reAuthTimer = this.setTimeout(() => {
            this.clearTimeout(this.reloadTimer);
            void this.gotoWeb();
        }, REAUTH_DELAY);
    }

    /**
     * Reads the cookies PHPSESSID and, with `withToken`, userAgentId from the headers of an answer.
     * Returns false, logs an error and logs in again later when a cookie is missing.
     *
     * @param headers headers of the answer
     * @param withToken whether to read userAgentId too
     */
    private getSesId(headers: IncomingHttpHeaders, withToken: boolean): boolean {
        this.header = JSON.stringify(headers);
        const sesPos = this.header.indexOf('PHPSESSID=');
        if (sesPos === -1) {
            this.error('failed to get PHPSESSID');
            return false;
        }
        const sesId = this.header.substring(sesPos + 'PHPSESSID='.length);
        const sesEnd = sesId.indexOf(';');
        if (sesEnd === -1) {
            this.error('failed to get PHPSESSID');
            return false;
        }
        this.sesId = sesId.substring(0, sesEnd);
        this.log.debug(`PHPSESSID=${this.sesId}`);

        if (withToken) {
            const tokenPos = this.header.indexOf('userAgentId=');
            if (tokenPos === -1) {
                this.error('failed to get userAgentId');
                return false;
            }
            const token = this.header.substring(tokenPos + 'userAgentId='.length);
            const tokenEnd = token.indexOf(';');
            if (tokenEnd === -1) {
                this.error('failed to get userAgentId');
                return false;
            }
            this.userAgentId = token.substring(0, tokenEnd);
            this.log.debug(`userAgentId=${this.userAgentId}`);
        }
        return true;
    }

    /**
     * Sends a command to a vehicle and reads its data 10 seconds later. Resolves with the reason when StarLine
     * did not accept the command.
     *
     * @param deviceId ID of the vehicle at StarLine
     * @param action key in CONTROL_ACTIONS
     * @param value value of the command
     */
    private async sendCommand(
        deviceId: number,
        action: string,
        value: ioBroker.StateValue,
    ): Promise<string | undefined> {
        let path = `/device/${deviceId}/executeCommand`;
        let postData: string;
        switch (action) {
            case 'checkballance':
                path = '/device/balance';
                postData = stringify({ device_id: deviceId });
                break;
            case 'checktemp':
                path = '/device/batteryTemperature';
                postData = stringify({ device_id: deviceId });
                break;
            default:
                postData = stringify({ action, value, password: '' });
        }
        let res: HttpResponse;
        try {
            res = await request(
                path,
                'POST',
                {
                    Host: HOST,
                    'User-Agent': USER_AGENT,
                    Accept: 'application/json, text/javascript, */*; q=0.01',
                    'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3',
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    Referer: `https://${HOST}/site/map`,
                    'Content-Length': Buffer.byteLength(postData),
                    Cookie: `PHPSESSID=${this.sesId}; userAgentId=${this.userAgentId}; lang=ru;`,
                    Connection: 'keep-alive',
                },
                postData,
            );
        } catch (e) {
            this.log.error(`Error: send_command - ${String(e)}`);
            return String(e);
        }
        this.log.debug(`send_command - response from the server statusCode: ${res.statusCode}`);
        const sent = `It sent command: Device number - ${deviceId} * Command - ${action} * Value - ${String(value)}`;
        let result: CommandResponse | null = null;
        let error: string | undefined;
        try {
            result = res.body.trim() ? (JSON.parse(res.body) as CommandResponse) : null;
        } catch {
            result = null;
        }
        if (result?.state) {
            this.log.info(sent);
        } else if (result?.desc?.action?.[0]) {
            error = result.desc.action[0];
            this.log.info(`Error sending command - ${error}`);
        } else if (result?.message) {
            error = `${result.message} (status ${res.statusCode})`;
            this.log.warn(`Error sending command - ${error}`);
        } else if (res.statusCode >= 200 && res.statusCode < 300 && !res.body.trim()) {
            // 202 Accepted, 204 No Content: StarLine took the command (#115)
            this.log.info(sent);
        } else {
            error = `Unexpected answer (status ${res.statusCode})`;
            this.log.error(`Send command. ${error}: ${JSON.stringify(res.body)}`);
        }
        this.setTimeout(() => {
            this.clearTimeout(this.reloadTimer);
            void this.getData();
        }, REFRESH_AFTER_COMMAND);
        return error;
    }

    /**
     * Logs an error and logs in again later.
     *
     * @param message error message
     */
    private error(message: string): void {
        this.log.error(`ERROR ${message}`);
        this.reAuth();
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Starline(options);
} else {
    // otherwise start the instance directly
    (() => new Starline())();
}
