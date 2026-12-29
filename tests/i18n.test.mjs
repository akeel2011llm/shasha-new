import {test} from 'node:test';
import assert from 'node:assert/strict';
import {copy, translations} from '../apps/web/src/i18n.ts';

test('English and Arabic dictionaries expose the same keys and placeholders', () => {
  const english = Object.keys(translations.en).sort();
  const arabic = Object.keys(translations.ar).sort();
  assert.deepEqual(arabic, english);
  for (const key of english) {
    const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    assert.deepEqual(placeholders(translations.ar[key]), placeholders(translations.en[key]), `placeholder mismatch for ${key}`);
    assert.ok(translations.en[key].trim().length > 0, `empty English value for ${key}`);
    assert.ok(translations.ar[key].trim().length > 0, `empty Arabic value for ${key}`);
  }
});

test('screenshot quota copy reflects 256 MB and unified layer sharing has no toggle keys', () => {
  assert.match(translations.en.uploadQuotaError, /256 MB/);
  assert.match(translations.ar.uploadQuotaError, /256/);
  assert.equal('layerShareOn' in translations.en, false);
  assert.equal('layerShareOn' in translations.ar, false);
  assert.equal('share_layers' in translations.en, false);
});

test('translation variables are interpolated without touching unknown names', () => {
  assert.equal(copy('en')('expiresOn', {date: '24 Dec'}), 'Expires 24 Dec');
  assert.match(copy('ar')('removeAccess', {email: 'reader@example.com'}), /reader@example\.com/);
  assert.equal(copy('en')('shareSuccess', {other: 'x'}), 'Shared with {email}.');
});
