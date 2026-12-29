/**
 * `<iob-starline-vehicle>`: one vehicle with a picture of the user, for vis-2, devices, Aura and admin.
 *
 * Plain DOM, no framework. The nodes are created once and only updated, so the picture does not flicker when a state
 * changes. Arming and disarming goes to the adapter as a message after a confirmation, because only the message tells
 * whether StarLine accepted the command.
 */
import { DIALOG_CLOSE_EVENT, type WebComponentSettings } from '@iobroker/web-components';
import { defineWebComponent, getThemeCssVariables, IobWebComponent } from '@iobroker/web-components/element';
import { CAR } from './car';
import { DIALOG_STYLES, LOCKED, STYLES, UNLOCKED } from './styles';
import { getImageUrls, getVehicle, isOffline, type StateKey, toFlag, type VehiclePath } from './vehicle';

/** Texts of src/lib/i18n by language, filled in by build.mjs */
declare const STARLINE_WORDS: Record<string, Record<string, string>>;

/** Longer than the timeout of the adapter for its request to StarLine */
const ANSWER_TIMEOUT = 70_000;
/** How long the result of a command is shown */
const MESSAGE_TIME = 15_000;

const VALUES: [StateKey, string][] = [
    ['battery', 'battery'],
    ['ctemp', 'ctemp'],
    ['etemp', 'etemp'],
    ['fuel', 'obd.fuel_percent'],
];
const OPEN_PARTS = ['door', 'trunk', 'hood'] as const;

/** Shown in the editor of the host as long as no vehicle is chosen */
const SAMPLE: Partial<Record<StateKey, ioBroker.StateValue>> = { arm: true, battery: 12.6, ctemp: 21, etemp: 35 };

/** What the adapter answers to `setArmed` */
type Answer = { result?: boolean; error?: string } | null;

/** Values of the settings in the manifest */
interface VehicleSettings extends WebComponentSettings {
    vehicle: string;
    title: string;
    image: string;
    imageFit: string;
    showValues: boolean;
    showControls: boolean;
}

/**
 * Creates an element.
 *
 * @param tag name of the element
 * @param className its CSS class
 * @param children content
 */
function create<T extends keyof HTMLElementTagNameMap>(
    tag: T,
    className = '',
    ...children: (Node | string)[]
): HTMLElementTagNameMap[T] {
    const element = document.createElement(tag);
    element.className = className;
    element.append(...children);
    return element;
}

class StarlineVehicleElement extends IobWebComponent<VehicleSettings> {
    readonly #name = create('div', 'name');
    readonly #arm = create('div', 'arm');
    readonly #image = create('img');
    readonly #car = create('div');
    readonly #badges = create('div', 'badges');
    readonly #values = create('div', 'values');
    readonly #message = create('div', 'message');
    readonly #armButton = create('button');
    readonly #disarmButton = create('button');
    readonly #controls = create('div', 'buttons controls', this.#armButton, this.#disarmButton);
    readonly #choose = create('div', 'choose');
    readonly #content: HTMLElement[];
    readonly #root = create('div', 'root');

    /** Setting the picture was loaded for */
    #imageValue: string | undefined;
    /** Further URLs to try if the current one cannot be loaded */
    #imageUrls: string[] = [];
    /** Whether the user is asked or a command waits for its answer: no second one */
    #busy = false;
    /** Whether a command waits for its answer */
    #sending = false;
    #result: { text: string; error: boolean } | null = null;
    #resultTimer: ReturnType<typeof setTimeout> | undefined;

