const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXTENSION_ROOT = path.resolve(__dirname, '..', '..', 'Extension');

/**
 * Loads one or more classic browser scripts into an isolated VM context
 * with Web Crypto and standard Web APIs available.
 *
 * @param {string|string[]} relativePaths Paths relative to Extension/
 * @param {Record<string, unknown>} [globals] Additional globals to inject
 * @returns {Record<string, unknown>} The VM context containing top-level bindings
 */
function loadExtensionScripts(relativePaths, globals = {}) {
  const paths = Array.isArray(relativePaths) ? relativePaths : [relativePaths];
  const context = vm.createContext({
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    TextDecoder: globalThis.TextDecoder,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
    URL: globalThis.URL,
    Date: globalThis.Date,
    console,
    ...globals,
  });

  for (const relPath of paths) {
    const fullPath = path.resolve(EXTENSION_ROOT, relPath);
    const code = fs.readFileSync(fullPath, 'utf8');
    vm.runInContext(code, context, { filename: fullPath });
  }

  return context;
}

module.exports = { loadExtensionScripts };
