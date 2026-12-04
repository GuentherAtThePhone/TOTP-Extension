const vm = require('node:vm');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');
const { createBrowserMock } = require('./helpers/browser-mock.js');

function setupSettingsEnv({ local = {}, prefersDark = false } = {}) {
  const browser = createBrowserMock({ local });
  const matchMediaCalls = [];
  const window = {
    matchMedia(query) {
      matchMediaCalls.push(query);
      return { matches: prefersDark };
    },
  };

  const ctx = loadExtensionScripts('Models/settingsModel.js', { browser, window });
  ctx.Settings = vm.runInContext('Settings', ctx);

  return { ctx, browser, matchMediaCalls };
}

describe('settingsModel.js', () => {
  describe('Settings class', () => {
    it('applies default values for optional constructor parameters', () => {
      const { ctx } = setupSettingsEnv();
      const s = new ctx.Settings('dark', 'large', false, true);

      assert.equal(s.theme, 'dark');
      assert.equal(s.fontSize, 'large');
      assert.equal(s.nextCode, false);
      assert.equal(s.masterPasswordEnabled, true);
      assert.equal(s.showServiceImages, true);
      assert.equal(s.allowRemoteImages, false);
      assert.equal(s.showAccountUrlButton, true);
      assert.equal(s.lockMode, 'browser');
      assert.equal(s.lockTimeoutMinutes, 15);
    });

    it('clamps lockTimeoutMinutes to >= 1 and falls back to 15 when non-finite', () => {
      const { ctx } = setupSettingsEnv();
      assert.equal(new ctx.Settings('default', 'medium', true, false, true, false, true, 'afterTime', 0).lockTimeoutMinutes, 1);
      assert.equal(new ctx.Settings('default', 'medium', true, false, true, false, true, 'afterTime', -5).lockTimeoutMinutes, 1);
      assert.equal(new ctx.Settings('default', 'medium', true, false, true, false, true, 'afterTime', 'abc').lockTimeoutMinutes, 15);
      assert.equal(new ctx.Settings('default', 'medium', true, false, true, false, true, 'afterTime', Infinity).lockTimeoutMinutes, 15);
      assert.equal(new ctx.Settings('default', 'medium', true, false, true, false, true, 'afterTime', 30).lockTimeoutMinutes, 30);
    });
  });

  describe('createDefaultSettings', () => {
    it('creates, persists, and returns default settings with stored masterPasswordEnabled', async () => {
      const { ctx, browser } = setupSettingsEnv({ local: { masterPasswordEnabled: true } });
      const created = await ctx.createDefaultSettings();

      assert.equal(created.theme, 'default');
      assert.equal(created.fontSize, 'medium');
      assert.equal(created.nextCode, true);
      assert.equal(created.masterPasswordEnabled, true);
      assert.equal(created.showServiceImages, true);
      assert.equal(created.allowRemoteImages, false);
      assert.equal(created.showAccountUrlButton, true);
      assert.equal(created.lockMode, 'browser');
      assert.equal(created.lockTimeoutMinutes, 15);
      assert.equal(browser.storage.local._data.settings, created);
    });
  });

  describe('isDarkMode', () => {
    it('falls back to prefers-color-scheme when settings are absent or theme is default', async () => {
      const darkEnv = setupSettingsEnv({ prefersDark: true });
      assert.equal(await darkEnv.ctx.isDarkMode(), true);
      assert.deepEqual(darkEnv.matchMediaCalls, ['(prefers-color-scheme: dark)']);

      const lightEnv = setupSettingsEnv({
        local: { settings: { theme: 'default' } },
        prefersDark: false,
      });
      assert.equal(await lightEnv.ctx.isDarkMode(), false);
    });

    it('respects explicit dark and light themes regardless of system preference', async () => {
      const explicitDark = setupSettingsEnv({
        local: { settings: { theme: 'dark' } },
        prefersDark: false,
      });
      assert.equal(await explicitDark.ctx.isDarkMode(), true);

      const explicitLight = setupSettingsEnv({
        local: { settings: { theme: 'light' } },
        prefersDark: true,
      });
      assert.equal(await explicitLight.ctx.isDarkMode(), false);
    });
  });

  describe('display and privacy getters', () => {
    it('returns expected defaults when no settings exist', async () => {
      const { ctx } = setupSettingsEnv();
      assert.equal(await ctx.isShowNextCode(), true);
      assert.equal(await ctx.isShowServiceImages(), true);
      assert.equal(await ctx.isAllowRemoteImages(), false);
      assert.equal(await ctx.isShowAccountUrlButton(), true);
      assert.equal(await ctx.getFontSize(), 'medium');
    });

    it('returns configured values and enforces strict boolean checks', async () => {
      const { ctx } = setupSettingsEnv({
        local: {
          settings: {
            nextCode: false,
            showServiceImages: false,
            allowRemoteImages: true,
            showAccountUrlButton: false,
            fontSize: 'large',
          },
        },
      });

      assert.equal(await ctx.isShowNextCode(), false);
      assert.equal(await ctx.isShowServiceImages(), false);
      assert.equal(await ctx.isAllowRemoteImages(), true);
      assert.equal(await ctx.isShowAccountUrlButton(), false);
      assert.equal(await ctx.getFontSize(), 'large');

      // Non-boolean truthy value for allowRemoteImages must still return false
      const strictEnv = setupSettingsEnv({
        local: { settings: { allowRemoteImages: 'true' } },
      });
      assert.equal(await strictEnv.ctx.isAllowRemoteImages(), false);
      assert.equal(await strictEnv.ctx.isShowServiceImages(), true);
      assert.equal(await strictEnv.ctx.isShowAccountUrlButton(), true);
    });
  });

  describe('getLockSettings', () => {
    it('defaults to browser mode and 15 minutes when settings are missing or invalid', async () => {
      const emptyEnv = setupSettingsEnv();
      assert.deepEqual({ ...(await emptyEnv.ctx.getLockSettings()) }, {
        lockMode: 'browser',
        lockTimeoutMinutes: 15,
      });

      const invalidEnv = setupSettingsEnv({
        local: { settings: { lockMode: 'unknownMode', lockTimeoutMinutes: 0 } },
      });
      assert.deepEqual({ ...(await invalidEnv.ctx.getLockSettings()) }, {
        lockMode: 'browser',
        lockTimeoutMinutes: 15,
      });
    });

    it('accepts all valid lock modes and numeric timeout strings', async () => {
      for (const mode of ['browser', 'everyOpen', 'afterTime', 'afterInactivity']) {
        const { ctx } = setupSettingsEnv({
          local: { settings: { lockMode: mode, lockTimeoutMinutes: '10' } },
        });
        assert.deepEqual({ ...(await ctx.getLockSettings()) }, {
          lockMode: mode,
          lockTimeoutMinutes: 10,
        });
      }
    });
  });
});
