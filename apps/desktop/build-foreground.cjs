'use strict';

const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
execFileSync(compiler, ['/nologo', '/optimize+', '/platform:x64',
  `/out:${join(__dirname, 'assets', 'foreground.exe')}`, join(__dirname, 'ForegroundWindow.cs')], { stdio: 'inherit' });
