![Logo](admin/starline.png)

# ioBroker.starline

![Number of Installations](http://iobroker.live/badges/starline-installed.svg) ![Number of Installations](http://iobroker.live/badges/starline-stable.svg) 
[![NPM version](https://img.shields.io/npm/v/iobroker.starline.svg)](https://www.npmjs.com/package/iobroker.starline)
[![Downloads](https://img.shields.io/npm/dm/iobroker.starline.svg)](https://www.npmjs.com/package/iobroker.starline)
[![Tests](https://github.com/instalator/iobroker.starline/workflows/Test%20and%20Release/badge.svg)](https://github.com/instalator/ioBroker.starline/actions/)

[![NPM](https://nodei.co/npm/iobroker.starline.png?downloads=true)](https://nodei.co/npm/iobroker.starline/)

[![Donate](https://img.shields.io/badge/donate-YooMoney-green)](https://sobe.ru/na/instalator)
[![Donate](https://img.shields.io/badge/Donate-PayPal-green.svg)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=PFUALWTR2CTPY)

The adapter requires an anti-theft device installed and configured that supports StarLine Telematics Service 2.0.

The adapter makes it possible to receive vehicle status data via the StarLine telematics service. https://starline-online.ru.

##### Management of the main operating modes of the car alarm:
   - Arming/Disarming
   - Activation of the AntiHiJack function
   - Auto-Start
   - Activation of service mode (Valet)
   - Activation of additional channels
   - Switching the Webasto heater on/off (if available)
   - Request vehicle coordinates
   - Disable shock and tilt sensors

## Vehicles in admin

The tab **Vehicles** in the instance settings shows a card for every vehicle with live values. The instance must be running.

- The status line shows whether the vehicle is armed, disarmed or unknown, whether a door, the trunk or the hood is open, and an alarm.
- **Arm** and **Disarm** ask for a confirmation and then send the command with StarLine Web. A message tells whether StarLine accepted it. The card shows the new status only when the vehicle reports it.
- OpenAPI-only vehicles are read-only on these cards and in the web component. Use the [OpenAPI command states](docs/openapi-commands.md) for supported actions.

## Web component

The adapter brings the web component **StarLine vehicle** (`iob-starline-vehicle`) for the hosts of [web components](https://github.com/ioBroker/web-components), e.g. vis-2 and devices. It shows a vehicle with your own picture, its status and values. With StarLine Web it has buttons to arm and disarm the vehicle; both ask for a confirmation.

Choose the instance and the vehicle in the settings of the widget. The field **Picture** opens the file dialog of ioBroker, where you can upload a picture, e.g. into `0_userdata.0`. A host that has no file dialog for web components shows a text field: upload the picture in the tab "Files" of admin and enter its path, e.g. `0_userdata.0/car.png`. The URL of a picture works too.

## Optional OpenAPI connection

The optional OpenAPI connection reads vehicle data alongside StarLine Web. All [OpenAPI commands](docs/openapi-commands.md) are disabled by default. See [setup, states and request accounting](docs/openapi.md) for developer application requirements.

## State names on upgrade

Vehicle states keep their IDs. The adapter translates recognized default names and leaves custom names and control values intact. ioBroker preserves existing instance object names, so `info.connection` may retain its previous English name after an upgrade. New instances use the translated name.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**
- (tglynx) Fix seven StarLine Web state types for device ID, GPS coordinates, service values and account flags.
- (tglynx) Add opt-in OpenAPI vehicle commands with device support checks and execution status.

### 2.1.0 (2026-12-29)
- (tglynx) Retry OpenAPI login once after session loss and log successful renewal or recovery.
- (GermanBluefox) Adapter requires node.js >= 22.22.2 now
- (tglynx) Localize Web and OpenAPI state names while preserving custom names and state IDs.
- (tglynx) Add an optional read-only StarLine OpenAPI connection with separate credentials and vehicle states.
- (GermanBluefox) Fixed: the updates no longer stop when StarLine does not answer or the connection breaks
- (GermanBluefox) Repeat the OpenAPI login at the start and after session loss when StarLine cannot be reached
- (GermanBluefox) Added: the tab "Vehicles" in the instance settings shows the live status of the vehicles; with StarLine Web they can be armed and disarmed after a confirmation
- (GermanBluefox) Added: web component "StarLine vehicle" for vis-2, devices and other hosts, with your own picture of the vehicle and buttons to arm and disarm after a confirmation
- (GermanBluefox) Adapter requires admin >= 8.1.0 now

### 2.0.0 (2026-12-17)
- (GermanBluefox) Fixed: vehicle data is read again after the change of the StarLine API (#224)
- (GermanBluefox) Fixed: commands to a second vehicle and commands right after the start were not sent
- (GermanBluefox) Fixed: the number of requests no longer grows with every new login
- (GermanBluefox) Fixed: successful commands are no longer logged as "Parsing error" (#115)
- (GermanBluefox) Fixed: history settings of the states are kept, position.latitude has the role value.gps.latitude
- (GermanBluefox) The password is stored encrypted; a stored password is converted at the first start
- (GermanBluefox) Settings page migrated to jsonConfig
- (GermanBluefox) Adapter rewritten in TypeScript; it can no longer be installed from GitHub, only from npm
- (copilot) Adapter requires node.js >= 22.19.0, js-controller >= 6.0.11 and admin >= 7.7.22 now

### 1.2.0 (2024-04-28)
* (mcm1957) Adapter requires node.js >= 18 and js-controller >= 5 now
* (mcm1957) Dependencies have been updated

### 1.1.3
* (instalator) fixed error parse mayak

### 1.1.2
* (instalator) fixed objects
* (instalator) fixed interval

[Older changelogs can be found there](CHANGELOG_OLD.md)

## License
The MIT License (MIT)

Copyright (c) 2023-2026 iobroker-community-adapters <iobroker-community-adapters@gmx.de>  
Copyright (c) 2021 instalator <vvvalt@mail.ru>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
