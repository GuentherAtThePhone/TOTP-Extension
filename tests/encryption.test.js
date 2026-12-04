const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');
const { createBrowserMock } = require('./helpers/browser-mock.js');

function setupEncryptionEnv(options = {}) {
  const browser = createBrowserMock(options.storage);
  const lockSettings = options.lockSettings || { lockMode: 'never', lockTimeoutMinutes: 5 };
  const passwordQueue = [...(options.passwords || [])];
  let setPasswordCalls = 0;
  let loadAccountsCalls = [];

  const ctx = loadExtensionScripts('Models/encryption.js', {
    browser,
    setPassword: async () => {
      setPasswordCalls++;
      return passwordQueue.length > 0 ? passwordQueue.shift() : '';
    },
    getLockSettings: async () => lockSettings,
    normalizeAccounts: options.normalizeAccounts || ((accounts) => accounts),
    loadAccounts:
      options.loadAccounts ||
      (async (key) => {
        loadAccountsCalls.push(key);
        return options.decryptedAccounts || [];
      }),
  });

  return {
    ctx,
    browser,
    getSetPasswordCalls: () => setPasswordCalls,
    getLoadAccountsCalls: () => loadAccountsCalls,
  };
}

describe('encryption.js', () => {
  describe('encrypt and decrypt', () => {
    it('encrypts and decrypts ASCII and UTF-8 payloads (round-trip)', async () => {
      const { ctx } = setupEncryptionEnv();
      const plaintext = JSON.stringify([{ name: 'GitHub 🔐', secret: 'JBSWY3DPEHPK3PXP' }]);

      const payload = await ctx.encrypt(plaintext, 'Str0ng!Pass');
      assert.equal(payload.version, 2);
      assert.equal(payload.iv.length, 12);
      assert.equal(payload.salt.length, 16);
      assert.ok(Array.isArray(payload.encrypted));
      assert.ok(payload.encrypted.length > 0);

      const decrypted = await ctx.decrypt(payload, 'Str0ng!Pass');
      assert.equal(decrypted, plaintext);
    });

    it('uses random salt and iv on every encryption', async () => {
      const { ctx } = setupEncryptionEnv();
      const first = await ctx.encrypt('same-secret', 'password');
      const second = await ctx.encrypt('same-secret', 'password');

      assert.notDeepEqual(first.salt, second.salt);
      assert.notDeepEqual(first.iv, second.iv);
      assert.notDeepEqual(first.encrypted, second.encrypted);
    });

    it('rejects decryption with a wrong password', async () => {
      const { ctx } = setupEncryptionEnv();
      const payload = await ctx.encrypt('top-secret', 'correct-password');

      await assert.rejects(() => ctx.decrypt(payload, 'wrong-password'));
    });

    it('rejects decryption when ciphertext is tampered with', async () => {
      const { ctx } = setupEncryptionEnv();
      const payload = await ctx.encrypt('integrity-check', 'password');
      payload.encrypted[0] ^= 0xff;

      await assert.rejects(() => ctx.decrypt(payload, 'password'));
    });
  });

  describe('hex and salt helpers', () => {
    it('converts bytes to hex and back', () => {
      const { ctx } = setupEncryptionEnv();
      const original = new Uint8Array([0, 15, 16, 171, 255]);
      const hex = ctx.bytesToHex(original);
      assert.equal(hex, '000f10abff');
      assert.deepEqual(Array.from(ctx.hexToBytes(hex)), [0, 15, 16, 171, 255]);
    });

    it('throws on invalid hex strings in hexToBytes', () => {
      const { ctx } = setupEncryptionEnv();
      for (const bad of ['', 'abc', 'zzzz', 123, null]) {
        assert.throws(() => ctx.hexToBytes(bad), { message: 'Invalid cryptographic salt' });
      }
    });

    it('creates 16-byte (32-hex-char) unique vault salts', () => {
      const { ctx } = setupEncryptionEnv();
      const s1 = ctx.createVaultSalt();
      const s2 = ctx.createVaultSalt();
      assert.match(s1, /^[0-9a-f]{32}$/);
      assert.match(s2, /^[0-9a-f]{32}$/);
      assert.notEqual(s1, s2);
    });
  });

  describe('password hashing and vault key derivation', () => {
    it('hashes passwords with PBKDF2-SHA512 and verifies reproducibly', async () => {
      const { ctx } = setupEncryptionEnv();
      const record = await ctx.hash('my-master-pw');
      assert.match(record.salt, /^[0-9a-f]{32}$/);
      assert.match(record.hash, /^[0-9a-f]{128}$/);

      const derived = await ctx.derivePasswordHash('my-master-pw', ctx.hexToBytes(record.salt));
      assert.equal(derived, record.hash);

      const wrong = await ctx.derivePasswordHash('other-pw', ctx.hexToBytes(record.salt));
      assert.notEqual(wrong, record.hash);
    });

    it('derives deterministic 256-bit vault keys', async () => {
      const { ctx } = setupEncryptionEnv();
      const salt = ctx.createVaultSalt();
      const k1 = await ctx.deriveVaultKey('pw', salt);
      const k2 = await ctx.deriveVaultKey('pw', salt);
      assert.match(k1, /^[0-9a-f]{64}$/);
      assert.equal(k1, k2);
    });

    it('requires a non-empty password in createMasterPasswordRecord', async () => {
      const { ctx } = setupEncryptionEnv();
      await assert.rejects(
        () => ctx.createMasterPasswordRecord(''),
        { message: 'A non-empty master password is required' }
      );
      const record = await ctx.createMasterPasswordRecord('secret');
      assert.match(record.salt, /^[0-9a-f]{32}$/);
      assert.match(record.hash, /^[0-9a-f]{128}$/);
      assert.match(record.vaultSalt, /^[0-9a-f]{32}$/);
    });
  });

  describe('master password storage and verification', () => {
    it('saves and verifies master password via isMasterPassword', async () => {
      const { ctx } = setupEncryptionEnv();
      assert.equal(await ctx.isMasterPassword('anything'), false);

      await ctx.saveMasterPassword('hunter2');
      assert.equal(await ctx.isMasterPassword('hunter2'), true);
      assert.equal(await ctx.isMasterPassword('wrong'), false);
      assert.equal(await ctx.isMasterPassword(''), false);
    });

    it('disables master password when setPassword returns empty', async () => {
      const { ctx, browser } = setupEncryptionEnv({
        passwords: [''],
        storage: {
          local: { masterPassword: { salt: '00'.repeat(16), hash: '11'.repeat(64) } },
          session: { isAuthenticated: true, sessionKey: 'abc', sessionPassword: 'legacy' },
        },
      });

      const key = await ctx.setMasterPassword();
      assert.equal(key, undefined);
      assert.equal(browser.storage.local._data.masterPasswordEnabled, false);
      assert.equal(browser.storage.local._data.masterPassword, undefined);
      assert.equal(browser.storage.session._data.isAuthenticated, undefined);
      assert.equal(browser.storage.session._data.sessionKey, undefined);
    });

    it('enables master password and encrypts existing plaintext accounts', async () => {
      const plainAccounts = [{ name: 'GitHub', secret: 'JBSWY3DPEHPK3PXP' }];
      const { ctx, browser } = setupEncryptionEnv({
        passwords: ['NewMaster!1'],
        storage: { local: { accounts: plainAccounts } },
      });

      const sessionKey = await ctx.setMasterPassword();
      assert.match(sessionKey, /^[0-9a-f]{64}$/);
      assert.equal(browser.storage.local._data.masterPasswordEnabled, true);
      assert.equal(browser.storage.session._data.isAuthenticated, true);
      assert.equal(browser.storage.session._data.sessionKey, sessionKey);

      const decrypted = await ctx.decrypt(browser.storage.local._data.accounts, sessionKey);
      assert.deepEqual(JSON.parse(decrypted), plainAccounts);
    });
  });

  describe('session management and lock modes', () => {
    it('initializes on first run and sets isInitialized', async () => {
      const { ctx, browser } = setupEncryptionEnv({ passwords: ['InitPass!'] });
      const key = await ctx.getSessionPassword();

      assert.match(key, /^[0-9a-f]{64}$/);
      assert.equal(browser.storage.local._data.isInitialized, true);
      assert.equal(browser.storage.local._data.masterPasswordEnabled, true);
    });

    it('returns undefined when initialized with master password disabled', async () => {
      const { ctx, getSetPasswordCalls } = setupEncryptionEnv({
        storage: { local: { isInitialized: true, masterPasswordEnabled: false } },
      });

      const key = await ctx.getSessionPassword();
      assert.equal(key, undefined);
      assert.equal(getSetPasswordCalls(), 0);
    });

    it('reuses active session key when lockMode is never', async () => {
      const { ctx, getSetPasswordCalls } = setupEncryptionEnv({
        lockSettings: { lockMode: 'never', lockTimeoutMinutes: 5 },
        storage: {
          local: { isInitialized: true, masterPasswordEnabled: true },
          session: { isAuthenticated: true, sessionKey: 'existing-key' },
        },
      });

      const key = await ctx.getSessionPassword();
      assert.equal(key, 'existing-key');
      assert.equal(getSetPasswordCalls(), 0);
      assert.equal(await ctx.isSessionLocked(), false);
    });

    it('locks on everyOpen and retries until correct master password is entered', async () => {
      const { ctx, browser, getSetPasswordCalls, getLoadAccountsCalls } = setupEncryptionEnv({
        lockSettings: { lockMode: 'everyOpen', lockTimeoutMinutes: 5 },
        passwords: ['wrong1', 'wrong2', 'Correct!99'],
      });
      await ctx.saveMasterPassword('Correct!99');
      await browser.storage.local.set({ isInitialized: true, masterPasswordEnabled: true });
      await browser.storage.session.set({ isAuthenticated: true, sessionKey: 'stale-key' });

      const key = await ctx.getSessionPassword();
      assert.equal(getSetPasswordCalls(), 3);
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.notEqual(key, 'stale-key');
      assert.deepEqual(getLoadAccountsCalls(), [key]);
    });

    it('locks afterTime once timeout has elapsed', async (t) => {
      const nowMs = 1_000_000;
      t.mock.method(Date, 'now', () => nowMs);

      const { ctx, browser } = setupEncryptionEnv({
        lockSettings: { lockMode: 'afterTime', lockTimeoutMinutes: 5 },
        passwords: ['Pass123!'],
      });
      await ctx.saveMasterPassword('Pass123!');
      await browser.storage.local.set({ isInitialized: true, masterPasswordEnabled: true });
      await browser.storage.session.set({
        isAuthenticated: true,
        sessionKey: 'expired-key',
        unlockedAt: nowMs - 5 * 60 * 1000, // exactly at timeout
      });

      const newKey = await ctx.getSessionPassword();
      assert.notEqual(newKey, 'expired-key');
      assert.equal(browser.storage.session._data.unlockedAt, nowMs);
    });

    it('updates lastActivityAt on afterInactivity and in recordSessionActivity', async (t) => {
      let nowMs = 2_000_000;
      t.mock.method(Date, 'now', () => nowMs);

      const { ctx, browser } = setupEncryptionEnv({
        lockSettings: { lockMode: 'afterInactivity', lockTimeoutMinutes: 10 },
        storage: {
          local: { isInitialized: true, masterPasswordEnabled: true },
          session: {
            isAuthenticated: true,
            sessionKey: 'active-key',
            unlockedAt: nowMs - 1000,
            lastActivityAt: nowMs - 1000,
          },
        },
      });

      const key = await ctx.getSessionPassword();
      assert.equal(key, 'active-key');
      assert.equal(browser.storage.session._data.lastActivityAt, nowMs);

      nowMs += 5000;
      await ctx.recordSessionActivity();
      assert.equal(browser.storage.session._data.lastActivityAt, nowMs);
    });

    it('reports isSessionLocked accurately', async () => {
      const { ctx, browser } = setupEncryptionEnv();
      assert.equal(await ctx.isSessionLocked(), true);

      await browser.storage.session.set({ isAuthenticated: true, sessionKey: 'k' });
      assert.equal(await ctx.isSessionLocked(), false);
    });

    it('backfills missing vaultSalt on unlock for legacy records', async () => {
      const { ctx, browser } = setupEncryptionEnv({
        lockSettings: { lockMode: 'never', lockTimeoutMinutes: 5 },
        passwords: ['Legacy!1'],
      });
      const legacyHash = await ctx.hash('Legacy!1');
      await browser.storage.local.set({
        isInitialized: true,
        masterPasswordEnabled: true,
        masterPassword: legacyHash, // no vaultSalt
      });

      const key = await ctx.getSessionPassword();
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.match(browser.storage.local._data.masterPassword.vaultSalt, /^[0-9a-f]{32}$/);
    });
  });

  describe('changePassword', () => {
    it('rejects an empty new password', async () => {
      const { ctx } = setupEncryptionEnv();
      await assert.rejects(
        () => ctx.changePassword('old-key', ''),
        { message: 'A non-empty master password is required' }
      );
    });

    it('re-encrypts accounts with the new key and updates session', async () => {
      const accounts = [{ name: 'AWS', secret: 'GEZDGNBVGY3TQOJQ' }];
      const { ctx, browser, getLoadAccountsCalls } = setupEncryptionEnv({
        decryptedAccounts: accounts,
      });

      const oldKey = '00'.repeat(32);
      const encryptedOld = await ctx.encrypt(JSON.stringify(accounts), oldKey);
      await browser.storage.local.set({ accounts: encryptedOld });
      await browser.storage.session.set({ sessionPassword: 'legacy-pw' });

      const newKey = await ctx.changePassword(oldKey, 'BrandNew!2026');
      assert.deepEqual(getLoadAccountsCalls(), [oldKey]);
      assert.notEqual(newKey, oldKey);
      assert.equal(await ctx.isMasterPassword('BrandNew!2026'), true);
      assert.equal(browser.storage.session._data.sessionKey, newKey);
      assert.equal(browser.storage.session._data.sessionPassword, undefined);

      const decryptedNew = await ctx.decrypt(browser.storage.local._data.accounts, newKey);
      assert.deepEqual(JSON.parse(decryptedNew), accounts);
    });
  });
});
