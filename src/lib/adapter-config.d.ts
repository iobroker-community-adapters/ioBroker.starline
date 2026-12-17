// This file extends the AdapterConfig type from "@iobroker/types"
// with the keys of "native" in io-package.json

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** Login of the StarLine account */
            login: string;
            /** Password of the StarLine account */
            password: string;
            /** Polling interval in ms; the old HTML settings page stored it as a string */
            interval: number | string;
            /** Undefined keeps the existing Web connection enabled on upgrades. */
            legacyEnabled?: boolean;
            openApiEnabled?: boolean;
            openApiAppId?: string;
            openApiAppSecret?: string;
            openApiLogin?: string;
            openApiPassword?: string;
            openApiPollInterval?: number;
            openApiRequestBudget?: number;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
