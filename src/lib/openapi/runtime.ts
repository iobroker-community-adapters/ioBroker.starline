import { VehicleCommands } from './commands';
import { hasCommand } from './command-types';
import { createHash } from 'node:crypto';
import type * as utils from '@iobroker/adapter-core';
import {
    StarlineOpenApiClient,
    RequestBudget,
    OpenApiError,
    AuthChallenge,
    DAY,
    type Challenge,
    type ClientOptions,
    type Device,
    record,
} from './client';
import { mapDevice } from './mapping';
import { displayName } from '../state-names';

type Adapter = Pick<
    InstanceType<typeof utils.Adapter>,
    | 'config'
    | 'namespace'
    | 'log'
    | 'getObjectAsync'
    | 'getStateAsync'
    | 'setObjectNotExistsAsync'
    | 'extendObjectAsync'
    | 'setStateAsync'
    | 'subscribeStatesAsync'
    | 'sendTo'
    | 'setTimeout'
    | 'clearTimeout'
>;
type Client = Pick<
    StarlineOpenApiClient,
    | 'budget'
    | 'cookie'
    | 'authenticate'
    | 'listDevices'
    | 'deviceData'
    | 'close'
    | 'controls'
    | 'sendCommand'
    | 'commandStatus'
    | 'updatePosition'
    | 'positionCommandStatus'
>;
interface RuntimeOptions {
    commandWait?: (ms: number) => Promise<void>;
    onConnectionChange?: (connected: boolean) => Promise<void>;
    clock?: () => number;
    fetch?: typeof globalThis.fetch;
    Client?: new (options: ClientOptions) => Client;
}

/** Independent connection, state tree, request accounting and opt-in vehicle commands. */
export class OpenApiRuntime {
    public status = 'DISABLED';
    public readonly clock: () => number;
    private readonly Client: new (options: ClientOptions) => Client;
    private readonly enabled: boolean;
    private owned = false;
    public stopped = false;
    public busy = false;
    public polling: Promise<void> | undefined;
    private challengeImage = '';
    private devices: Device[] = [];
    private readonly definitions = new Map<string, string>();
    public client: Client | undefined;
    public timer: ioBroker.Timeout | undefined;
    private discoveryAt = 0;
    private readonly commands: VehicleCommands;
    private retryDelay = 60_000;
    /** One automatic login is allowed only after a complete, successful read. */
    private canRecoverSession = false;

    /**
     * Initializes this connection component.
     *
     * @param adapter ioBroker adapter methods
     * @param options Optional clock, HTTP or client injection
     */
    public constructor(
        public readonly adapter: Adapter,
        public readonly options: RuntimeOptions = {},
    ) {
        this.clock = options.clock ?? Date.now;
        this.Client = options.Client ?? StarlineOpenApiClient;
        this.enabled = adapter.config.openApiEnabled === true;
        this.commands = new VehicleCommands(this);
    }

    /**
     * Checks whether this runtime owns a state in its separate namespace.
     *
     * @param id Fully qualified state ID
     */
    public ownsState(id: string): boolean {
        const prefix = `${this.adapter.namespace}.openapi.`;
        return (
            this.owned &&
            (id === `${prefix}refresh` || id.startsWith(`${prefix}info.`) || id.startsWith(`${prefix}devices.`))
        );
    }

    /** Whether the connection works. */
    public get connected(): boolean {
        return this.status === 'CONNECTED';
    }

    /** IDs of the vehicles this connection has read since the start. */
    public get deviceIds(): string[] {
        return this.devices.map(device => String(device.device_id));
    }

