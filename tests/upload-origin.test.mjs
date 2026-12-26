import test from 'node:test';
import assert from 'node:assert/strict';
import {isAllowedUploadOrigin} from '../supabase/functions/screenshot-upload/origin.ts';

test('upload function accepts public origins, local dev origins and ephemeral Windows loopback ports', () => {
  for (const origin of [
    'https://shasha1.vercel.app',
    'https://shasha.akeel2011llm.workers.dev',
    'https://shasha.gulfit.uk',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:4173',
    'http://127.0.0.1:58650',
    'http://127.0.0.1:65535',
  ]) assert.equal(isAllowedUploadOrigin(origin), true, origin);
});

test('upload function rejects non-loopback, malformed and privileged-port origins', () => {
  for (const origin of [
    '',
    'null',
    'https://evil.example',
    'https://shasha1.vercel.app.evil.example',
    'http://localhost:58650',
    'http://127.0.0.1.evil.example:58650',
    'https://127.0.0.1:58650',
    'http://127.0.0.1',
    'http://127.0.0.1:80',
    'http://127.0.0.1:0',
    'http://127.0.0.1:65536',
    'http://127.0.0.1:58650/path',
    'http://127.0.0.1:58650, https://evil.example',
  ]) assert.equal(isAllowedUploadOrigin(origin), false, origin);
});
