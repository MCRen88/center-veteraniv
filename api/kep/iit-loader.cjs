// Loads the IIT EUSignCP JavaScript library (Usage/NodeJS/lib of the vendor archive).
//
// The vendor files are plain scripts that declare their API as top-level `var`/`function` globals
// (EUSignCP, EU_* constants, and helpers such as `fs`, `path`, `verify`, ...). The vendor sample loads them
// with eval() inside its own script; doing that inside our modules makes their declarations clash with ours
// (e.g. "Identifier 'fs' has already been declared") or silently replace our functions. So they run in the
// global scope with vm.runInThisContext, as they would in a browser, and our modules read the API from globalThis.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILES = ['euscpt.js', 'euscpm.js', 'euscp.js'];

/**
 * @param {string} libDir  directory with euscpt.js, euscpm.js, euscp.js
 * @param {{ maxDataMb?: number, onInitialized: (ok: boolean) => void }} options
 * @returns {Record<string, any>} globalThis, which now holds EUSignCP() and the EU_* constants
 */
function loadIitLibrary(libDir, { maxDataMb = 5, onInitialized }) {
  if (globalThis.EUSignCP) return globalThis;
  // The Emscripten runtime detects Node by `typeof require === 'function'` and uses it for fs, http, https,
  // child_process (synchronous XMLHttpRequest polyfill); scripts run by vm have no `require` or `__dirname`.
  globalThis.require = require;
  globalThis.__dirname = libDir;
  // Read by euscpt.js before it sizes the library memory (vendor default: 5 MB).
  globalThis.EU_MAX_DATA_SIZE_MB = maxDataMb;
  // Called by the library (by name, from the global scope) when its module is ready.
  globalThis.EUSignCPModuleInitialized = onInitialized;
  for (const file of FILES) {
    const full = path.join(libDir, file);
    vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
  }
  if (typeof globalThis.EUSignCP !== 'function') throw new Error('IIT library did not define EUSignCP');
  return globalThis;
}

module.exports = { loadIitLibrary };
