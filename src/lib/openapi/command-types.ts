export type CommandKey =
    | 'engineStart'
    | 'engineStop'
    | 'requestBalanceSim2'
    | 'panic'
    | 'shockBypass'
    | 'tiltBypass'
    | 'extraBypass'
    | 'auxOutputOn'
    | 'auxOutputOff'
    | 'recorderOn'
    | 'recorderOff'
    | 'antiHijackOn'
    | 'antiHijackOff'
    | 'flex1'
    | 'flex2'
    | 'flex3'
    | 'flex4'
    | 'flex5'
    | 'flex6'
    | 'flex7'
    | 'flex8'
    | 'flex9'
    | 'updatePosition'
    | 'requestBalance'
    | 'heaterOn'
    | 'heaterOff'
    | 'arm'
    | 'armQuiet'
    | 'disarmQuiet'
    | 'handsFreeOn'
    | 'handsFreeOff'
    | 'disarmTrunk'
    | 'soundHorn'
    | 'serviceModeOn'
    | 'serviceModeOff'
    | 'disarm';
/** Exact provider command type and direction. */
export interface VehicleCommand {
    /** Provider command name. */
    type: string;
    /** Command value, including SIM index 2 for balance requests. */
    value: 0 | 1 | 2;
}
interface ActionDefinition {
    name: string;
    option:
        | 'openApiPositionRequestsEnabled'
        | 'openApiBalanceRequestsEnabled'
        | 'openApiHeaterCommandsEnabled'
        | 'openApiSecurityCommandsEnabled'
        | 'openApiQuietSecurityEnabled'
        | 'openApiHandsFreeEnabled'
        | 'openApiTrunkEnabled'
        | 'openApiEngineEnabled'
        | 'openApiSim2Enabled'
        | 'openApiPanicEnabled'
        | 'openApiShockBypassEnabled'
        | 'openApiTiltBypassEnabled'
        | 'openApiExtraBypassEnabled'
        | 'openApiAuxOutputEnabled'
        | 'openApiRecorderEnabled'
        | 'openApiAntiHijackEnabled'
        | 'openApiFlex1Enabled'
        | 'openApiFlex2Enabled'
        | 'openApiFlex3Enabled'
        | 'openApiFlex4Enabled'
        | 'openApiFlex5Enabled'
        | 'openApiFlex6Enabled'
        | 'openApiFlex7Enabled'
        | 'openApiFlex8Enabled'
        | 'openApiFlex9Enabled'
        | 'openApiHornEnabled'
        | 'openApiServiceModeEnabled';
    supported: string;
    variants: readonly VehicleCommand[];
}
// Only these explicitly implemented actions may reach the vehicle endpoint.
export const COMMANDS: Readonly<Record<CommandKey, ActionDefinition>> = Object.freeze({
    engineStart: {
        name: 'engineStart',
        option: 'openApiEngineEnabled',
        supported: 'engineStartSupported',
        variants: [
            { type: 'ign', value: 1 },
            { type: 'ign_start', value: 1 },
        ],
    },
    engineStop: {
        name: 'engineStop',
        option: 'openApiEngineEnabled',
        supported: 'engineStopSupported',
        variants: [
            { type: 'ign', value: 0 },
            { type: 'ign_stop', value: 1 },
        ],
    },
    requestBalanceSim2: {
        name: 'requestBalanceSim2',
        option: 'openApiSim2Enabled',
        supported: 'requestBalanceSim2Supported',
        variants: [{ type: 'getbalance', value: 2 }],
    },
    panic: {
        name: 'panic',
        option: 'openApiPanicEnabled',
        supported: 'panicSupported',
        variants: [{ type: 'panic', value: 1 }],
    },
    shockBypass: {
        name: 'shockBypass',
        option: 'openApiShockBypassEnabled',
        supported: 'shockBypassSupported',
        variants: [{ type: 'shock_bpass', value: 1 }],
    },
    tiltBypass: {
        name: 'tiltBypass',
        option: 'openApiTiltBypassEnabled',
        supported: 'tiltBypassSupported',
        variants: [{ type: 'tilt_bpass', value: 1 }],
    },
    extraBypass: {
        name: 'extraBypass',
        option: 'openApiExtraBypassEnabled',
        supported: 'extraBypassSupported',
        variants: [{ type: 'add_sens_bpass', value: 1 }],
    },
    auxOutputOn: {
        name: 'auxOutputOn',
        option: 'openApiAuxOutputEnabled',
        supported: 'auxOutputOnSupported',
        variants: [{ type: 'out', value: 1 }],
    },
    auxOutputOff: {
        name: 'auxOutputOff',
        option: 'openApiAuxOutputEnabled',
        supported: 'auxOutputOffSupported',
        variants: [{ type: 'out', value: 0 }],
    },
    recorderOn: {
        name: 'recorderOn',
        option: 'openApiRecorderEnabled',
        supported: 'recorderOnSupported',
        variants: [{ type: 'dvr', value: 1 }],
    },
    recorderOff: {
        name: 'recorderOff',
        option: 'openApiRecorderEnabled',
        supported: 'recorderOffSupported',
        variants: [{ type: 'dvr', value: 0 }],
    },
    antiHijackOn: {
        name: 'antiHijackOn',
        option: 'openApiAntiHijackEnabled',
        supported: 'antiHijackOnSupported',
        variants: [{ type: 'hijack', value: 1 }],
    },
    antiHijackOff: {
        name: 'antiHijackOff',
        option: 'openApiAntiHijackEnabled',
        supported: 'antiHijackOffSupported',
        variants: [{ type: 'hijack', value: 0 }],
    },
    flex1: {
        name: 'flex1',
        option: 'openApiFlex1Enabled',
        supported: 'flex1Supported',
        variants: [{ type: 'flex_1', value: 1 }],
    },
    flex2: {
        name: 'flex2',
        option: 'openApiFlex2Enabled',
        supported: 'flex2Supported',
        variants: [{ type: 'flex_2', value: 1 }],
    },
    flex3: {
        name: 'flex3',
        option: 'openApiFlex3Enabled',
        supported: 'flex3Supported',
        variants: [{ type: 'flex_3', value: 1 }],
    },
    flex4: {
        name: 'flex4',
        option: 'openApiFlex4Enabled',
        supported: 'flex4Supported',
        variants: [{ type: 'flex_4', value: 1 }],
    },
    flex5: {
        name: 'flex5',
        option: 'openApiFlex5Enabled',
        supported: 'flex5Supported',
        variants: [{ type: 'flex_5', value: 1 }],
    },
    flex6: {
        name: 'flex6',
        option: 'openApiFlex6Enabled',
        supported: 'flex6Supported',
        variants: [{ type: 'flex_6', value: 1 }],
    },
    flex7: {
        name: 'flex7',
        option: 'openApiFlex7Enabled',
        supported: 'flex7Supported',
        variants: [{ type: 'flex_7', value: 1 }],
    },
    flex8: {
        name: 'flex8',
        option: 'openApiFlex8Enabled',
        supported: 'flex8Supported',
        variants: [{ type: 'flex_8', value: 1 }],
    },
    flex9: {
        name: 'flex9',
        option: 'openApiFlex9Enabled',
        supported: 'flex9Supported',
        variants: [{ type: 'flex_9', value: 1 }],
    },
    armQuiet: {
        name: 'Arm silently',
        option: 'openApiQuietSecurityEnabled',
        supported: 'armQuietSupported',
        variants: [
            { type: 'arm_quiet', value: 1 },
            { type: 'arm_start_quiet', value: 1 },
        ],
    },
    disarmQuiet: {
        name: 'Disarm silently',
        option: 'openApiQuietSecurityEnabled',
        supported: 'disarmQuietSupported',
        variants: [
            { type: 'arm_quiet', value: 0 },
            { type: 'arm_stop_quiet', value: 1 },
        ],
    },
    handsFreeOn: {
        name: 'Enable hands-free mode',
        option: 'openApiHandsFreeEnabled',
        supported: 'handsFreeOnSupported',
        variants: [{ type: 'hfree', value: 1 }],
    },
    handsFreeOff: {
        name: 'Disable hands-free mode',
        option: 'openApiHandsFreeEnabled',
        supported: 'handsFreeOffSupported',
        variants: [{ type: 'hfree', value: 0 }],
    },
    disarmTrunk: {
        name: 'Disarm trunk protection',
        option: 'openApiTrunkEnabled',
        supported: 'disarmTrunkSupported',
        variants: [{ type: 'disarm_trunk', value: 1 }],
    },
    soundHorn: {
        name: 'Sound horn',
        option: 'openApiHornEnabled',
        supported: 'soundHornSupported',
        variants: [{ type: 'poke', value: 1 }],
    },
    serviceModeOn: {
        name: 'Enable service mode',
        option: 'openApiServiceModeEnabled',
        supported: 'serviceModeOnSupported',
        variants: [{ type: 'valet', value: 1 }],
    },
    serviceModeOff: {
        name: 'Disable service mode',
        option: 'openApiServiceModeEnabled',
        supported: 'serviceModeOffSupported',
        variants: [{ type: 'valet', value: 0 }],
    },
    updatePosition: {
        name: 'Request current vehicle position',
        option: 'openApiPositionRequestsEnabled',
        supported: 'positionRequestSupported',
        variants: [{ type: 'update_position', value: 1 }],
    },
    requestBalance: {
        name: 'Request SIM 1 balance',
        option: 'openApiBalanceRequestsEnabled',
        supported: 'balanceRequestSupported',
        variants: [{ type: 'getbalance', value: 1 }],
    },
    heaterOn: {
        name: 'Start heater',
        option: 'openApiHeaterCommandsEnabled',
        supported: 'heaterOnSupported',
        variants: [
            { type: 'webasto', value: 1 },
            { type: 'webasto_on', value: 1 },
        ],
    },
    heaterOff: {
        name: 'Stop heater',
        option: 'openApiHeaterCommandsEnabled',
        supported: 'heaterOffSupported',
        variants: [
            { type: 'webasto', value: 0 },
            { type: 'webasto_off', value: 1 },
        ],
    },
    arm: {
        name: 'Arm security system',
        option: 'openApiSecurityCommandsEnabled',
        supported: 'armSupported',
        variants: [
            { type: 'arm', value: 1 },
            { type: 'arm_start', value: 1 },
        ],
    },
    disarm: {
        name: 'Disarm security system',
        option: 'openApiSecurityCommandsEnabled',
        supported: 'disarmSupported',
        variants: [
            { type: 'arm', value: 0 },
            { type: 'arm_stop', value: 1 },
        ],
    },
});

/**
 * Checks an action name against the implemented allowlist.
 *
 * @param key Action name
 */
export function hasCommand(key: string): key is CommandKey {
    return Object.hasOwn(COMMANDS, key);
}
/**
 * Selects one supported command variant before submission.
 *
 * @param key Implemented action
 * @param controls Untrusted provider capabilities
 */
export function selectCommand(key: CommandKey, controls: Record<string, unknown>): VehicleCommand | undefined {
    return COMMANDS[key].variants.find(command => {
        const entry = controls[command.type];
        return Object.hasOwn(controls, command.type) && !!entry && typeof entry === 'object' && !Array.isArray(entry);
    });
}
/**
 * Validates the exact command type and direction.
 *
 * @param command Untrusted command descriptor
 */
export function allowedCommand(command: unknown): command is VehicleCommand {
    if (!command || typeof command !== 'object') {
        return false;
    }
    const value = command as Record<string, unknown>;
    return Object.values(COMMANDS).some(action =>
        action.variants.some(variant => value.type === variant.type && value.value === variant.value),
    );
}
