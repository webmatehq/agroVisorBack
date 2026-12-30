import test from 'node:test';
import assert from 'node:assert/strict';
import {firstReadingWindow} from '../src/domain.js';

test('first reading covers the 90 days the daily scheduler would request', () => {
  assert.deepEqual(firstReadingWindow(new Date('2026-12-30T23:30:00Z')), {from: '2026-10-01', to: '2026-12-30'});
  assert.deepEqual(firstReadingWindow(new Date('2026-03-01T00:10:00Z')), {from: '2025-12-01', to: '2026-03-01'});
});
