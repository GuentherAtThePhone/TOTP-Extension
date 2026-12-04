const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');

const { generateTOTP, base32ToUint8Array } = loadExtensionScripts('Models/totp.js');

// RFC 6238 Appendix B test keys (20, 32, and 64 ASCII bytes encoded as Base32)
const SHA1_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const SHA256_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====';
const SHA512_SECRET =
  'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=';

const RFC6238_VECTORS = [
  { timeSec: 59, sha1: '94287082', sha256: '46119246', sha512: '90693936' },
  { timeSec: 1111111109, sha1: '07081804', sha256: '68084774', sha512: '25091201' },
  { timeSec: 1111111111, sha1: '14050471', sha256: '67062674', sha512: '99943326' },
  { timeSec: 1234567890, sha1: '89005924', sha256: '91819424', sha512: '93441116' },
  { timeSec: 2000000000, sha1: '69279037', sha256: '90698825', sha512: '38618901' },
  { timeSec: 20000000000, sha1: '65353130', sha256: '77737706', sha512: '47863826' },
];

describe('TOTP generation', () => {
  describe('RFC 6238 Appendix B test vectors', () => {
    for (const vec of RFC6238_VECTORS) {
      it(`matches SHA-1, SHA-256, and SHA-512 at t=${vec.timeSec}s`, async (t) => {
        t.mock.method(Date, 'now', () => vec.timeSec * 1000);

        assert.equal(await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-1'), vec.sha1);
        assert.equal(await generateTOTP(SHA256_SECRET, 8, 30, 'SHA-256'), vec.sha256);
        assert.equal(await generateTOTP(SHA512_SECRET, 8, 30, 'SHA-512'), vec.sha512);
      });
    }
  });

  describe('digits and zero-padding', () => {
    it('defaults to 6 digits, 30s period, SHA-1, and offset 0', async (t) => {
      t.mock.method(Date, 'now', () => 59_000);
      const code = await generateTOTP(SHA1_SECRET);
      assert.equal(code, '287082');
    });

    it('supports 5, 6, 7, and 8 digits', async (t) => {
      t.mock.method(Date, 'now', () => 59_000);
      assert.equal(await generateTOTP(SHA1_SECRET, 5), '87082');
      assert.equal(await generateTOTP(SHA1_SECRET, 6), '287082');
      assert.equal(await generateTOTP(SHA1_SECRET, 7), '4287082');
      assert.equal(await generateTOTP(SHA1_SECRET, 8), '94287082');
    });

    it('preserves leading zeros when truncated value has fewer digits', async (t) => {
      t.mock.method(Date, 'now', () => 1111111109_000);
      const code8 = await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-1');
      const code6 = await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-1');
      assert.equal(code8, '07081804');
      assert.equal(code6, '081804');
    });
  });

  describe('period and time-step boundaries', () => {
    it('keeps the same code within a 30s window and changes at the boundary', async (t) => {
      let currentMs = 0;
      t.mock.method(Date, 'now', () => currentMs);

      const atStart = await generateTOTP(SHA1_SECRET);
      currentMs = 29_999;
      const beforeBoundary = await generateTOTP(SHA1_SECRET);
      currentMs = 30_000;
      const afterBoundary = await generateTOTP(SHA1_SECRET);

      assert.equal(beforeBoundary, atStart);
      assert.notEqual(afterBoundary, atStart);
    });

    it('supports custom periods such as 60s', async (t) => {
      t.mock.method(Date, 'now', () => 45_000);
      const period60At45s = await generateTOTP(SHA1_SECRET, 6, 60);

      t.mock.method(Date, 'now', () => 15_000);
      const period30At15s = await generateTOTP(SHA1_SECRET, 6, 30);

      // Both correspond to counter = 0
      assert.equal(period60At45s, period30At15s);
    });

    it('supports a 10s period and changes at the 10s boundary', async (t) => {
      let currentMs = 0;
      t.mock.method(Date, 'now', () => currentMs);

      const at0s = await generateTOTP(SHA1_SECRET, 6, 10);
      currentMs = 9_999;
      const beforeBoundary = await generateTOTP(SHA1_SECRET, 6, 10);
      currentMs = 10_000;
      const at10s = await generateTOTP(SHA1_SECRET, 6, 10);

      assert.equal(beforeBoundary, at0s);
      assert.notEqual(at10s, at0s);

      // t = 25s with period = 10s -> counter = 2 (matches t = 65s with period = 30s)
      currentMs = 25_000;
      const period10At25s = await generateTOTP(SHA1_SECRET, 6, 10);
      currentMs = 65_000;
      const period30At65s = await generateTOTP(SHA1_SECRET, 6, 30);
      assert.equal(period10At25s, period30At65s);
    });

    it('supports a 90s period and changes at the 90s boundary', async (t) => {
      let currentMs = 0;
      t.mock.method(Date, 'now', () => currentMs);

      const at0s = await generateTOTP(SHA1_SECRET, 6, 90);
      currentMs = 89_999;
      const beforeBoundary = await generateTOTP(SHA1_SECRET, 6, 90);
      currentMs = 90_000;
      const at90s = await generateTOTP(SHA1_SECRET, 6, 90);

      assert.equal(beforeBoundary, at0s);
      assert.notEqual(at90s, at0s);

      // t = 185s with period = 90s -> counter = 2 (matches t = 65s with period = 30s)
      currentMs = 185_000;
      const period90At185s = await generateTOTP(SHA1_SECRET, 6, 90);
      currentMs = 65_000;
      const period30At65s = await generateTOTP(SHA1_SECRET, 6, 30);
      assert.equal(period90At185s, period30At65s);
    });
  });

  describe('additional hash algorithms (SHA-384, SHA-224)', () => {
    it('supports SHA-384', async (t) => {
      t.mock.method(Date, 'now', () => 59_000);
      assert.equal(await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-384'), '46080675');
      assert.equal(await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-384'), '080675');

      t.mock.method(Date, 'now', () => 1111111109_000);
      assert.equal(await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-384'), '79460785');
    });

    it('supports SHA-224 (including keys longer than the 64-byte HMAC block size)', async (t) => {
      t.mock.method(Date, 'now', () => 59_000);
      assert.equal(await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-224'), '45812810');
      assert.equal(await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-224'), '812810');

      const longSecret = SHA1_SECRET.repeat(4); // 80 bytes (> 64-byte block size)
      assert.equal(await generateTOTP(longSecret, 6, 30, 'SHA-224'), '852314');

      t.mock.method(Date, 'now', () => 1111111109_000);
      assert.equal(await generateTOTP(SHA1_SECRET, 8, 30, 'SHA-224'), '71712959');
    });
  });

  describe('counter offset', () => {
    it('shifts the time-step counter by offset', async (t) => {
      t.mock.method(Date, 'now', () => 0);
      const nextStepFromZero = await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-1', 1);

      t.mock.method(Date, 'now', () => 30_000);
      const currentAt30s = await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-1', 0);
      const prevStepFrom30s = await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-1', -1);

      t.mock.method(Date, 'now', () => 0);
      const currentAtZero = await generateTOTP(SHA1_SECRET, 6, 30, 'SHA-1', 0);

      assert.equal(nextStepFromZero, currentAt30s);
      assert.equal(prevStepFrom30s, currentAtZero);
    });
  });

  describe('Base32 secret handling', () => {
    it('treats Base32 secrets case-insensitively and ignores spaces/padding', async (t) => {
      t.mock.method(Date, 'now', () => 59_000);
      const canonical = await generateTOTP(SHA1_SECRET);
      const formatted = await generateTOTP('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq====');
      assert.equal(formatted, canonical);
    });

    it('decodes Base32 strings to expected bytes', () => {
      const bytes = base32ToUint8Array(SHA1_SECRET);
      assert.equal(Buffer.from(bytes).toString('ascii'), '12345678901234567890');
      assert.equal(base32ToUint8Array('').length, 0);
    });
  });
});
