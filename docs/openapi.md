# Optional StarLine OpenAPI connection

StarLine Web remains enabled by default, with its existing credentials, state paths and controls. The separate **Official Open API** settings tab is disabled by default. It requires an approved StarLine developer application (AppID and secret) and a separate StarLine account login/password configuration. The application secret and account password use ioBroker's encrypted configuration storage.

Save the settings and restart the instance. If StarLine requests an SMS code or CAPTCHA, enter it in the **Official Open API** tab and select **Log in / confirm login**. The adapter does not store these codes. StarLine Web can continue to operate during an OpenAPI failure.

This first implementation reads vehicle data only. It never sends vehicle commands, including a request for the vehicle to report a new position. `openapi.refresh` reads the provider's latest stored data. Vehicle controls are outside the scope of this change.

## Session renewal and recovery

On the first read after 23 hours, the adapter uses the in-memory user token to renew the session. A successful renewal logs `SESSION_RENEWED`.

If an established session returns `AUTH_REQUIRED` after a successful read, polling pauses. After 60 seconds the adapter tries to sign in once with the configured OpenAPI credentials. A successful login followed by a complete data read logs `SESSION_RECOVERED` and resumes normal polling. If StarLine cannot be reached during this login or the login at the start of the instance, the adapter repeats it with a delay that grows from 1 to 10 minutes. A manual login or instance shutdown cancels the pending attempt.

A rejected initial login, a second authorization failure before a successful read, or an SMS or CAPTCHA challenge requires manual action. Check `openapi.info.authStatus` and use **Log in / confirm login** after checking the credentials or entering the requested code.

## States and polling

- `openapi.info.connection`, `authStatus`, `lastError`, `deviceCount` and `lastUpdate` describe this connection. `info.connection` is true when at least one connection is enabled and all enabled connections are connected.
- `openapi.devices.<device_id>.*` uses stable numeric provider IDs, independently of Web aliases. It maps documented identity, position, telemetry, alarm and state fields from the v3 device-data response. Unsupported or absent values are `null` with quality `0x02`, rather than a false or zero measurement. Timestamps are milliseconds; position is longitude `x`, latitude `y`.
- `balance.entries` keeps available SIM balance values, currencies and timestamps together as JSON. An empty array is a valid provider response; no balance enquiry is sent to the vehicle.
- `openapi.refresh` is the only writable state; all vehicle data states are read-only. Arbitrary state writes cannot send commands.
- A conflicting existing Web alias named `openapi` prevents this connection from creating or changing that state tree (`NAMESPACE_COLLISION`).

Polling defaults to 180 seconds and is slowed automatically for the device count and configured local request budget. Inventories are rediscovered every six hours, including older and shared devices via the documented `user_info` inventory. There is no push receiver in this PR.

The local rolling 24-hour budget defaults to 800 requests and is capped at 900. Authentication and discovery count too. `requestHistory` is persisted before network requests, so a restart does not reset accounting; invalid history pauses the connection. `requestsLast24h` and `quotaRemaining` expose accounting. This budget is local to one adapter instance: allow capacity for other integrations using the same account. Rate limits pause requests; transient read errors use a bounded retry delay. Tokens and cookies remain in memory and requests are aborted on shutdown. Raw provider errors and credential-bearing URLs are not logged.

## Development and validation

Runtime modules are TypeScript under `src/lib/openapi`; tests run against compiled `build` output in the existing unit suite and use `node:assert/strict`. No runtime dependency is added. Build before packaging (`npm run build`, `npm pack`); generated JavaScript is not committed. Tests use mocked provider responses and cover independent credentials/routing, mapping, authentication challenges, request accounting and shutdown.
