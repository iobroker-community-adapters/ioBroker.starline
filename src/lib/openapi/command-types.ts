export type CommandKey = 'updatePosition';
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
    updatePosition: {
        name: 'Request current vehicle position',
        option: 'openApiPositionRequestsEnabled',
        supported: 'positionRequestSupported',
        variants: [{ type: 'update_position', value: 1 }],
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
