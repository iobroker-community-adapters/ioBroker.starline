import type { AdapterInstance } from '@iobroker/adapter-core';
import {
    type ActionContext,
    type ConfigItemAny,
    type DeviceDetails,
    type DeviceInfo,
    type DeviceLoadContext,
    DeviceManagement,
    type InstanceDetails,
    type StatusIndicator,
} from '@iobroker/dm-utils';

import { displayName, translate } from './state-names';

/** Time in ms the GUI waits for the answer of StarLine, longer than the timeout of the request */
const COMMAND_TIMEOUT = 70_000;

/** One vehicle the adapter reads */
export interface Vehicle {
    /** ID of the vehicle at StarLine */
    deviceId: string;
    /** Prefix of its states without namespace, e.g. `car` or `openapi.devices.123` */
    path: string;
    /** Name of the vehicle */
    name: string;
    /** Connection the vehicle comes from; only StarLine Web provides actions on the card */
    source: 'web' | 'openApi';
    /** Whether this connection works now */
    connected: boolean;
}

/** What the device manager needs from the adapter */
export interface VehicleHost extends AdapterInstance {
    /** Vehicles of all enabled connections */
    getVehicles(): Promise<Vehicle[]>;
    /** Arms or disarms a vehicle; resolves with the reason when StarLine did not accept the command */
    setArmed(deviceId: string, armed: boolean): Promise<string | undefined>;
}

/** States on the card, relative to the vehicle; the first existing one of each row is shown */
const CARD_ROWS: Readonly<Record<Vehicle['source'], readonly string[]>> = {
    web: ['battery', 'ctemp', 'etemp', 'gsm_lvl', 'balance'],
    openApi: ['common.battery', 'common.ctemp', 'common.etemp', 'common.gsm_lvl', 'obd.fuel_percent', 'obd.mileage'],
};

/** States below `car_state` (Web) or `state` (OpenAPI) in the details */
const DETAIL_STATES = [
    'door',
    'trunk',
    'hood',
    'hbrake',
    'run',
    'ign',
    'r_start',
    'webasto',
    'valet',
    'hijack',
    'shock_bpass',
    'tilt_bpass',
    'add_sens_bpass',
] as const;

/** Further states in the details */
const DETAIL_ROWS: Readonly<Record<Vehicle['source'], readonly string[]>> = {
    web: ['position.latitude', 'position.longitude', 'position.s', 'position.sat_qty', 'fw_version'],
    openApi: ['position.latitude', 'position.longitude', 'position.s', 'position.sat_qty', 'firmware_version'],
};

/** Opened parts of the vehicle that are shown in the status line */
const OPEN_PARTS = ['door', 'trunk', 'hood'] as const;

/**
 * Creates an icon of a padlock in the color of the text around it. Admin has no named icon for it.
 *
 * @param shackle SVG path of the shackle
 */
