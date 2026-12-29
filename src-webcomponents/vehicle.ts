/** What the element reads and shows, without the DOM: tested in Node.js */

/** States of a vehicle by connection, relative to the vehicle */
const STATE_IDS = {
    web: {
        arm: 'car_state.arm',
        alarm: 'car_state.alarm',
        door: 'car_state.door',
        trunk: 'car_state.trunk',
        hood: 'car_state.hood',
        online: 'status',
        battery: 'battery',
        ctemp: 'ctemp',
        etemp: 'etemp',
    },
    openApi: {
        arm: 'state.arm',
        alarm: 'state.alarm',
        door: 'state.door',
        trunk: 'state.trunk',
        hood: 'state.hood',
        online: 'online',
        battery: 'common.battery',
        ctemp: 'common.ctemp',
        etemp: 'common.etemp',
        fuel: 'obd.fuel_percent',
    },
} as const;

export type StateKey = keyof (typeof STATE_IDS)['openApi'];

/** The vehicle chosen in the settings */
export interface VehiclePath {
    /** Full ID, e.g. `starline.0.car` or `starline.0.openapi.devices.123` */
    id: string;
    /** e.g. `starline.0` */
    instance: string;
    /** ID without the instance, as the adapter names the vehicle in its messages */
    path: string;
    /** Name as long as the state `alias` is not known */
    name: string;
    /** Only StarLine Web provides controls in this component */
    canControl: boolean;
    /** Full state IDs */
    states: Partial<Record<StateKey, string>>;
}

/**
 * Reads the ID of a vehicle; also accepts the ID of one of its states. Returns null if it is no vehicle.
 *
 * @param value setting `vehicle`
 */
export function getVehicle(value: string | undefined): VehiclePath | null {
    const parts = (value ?? '').trim().split('.');
    if (parts[0] !== 'starline' || !/^\d+$/.test(parts[1] ?? '') || !parts[2]) {
        return null;
    }
    const openApi = parts[2] === 'openapi' && parts[3] === 'devices';
    if (openApi && !parts[4]) {
        return null;
    }
    const vehicle = parts.slice(0, openApi ? 5 : 3);
    const id = vehicle.join('.');
    return {
        id,
        instance: vehicle.slice(0, 2).join('.'),
        path: vehicle.slice(2).join('.'),
        name: vehicle[vehicle.length - 1],
        canControl: !openApi,
        states: Object.fromEntries(
            Object.entries(STATE_IDS[openApi ? 'openApi' : 'web']).map(([key, state]) => [key, `${id}.${state}`]),
        ),
    };
}

/**
 * Reads a boolean: StarLine sends 0 and 1 or false and true. Everything else is unknown, not false.
 *
 * @param value value of a state
 */
export function toFlag(value: unknown): boolean | null {
    if (value === true || value === 1) {
        return true;
    }
    return value === false || value === 0 ? false : null;
}

/**
 * Whether the vehicle is connected with StarLine: OpenAPI has a boolean, StarLine Web 1 (online) and 2 (offline).
 *
 * @param value value of `online` or `status`
 */
export function isOffline(value: unknown): boolean {
    return value === false || value === 2;
}

/**
 * URLs to try for the picture in the settings, in this order. Empty if there is none.
 *
 * A file in the storage of ioBroker is served by web below its root and by admin below `files/`. The element does not
 * know its host, only where its own module lies: `<base>/adapter/starline/webcomponents/`.
 *
 * @param value path in the file storage (`0_userdata.0/car.png`), http(s) or data URL, or an SVG
 * @param moduleUrl URL of the module of the element
 */
export function getImageUrls(value: string | undefined, moduleUrl: string): string[] {
    const image = (value ?? '').trim();
    if (!image) {
        return [];
    }
    if (/^(https?:\/\/|data:image\/)/i.test(image)) {
        return [image];
    }
    if (/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(image)) {
        // as an image: scripts in it do not run
        return [`data:image/svg+xml,${encodeURIComponent(image)}`];
    }
    if (/^[a-z][a-z0-9+-]*:/i.test(image)) {
        return [];
    }
    const file = image
        .split('/')
        .filter(part => part && part !== '.' && part !== '..')
        .map(encodeURIComponent)
        .join('/');
    return ['../../../', '../../../files/'].map(base => new URL(base + file, moduleUrl).href);
}
