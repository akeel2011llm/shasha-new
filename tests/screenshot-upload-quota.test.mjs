import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isScreenshotQuotaFailure, reserveFailureStatus} from '../supabase/functions/screenshot-upload/quota.ts';

test('upload function distinguishes quota failures from missing functions and denials', () => {
  assert.equal(isScreenshotQuotaFailure({code: '54000', message: 'Screenshot quota exceeded'}), true);
  assert.equal(isScreenshotQuotaFailure({code: 'P0001', message: 'Screenshot quota exceeded'}), true);
  assert.equal(isScreenshotQuotaFailure({code: '42501', message: 'Forbidden'}), false);
  assert.equal(isScreenshotQuotaFailure({message: 'Other database error'}), false);
  assert.equal(isScreenshotQuotaFailure(null), false);
  assert.equal(isScreenshotQuotaFailure(undefined), false);

  assert.equal(reserveFailureStatus({code: '54000', message: 'Screenshot quota exceeded'}), 507);
  assert.equal(reserveFailureStatus({code: 'PGRST202', message: 'Could not find function'}), 503);
  assert.equal(reserveFailureStatus({code: '42501', message: 'Forbidden'}), 403);
  assert.equal(reserveFailureStatus(null), 403);
});