function padlock(shackle: string): string {
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">' +
        `<path d="${shackle}" fill="none" stroke="currentColor" stroke-width="2"/>` +
        '<path d="M6 9h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" fill="currentColor"/></svg>';
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

const ICON_ARMED = padlock('M8 10V6a4 4 0 0 1 8 0v4');
const ICON_DISARMED = padlock('M8 10V6a4 4 0 0 1 7.5-2');

const FULL_WIDTH = { xs: 12, sm: 12, md: 12, lg: 12, xl: 12 } as const;

/**
 * Prefix of the vehicle status states: the two connections use different groups.
 *
 * @param vehicle vehicle
 */
function statusGroup(vehicle: Vehicle): string {
    return `${vehicle.path}.${vehicle.source === 'web' ? 'car_state' : 'state'}`;
}

/**
 * Text for an open part in all languages, e.g. "Trunk: open".
 *
 * @param part key of the part
 */
function openText(part: (typeof OPEN_PARTS)[number]): ioBroker.Translated {
    const text = translate(part);
    const open = translate('dm.open');
    for (const language of Object.keys(text) as ioBroker.Languages[]) {
        text[language] = `${text[language]}: ${open[language]}`;
    }
    return text;
}

/** The vehicles in the device manager of admin: live status, and arming and disarming with a confirmation. */
export class StarlineDeviceManagement extends DeviceManagement<VehicleHost> {
    protected override async getInstanceInfo(): Promise<InstanceDetails> {
        return { ...(await super.getInstanceInfo()), identifierLabel: translate('device_id') };
    }

    protected override async loadDevices(context: DeviceLoadContext<string>): Promise<void> {
        const vehicles = await this.adapter.getVehicles();
        context.setTotalDevices(vehicles.length);
        for (const vehicle of vehicles) {
            context.addDevice(await this.toDeviceInfo(vehicle));
        }
    }

    protected override async getDeviceDetails(id: string): Promise<DeviceDetails<string> | null> {
        const vehicle = (await this.adapter.getVehicles()).find(({ path }) => path === id);
        if (!vehicle) {
            return null;
        }
        const group = statusGroup(vehicle);
        const items = await this.stateItems([
            ...DETAIL_STATES.map(key => `${group}.${key}`),
            ...DETAIL_ROWS[vehicle.source].map(key => `${vehicle.path}.${key}`),
        ]);
        return { id, schema: { type: 'panel', items } };
    }

    /**
     * Creates the card of a vehicle.
     *
     * @param vehicle vehicle
     */
    private async toDeviceInfo(vehicle: Vehicle): Promise<DeviceInfo<string>> {
        const { path, name, source, connected } = vehicle;
        const prefix = `${this.adapter.namespace}.${path}`;
        const alarm = translate('dm.alarm');
        const info: DeviceInfo<string> = {
            id: path,
            identifier: vehicle.deviceId,
            name,
            icon: `adapter/${this.adapter.name}/logo-96x96.png`,
            manufacturer: 'StarLine',
            model: source === 'web' ? 'StarLine Web' : translate('dm.readOnly'),
            status: connected
                ? {
                      connection:
                          source === 'web'
                              ? { stateId: `${prefix}.status`, mapping: { 1: 'connected', 2: 'disconnected' } }
                              : { stateId: `${prefix}.online`, mapping: { true: 'connected', false: 'disconnected' } },
                      // StarLine Web sends 0 and 1 or false and true
                      warning: {
                          stateId: `${this.adapter.namespace}.${statusGroup(vehicle)}.alarm`,
                          mapping: { true: alarm, 1: alarm },
                      },
                  }
                : { connection: 'disconnected', warning: translate('dm.outdated') },
            indicators: this.indicators(vehicle),
            customInfo: {
                id: path,
                schema: {
                    type: 'panel',
                    items: await this.stateItems(CARD_ROWS[source].map(key => `${path}.${key}`)),
                },
            },
            hasDetails: true,
        };
        if (source === 'web') {
            info.actions = [true, false].map(armed => {
                const action = armed ? 'arm' : 'disarm';
                return {
                    id: action,
                    icon: armed ? ICON_ARMED : ICON_DISARMED,
                    title: translate(`dm.${action}`),
                    description: translate(`dm.${action}`),
                    color: armed ? 'primary' : 'secondary',
                    confirmation: translate(`dm.${action}Confirm`, name),
                    timeout: COMMAND_TIMEOUT,
                    // uses the ID of the vehicle on this card, even if it was renamed in the meantime
                    handler: async (_id: string, context: ActionContext) => {
                        await this.command(vehicle.deviceId, armed, context);
                        return { refresh: 'none' as const };
                    },
                };
            });
        }
        return info;
    }

    /**
     * Sends the command and tells the user whether StarLine accepted it. The card shows the new status only when
     * the vehicle reports it: an accepted command may still fail in the vehicle.
     *
     * @param deviceId ID of the vehicle at StarLine
     * @param armed whether to arm or to disarm
     * @param context dialogs in the GUI
     */
    private async command(deviceId: string, armed: boolean, context: ActionContext): Promise<void> {
        let error: string | undefined;
        try {
            error = await this.adapter.setArmed(deviceId, armed);
        } catch (e) {
            error = String(e);
        }
        if (error === 'NOT_CONNECTED') {
            await context.showMessage(translate('dm.notConnected'));
        } else if (error) {
            await context.showMessage(translate('dm.failed', error));
        } else {
            await context.showMessage(translate('dm.accepted'));
        }
    }

    /**
     * Creates the symbols of the status line: armed, disarmed or unknown, and what is open.
     *
     * @param vehicle vehicle
     */
    private indicators(vehicle: Vehicle): StatusIndicator[] {
        const group = `${this.adapter.namespace}.${statusGroup(vehicle)}`;
        return [
            {
                id: 'arm',
                value: {
                    stateId: `${group}.arm`,
                    mapping: { true: 'armed', 1: 'armed', false: 'disarmed', 0: 'disarmed' },
                },
                // every other value is unknown: it must not look like "disarmed"
                levels: [
                    { value: 'armed', icon: ICON_ARMED, color: 'ok', text: translate('dm.armed') },
                    { value: 'disarmed', icon: ICON_DISARMED, color: 'warning', text: translate('dm.disarmed') },
                    { color: 'inactive', text: translate('dm.unknown') },
                ],
                tooltip: translate('control.arm'),
                hideIfEmpty: false,
                order: 1,
            },
            ...OPEN_PARTS.map((part, index) => ({
                id: part,
                // only an open part has a value, so the symbol is hidden otherwise
                value: { stateId: `${group}.${part}`, mapping: { true: true, 1: true } },
                color: 'warning' as const,
                text: openText(part),
                order: 2 + index,
            })),
        ];
    }

    /**
     * Creates read-only rows with live values. States without a value are left out: `null` would look like "false".
     *
     * @param ids state IDs without namespace
     */
    private async stateItems(ids: string[]): Promise<Record<string, ConfigItemAny>> {
        const items: Record<string, ConfigItemAny> = {};
        for (const id of ids) {
            const state = await this.adapter.getStateAsync(id);
            if (state?.val === undefined || state.val === null) {
                continue;
            }
            const obj = await this.adapter.getObjectAsync(id);
            if (!obj) {
                continue;
            }
            const opens = OPEN_PARTS.some(part => id.endsWith(`.${part}`));
            items[`_${id.replace(/\W/g, '_')}`] = {
                type: 'state',
                oid: id,
                // some states are writable, but here nothing may be changed without a confirmation
                control: 'text',
                label: obj.common.name || displayName(id, undefined, id, id),
                trueText: translate(opens ? 'dm.open' : 'dm.yes'),
                falseText: translate(opens ? 'dm.closed' : 'dm.no'),
                addColon: true,
                size: 14,
                ...FULL_WIDTH,
            };
        }
        return items;
    }
}
