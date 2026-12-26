'use strict';
const { cpSync, mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const from = resolve(__dirname, '../web/dist');
const to = resolve(__dirname, 'assets/web');
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true, force: true });
