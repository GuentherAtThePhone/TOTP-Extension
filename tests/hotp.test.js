const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');

const { generateHOTP, base32ToBytes } = loadExtensionScripts('Models/hotp.js');

// RFC 4226 Appendix D test secret: ASCII "12345678901234567890"
const RFC4226_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC4226_VECTORS = [
  '755224',
  '287082',
  '359152',
  '969429',
  '338314',
  '254676',
  '287922',
  '162583',
  '399871',
  '520489',
];

describe('HOTP generation', () => {
  describe('RFC 4226 Appendix D test vectors', () => {
    for (let counter = 0; counter < RFC4226_VECTORS.length; counter++) {
      const expected = RFC4226_VECTORS[counter];
      it(`generates ${expected} for counter ${counter}`, async () => {
        const code = await generateHOTP(RFC4226_SECRET, counter);
        assert.equal(code, expected);
      });
    }
  });

  describe('digits and zero-padding', () => {
    it('defaults to 6 digits', async () => {
      const code = await generateHOTP(RFC4226_SECRET, 0);
      assert.match(code, /^\d{6}$/);
    });

    it('supports 5, 7, and 8 digits', async () => {
      const code5 = await generateHOTP(RFC4226_SECRET, 0, 5);
      const code7 = await generateHOTP(RFC4226_SECRET, 0, 7);
      const code8 = await generateHOTP(RFC4226_SECRET, 0, 8);
      assert.equal(code5, '55224');
      assert.equal(code7, '4755224');
      assert.equal(code8, '84755224');
    });

    it('preserves leading zeros when code is smaller than 10^(digits-1)', async () => {
      const code6 = await generateHOTP(RFC4226_SECRET, 19, 6);
      assert.equal(code6.length, 6);
      assert.match(code6, /^\d{6}$/);

      const code5 = await generateHOTP(RFC4226_SECRET, 19, 5);
      assert.equal(code5.length, 5);
      assert.match(code5, /^\d{5}$/);
    });
  });

  describe('counter handling', () => {
    it('accepts BigInt counters and matches Number counters', async () => {
      const fromNumber = await generateHOTP(RFC4226_SECRET, 5);
      const fromBigInt = await generateHOTP(RFC4226_SECRET, 5n);
      assert.equal(fromBigInt, fromNumber);
      assert.equal(fromBigInt, '254676');
    });

    it('supports 64-bit counters beyond 32-bit range', async () => {
      const highCounter = 0x0000000100000000n; // 2^32
      const code = await generateHOTP(RFC4226_SECRET, highCounter);
      assert.match(code, /^\d{6}$/);
      // Must differ from counter 0 (proves upper 32 bits are written)
      const codeZero = await generateHOTP(RFC4226_SECRET, 0n);
      assert.notEqual(code, codeZero);
    });

    it('clamps negative counters to 0', async () => {
      const expectedZero = await generateHOTP(RFC4226_SECRET, 0);
      assert.equal(await generateHOTP(RFC4226_SECRET, -1), expectedZero);
      assert.equal(await generateHOTP(RFC4226_SECRET, -42n), expectedZero);
    });

    it('masks counters to unsigned 64-bit', async () => {
      const expectedZero = await generateHOTP(RFC4226_SECRET, 0n);
      const wrapped = await generateHOTP(RFC4226_SECRET, 0x10000000000000000n);
      assert.equal(wrapped, expectedZero);
    });
  });

  describe('Base32 secret handling', () => {
    it('treats Base32 secrets case-insensitively', async () => {
      const upper = await generateHOTP(RFC4226_SECRET, 3);
      const lower = await generateHOTP(RFC4226_SECRET.toLowerCase(), 3);
      assert.equal(lower, upper);
    });

    it('ignores trailing Base32 padding (=)', async () => {
      const unpadded = await generateHOTP('JBSWY3DPEBLW64TMMQ', 0);
      const padded = await generateHOTP('JBSWY3DPEBLW64TMMQ======', 0);
      assert.equal(padded, unpadded);
    });

    it('decodes Base32 strings to expected bytes', () => {
      const rfcBytes = base32ToBytes(RFC4226_SECRET);
      assert.deepEqual(
        Buffer.from(rfcBytes).toString('ascii'),
        '12345678901234567890'
      );

      const helloBytes = base32ToBytes('JBSWY3DPEBLW64TMMQ======');
      assert.equal(Buffer.from(helloBytes).toString('utf8'), 'Hello World');

      assert.equal(base32ToBytes('').length, 0);
    });
  });
});
