// ioBroker eslint template configuration file for js and ts files
import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        // specify files to exclude from linting here
        ignores: [
            '.dev-server/',
            '.vscode/',
            'test/**/*.js',
            '*.config.mjs',
            'build',
            'admin/**/*.js',
            '**/adapter-config.d.ts',
            // VIS 1 widget, browser code with jQuery; checked by test/unit/widgets.test.js
            'widgets/**/*.js',
        ],
    },
];
