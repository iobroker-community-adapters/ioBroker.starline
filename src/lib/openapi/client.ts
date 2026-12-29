import { allowedCommand, type VehicleCommand } from './command-types';
import { createHash } from 'node:crypto';

export const DAY = 86_400_000;
const hash = (algorithm: string, value: string): string => createHash(algorithm).update(value).digest('hex');

/** Sanitized failure code, safe for states and logs. */
export class OpenApiError extends Error {
    /**
     * Initializes this connection component.
     *
     * @param code Sanitized error code
     * @param retryAt Earliest allowed retry time
     */
    public constructor(
        public readonly code: string,
        public readonly retryAt = 0,
    ) {
        super(code);
    }
}

/** Authentication requiring an explicit SMS or CAPTCHA answer. */
export class AuthChallenge extends OpenApiError {
    /**
     * Initializes this connection component.
     *
     * @param kind Required authentication challenge
     * @param image Validated CAPTCHA image URL
     */
    public constructor(
        public readonly kind: 'mfa' | 'captcha',
        public readonly image = '',
    ) {
        super(kind === 'mfa' ? 'MFA_REQUIRED' : 'CAPTCHA_REQUIRED');
    }
}

interface BudgetOptions {
    clock?: () => number;
    limit?: number;
    history?: number[];
    persist?: (timestamps: number[]) => Promise<void>;
}

/** A local rolling budget, persisted before a request can leave the adapter. */
export class RequestBudget {
    public readonly limit: number;
    private history: number[];
    private readonly clock: () => number;
    private readonly persist: (timestamps: number[]) => Promise<void>;
    private queue = Promise.resolve();

    /**
     * Initializes this connection component.
     *
     * @param options Credentials, request budget or test dependencies
     */
    public constructor(options: BudgetOptions = {}) {
        this.clock = options.clock ?? Date.now;
        this.limit = Math.min(900, Math.max(50, Math.floor(Number(options.limit) || 800)));
        this.history = (options.history ?? []).filter(Number.isFinite);
        this.persist = options.persist ?? (async () => {});
    }

    /**
     * Counts requests still inside the rolling 24-hour window.
     */
    public snapshot(): { used: number; remaining: number } {
        this.history = this.history.filter(t => t > this.clock() - DAY).sort((a, b) => a - b);
        return { used: this.history.length, remaining: Math.max(0, this.limit - this.history.length) };
    }

    /**
     * Reserves and persists a request before allowing network access.
     */
    public consume(): Promise<void> {
        const next = this.queue.then(async () => {
            if (!this.snapshot().remaining) {
                throw new OpenApiError('QUOTA_EXHAUSTED', this.history[0] + DAY);
            }
            this.history.push(this.clock());
            await this.persist([...this.history]);
        });
        this.queue = next.catch(() => {});
        return next;
    }
}

/** Independent developer application and account credentials. */
export interface Credentials {
    /** Developer application ID. */
    appId: string;
    /** Developer application secret. */
    appSecret: string;
    /** StarLine account login. */
    login: string;
    /** StarLine account password. */
    password: string;
}

/** One-time authentication answers; never persisted. */
export interface Challenge {
    /** Optional SMS confirmation code. */
    mfaCode?: string;
    /** Optional CAPTCHA answer. */
    captchaCode?: string;
}

/** Client dependencies and credentials. */
export interface ClientOptions {
    /** Reports successful scheduled cookie renewal without exposing credentials. */
    onRenewed?: () => void;
    /** Independent application and account credentials. */
    credentials: Credentials;
    /** Optional HTTP implementation. */
    fetch?: typeof globalThis.fetch;
    /** Optional clock in milliseconds. */
    clock?: () => number;
    /** Persisted local request accounting. */
    budget?: RequestBudget;
    /** Per-request timeout in milliseconds. */
    timeout?: number;
}

/** Validated asynchronous command receipt. */
export interface CommandResult {
    /** Submitted command identifier. */
    cmd_id: string;
    /** Provider status between zero and six. */
    status: number;
}

