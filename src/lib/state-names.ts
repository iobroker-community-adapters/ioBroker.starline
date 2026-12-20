import { labels } from './state-labels';

const oldControls: Record<string, string> = {
    valet: 'Valet Mode',
    hijack: 'Anti-Hijack Mode',
    update_position: 'Update Vehicle Position',
    shock_bpass: 'Shock Sensor Bypass',
    tilt_bpass: 'Tilt Sensor Bypass',
    webasto: 'Webasto Control',
    ign: 'Remote Start',
    arm: 'Security System Status',
    poke: 'Horn Signal',
    add_sens_bpass: 'Additional Sensor Bypass',
    out: 'Additional Channel Control',
    checkballance: 'Check Balance',
    checktemp: 'Check Temperature',
};
const compound: Record<string, string[]> = {
    'control.ign': ['r_start'],
    'control.webasto': ['heater'],
    webasto_timer: ['heater', 'timer'],
    r_start_timer: ['r_start', 'timer'],
    shock_bpass: ['shock', 'bypass'],
    tilt_bpass: ['tilt', 'bypass'],
    add_sens_bpass: ['add', 'bypass'],
    shock_h: ['shock', 'high'],
    shock_l: ['shock', 'low'],
    add_h: ['add', 'high'],
    add_l: ['add', 'low'],
    heater_liquid_temp: ['heater', 'liquid'],
    heater_air_temp: ['heater', 'air'],
    motohours_reset_ts: ['motohrs', 'reset'],
    fuel_litres: ['fuel', 'l'],
    fuel_percent: ['fuel', '%'],
    battery_percents: ['battery', '%'],
    battery_wt: ['battery', 'kWh'],
    soh_percents: ['soh', '%'],
    soh_kwth: ['soh', 'kWh'],
};
/**
 * Resolve a relative state path to shared labels.
 *
 * @param key Normalized state path
 */
function parts(key: string): string[] {
    const leaf = key.split('.').pop() ?? key;
    const name = Object.hasOwn(labels, key) || Object.hasOwn(compound, key) ? key : leaf;
    const terms = compound[name] ?? [name];
    if (key.startsWith('alarm_state.')) {
        return ['alarm', ...terms];
    }
    if (leaf === 'ts' || leaf === 'timestamp') {
        return [key.split('.')[0], leaf];
    }
    return terms;
}

/**
 * Replace only known defaults for this exact path. Preserve user strings and translation objects.
 *
 * @param key Relative key
 * @param previous Stored name
 * @param original Prior adapter default
 * @param id Relative object ID
 */
export function displayName(
    key: string,
    previous: ioBroker.StringOrTranslated | undefined,
    original: string,
    id: string,
): ioBroker.StringOrTranslated {
    const legacy = key.startsWith('control.') ? oldControls[key.slice(8)] : undefined;
    if (previous !== undefined && previous !== original && previous !== legacy && previous !== id) {
        return previous;
    }
    const normalized = key
        .replace(/^devices\.\d+\./, '')
        .replace(/^car_state\./, 'state.')
        .replace(/^car_alr_state\./, 'alarm_state.');
    const keys = parts(normalized);
    const result: ioBroker.Translated = { en: '' };
    for (const lang of Object.keys(labels.alias) as ioBroker.Languages[]) {
        result[lang] = keys.map(k => labels[k]?.[lang] ?? labels[k.split('.').pop() ?? k]?.[lang] ?? k).join(' · ');
    }
    return result;
}
