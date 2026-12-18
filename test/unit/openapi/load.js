'use strict';
// Match the existing entry-point helper: run compiled output, type-check the TypeScript source separately.
const path = require('node:path');
module.exports = name => require(path.join(__dirname, '..', '..', '..', 'build', 'lib', 'openapi', name));