export type ApiRecord = Record<string, unknown>;

/**
 * External JSON is untrusted, including successful HTTP responses.
 *
 * @param value Untrusted JSON value
 */
export function record(value: unknown): ApiRecord {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as ApiRecord) : {};
}

/** Inventory entry with a validated numeric provider ID. */
export interface Device extends ApiRecord {
    /** Numeric provider identifier. */
    device_id: string | number;
}

/** Independent authentication, telemetry and explicitly allowlisted commands. */
export class StarlineOpenApiClient {
    public readonly credentials: Credentials;
    public readonly budget: RequestBudget;
    public cookie = '';
    public userId = '';
    public sessionExpires = 0;
    private readonly fetch: typeof globalThis.fetch;
    private readonly clock: () => number;
    private readonly timeout: number;
    private readonly onRenewed?: () => void;
    private appToken = '';
    private appExpires = 0;
    private slidToken = '';
    private captchaSid = '';
    private closed = false;
    private readonly active = new Set<AbortController>();

    /**
     * Initializes this connection component.
     *
     * @param options Credentials, request budget or test dependencies
     */
    public constructor(options: ClientOptions) {
        this.credentials = options.credentials;
        this.fetch = options.fetch ?? globalThis.fetch;
        this.clock = options.clock ?? Date.now;
        this.budget = options.budget ?? new RequestBudget();
        this.onRenewed = options.onRenewed;
        this.timeout = options.timeout ?? 15_000;
    }

