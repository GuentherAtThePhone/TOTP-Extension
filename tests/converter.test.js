const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');

const TEST_FILES_DIR = path.resolve(__dirname, 'TestFiles');

function setupConverterEnv({ alerts = [], prompts = [] } = {}) {
  const window = {
    alert(msg) {
      alerts.push(msg);
    },
    prompt(msg) {
      return prompts.length > 0 ? prompts.shift() : '';
    },
  };

  const ctx = loadExtensionScripts(['Models/account.js', 'Models/converter.js'], {
    window,
    URLSearchParams: globalThis.URLSearchParams,
    console: { warn() {}, error() {}, debug() {} },
  });

  return { ctx, alerts };
}

/** Encodes a non-negative integer as a protobuf varint. */
function encodeVarint(n) {
  const out = [];
  let v = n >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeBytesField(fieldNumber, bytes) {
  return [(fieldNumber << 3) | 2, ...encodeVarint(bytes.length), ...bytes];
}

function encodeVarintField(fieldNumber, value) {
  return [(fieldNumber << 3) | 0, ...encodeVarint(value)];
}

/** Builds a base64url `otpauth-migration://offline?data=...` payload from OTPParameters specs. */
function buildGoogleMigrationUri(entries) {
  const payload = [];
  for (const entry of entries) {
    const msg = [
      ...encodeBytesField(1, entry.secretBytes),
      ...(entry.name ? encodeBytesField(2, Buffer.from(entry.name, 'utf8')) : []),
      ...(entry.issuer ? encodeBytesField(3, Buffer.from(entry.issuer, 'utf8')) : []),
      ...(entry.algorithm != null ? encodeVarintField(4, entry.algorithm) : []),
      ...(entry.digits != null ? encodeVarintField(5, entry.digits) : []),
      ...(entry.type != null ? encodeVarintField(6, entry.type) : []),
      ...(entry.counter != null ? encodeVarintField(7, entry.counter) : []),
    ];
    payload.push(...encodeBytesField(1, msg));
  }
  const b64url = Buffer.from(payload).toString('base64url');
  return `otpauth-migration://offline?data=${b64url}`;
}

describe('converter.js', () => {
  describe('normalizeAlgo and optionalNumber', () => {
    it('normalizes supported algorithm strings and rejects unknown ones', () => {
      const { ctx } = setupConverterEnv();
      assert.equal(ctx.normalizeAlgo('sha1'), 'SHA-1');
      assert.equal(ctx.normalizeAlgo('SHA-224'), 'SHA-224');
      assert.equal(ctx.normalizeAlgo('sha256'), 'SHA-256');
      assert.equal(ctx.normalizeAlgo('SHA-384'), 'SHA-384');
      assert.equal(ctx.normalizeAlgo('sha512'), 'SHA-512');
      assert.equal(ctx.normalizeAlgo('MD5'), null);
      assert.equal(ctx.normalizeAlgo(''), null);
    });

    it('parses optional numbers and returns undefined for empty or non-finite values', () => {
      const { ctx } = setupConverterEnv();
      assert.equal(ctx.optionalNumber('8'), 8);
      assert.equal(ctx.optionalNumber(0), 0);
      assert.equal(ctx.optionalNumber(''), undefined);
      assert.equal(ctx.optionalNumber(null), undefined);
      assert.equal(ctx.optionalNumber('abc'), undefined);
    });
  });

  describe('parseOtpauth and accountToOtpAuthUrl', () => {
    it('parses a TOTP URI with issuer, algorithm, digits, period, and image', async () => {
      const { ctx } = setupConverterEnv();
      const acc = await ctx.parseOtpauth(
        'otpauth://totp/GitHub:octocat%40github.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60&image=github.svg'
      );

      assert.equal(acc.type, 'TOTP');
      assert.equal(acc.secret, 'JBSWY3DPEHPK3PXP');
      assert.equal(acc.issuer, 'GitHub');
      assert.equal(acc.account, 'octocat@github.com');
      assert.equal(acc.algorithm, 'SHA-256');
      assert.equal(acc.digits, 8);
      assert.equal(acc.period, 60);
      assert.equal(acc.image, 'github.svg');
    });

    it('parses an HOTP URI with counter and supports interval fallback for TOTP', async () => {
      const { ctx } = setupConverterEnv();
      const hotp = await ctx.parseOtpauth(
        'otpauth://hotp/Example:alice?secret=GEZDGNBVGY3TQOJQ&counter=42&digits=6'
      );
      assert.equal(hotp.type, 'HOTP');
      assert.equal(hotp.counter, 42);
      assert.equal('period' in hotp, false);

      const totpInterval = await ctx.parseOtpauth(
        'otpauth://totp/Svc:user?secret=GEZDGNBVGY3TQOJQ&interval=45'
      );
      assert.equal(totpInterval.period, 45);
    });

    it('returns null for invalid or unsupported otpauth URIs', async () => {
      const { ctx } = setupConverterEnv();
      assert.equal(await ctx.parseOtpauth('https://example.com'), null);
      assert.equal(await ctx.parseOtpauth('otpauth://steam/user?secret=ABC'), null);
      assert.equal(await ctx.parseOtpauth('otpauth://totp/user'), null);
      assert.equal(await ctx.parseOtpauth('not-a-url'), null);
    });

    it('round-trips TOTP and HOTP accounts via accountToOtpAuthUrl', async () => {
      const { ctx } = setupConverterEnv();
      const totpUrl = ctx.accountToOtpAuthUrl({
        type: 'TOTP',
        secret: 'JBSWY3DPEHPK3PXP',
        issuer: 'GitHub',
        account: 'octocat',
        digits: 8,
        algorithm: 'SHA-512',
        period: 60,
      });
      const parsedTotp = await ctx.parseOtpauth(totpUrl);
      assert.equal(parsedTotp.type, 'TOTP');
      assert.equal(parsedTotp.secret, 'JBSWY3DPEHPK3PXP');
      assert.equal(parsedTotp.issuer, 'GitHub');
      assert.equal(parsedTotp.account, 'octocat');
      assert.equal(parsedTotp.digits, 8);
      assert.equal(parsedTotp.algorithm, 'SHA-512');
      assert.equal(parsedTotp.period, 60);

      const hotpUrl = ctx.accountToOtpAuthUrl({
        type: 'HOTP',
        secret: 'GEZDGNBVGY3TQOJQ',
        label: 'MyApp:bob',
        digits: 6,
        algorithm: 'SHA-1',
        counter: 7,
      });
      const parsedHotp = await ctx.parseOtpauth(hotpUrl);
      assert.equal(parsedHotp.type, 'HOTP');
      assert.equal(parsedHotp.issuer, 'MyApp');
      assert.equal(parsedHotp.account, 'bob');
      assert.equal(parsedHotp.counter, 7);

      assert.equal(ctx.accountToOtpAuthUrl({ type: 'STEAM', secret: 'ABC' }), null);
      assert.equal(ctx.accountToOtpAuthUrl({ type: 'TOTP' }), null);
    });
  });

  describe('parseJson (plain array & Proton Authenticator TestFiles)', () => {
    it('parses a plain JSON array of accounts', async () => {
      const { ctx } = setupConverterEnv();
      const accounts = await ctx.parseJson(
        JSON.stringify([{ secret: 'JBSWY3DPEHPK3PXP', label: 'GitHub:me', type: 'TOTP' }])
      );

      assert.equal(accounts.length, 1);
      assert.equal(accounts[0].issuer, 'GitHub');
      assert.equal(accounts[0].account, 'me');
      assert.equal(accounts[0].digits, 6);
    });

    it('imports all 4 accounts from TestFiles/proton_authenticator_backup.json', async () => {
      const { ctx } = setupConverterEnv();
      const jsonText = fs.readFileSync(
        path.join(TEST_FILES_DIR, 'proton_authenticator_backup.json'),
        'utf8'
      );

      const accounts = await ctx.parseJson(jsonText);
      assert.equal(accounts.length, 4);

      assert.equal(accounts[0].issuer, 'SomeIssuer');
      assert.equal(accounts[0].algorithm, 'SHA-512');
      assert.equal(accounts[0].digits, 8);
      assert.equal(accounts[0].period, 30);

      assert.equal(accounts[1].issuer, 'AnotherIssuer');
      assert.equal(accounts[1].algorithm, 'SHA-512');
      assert.equal(accounts[1].digits, 6);

      assert.equal(accounts[2].issuer, 'AnotherIssuer');
      assert.equal(accounts[2].algorithm, 'SHA-256');
      assert.equal(accounts[2].period, 60);

      assert.equal(accounts[3].issuer, 'SomeIssuer');
      assert.equal(accounts[3].algorithm, 'SHA-1');
      assert.equal(accounts[3].digits, 8);
    });

    it('alerts and returns undefined for encrypted TestFiles/proton_authenticator_backup_pw;123.json', async () => {
      const { ctx, alerts } = setupConverterEnv();
      const jsonText = fs.readFileSync(
        path.join(TEST_FILES_DIR, 'proton_authenticator_backup_pw;123.json'),
        'utf8'
      );

      const result = await ctx.parseJson(jsonText);
      assert.equal(result, undefined);
      assert.equal(alerts.length, 1);
      assert.match(alerts[0], /encrypted Proton Authenticator backup/i);
    });

    it('returns undefined for invalid JSON or unsupported object shape', async () => {
      const { ctx } = setupConverterEnv();
      assert.equal(await ctx.parseJson('{bad json'), undefined);
      assert.equal(await ctx.parseJson(JSON.stringify({ unknown: true })), undefined);
    });
  });

  describe('parse2fas and decryptEncrypted2fas', () => {
    it('parses unencrypted 2FAS backups and skips STEAM entries', async () => {
      const { ctx } = setupConverterEnv();
      const backup = {
        services: [
          {
            secret: 'JBSWY3DPEHPK3PXP',
            icon: 'github.png',
            otp: {
              tokenType: 'TOTP',
              label: 'GitHub:dev',
              account: 'dev',
              issuer: 'GitHub',
              digits: 6,
              algorithm: 'SHA256',
              period: 30,
            },
          },
          {
            secret: 'GEZDGNBVGY3TQOJQ',
            counter: 12,
            otp: {
              tokenType: 'HOTP',
              label: 'HotpSvc',
              digits: 8,
              algorithm: 'SHA1',
            },
          },
          {
            secret: 'STEAMSECRET',
            otp: { tokenType: 'STEAM', label: 'Steam' },
          },
        ],
      };

      const accounts = await ctx.parse2fas(JSON.stringify(backup));
      assert.equal(accounts.length, 2);
      assert.equal(accounts[0].type, 'TOTP');
      assert.equal(accounts[0].algorithm, 'SHA-256');
      assert.equal(accounts[0].image, 'github.png');
      assert.equal(accounts[1].type, 'HOTP');
      assert.equal(accounts[1].counter, 12);
      assert.equal(accounts[1].digits, 8);
    });

    it('decrypts password-protected 2FAS backups via prompt and AES-GCM', async () => {
      const password = '2fas-password';
      const services = [
        {
          secret: 'JBSWY3DPEHPK3PXP',
          otp: { tokenType: 'TOTP', label: 'Encrypted:user', digits: 6, algorithm: 'SHA1', period: 30 },
        },
      ];

      // Encrypt using the exact 2FAS format: base64(cipher+tag):base64(salt):base64(iv)
      const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveKey']
      );
      const aesKey = await globalThis.crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );
      const cipherWithTag = new Uint8Array(
        await globalThis.crypto.subtle.encrypt(
          { name: 'AES-GCM', iv },
          aesKey,
          new TextEncoder().encode(JSON.stringify(services))
        )
      );
      const servicesEncrypted = [
        Buffer.from(cipherWithTag).toString('base64'),
        Buffer.from(salt).toString('base64'),
        Buffer.from(iv).toString('base64'),
      ].join(':');

      const { ctx } = setupConverterEnv({ prompts: [password] });
      const accounts = await ctx.parse2fas(
        JSON.stringify({ services: [], servicesEncrypted })
      );

      assert.equal(accounts.length, 1);
      assert.equal(accounts[0].secret, 'JBSWY3DPEHPK3PXP');
      assert.equal(accounts[0].issuer, 'Encrypted');
      assert.equal(accounts[0].account, 'user');
    });

    it('returns undefined in decryptEncrypted2fas for malformed payloads', async () => {
      const { ctx } = setupConverterEnv();
      assert.equal(await ctx.decryptEncrypted2fas('only-two:parts', 'pw'), undefined);
    });
  });

  describe('parseGoogleAuth and parseOtpauthMigration', () => {
    it('decodes TOTP and HOTP accounts from otpauth-migration protobuf URLs', () => {
      const { ctx } = setupConverterEnv();
      const uri = buildGoogleMigrationUri([
        {
          secretBytes: Buffer.from('12345678901234567890', 'ascii'),
          name: 'alice@example.com',
          issuer: 'Google',
          algorithm: 2, // SHA256
          digits: 2, // 8 digits
          type: 2, // TOTP
        },
        {
          secretBytes: Buffer.from('Hello!', 'ascii'),
          name: 'bob',
          issuer: 'HardwareToken',
          algorithm: 4, // SHA384
          digits: 1, // 6 digits
          type: 1, // HOTP
          counter: 150, // multi-byte varint (> 127)
        },
      ]);

      const accounts = ctx.parseGoogleAuth(uri);
      assert.equal(accounts.length, 2);

      assert.equal(accounts[0].type, 'TOTP');
      assert.equal(accounts[0].secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
      assert.equal(accounts[0].account, 'alice@example.com');
      assert.equal(accounts[0].issuer, 'Google');
      assert.equal(accounts[0].algorithm, 'SHA-256');
      assert.equal(accounts[0].digits, 8);

      assert.equal(accounts[1].type, 'HOTP');
      assert.equal(accounts[1].secret, 'JBSWY3DPEE');
      assert.equal(accounts[1].issuer, 'HardwareToken');
      assert.equal(accounts[1].algorithm, 'SHA-384');
      assert.equal(accounts[1].digits, 6);
      assert.equal(accounts[1].counter, 150);
    });

    it('returns null when migration URL has no data or empty payload', () => {
      const { ctx } = setupConverterEnv();
      assert.equal(ctx.parseGoogleAuth('otpauth-migration://offline'), null);
      assert.equal(ctx.parseGoogleAuth('otpauth-migration://offline?data='), null);
      assert.equal(ctx.parseOtpauthMigration('').length, 0);
    });
  });
});
