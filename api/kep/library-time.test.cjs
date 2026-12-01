const { test } = require('node:test');
const assert = require('node:assert/strict');
const { libraryTimeToIso } = require('./library-time.cjs');

test('library wall-clock times (Kyiv) become real UTC instants', () => {
  // Winter, UTC+2: the self-test signature made at 19:25:36 UTC was reported as 21:25:36.
  assert.equal(libraryTimeToIso(new Date(2026, 11, 1, 21, 25, 36)), '2026-12-01T19:25:36.000Z');
  // Certificate notBefore 2025-12-31 20:31:01 GMT was reported as 22:31:01.
  assert.equal(libraryTimeToIso(new Date(2025, 11, 31, 22, 31, 1)), '2025-12-31T20:31:01.000Z');
  // Summer, UTC+3.
  assert.equal(libraryTimeToIso(new Date(2026, 6, 1, 15, 0, 0)), '2026-07-01T12:00:00.000Z');
  assert.equal(libraryTimeToIso(new Date(NaN)), null);
  assert.equal(libraryTimeToIso('2026-01-01'), null);
});