    /**
     * Defines and acknowledges a state in the OpenAPI namespace.
     *
     * @param key Relative state key
     * @param value Mapped state value
     * @param type ioBroker value type
     * @param role ioBroker semantic role
     * @param q Valid or missing-value quality
     * @param common Additional state metadata
     */
    public async state(
        key: string,
        value: ioBroker.StateValue,
        type: ioBroker.CommonType = 'string',
        role = 'text',
        q: 0 | 2 = 0,
        common: Partial<ioBroker.StateCommon> = {},
    ): Promise<void> {
        if (this.stopped && key !== 'info.connection') {
            return;
        }
        const id = `openapi.${key}`;
        const parts = id.split('.');
        for (let i = 2; i < parts.length; i++) {
            const parent = parts.slice(0, i).join('.');
            if (!this.definitions.has(parent)) {
                const previous = await this.adapter.getObjectAsync(parent);
                const segment = parts[i - 1];
                const name =
                    i === 3 && parts[1] === 'devices'
                        ? (previous?.common.name ?? segment)
                        : displayName(segment, previous?.common.name, segment, parent);
                if (!previous) {
                    await this.adapter.setObjectNotExistsAsync(parent, {
                        type: 'channel',
                        common: { name },
                        native: {},
                    });
                } else if (previous.type === 'channel' && name !== previous.common.name) {
                    await this.adapter.extendObjectAsync(parent, { common: { name } });
                }
                this.definitions.set(parent, 'channel');
            }
        }
        const definition: ioBroker.StateCommon = { name: key, type, role, read: true, write: false, ...common };
        const signature = JSON.stringify(definition);
        if (this.definitions.get(id) !== signature) {
            const previous = await this.adapter.getObjectAsync(id);
            if (/^devices\.\d+\.status$/.test(key) && previous?.common.states === undefined) {
                definition.states = { 1: 'Online', 2: 'Offline' };
            }
            definition.name = displayName(
                key,
                previous?.common.name,
                typeof definition.name === 'string' ? definition.name : key,
                id,
            );
            await this.adapter.extendObjectAsync(id, { type: 'state', common: definition, native: {} });
            this.definitions.set(id, signature);
        }
        if (this.stopped && key !== 'info.connection') {
            return;
        }
        await this.adapter.setStateAsync(id, { val: value, ack: true, q });
    }

    /**
     * Publishes the OpenAPI status and informs the instance about its connection.
     *
     * @param status Sanitized connection status
     */
    private async setStatus(status: string): Promise<void> {
        if (this.stopped) {
            return;
        }
        this.status = status;
        await this.options.onConnectionChange?.(status === 'CONNECTED');
        await this.state('info.authStatus', status);
        await this.state('info.connection', status === 'CONNECTED', 'boolean', 'indicator.connected');
        await this.state('info.lastError', ['CONNECTED', 'DISABLED', 'CONNECTING'].includes(status) ? '' : status);
    }

    /**
     * Claims the namespace and starts the optional connection.
     */
    public async start(): Promise<void> {
        const [root, legacyAlias] = await Promise.all([
            this.adapter.getObjectAsync('openapi'),
            this.adapter.getObjectAsync('openapi.alias'),
        ]);
        if (this.stopped) {
            return;
        }
        if (legacyAlias || (root && (root.type !== 'channel' || root.native?.openApiNamespace !== 1))) {
            this.status = 'NAMESPACE_COLLISION';
            this.adapter.log.warn('Open API: NAMESPACE_COLLISION; existing states were not modified.');
            return;
        }
        await this.adapter.setObjectNotExistsAsync('openapi', {
            type: 'channel',
            common: { name: 'Official StarLine Open API' },
            native: { openApiNamespace: 1 },
        });
        this.owned = true;
        await this.adapter.subscribeStatesAsync('openapi.*');
        await this.state('info.enabled', this.enabled, 'boolean', 'indicator');
        await this.state('refresh', false, 'boolean', 'button', 0, { name: 'Refresh Open API data', write: true });
        if (!this.enabled) {
            await this.setStatus('DISABLED');
            return;
        }
        const config = this.adapter.config;
        const credentials = {
            appId: config.openApiAppId ?? '',
            appSecret: config.openApiAppSecret ?? '',
            login: config.openApiLogin ?? '',
            password: config.openApiPassword ?? '',
        };
        if (!Object.values(credentials).every(v => typeof v === 'string' && v.trim())) {
            await this.setStatus('MISSING_CREDENTIALS');
            return;
        }
        const accountKey = createHash('sha256').update(credentials.login.trim().toLowerCase()).digest('hex');
        const previous = await this.adapter.getStateAsync('openapi.info.requestHistory');
        let history: number[] = [];
        if (previous?.val) {
            try {
                const stored = record(JSON.parse(String(previous.val)));
                if (typeof stored.accountKey !== 'string') {
                    throw new Error('Invalid quota history');
                }
                if (stored.accountKey === accountKey) {
                    if (
                        !Array.isArray(stored.timestamps) ||
                        !stored.timestamps.every(t => typeof t === 'number' && Number.isFinite(t))
                    ) {
                        throw new Error('Invalid quota history');
                    }
                    history = stored.timestamps as number[];
                }
            } catch {
                await this.setStatus('INVALID_QUOTA_HISTORY');
                return;
            }
        }
        const budget = new RequestBudget({
            clock: this.clock,
            history,
            limit: config.openApiRequestBudget,
            persist: async timestamps => {
                if (this.stopped) {
                    throw new OpenApiError('STOPPED');
                }
                await this.state('info.requestHistory', JSON.stringify({ accountKey, timestamps }), 'string', 'json');
                await this.state('info.requestsLast24h', timestamps.length, 'number', 'value');
            },
        });
        if (this.stopped) {
            return;
        }
        this.client = new this.Client({
            credentials,
            budget,
            clock: this.clock,
            fetch: this.options.fetch,
            onRenewed: () => this.adapter.log.info('Open API: SESSION_RENEWED'),
        });
        // after a power failure the adapter can start before the network is available
        await this.authenticate({}, true);
    }

