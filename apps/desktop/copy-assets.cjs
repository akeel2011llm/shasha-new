'use strict';
const { cpSync, mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const from = resolve(__dirname, '../web/dist');
const to = resolve(__dirname, 'assets/web');
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true, force: true });
