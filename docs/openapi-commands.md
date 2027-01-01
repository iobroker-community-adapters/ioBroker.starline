# OpenAPI vehicle commands

Enable [OpenAPI](openapi.md) and sign in first. In **OpenAPI commands**, enable only the groups you need, save and restart. Permissions apply to all supported vehicles in this instance. Restrict write access to trusted users and automations. StarLine Web controls remain independent. The vehicle cards and the web component still send arm and disarm via StarLine Web only. Enabling OpenAPI commands adds no buttons to these views.

## Sending a command

1. Under `starline.0.openapi.devices.<device_id>.commands`, check the support indicator and whether the button is writable. Support describes the device. It does not grant permission. Only enabled groups get new buttons and support indicators. Disabling a group makes existing buttons read-only. With all groups disabled the adapter skips capability requests. After a discovery error, the next poll checks again.
2. Write boolean `true` with `ack=false` to a button. It resets to `false` with `ack=true`. The reset acknowledges the button press only.
3. Check `lastRejection`, `lastAction`, `status`, `providerStatus` and `lastError`. A pending request is not confirmation. Only provider status 2 means `SUCCEEDED`.
4. After success, the adapter reads the device once. Check `dataRefreshError`, the reported vehicle state and the measurement timestamp. A successful request can still return an older measurement.

For example, `openapi.refresh` reads cached data. The `updatePosition` button asks the vehicle for a fresh position. Check `position.ts` before using the coordinates. SIM results stay in `balance.entries`. The provider may advertise balance enquiries without a second SIM. Only enable SIM 2 on a compatible device.

## Buttons

| Function | Buttons |
| --- | --- |
| Position | `updatePosition` |
| SIM balance | `requestBalance` (SIM 1), `requestBalanceSim2` (SIM 2) |
| Heater | `heaterOn`, `heaterOff` |
| Security | `arm`, `disarm`, `armQuiet`, `disarmQuiet` |
| Hands-free mode | `handsFreeOn`, `handsFreeOff` |
| Horn and service mode | `soundHorn`, `serviceModeOn`, `serviceModeOff` |
| Trunk protection | `disarmTrunk` |
| Remote engine control | `engineStart`, `engineStop` |
| Alarm and sensors | `panic`, `shockBypass`, `tiltBypass`, `extraBypass` |
| Auxiliary channel | `auxOutputOn`, `auxOutputOff` |
| Dashcam | `recorderOn`, `recorderOff` |
| Anti-hijack | `antiHijackOn`, `antiHijackOff` |
| Configurable functions | `flex1` through `flex9` |

Equipment and installer settings determine actual effects. Review the vehicle manual before enabling engine, security, anti-hijack or programmable actions. Anti-hijack requires the emergency disarm PIN for both directions. ioBroker stores it as an encrypted, protected setting. Never put the PIN in a state or log.

## Handling failures

The adapter checks capabilities again before sending. It submits at most one command for a press, checks the response identity and performs at most six status checks. It requires at least 12 requests left in the local budget before starting. A command waits for a running data poll. Different actions can wait for status tracking to finish. For the same vehicle, `engineStop` can interrupt that tracking after any in-flight request. This does not cancel the original vehicle command. Simultaneous submissions can still return `BUSY`. A temporary status read failure uses the remaining checks for the same command ID. Each button has its own persistent 60-second cooldown, so an opposite action can follow a completed action.

A timeout, interrupted request or restart can leave the outcome unknown. Verify the vehicle before deciding whether to act again. Session recovery only resumes reads. The adapter never automatically resends a vehicle command, tries a second alias, or falls back to StarLine Web.

## Validation

Automated tests simulate all 36 actions. Earlier hardware tests exercised position, SIM 1 balance, heater, normal and silent security, horn, service mode and hands-free mode on one vehicle. Other actions have simulated coverage only. The SIM 2 mapping follows the explicit `getbalance` example with value 2 in the [StarLine command table](https://developer.starline.ru/spec/openapi.json).