    public constructor() {
        super();
        this.#car.innerHTML = CAR;
        const car = this.#car.firstElementChild!;
        const picture = create('div', 'picture', this.#image, car, this.#badges);
        this.#image.alt = '';
        this.#image.hidden = true;
        this.#image.onload = () => this.#showPicture(car, true);
        this.#image.onerror = () => {
            this.#showPicture(car, false);
            this.#nextImage();
        };
        this.#content = [
            create('div', 'head', this.#name, this.#arm),
            picture,
            this.#values,
            this.#message,
            this.#controls,
        ];
        this.#root.append(...this.#content, this.#choose);
        this.#armButton.onclick = () => void this.#command(true);
        this.#disarmButton.onclick = () => void this.#command(false);
        this.attachShadow({ mode: 'open' }).append(create('style', '', STYLES), this.#root);
    }

    public override disconnectedCallback(): void {
        super.disconnectedCallback();
        clearTimeout(this.#resultTimer);
        this.#result = null;
    }

    protected override getStateIds(settings: VehicleSettings): string[] {
        const vehicle = getVehicle(settings.vehicle);
        return vehicle
            ? [
                  ...Object.values(vehicle.states),
                  `${vehicle.id}.alias`,
                  `${vehicle.instance}.info.connection`,
                  `system.adapter.${vehicle.instance}.alive`,
              ]
            : [];
    }

    protected override render(): void {
        const vehicle = getVehicle(this.settings.vehicle);
        const sample = !vehicle && this.editMode;
        for (const part of this.#content) {
            part.hidden = !vehicle && !sample;
        }
        this.#choose.hidden = !!vehicle || sample;
        this.#choose.textContent = this.#word('wc.chooseVehicle');
        this.#root.classList.toggle('edit', this.editMode);
        this.#loadImage();
        if (!vehicle && !sample) {
            return;
        }

        const value = (key: StateKey): unknown => (vehicle ? this.states[vehicle.states[key] ?? '']?.val : SAMPLE[key]);
        const alias = vehicle && this.states[`${vehicle.id}.alias`]?.val;
        this.#name.textContent = this.settings.title || String(alias || vehicle?.name || 'StarLine');

        const armed = toFlag(value('arm'));
        this.#arm.className = `arm ${armed === null ? '' : armed ? 'armed' : 'disarmed'}`;
        this.#arm.innerHTML = armed === null ? '' : armed ? LOCKED : UNLOCKED;
        this.#arm.append(this.#word(armed === null ? 'dm.unknown' : armed ? 'dm.armed' : 'dm.disarmed'));

        const stopped = !!vehicle && this.states[`system.adapter.${vehicle.instance}.alive`]?.val === false;
        const outdated = !!vehicle && this.states[`${vehicle.instance}.info.connection`]?.val === false;
        const offline = isOffline(value('online'));
        this.#root.classList.toggle('offline', stopped || outdated || offline);
        const badge = (text: string, className: string): HTMLElement => create('span', `badge ${className}`, text);
        this.#badges.replaceChildren(
            ...(toFlag(value('alarm')) ? [badge(this.#word('dm.alarm'), 'alarm')] : []),
            ...OPEN_PARTS.filter(part => toFlag(value(part))).map(part =>
                badge(`${this.#word(part)}: ${this.#word('dm.open')}`, ''),
            ),
            ...(stopped
                ? [badge(this.#word('wc.notRunning'), 'info')]
                : outdated
                  ? [badge(this.#word('dm.outdated'), 'info')]
                  : offline
                    ? [badge(this.#word('wc.offline'), 'info')]
                    : []),
        );

        this.#renderValues(vehicle, value);
        this.#message.hidden = !this.#sending && !this.#result;
        this.#message.className = `message ${!this.#sending && this.#result?.error ? 'error' : ''}`;
        this.#message.textContent = this.#sending ? this.#word('wc.sending') : (this.#result?.text ?? '');

        this.#controls.hidden = this.settings.showControls === false || (!!vehicle && !vehicle.canControl);
        this.#armButton.textContent = this.#word('dm.arm');
        this.#disarmButton.textContent = this.#word('dm.disarm');
        this.#armButton.disabled = this.#disarmButton.disabled = this.#busy || stopped;
    }

    /**
     * Shows the values that the vehicle reports.
     *
     * @param vehicle vehicle, null for the sample
     * @param value reads a value
     */
    #renderValues(vehicle: VehiclePath | null, value: (key: StateKey) => unknown): void {
        const lang = this.systemLang === 'zh-cn' ? 'zh-CN' : this.systemLang;
        const rows: HTMLElement[] = [];
        for (const [key, word] of VALUES) {
            const val = value(key);
            if (typeof val !== 'number') {
                continue;
            }
            const unit =
                (this.objects[vehicle?.states[key] ?? '']?.common as ioBroker.StateCommon | undefined)?.unit ??
                (key === 'ctemp' || key === 'etemp' ? '°C' : '');
            rows.push(
                create(
                    'span',
                    '',
                    create('span', '', `${this.#word(word)}: `),
                    `${val.toLocaleString(lang, { maximumFractionDigits: 1 })} ${unit}`.trim(),
                ),
            );
        }
        this.#values.replaceChildren(...rows);
        // a message takes the place of the values, so the picture keeps its size
        this.#values.hidden = this.settings.showValues === false || !rows.length || this.#sending || !!this.#result;
    }

    /** Loads the picture if the setting changed. */
    #loadImage(): void {
        this.#image.classList.toggle('cover', this.settings.imageFit === 'cover');
        const value = this.settings.image ?? '';
        if (value === this.#imageValue) {
            return;
        }
        this.#imageValue = value;
        this.#imageUrls = getImageUrls(value, import.meta.url);
        if (!this.#nextImage()) {
            this.#image.removeAttribute('src');
            this.#showPicture(this.#root.querySelector('.picture > svg')!, false);
        }
    }

    /** Tries the next URL; returns false if there is none. */
    #nextImage(): boolean {
        const url = this.#imageUrls.shift();
        if (url) {
            this.#image.src = url;
        }
        return !!url;
    }

    /**
     * Shows the picture of the user or the drawing.
     *
     * @param car drawing
     * @param own whether the picture of the user is loaded
     */
    #showPicture(car: Element, own: boolean): void {
        this.#image.hidden = !own;
        car.toggleAttribute('hidden', own);
    }

    /**
     * Arms or disarms the vehicle after a confirmation and shows the result.
     *
     * @param armed whether to arm or to disarm
     */
    async #command(armed: boolean): Promise<void> {
        const vehicle = getVehicle(this.settings.vehicle);
        const socket = this.socket;
        if (!vehicle?.canControl || !socket || this.editMode || this.#busy) {
            return;
        }
        this.#busy = true;
        try {
            if (!(await this.#confirm(armed, this.#name.textContent ?? vehicle.name))) {
                return;
            }
            this.#sending = true;
            this.render();
            let timer: ReturnType<typeof setTimeout> | undefined;
            const answer = await Promise.race([
                socket.sendTo<Answer>(vehicle.instance, 'setArmed', { vehicle: vehicle.path, armed }),
                new Promise<null>(resolve => {
                    timer = setTimeout(() => resolve(null), ANSWER_TIMEOUT);
                }),
            ]).finally(() => clearTimeout(timer));
            if (answer?.result) {
                this.#showResult(this.#word('dm.accepted'), false);
            } else if (answer?.error === 'NOT_CONNECTED') {
                this.#showResult(this.#word('dm.notConnected'), true);
            } else if (answer?.error) {
                this.#showResult(this.#word('dm.failed', answer.error), true);
            } else {
                this.#showResult(this.#word('wc.noAnswer'), true);
            }
        } catch (e) {
            this.#showResult(this.#word('dm.failed', String(e)), true);
        } finally {
            this.#busy = this.#sending = false;
            this.render();
        }
    }

    /**
     * Asks the user. Only the button with the action confirms, not closing the dialog.
     *
     * @param armed whether to arm or to disarm
     * @param name name of the vehicle
     */
    async #confirm(armed: boolean, name: string): Promise<boolean> {
        const action = armed ? 'dm.arm' : 'dm.disarm';
        const content = create('div');
        for (const [variable, color] of Object.entries(getThemeCssVariables(this.theme))) {
            // the dialog lies outside of the element
            content.style.setProperty(variable, color);
        }
        const button = (text: string, className: string, result: boolean): HTMLButtonElement => {
            const element = create('button', className, text);
            element.onclick = () =>
                content.dispatchEvent(
                    new CustomEvent(DIALOG_CLOSE_EVENT, { detail: result, bubbles: true, composed: true }),
                );
            return element;
        };
        content
            .attachShadow({ mode: 'open' })
            .append(
                create('style', '', DIALOG_STYLES),
                create('p', '', this.#word(`${action}Confirm`, name)),
                create(
                    'div',
                    'buttons',
                    button(this.#word('wc.cancel'), '', false),
                    button(this.#word(action), 'main', true),
                ),
            );
        return (await this.openDialog({ title: this.#word(action), element: content, width: 420 })) === true;
    }

    /**
     * Shows the result of a command for some seconds.
     *
     * @param text what to show
     * @param error whether the command failed
     */
    #showResult(text: string, error: boolean): void {
        clearTimeout(this.#resultTimer);
        this.#result = { text, error };
        this.#resultTimer = setTimeout(() => {
            this.#result = null;
            this.render();
        }, MESSAGE_TIME);
    }

    /**
     * Text in the language of the system.
     *
     * @param key key in src/lib/i18n
     * @param value replacement for `%s`
     */
    #word(key: string, value = ''): string {
        return (STARLINE_WORDS[this.systemLang] ?? STARLINE_WORDS.en)[key].replace('%s', () => value);
    }
}

defineWebComponent('iob-starline-vehicle', StarlineVehicleElement);
