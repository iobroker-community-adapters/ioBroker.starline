import { COMMANDS } from './openapi/command-types';
import en from './i18n/en.json';
import de from './i18n/de.json';
import ru from './i18n/ru.json';
import uk from './i18n/uk.json';
import fr from './i18n/fr.json';
import it from './i18n/it.json';
import es from './i18n/es.json';
import pt from './i18n/pt.json';
import nl from './i18n/nl.json';
import pl from './i18n/pl.json';
import zhcn from './i18n/zh-cn.json';

const translations = { en, de, ru, uk, fr, it, es, pt, nl, pl, 'zh-cn': zhcn };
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

// The two Russian coordinate defaults were transposed in 1.2.0.
const oldCoordinates: Record<string, string> = {
    'position.latitude': 'Координаты долготы',
    'position.longitude': 'Координаты широты',
};

const commandLabels = new Map<string, [string, string]>();
for (const [action, def] of Object.entries(COMMANDS)) {
    commandLabels.set(def.supported, [action, 'supported']);
    commandLabels.set(`${action}LastRequestedAt`, [action, 'lastRequestedAt']);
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
    const legacy = key.startsWith('control.') ? oldControls[key.slice(8)] : oldCoordinates[key];
    if (previous !== undefined && previous !== original && previous !== legacy && previous !== id) {
        return previous;
    }
    const normalized = key
        .replace(/^devices\.\d+\./, '')
        .replace(/^car_state\./, 'state.')
        .replace(/^car_alr_state\./, 'alarm_state.');

    const leaf = normalized.split('.').pop() ?? normalized;
    const result: ioBroker.Translated = { en: '' };
    for (const [language, labels] of Object.entries(translations)) {
        const dictionary: Record<string, string> = labels;
        const lookup = (id: string): string => (Object.hasOwn(dictionary, id) ? dictionary[id] : original);
        let value = lookup(Object.hasOwn(dictionary, normalized) ? normalized : leaf);
        const command = normalized.startsWith('commands.') && commandLabels.get(leaf);
        if (command) {
            const [action, suffix] = command;
            value = `${lookup(
                Object.hasOwn(dictionary, `commands.${action}`) ? `commands.${action}` : action,
            )} (${lookup(suffix)})`;
        }
        result[language as ioBroker.Languages] = value;
    }
    return result;
}

/**
 * Reads a text of the dictionaries in all languages.
 *
 * @param key Key in the dictionaries
 * @param value Replacement for `%s`
 */
export function translate(key: string, value = ''): ioBroker.Translated {
    const result: ioBroker.Translated = { en: '' };
    for (const [language, labels] of Object.entries(translations)) {
        const dictionary: Record<string, string> = labels;
        // a function, because `$&` in a string would be a pattern
        result[language as ioBroker.Languages] = dictionary[key].replace('%s', () => value);
    }
    return result;
}

const webUnits: Record<string, string> = {
    'position.s': 'km/h',
    'position.dir': '°',
    'position.ts': 's',
    ts_activity: 's',
    shortParking: 'min',
    longParking: 'min',
    ctemp: '°C',
    etemp: '°C',
    mayak_temp: '°C',
};

/**
 * Fill missing metadata without overwriting user-defined units, labels or descriptions.
 *
 * @param key Web state key
 * @param previous Existing metadata
 */
export function webMetadata(key: string, previous?: ioBroker.StateCommon): Partial<ioBroker.StateCommon> {
    if (key === 'battery' && previous?.desc === undefined) {
        return { desc: displayName('batteryDescription', undefined, 'Battery', 'batteryDescription') };
    }
    if (key === 'status' && previous?.states === undefined) {
        return { states: { 1: 'Online', 2: 'Offline' } };
    }
    if (previous?.unit === undefined && Object.hasOwn(webUnits, key)) {
        return { unit: webUnits[key] };
    }
    return {};
}