    /**
     * Authenticates and resumes after an optional user challenge.
     *
     * @param challenge Optional SMS or CAPTCHA answer
     * @param automatic Whether the adapter started this login itself and may repeat it without an answer from StarLine
     */
    public async authenticate(challenge: Challenge = {}, automatic = false): Promise<string> {
        if (!this.client || this.stopped || this.busy) {
            return this.status;
        }
        this.busy = true;
        this.canRecoverSession = false;
        this.adapter.clearTimeout(this.timer);
        this.timer = undefined;
        let retryLogin = automatic;
        try {
            await this.setStatus('CONNECTING');
            await this.client.authenticate(challenge);
            retryLogin = false;
            this.challengeImage = '';
            if (!this.stopped) {
                await this.pollData();
                this.schedule();
            }
        } catch (error) {
            await this.failure(error, retryLogin);
        } finally {
            this.busy = false;
        }
        return this.status;
    }

    /**
     * Discovers vehicles and reads their cached telemetry.
     */
    private async pollData(): Promise<void> {
        if (!this.client || this.stopped) {
            return;
        }
        if (this.clock() >= this.discoveryAt) {
            this.devices = await this.client.listDevices();
            this.discoveryAt = this.clock() + 6 * 3_600_000;
            await this.state('info.deviceCount', this.devices.length, 'number', 'value');
        }
        await this.commands.initialize(this.devices);
        for (const device of this.devices) {
            if (this.stopped) {
                return;
            }
            await this.pollDevice(String(device.device_id));
        }
        if (!this.stopped) {
            await this.state('info.lastUpdate', this.clock(), 'number', 'value.time');
            await this.state('info.quotaRemaining', this.client.budget.snapshot().remaining, 'number', 'value');
            await this.setStatus('CONNECTED');
            this.retryDelay = 60_000;
            this.canRecoverSession = true;
        }
    }

    /**
     * Reads cached data for one vehicle after polling or confirmed command success.
     *
     * @param id Numeric device ID
     */
    public async pollDevice(id: string): Promise<void> {
        if (!this.client || this.stopped) {
            return;
        }
        const data = await this.client.deviceData(id);
        if (this.stopped) {
            return;
        }
        for (const field of mapDevice(data)) {
            await this.state(
                `devices.${id}.${field.key}`,
                field.val,
                field.common.type,
                field.common.role,
                field.q,
                field.common,
            );
        }
        await this.state(`devices.${id}.lastUpdate`, this.clock(), 'number', 'value.time');
    }

    /**
     * Schedules polling within the configured request budget.
     */
    public schedule(): void {
        if (this.stopped || !this.client) {
            return;
        }
        this.adapter.clearTimeout(this.timer);
        const configured = Number(this.adapter.config.openApiPollInterval) || 180_000;
        const budgetInterval = Math.ceil((DAY * Math.max(1, this.devices.length)) / (this.client.budget.limit - 20));
        this.timer = this.adapter.setTimeout(
            () => {
                void this.refresh().catch(() => this.adapter.log.warn('Open API: POLL_ERROR'));
            },
            Math.max(configured, 90_000, budgetInterval),
        );
    }

    /**
     * Reads cached data while preventing overlapping poll cycles.
     */
    public async refresh(): Promise<void> {
        if (this.busy || this.stopped || !this.client || this.status !== 'CONNECTED') {
            return;
        }
        const poll = Promise.withResolvers<void>();
        this.polling = poll.promise;
        this.busy = true;
        try {
            await this.pollData();
            this.schedule();
        } catch (error) {
            await this.failure(error);
        } finally {
            this.busy = false;
            this.polling = undefined;
            poll.resolve();
        }
    }

    /**
     * Schedules a login that replaces a lost session or repeats an unanswered login.
     *
     * @param delay Delay in milliseconds
     */
    private scheduleRecovery(delay: number): void {
        const pending = this.adapter.setTimeout(() => {
            // a manual login or the shutdown has replaced this timer
            if (this.timer !== pending || this.stopped) {
                return;
            }
            void this.authenticate({}, true)
                .then(status => {
                    if (!this.stopped && status === 'CONNECTED') {
                        this.adapter.log.info('Open API: SESSION_RECOVERED');
                    }
                })
                .catch(() => this.adapter.log.warn('Open API: AUTH_ERROR'));
        }, delay);
        this.timer = pending;
    }