    /**
     * Sends an authentication or read request with a timeout and sanitized errors.
     *
     * @param host StarLine service host
     * @param path Documented endpoint path
     * @param method HTTP method
     * @param body Encoded authentication body
     * @param headers Request headers
     */
    private async request(
        host: 'id.starline.ru' | 'developer.starline.ru',
        path: string,
        method: 'GET' | 'POST' = 'GET',
        body?: string,
        headers: Record<string, string> = {},
    ): Promise<{ payload: ApiRecord; headers: Headers }> {
        if (this.closed) {
            throw new OpenApiError('STOPPED');
        }
        await this.budget.consume();
        if (this.closed) {
            throw new OpenApiError('STOPPED');
        }
        const controller = new AbortController();
        this.active.add(controller);
        // no global setTimeout: this timer needs no clearing and does not keep the process alive
        AbortSignal.timeout(this.timeout).addEventListener('abort', () => controller.abort(), { once: true });
        try {
            // fetch may miss the abort while the body is read, so do not rely on it alone
            const aborted = new Promise<never>((_resolve, reject) => {
                controller.signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
            });
            const response = await Promise.race([
                this.fetch(`https://${host}${path}`, {
                    method,
                    headers: { Accept: 'application/json', ...headers },
                    body,
                    signal: controller.signal,
                    redirect: 'error',
                }),
                aborted,
            ]);
            if (response.status === 401 || response.status === 403) {
                this.cookie = '';
                throw new OpenApiError('AUTH_REQUIRED');
            }
            if (response.status === 429) {
                throw new OpenApiError('RATE_LIMITED', this.clock() + DAY);
            }
            if (!response.ok) {
                throw new OpenApiError('HTTP_ERROR');
            }
            const charset = /charset=([^; ]+)/i.exec(response.headers.get('content-type') ?? '');
            const encoding = charset ? charset[1] : host === 'developer.starline.ru' ? 'iso-8859-1' : 'utf-8';
            // outside of the next try: a broken connection is a NETWORK_ERROR, which is retried
            const content = await Promise.race([response.arrayBuffer(), aborted]);
            let payload: unknown;
            try {
                payload = JSON.parse(new TextDecoder(encoding).decode(content));
                if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                    throw new OpenApiError('INVALID_RESPONSE');
                }
            } catch {
                throw new OpenApiError('INVALID_RESPONSE');
            }
            if (this.closed) {
                throw new OpenApiError('STOPPED');
            }
            return { payload: record(payload), headers: response.headers };
        } catch (error) {
            if (error instanceof OpenApiError) {
                throw error;
            }
            // Never propagate URLs, password hashes, cookies or provider response bodies.
            throw new OpenApiError(this.closed ? 'STOPPED' : 'NETWORK_ERROR');
        } finally {
            this.active.delete(controller);
        }
    }

    /**
     * Authenticates and resumes after an optional user challenge.
     *
     * @param challenge Optional SMS or CAPTCHA answer
     */
    public async authenticate(challenge: Challenge = {}): Promise<void> {
        const c = this.credentials;
        if (![c.appId, c.appSecret, c.login, c.password].every(v => typeof v === 'string' && v.trim())) {
            throw new OpenApiError('MISSING_CREDENTIALS');
        }
        if (!this.appToken || this.appExpires <= this.clock()) {
            const query = new URLSearchParams({ appId: c.appId, secret: hash('md5', c.appSecret) });
            const code = record(
                (await this.request('id.starline.ru', `/apiV3/application/getCode?${query.toString()}`)).payload,
            );
            const value = record(code.desc).code;
            if (Number(code.state) !== 1 || typeof value !== 'string' || !value) {
                throw new OpenApiError('APP_AUTH_FAILED');
            }
            query.set('secret', hash('md5', c.appSecret + value));
            const token = (await this.request('id.starline.ru', `/apiV3/application/getToken?${query.toString()}`))
                .payload;
            const appToken = record(token.desc).token;
            if (Number(token.state) !== 1 || typeof appToken !== 'string' || !appToken) {
                throw new OpenApiError('APP_AUTH_FAILED');
            }
            this.appToken = appToken;
            this.appExpires = this.clock() + 3.5 * 3_600_000;
        }
        const form = new URLSearchParams({ login: c.login, pass: hash('sha1', c.password) });
        if (challenge.mfaCode) {
            form.set('smsCode', challenge.mfaCode);
        }
        if (this.captchaSid && challenge.captchaCode) {
            form.set('captchaSid', this.captchaSid);
            form.set('captchaCode', challenge.captchaCode);
        }
        const user = (
            await this.request('id.starline.ru', '/apiV3/user/login', 'POST', form.toString(), {
                token: this.appToken,
                'Content-Type': 'application/x-www-form-urlencoded',
            })
        ).payload;
        const desc = record(user.desc);
        if (typeof desc.captchaSid === 'string' && desc.captchaSid) {
            this.captchaSid = desc.captchaSid;
            let image = '';
            try {
                const url = new URL(String(desc.captchaImg));
                if (
                    ['http:', 'https:'].includes(url.protocol) &&
                    url.hostname === 'id.starline.ru' &&
                    !url.username &&
                    !url.password &&
                    !url.port &&
                    url.pathname.startsWith('/apiV3/captcha/')
                ) {
                    url.protocol = 'https:';
                    image = url.href;
                }
            } catch {
                /* Invalid challenge images are not exposed to admin. */
            }
            throw new AuthChallenge('captcha', image);
        }
        if (Number(user.state) === 2 || desc.phone) {
            throw new AuthChallenge('mfa');
        }
        if (Number(user.state) !== 1 || typeof desc.user_token !== 'string' || !desc.user_token) {
            throw new OpenApiError('USER_AUTH_FAILED');
        }
        this.slidToken = desc.user_token;
        this.captchaSid = '';
        await this.refreshSession();
    }

    /**
     * Exchanges the user token for an independent API session.
     */
    private async refreshSession(): Promise<void> {
        const response = await this.request(
            'developer.starline.ru',
            '/json/v2/auth.slid',
            'POST',
            JSON.stringify({ slid_token: this.slidToken }),
            { 'Content-Type': 'application/json' },
        );
        if (Number(response.payload.code) !== 200 || !/^\d+$/.test(String(response.payload.user_id))) {
            throw new OpenApiError('AUTH_REQUIRED');
        }
        const cookie = response.headers
            .getSetCookie()
            .map(s => /^(slnet(?:_token)?)=([^; ,]+)/i.exec(s))
            .find(Boolean);
        if (!cookie) {
            throw new OpenApiError('SESSION_COOKIE_MISSING');
        }
        this.cookie = `${cookie[1]}=${cookie[2]}`;
        this.userId = String(response.payload.user_id);
        this.sessionExpires = this.clock() + 23 * 3_600_000;
    }

    /**
     * Sends a read or explicitly allowlisted command using the API session.
     *
     * @param path Documented API endpoint path
     * @param method HTTP request method
     * @param body Allowlisted command body
     */
    private async apiRequest(path: string, method: 'GET' | 'POST' = 'GET', body?: VehicleCommand): Promise<ApiRecord> {
        if (!this.cookie || !this.userId) {
            throw new OpenApiError('AUTH_REQUIRED');
        }
        if (this.sessionExpires <= this.clock()) {
            await this.refreshSession();
            this.onRenewed?.();
        }
        const headers: Record<string, string> = { Cookie: this.cookie };
        if (method === 'POST') {
            headers['Content-Type'] = 'application/json';
        }
        const { payload } = await this.request(
            'developer.starline.ru',
            path,
            method,
            body === undefined ? undefined : JSON.stringify(body),
            headers,
        );
        if ([401, 403].includes(Number(payload.code))) {
            this.cookie = '';
            throw new OpenApiError('AUTH_REQUIRED');
        }
        if (Number(payload.code) === 429) {
            throw new OpenApiError('RATE_LIMITED', this.clock() + DAY);
        }
        if (Number(payload.code) !== 200) {
            throw new OpenApiError('API_ERROR');
        }
        return payload;
    }

    /**
     * Reads a documented API endpoint.
     *
     * @param path Read endpoint path
     */
    private async get(path: string): Promise<ApiRecord> {
        return this.apiRequest(path);
    }

    /**
     * Rejects malformed device identifiers before any request.
     *
     * @param id Provider device identifier
     */
    private validateDeviceId(id: string | number): void {
        if (!/^\d+$/.test(String(id))) {
            throw new OpenApiError('INVALID_DEVICE_ID');
        }
    }

    /**
     * Validates the command identity, direction and provider status.
     *
     * @param payload Untrusted provider answer
     * @param id Expected device ID
     * @param command Expected command type and direction
     * @param commandId Expected command identifier for status reads
     */
    private commandResult(
        payload: ApiRecord,
        id: string | number,
        command: VehicleCommand,
        commandId = '',
    ): CommandResult {
        if (payload.type !== command.type || payload.value !== command.value) {
            throw new OpenApiError('COMMAND_CONFLICT');
        }
        if (
            String(payload.device_id) !== String(id) ||
            typeof payload.cmd_id !== 'string' ||
            !/^[A-Za-z0-9]{32}$/.test(payload.cmd_id) ||
            (commandId && payload.cmd_id !== commandId) ||
            typeof payload.status !== 'number' ||
            !Number.isInteger(payload.status) ||
            payload.status < 0 ||
            payload.status > 6
        ) {
            throw new OpenApiError('INVALID_COMMAND_RESPONSE');
        }
        return { cmd_id: payload.cmd_id, status: payload.status };
    }

    /**
     * Submits one allowlisted command without automatic retries.
     *
     * @param id Numeric device ID
     * @param command Allowlisted command descriptor
     * @param pin Emergency PIN, only included in anti-hijack requests
     */
    public async sendCommand(id: string | number, command: VehicleCommand, pin?: string): Promise<CommandResult> {
        this.validateDeviceId(id);
        if (!allowedCommand(command)) {
            throw new OpenApiError('INVALID_COMMAND');
        }
        if (command.type === 'hijack' && (!pin || !/^[0-9]+$/.test(pin))) {
            throw new OpenApiError('INVALID_PIN');
        }
        const body = {
            type: command.type,
            value: command.value,
            ...(command.type === 'hijack' ? { variables: { pin_code: pin } } : {}),
        };
        const payload = await this.apiRequest(`/json/v2/device/${id}/async`, 'POST', body);
        return this.commandResult(payload, id, body);
    }

    /**
     * Reads status for the exact submitted command.
     *
     * @param id Numeric device ID
     * @param commandId Submitted command identifier
     * @param command Submitted command type and direction
     */
    public async commandStatus(
        id: string | number,
        commandId: string,
        command: VehicleCommand,
    ): Promise<CommandResult> {
        this.validateDeviceId(id);
        if (!allowedCommand(command)) {
            throw new OpenApiError('INVALID_COMMAND');
        }
        if (!/^[A-Za-z0-9]{32}$/.test(commandId)) {
            throw new OpenApiError('INVALID_COMMAND_ID');
        }
        return this.commandResult(await this.get(`/json/v2/device/${id}/async/${commandId}`), id, command, commandId);
    }

    /**
     * Requests a fresh vehicle position through the allowlisted endpoint.
     *
     * @param id Numeric device ID
     */
    public updatePosition(id: string | number): Promise<CommandResult> {
        return this.sendCommand(id, { type: 'update_position', value: 1 });
    }
    /**
     * Reads the submitted position request status.
     *
     * @param id Numeric device ID
     * @param commandId Submitted command identifier
     */
    public positionCommandStatus(id: string | number, commandId: string): Promise<CommandResult> {
        return this.commandStatus(id, commandId, { type: 'update_position', value: 1 });
    }

    /**
     * Reads and validates available device command capabilities.
     *
     * @param id Numeric device ID
     */
    public async controls(id: string | number): Promise<ApiRecord> {
        this.validateDeviceId(id);
        const result = await this.get(`/json/device/${id}/ctrls_library`);
        if (!result.controls || typeof result.controls !== 'object' || Array.isArray(result.controls)) {
            throw new OpenApiError('INVALID_CONTROLS');
        }
        return record(result.controls);
    }

    /**
     * Combines modern, older and shared vehicle inventories.
     */
    public async listDevices(): Promise<Device[]> {
        const result = await this.get(`/json/v1/user/${this.userId}/deviceList`);
        const modern = record(result.data).devices;
        if (!Array.isArray(modern)) {
            throw new OpenApiError('INVALID_DEVICE_LIST');
        }
        // Older devices and shares can be missing from the newer inventory.
        const info = await this.get(`/json/v2/user/${this.userId}/user_info`);
        if (!Array.isArray(info.devices) || !Array.isArray(info.shared_devices)) {
            throw new OpenApiError('INVALID_DEVICE_LIST');
        }
        const devices = new Map<string, Device>();
        for (const candidate of [...modern, ...info.devices, ...info.shared_devices]) {
            const device = record(candidate);
            const id = device.device_id;
            if (
                (typeof id === 'string' || typeof id === 'number') &&
                /^\d+$/.test(String(id)) &&
                !devices.has(String(id))
            ) {
                devices.set(String(id), { ...device, device_id: id });
            }
        }
        return [...devices.values()];
    }

    /**
     * Reads cached v3 telemetry for one numeric device ID.
     *
     * @param id Numeric provider device ID
     */
    public async deviceData(id: string | number): Promise<ApiRecord> {
        if (!/^\d+$/.test(String(id))) {
            throw new OpenApiError('INVALID_DEVICE_ID');
        }
        const result = await this.get(`/json/v3/device/${id}/data`);
        if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
            throw new OpenApiError('INVALID_DEVICE_DATA');
        }
        return record(result.data);
    }

    /**
     * Aborts pending requests and discards in-memory session tokens.
     */
    public close(): void {
        this.closed = true;
        for (const controller of this.active) {
            controller.abort();
        }
        this.cookie = this.slidToken = this.appToken = '';
    }
}
