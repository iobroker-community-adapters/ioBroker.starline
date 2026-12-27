# Development checks

Use a Node.js version supported by package.json (currently Node.js 22.22.2 or newer).

```sh
npm ci
npm test
npm run check
npm run lint
npm run test:integration
```

The adapter is written in TypeScript in `src/` and compiled to `build/` by
`npm run build`. `build/` is not committed: the adapter is installed from npm only
(`common.nogit` in io-package.json).

`npm test` builds the adapter, then runs the unit tests in `test/unit/` and the
ioBroker package-file checks. The unit tests load the compiled adapter from
`build/` and replace the ioBroker adapter class and the HTTPS client with stubs.
A simulated StarLine server answers the login, the vehicle list and commands.
Unexpected HTTP requests fail the tests. No StarLine account or vehicle is needed.
The VIS widget tests run `widgets/starline/js/starline.js` in a Node.js sandbox.

The CI runs `npm run test:unit` and `npm run test:integration` after
`npm run build`, and `npm run check`, `npm run lint` and `npm run test:package`
in the check job.

The integration test starts a temporary ioBroker controller and adapter using
the default empty configuration. It checks startup and shutdown, without real
StarLine credentials. A successful integration test does not verify cloud login,
vehicle data, or command execution.

`npm run check` type-checks the adapter, then the JavaScript tests.
The browser code of the VIS widget is outside the type-check project and is not
linted by `@iobroker/eslint-config`; the widget tests cover it.