    /**
     * Records a sanitized failure and schedules only permitted retries.
     *
     * @param error Failure from the client or state persistence
     * @param retryLogin Whether an automatic login failed and may be repeated
     */
    public async failure(error: unknown, retryLogin = false): Promise<void> {
        if (this.stopped) {
            return;
        }
        this.adapter.clearTimeout(this.timer);
        this.timer = undefined;
        const code = error instanceof OpenApiError ? error.code : 'INTERNAL_ERROR';
        if (error instanceof AuthChallenge) {
            this.challengeImage = error.image;
        }
        await this.setStatus(code);
        this.adapter.log.warn(`Open API: ${code}`);
        if (this.stopped) {
            return;
        }
        if (code === 'AUTH_REQUIRED' && this.canRecoverSession && this.client) {
            this.canRecoverSession = false;
            this.scheduleRecovery(60_000);
            return;
        }
        // StarLine did not accept or reject this login, so it may be repeated.
        if (retryLogin && ['NETWORK_ERROR', 'HTTP_ERROR'].includes(code)) {
            this.scheduleRecovery(this.retryDelay);
            this.retryDelay = Math.min(600_000, this.retryDelay * 2);
            return;
        }
        // Rejected credentials and challenges need explicit user action, not retry loops.
        if (error instanceof OpenApiError && ['QUOTA_EXHAUSTED', 'RATE_LIMITED'].includes(code)) {
            this.timer = this.adapter.setTimeout(
                () => {
                    void this.authenticate({}, retryLogin).catch(() => this.adapter.log.warn('Open API: AUTH_ERROR'));
                },
                Math.max(60_000, error.retryAt - this.clock()),
            );
        } else if (['NETWORK_ERROR', 'HTTP_ERROR'].includes(code) && this.client?.cookie) {
            this.timer = this.adapter.setTimeout(() => {
                this.status = 'CONNECTED';
                void this.refresh().catch(() => this.adapter.log.warn('Open API: POLL_ERROR'));
            }, this.retryDelay);
            this.retryDelay = Math.min(600_000, this.retryDelay * 2);
        }
    }

    /**
     * Handles explicit refresh and vehicle command buttons.
     *
     * @param id Fully qualified state ID
     * @param state Changed ioBroker state
     */
    public async handleStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!this.ownsState(id) || !state || state.ack || state.val !== true) {
            return;
        }
        if (id === `${this.adapter.namespace}.openapi.refresh`) {
            await this.state('refresh', false, 'boolean', 'button', 0, { name: 'Refresh Open API data', write: true });
            await this.refresh();
            return;
        }
        const prefix = `${this.adapter.namespace}.openapi.devices.`;
        const match =
            id.startsWith(prefix) && /^(\d+)\.commands\.([a-zA-Z][a-zA-Z0-9]*)$/.exec(id.slice(prefix.length));
        if (match && hasCommand(match[2]) && this.devices.some(device => String(device.device_id) === match[1])) {
            await this.commands.execute(match[1], match[2]);
        }
    }

    /**
     * Handles explicit login challenges and status requests from admin.
     *
     * @param message ioBroker message with reply callback
     */
    public async handleMessage(message: ioBroker.Message): Promise<void> {
        if (!message?.command?.startsWith('openApi') || !message.callback) {
            return;
        }
        let result: { text?: string; openUrl?: string; error?: string; result?: string };
        if (message.command === 'openApiStatus') {
            result = { text: `${this.status}; devices: ${this.devices.length}` };
        } else if (message.command === 'openApiCaptcha') {
            result = this.challengeImage ? { openUrl: this.challengeImage } : { error: 'NO_CAPTCHA' };
        } else if (message.command === 'openApiAuthenticate') {
            const data = record(message.message);
            const status = await this.authenticate({
                mfaCode: typeof data.mfaCode === 'string' ? data.mfaCode : undefined,
                captchaCode: typeof data.captchaCode === 'string' ? data.captchaCode : undefined,
            });
            result = status === 'CONNECTED' ? { result: status } : { error: status };
        } else {
            result = { error: 'UNKNOWN_COMMAND' };
        }
        this.adapter.sendTo(message.from, message.command, result, message.callback);
    }

    /**
     * Stops polling and aborts active network requests.
     */
    public async stop(): Promise<void> {
        if (this.stopped) {
            return;
        }
        this.stopped = true;
        this.commands.stop();
        this.adapter.clearTimeout(this.timer);
        this.client?.close();
        if (this.owned) {
            await this.state('info.connection', false, 'boolean', 'indicator.connected');
        }
    }
}
