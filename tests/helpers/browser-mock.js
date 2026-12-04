/**
 * Creates an in-memory mock of `browser.storage.local` and `browser.storage.session`
 * matching the WebExtension Promise-based storage API.
 */
function createStorageArea(initial = {}) {
  const store = { ...initial };

  return {
    _data: store,
    async get(keys) {
      if (keys === undefined || keys === null) {
        return { ...store };
      }
      const keyList = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
      const result = {};
      for (const k of keyList) {
        if (Object.prototype.hasOwnProperty.call(store, k)) {
          result[k] = store[k];
        } else if (typeof keys === 'object' && !Array.isArray(keys)) {
          result[k] = keys[k];
        }
      }
      return result;
    },
    async set(items) {
      Object.assign(store, items);
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        delete store[k];
      }
    },
    async clear() {
      for (const k of Object.keys(store)) {
        delete store[k];
      }
    },
  };
}

function createBrowserMock({ local = {}, session = {} } = {}) {
  return {
    storage: {
      local: createStorageArea(local),
      session: createStorageArea(session),
    },
  };
}

module.exports = { createBrowserMock, createStorageArea };
