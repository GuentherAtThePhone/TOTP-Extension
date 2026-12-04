const vm = require('node:vm');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');
const { createBrowserMock } = require('./helpers/browser-mock.js');

function setupAccountEnv(storage = {}) {
  const browser = createBrowserMock(storage);
  const ctx = loadExtensionScripts(['Models/encryption.js', 'Models/account.js'], {
    browser,
    setPassword: async () => '',
    getLockSettings: async () => ({ lockMode: 'never', lockTimeoutMinutes: 5 }),
  });
  ctx.Account = vm.runInContext('Account', ctx);
  return { ctx, browser };
}

describe('account.js', () => {
  describe('normalizeAccount, Account, and normalizeAccounts', () => {
    it('strips unknown or undefined fields and applies defaults for TOTP', () => {
      const { ctx } = setupAccountEnv();
      const acc = ctx.createAccount({
        secret: 'JBSWY3DPEHPK3PXP',
        label: 'GitHub:octocat',
        type: 'TOTP',
        extraField: 'should-be-removed',
        image: undefined,
      });

      assert.ok(acc instanceof ctx.Account);
      assert.equal(acc.secret, 'JBSWY3DPEHPK3PXP');
      assert.equal(acc.issuer, 'GitHub');
      assert.equal(acc.account, 'octocat');
      assert.equal(acc.digits, 6);
      assert.equal(acc.algorithm, 'SHA-1');
      assert.equal(acc.period, 30);
      assert.equal('extraField' in acc, false);
      assert.equal('image' in acc, false);
    });

    it('does not overwrite explicit issuer or account when label contains a colon', () => {
      const { ctx } = setupAccountEnv();
      const acc = new ctx.Account(
        'JBSWY3DPEHPK3PXP',
        'FallbackIssuer:fallback@example.com',
        'explicit@example.com',
        'ExplicitIssuer',
        8,
        'SHA-256',
        'TOTP',
        undefined,
        60
      );

      assert.equal(acc.issuer, 'ExplicitIssuer');
      assert.equal(acc.account, 'explicit@example.com');
      assert.equal(acc.digits, 8);
      assert.equal(acc.algorithm, 'SHA-256');
      assert.equal(acc.period, 60);
    });

    it('omits default period for HOTP accounts', () => {
      const { ctx } = setupAccountEnv();
      const acc = ctx.createAccount({
        secret: 'GEZDGNBVGY3TQOJQ',
        label: 'CounterApp',
        type: 'hotp',
        counter: 3,
      });

      assert.equal(acc.digits, 6);
      assert.equal(acc.algorithm, 'SHA-1');
      assert.equal(acc.counter, 3);
      assert.equal('period' in acc, false);
    });

    it('throws TypeError in normalizeAccounts when an entry is not an object', () => {
      const { ctx } = setupAccountEnv();
      assert.throws(
        () => ctx.normalizeAccounts([null]),
        { name: 'TypeError', message: 'Each account must be an object' }
      );
      assert.throws(
        () => ctx.normalizeAccounts(['invalid']),
        { name: 'TypeError', message: 'Each account must be an object' }
      );
    });
  });

  describe('duplicate detection and merging', () => {
    it('returns null duplicate key when secret is missing or blank', () => {
      const { ctx } = setupAccountEnv();
      assert.equal(ctx.getAccountDuplicateKey(null), null);
      assert.equal(ctx.getAccountDuplicateKey({}), null);
      assert.equal(ctx.getAccountDuplicateKey({ secret: '   ' }), null);
    });

    it('normalizes secret formatting, algorithm, and type in duplicate keys', () => {
      const { ctx } = setupAccountEnv();
      const k1 = ctx.getAccountDuplicateKey({
        type: 'totp',
        secret: 'jbsw-y3dp ehpk 3pxp====',
        algorithm: 'sha1',
        digits: 6,
        period: 30,
      });
      const k2 = ctx.getAccountDuplicateKey({
        type: 'TOTP',
        secret: 'JBSWY3DPEHPK3PXP',
        algorithm: 'SHA-1',
      });
      assert.equal(k1, k2);
    });

    it('distinguishes HOTP by counter and TOTP by period', () => {
      const { ctx } = setupAccountEnv();
      const hotp0 = ctx.getAccountDuplicateKey({ type: 'HOTP', secret: 'ABC', counter: 0 });
      const hotp1 = ctx.getAccountDuplicateKey({ type: 'HOTP', secret: 'ABC', counter: 1 });
      assert.notEqual(hotp0, hotp1);

      const totp30 = ctx.getAccountDuplicateKey({ type: 'TOTP', secret: 'ABC', period: 30 });
      const totp60 = ctx.getAccountDuplicateKey({ type: 'TOTP', secret: 'ABC', period: 60 });
      assert.notEqual(totp30, totp60);
    });

    it('merges imported accounts while skipping existing and intra-batch duplicates', () => {
      const { ctx } = setupAccountEnv();
      const existing = [
        { type: 'TOTP', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA-1', digits: 6, period: 30 },
      ];
      const imported = [
        { type: 'totp', secret: 'jbswy3dpehpk3pxp====', algorithm: 'SHA1' }, // duplicate of existing
        { type: 'TOTP', secret: 'GEZDGNBVGY3TQOJQ', label: 'New1' },
        { type: 'TOTP', secret: 'gezdgnbvgy3tqojq', label: 'New1-Dup' }, // duplicate within batch
        { type: 'HOTP', secret: 'GEZDGNBVGY3TQOJQ', counter: 5, label: 'HotpNew' },
      ];

      const result = ctx.mergeImportedAccounts(existing, imported);
      assert.equal(result.imported.length, 2);
      assert.equal(result.skipped, 2);
      assert.equal(result.accounts.length, 3);
      assert.equal(result.imported[0].label, 'New1');
      assert.equal(result.imported[1].label, 'HotpNew');
    });
  });

  describe('saveAccounts and loadAccounts', () => {
    it('returns an empty array when storage has no accounts', async () => {
      const { ctx } = setupAccountEnv();
      const loaded = await ctx.loadAccounts();
      assert.equal(Array.isArray(loaded), true);
      assert.equal(loaded.length, 0);
    });

    it('saves and loads plaintext accounts when no password is set', async () => {
      const { ctx, browser } = setupAccountEnv();
      await ctx.saveAccounts([{ secret: 'JBSWY3DPEHPK3PXP', label: 'GitHub:me', type: 'TOTP' }]);

      assert.ok(Array.isArray(browser.storage.local._data.accounts));
      const loaded = await ctx.loadAccounts();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].issuer, 'GitHub');
      assert.equal(loaded[0].digits, 6);
    });

    it('migrates plaintext accounts to encrypted v2 vault when password is provided on load', async () => {
      const { ctx, browser } = setupAccountEnv({
        local: {
          accounts: [{ secret: 'JBSWY3DPEHPK3PXP', label: 'Plain:user', type: 'TOTP' }],
        },
      });

      const key = 'ab'.repeat(32);
      const loaded = await ctx.loadAccounts(key);
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].issuer, 'Plain');
      assert.equal(browser.storage.local._data.accounts.version, 2);

      // Subsequent load requires password and decrypts cleanly
      await assert.rejects(
        () => ctx.loadAccounts(),
        { message: 'A master password is required to unlock the account vault' }
      );
      const reloaded = await ctx.loadAccounts(key);
      assert.equal(reloaded[0].secret, 'JBSWY3DPEHPK3PXP');
    });

    it('saves and loads encrypted v2 accounts', async () => {
      const { ctx, browser } = setupAccountEnv();
      const key = 'cd'.repeat(32);
      await ctx.saveAccounts(
        [{ secret: 'GEZDGNBVGY3TQOJQ', label: 'Vault:alice', type: 'TOTP' }],
        key
      );

      assert.equal(browser.storage.local._data.accounts.version, 2);
      const loaded = await ctx.loadAccounts(key);
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].issuer, 'Vault');
      assert.equal(loaded[0].account, 'alice');
    });

    it('migrates legacy v1 encrypted vault using masterPassword.hash', async () => {
      const { ctx, browser } = setupAccountEnv();
      const pwRecord = await ctx.createMasterPasswordRecord('Master!2026');
      const legacyPayload = await ctx.encrypt(
        JSON.stringify([{ secret: 'JBSWY3DPEHPK3PXP', label: 'Legacy:bob', type: 'TOTP' }]),
        pwRecord.hash
      );
      delete legacyPayload.version; // simulate pre-v2 vault object

      await browser.storage.local.set({
        masterPassword: pwRecord,
        accounts: legacyPayload,
      });

      const newVaultKey = await ctx.deriveVaultKey('Master!2026', pwRecord.vaultSalt);
      const loaded = await ctx.loadAccounts(newVaultKey);

      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].issuer, 'Legacy');
      assert.equal(loaded[0].account, 'bob');
      assert.equal(browser.storage.local._data.accounts.version, 2);
      assert.equal(browser.storage.local._data.accountsMigration, undefined);

      // Verify migrated vault decrypts with newVaultKey
      const decrypted = JSON.parse(
        await ctx.decrypt(browser.storage.local._data.accounts, newVaultKey)
      );
      assert.equal(decrypted[0].secret, 'JBSWY3DPEHPK3PXP');
    });

    it('throws when migrating a legacy vault without masterPassword.hash', async () => {
      const { ctx, browser } = setupAccountEnv();
      const legacyPayload = { encrypted: [1, 2, 3], iv: [1, 2, 3], salt: [1, 2, 3] };
      await browser.storage.local.set({ accounts: legacyPayload });

      await assert.rejects(
        () => ctx.loadAccounts('some-key'),
        { message: 'The legacy account vault cannot be migrated without its password verifier' }
      );
    });
  });
});
