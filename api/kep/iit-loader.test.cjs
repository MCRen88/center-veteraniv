// The loader must keep vendor globals (`var fs`, `function verify`, ...) away from our module scope.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadIitLibrary } = require('./iit-loader.cjs');

function verify() { return 'ours'; }

test('loadIitLibrary runs vendor scripts in the global scope without clashing with module names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iit-fake-'));
  fs.writeFileSync(path.join(dir, 'euscpt.js'), 'var fs = require("fs"); var path = 1; var EU_TEST_CONST = 42;');
  fs.writeFileSync(path.join(dir, 'euscpm.js'), 'function verify() { return "vendor"; } var seenMaxMb = EU_MAX_DATA_SIZE_MB;');
  fs.writeFileSync(path.join(dir, 'euscp.js'), 'var EUSignCP = function () { return { ok: true }; }; EUSignCPModuleInitialized(true);');
  let initialized = false;
  const iit = loadIitLibrary(dir, { maxDataMb: 20, onInitialized: (ok) => { initialized = ok; } });
  assert.equal(initialized, true);
  assert.deepEqual(iit.EUSignCP(), { ok: true });
  assert.equal(iit.EU_TEST_CONST, 42);
  assert.equal(iit.seenMaxMb, 20);
  assert.equal(verify(), 'ours');
  assert.equal(typeof fs.readFileSync, 'function');
  fs.rmSync(dir, { recursive: true, force: true });
});
