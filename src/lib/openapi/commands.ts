import { setTimeout as delay } from 'node:timers/promises';
import { OpenApiError, type Device } from './client';
import { COMMANDS, hasCommand, selectCommand, type CommandKey } from './command-types';
import type { OpenApiRuntime } from './runtime';

type CommandRuntime = Pick<
    OpenApiRuntime,
    | 'adapter'
    | 'options'
    | 'clock'
    | 'busy'
    | 'polling'
    | 'stopped'
    | 'status'
    | 'state'
    | 'client'
    | 'timer'
    | 'pollDevice'
    | 'schedule'
    | 'failure'
>;

const STATUS = ['UNKNOWN', 'PENDING', 'SUCCEEDED', 'DEVICE_ERROR', 'OFFLINE', 'DEVICE_TIMEOUT', 'EXPIRED'];

/** Opt-in commands with persistent cooldowns, bounded polling and no automatic replay. */
export class VehicleCommands {
    private tracking?: {
        id: string;
        key: CommandKey;
        interrupted: boolean;
        interrupt: PromiseWithResolvers<void>;
        finished: PromiseWithResolvers<void>;
    };
    private readonly initialized = new Set<string>();
    private readonly supported = new Map<string, Set<CommandKey>>();
    private readonly abort = new AbortController();
    private readonly wait: (ms: number) => Promise<void>;
    /**
     * Initializes serialized vehicle command handling.
     *
     * @param runtime Independent OpenAPI runtime
     */
    public constructor(private readonly runtime: CommandRuntime) {
        this.wait = runtime.options.commandWait || (ms => delay(ms, undefined, { signal: this.abort.signal }));
    }
    /**
     * Checks the explicit configuration permission.
     *
     * @param key Implemented action
     */
    private enabled(key: CommandKey): boolean {
        const config = this.runtime.adapter.config;
        const option = COMMANDS[key].option;
        return (
            config[option] === true &&
            (option !== 'openApiAntiHijackEnabled' || /^[0-9]+$/.test(config.openApiEmergencyPin ?? ''))
        );
    }
    /**
     * Checks the cached device capability.
     *
     * @param id Numeric device ID
     * @param key Implemented action
     */
    private supports(id: string, key: CommandKey): boolean {
        return this.supported.get(id)?.has(key) === true;
    }
    /**
     * Writes command metadata in the independent state tree.
     *
     * @param id Numeric device ID
     * @param key Command state suffix
     * @param value State value
     * @param type ioBroker primitive type
     * @param role ioBroker role
     * @param common Additional state metadata
     */
    private state(
        id: string,
        key: string,
        value: ioBroker.StateValue,
        type: ioBroker.CommonType = 'string',
        role = 'text',
        common: Partial<ioBroker.StateCommon> = {},
    ): Promise<void> {
        return this.runtime.state(`devices.${id}.commands.${key}`, value, type, role, 0, common);
    }
    /**
     * Discovers capabilities and resets buttons without replaying commands.
     *
     * @param devices Discovered vehicles
     */
    public async initialize(devices: Device[]): Promise<void> {
        for (const device of devices) {
            const id = String(device.device_id);
            if (this.initialized.has(id)) {
                continue;
            }
            const keys = Object.keys(COMMANDS) as CommandKey[];
            const enabled = keys.some(key => this.enabled(key));
            const prefix = `openapi.devices.${id}.commands.`;
            // Keep existing IDs and custom names, but revoke previously enabled buttons.
            for (const key of keys) {
                if (!this.enabled(key) && (await this.runtime.adapter.getObjectAsync(prefix + key))) {
                    await this.resetButton(id, key);
                }
            }
            if (!enabled) {
                if (await this.runtime.adapter.getObjectAsync(`${prefix}status`)) {
                    await this.state(id, 'status', 'DISABLED');
                }
                this.initialized.add(id);
                continue;
            }
            let status = 'UNSUPPORTED';
            let controls: Record<string, unknown> | undefined;
            let available = false;
            try {
                if (!this.runtime.client) {
                    throw new OpenApiError('NOT_CONNECTED');
                }
                controls = await this.runtime.client.controls(id);
            } catch (error) {
                if (
                    error instanceof OpenApiError &&
                    ['AUTH_REQUIRED', 'QUOTA_EXHAUSTED', 'RATE_LIMITED'].includes(error.code)
                ) {
                    throw error;
                }
                status = 'CAPABILITY_ERROR';
            }
            this.supported.set(id, new Set());
            for (const key of keys) {
                if (!this.enabled(key)) {
                    continue;
                }
                const action = COMMANDS[key];
                const supported = controls ? !!selectCommand(key, controls) : null;
                if (supported) {
                    this.supported.get(id)?.add(key);
                    available = true;
                }
                await this.state(id, action.supported, supported, 'boolean', 'indicator');
                await this.resetButton(id, key);
            }
            if (available) {
                status = 'IDLE';
            }
            const previous = await this.runtime.adapter.getStateAsync(`openapi.devices.${id}.commands.status`);
            if (
                available &&
                typeof previous?.val === 'string' &&
                !['CAPABILITY_ERROR', 'DISABLED', 'UNSUPPORTED'].includes(previous.val)
            ) {
                status = ['SENDING', 'PENDING'].includes(previous.val) ? 'UNKNOWN_RESTART' : previous.val;
            }
            await this.state(id, 'status', status);
            if (controls) {
                this.initialized.add(id);
            }
        }
    }
    /**
     * Submits one permitted command and follows its bounded status checks.
     *
     * @param id Numeric device ID
     * @param key Implemented action name
     */
    public async execute(id: string, key: string = 'updatePosition'): Promise<void> {
        const r = this.runtime;
        if (!hasCommand(key) || r.stopped) {
            return;
        }
        if (!this.enabled(key)) {
            if (await r.adapter.getObjectAsync(`openapi.devices.${id}.commands.${key}`)) {
                await this.resetButton(id, key);
                await this.state(id, 'lastRejection', 'DISABLED');
            }
            return;
        }
        if (!this.initialized.has(id)) {
            return;
        }
        // Wait only for this read cycle. Never queue across a login or a failed connection.
        if (r.polling) {
            await r.polling;
        }
        const active = this.tracking;
        if (active && !r.stopped && this.supports(id, key) && active.key !== key) {
            if (key === 'engineStop' && active.id === id) {
                // Yield the next status read, never interrupt a POST or overlap network requests.
                active.interrupted = true;
                active.interrupt.resolve();
            }
            await active.finished.promise;
            if (active.interrupted && key !== 'engineStop' && !r.stopped) {
                await this.resetButton(id, key);
                await this.state(id, 'lastRejection', 'BUSY');
                return;
            }
        }
        if (r.busy || r.stopped) {
            if (!r.stopped) {
                await this.resetButton(id, key);
                await this.state(id, 'lastRejection', 'BUSY');
            }
            return;
        }
        if (!r.client || r.status !== 'CONNECTED') {
            await this.resetButton(id, key);
            await this.state(id, 'lastError', 'NOT_CONNECTED');
            await this.state(id, 'lastRejection', 'NOT_CONNECTED');
            return;
        }
        r.busy = true;
        r.adapter.clearTimeout(r.timer);
        let attempted = false;
        try {
            await this.resetButton(id, key);
            if (!this.enabled(key)) {
                throw new OpenApiError('DISABLED');
            }
            if (!this.supports(id, key)) {
                throw new OpenApiError('UNSUPPORTED');
            }
            const requestedKey = `${key}LastRequestedAt`;
            const previous = await r.adapter.getStateAsync(`openapi.devices.${id}.commands.${requestedKey}`);
            const lastAction =
                key === 'updatePosition' && !previous
                    ? await r.adapter.getStateAsync(`openapi.devices.${id}.commands.lastAction`)
                    : null;
            const legacyPrevious =
                key === 'updatePosition' && !previous && (!lastAction?.val || lastAction.val === key)
                    ? await r.adapter.getStateAsync(`openapi.devices.${id}.commands.lastRequestedAt`)
                    : null;
            if (Number(previous?.val || legacyPrevious?.val) > r.clock() - 60000) {
                throw new OpenApiError('COOLDOWN');
            }
            if (r.client.budget.snapshot().remaining < 12) {
                throw new OpenApiError('INSUFFICIENT_COMMAND_BUDGET');
            }
            const command = selectCommand(key, await r.client.controls(id));
            if (!command) {
                throw new OpenApiError('UNSUPPORTED');
            }
            await this.state(id, 'lastRejection', '');
            await this.state(id, 'lastError', '');
            await this.state(id, 'lastCommandId', '');
            await this.state(id, 'lastFinishedAt', 0, 'number', 'value.time');
            await this.state(id, 'dataRefreshError', '');
            await this.state(id, 'providerStatus', -1, 'number', 'value');
            await this.state(id, 'lastAction', key);
            await this.state(id, 'lastCommandType', command.type);
            await this.state(id, 'lastCommandValue', command.value, 'number', 'value');
            await this.state(id, 'status', 'SENDING');
            await this.state(id, requestedKey, r.clock(), 'number', 'value.time');
            await this.state(id, 'lastRequestedAt', r.clock(), 'number', 'value.time');
            if (r.stopped) {
                return;
            }
            attempted = true;
            let result =
                key === 'updatePosition'
                    ? await r.client.updatePosition(id)
                    : command.type === 'hijack'
                      ? await r.client.sendCommand(id, command, r.adapter.config.openApiEmergencyPin)
                      : await r.client.sendCommand(id, command);
            if (r.stopped) {
                return;
            }
            await this.state(id, 'lastCommandId', result.cmd_id);
            const deadline = r.clock() + 60000;
            const tracking = {
                id,
                key,
                interrupted: false,
                interrupt: Promise.withResolvers<void>(),
                finished: Promise.withResolvers<void>(),
            };
            if (result.status === 1) {
                this.tracking = tracking;
            }
            for (let poll = 0; ; poll++) {
                if (r.stopped) {
                    return;
                }
                await this.state(id, 'providerStatus', result.status, 'number', 'value');
                await this.state(id, 'status', STATUS[result.status]);
                if (result.status !== 1) {
                    break;
                }
                if (poll >= 6 || r.clock() >= deadline) {
                    await this.state(id, 'status', 'UNKNOWN_TIMEOUT');
                    break;
                }
                await Promise.race([this.wait(3000), tracking.interrupt.promise]);
                if (r.stopped) {
                    return;
                }
                if (tracking.interrupted || r.clock() >= deadline) {
                    await this.state(id, 'status', tracking.interrupted ? 'UNKNOWN' : 'UNKNOWN_TIMEOUT');
                    break;
                }
                try {
                    result =
                        key === 'updatePosition'
                            ? await r.client.positionCommandStatus(id, result.cmd_id)
                            : await r.client.commandStatus(id, result.cmd_id, command);
                } catch (error) {
                    // Only the GET for this exact command is safe to repeat.
                    if (
                        !(error instanceof OpenApiError) ||
                        !['NETWORK_ERROR', 'HTTP_ERROR', 'API_ERROR'].includes(error.code)
                    ) {
                        throw error;
                    }
                    if (poll === 5 || r.clock() >= deadline) {
                        await this.state(id, 'lastError', error.code);
                    }
                }
            }
            if (result.status === 2 && !r.stopped && !tracking.interrupted) {
                try {
                    await r.pollDevice(id);
                    await this.state(id, 'dataRefreshError', '');
                } catch (error) {
                    await this.state(
                        id,
                        'dataRefreshError',
                        error instanceof OpenApiError ? error.code : 'INTERNAL_ERROR',
                    );
                    if (error instanceof OpenApiError && error.code === 'AUTH_REQUIRED') {
                        await r.failure(error);
                    }
                }
            }
            await this.state(id, 'lastFinishedAt', r.clock(), 'number', 'value.time');
        } catch (error) {
            if (r.stopped) {
                return;
            }
            const code = error instanceof OpenApiError ? error.code : 'INTERNAL_ERROR';
            await this.state(id, 'lastError', code);
            await this.state(
                id,
                attempted ? 'status' : 'lastRejection',
                attempted ? (code === 'COMMAND_CONFLICT' ? 'CONFLICT' : 'UNKNOWN') : code,
            );
            if (['AUTH_REQUIRED', 'QUOTA_EXHAUSTED', 'RATE_LIMITED'].includes(code)) {
                await r.failure(error);
            }
        } finally {
            this.tracking?.finished.resolve();
            this.tracking = undefined;
            r.busy = false;
            if (!r.stopped && r.client) {
                await r.state('info.quotaRemaining', r.client.budget.snapshot().remaining, 'number', 'value');
                if (r.status === 'CONNECTED') {
                    r.schedule();
                }
            }
        }
    }
    /**
     * Acknowledges a button and applies its current permission.
     *
     * @param id Numeric device ID
     * @param key Implemented action
     */
    private resetButton(id: string, key: CommandKey): Promise<void> {
        return this.state(id, key, false, 'boolean', 'button', {
            name: COMMANDS[key].name,
            write: this.enabled(key) && this.supports(id, key),
        });
    }
    /**
     * Aborts a pending command status wait.
     */
    public stop(): void {
        this.abort.abort();
    }
}
