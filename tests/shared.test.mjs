import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAccess, nextStatuses, normalizeEmail, validEmail, validOtp } from '../packages/shared/src/index.ts';
test('only verified approved accounts enter the workspace', () => {
  for (const status of ['pending','rejected','suspended','removed']) assert.equal(canAccess({status}, true), false);
  assert.equal(canAccess(null,true),false);
  assert.equal(canAccess({status:'approved'},false),false);
  assert.equal(canAccess({status:'approved'},true),true);
});
test('admin accounts and removed users are protected', () => {
  assert.deepEqual(nextStatuses({role:'admin',status:'approved'}),[]);
  assert.deepEqual(nextStatuses({role:'user',status:'removed'}),[]);
  assert.deepEqual(nextStatuses({role:'user',status:'suspended'}),['approved','removed']);
});
test('input validation', () => {
  assert.equal(normalizeEmail(' A@Example.COM '),'a@example.com');
  assert.equal(validEmail('a@example.com'),true);
  assert.equal(validEmail('a@bad'),false);
  assert.equal(validOtp('123456'),true);
  assert.equal(validOtp('12345'),false);
  assert.equal(validOtp('1 3456'),false);
});
