const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');

const { generateQrCode } = loadExtensionScripts('Models/qr-code.js');
const { jsQR } = loadExtensionScripts('librarys/jsQR.js');

/**
 * Renders a boolean QR matrix into an RGBA buffer with a 4-module quiet zone
 * and decodes it with jsQR to verify spec-compliant output.
 */
function decodeMatrixWithJsQR(matrix, scale = 4, quietZone = 4) {
  const modules = matrix.length;
  const imgSize = (modules + quietZone * 2) * scale;
  const data = new Uint8ClampedArray(imgSize * imgSize * 4);
  data.fill(255); // white background & alpha = 255

  for (let my = 0; my < modules; my++) {
    for (let mx = 0; mx < modules; mx++) {
      if (!matrix[my][mx]) continue;
      const startX = (mx + quietZone) * scale;
      const startY = (my + quietZone) * scale;
      for (let py = 0; py < scale; py++) {
        for (let px = 0; px < scale; px++) {
          const idx = ((startY + py) * imgSize + (startX + px)) * 4;
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
        }
      }
    }
  }

  return jsQR(data, imgSize, imgSize);
}

describe('QR code generation', () => {
  describe('matrix structure and patterns', () => {
    it('produces a square boolean matrix with no null cells', () => {
      const matrix = generateQrCode('otpauth://totp/Example:user@example.com?secret=JBSWY3DPEHPK3PXP');
      const size = matrix.length;
      assert.ok(size >= 21);
      assert.equal((size - 17) % 4, 0);

      for (const row of matrix) {
        assert.equal(row.length, size);
        for (const cell of row) {
          assert.equal(typeof cell, 'boolean');
        }
      }
    });

    it('selects expected QR versions (matrix sizes) based on byte length', () => {
      // Version 1 (21x21): max 17 bytes
      assert.equal(generateQrCode('a'.repeat(17)).length, 21);
      // Version 2 (25x25): 18..32 bytes
      assert.equal(generateQrCode('a'.repeat(18)).length, 25);
      assert.equal(generateQrCode('a'.repeat(32)).length, 25);
      // Version 6 (41x41): multi-block EC
      assert.equal(generateQrCode('a'.repeat(130)).length, 41);
      // Version 10 (57x57): max 271 bytes
      assert.equal(generateQrCode('a'.repeat(271)).length, 57);
    });

    it('places finder patterns, timing patterns, and dark module correctly', () => {
      const matrix = generateQrCode('HELLO');
      const size = matrix.length; // 21 (Version 1)

      // Center of each 7x7 finder pattern must be dark
      assert.equal(matrix[3][3], true);
      assert.equal(matrix[3][size - 4], true);
      assert.equal(matrix[size - 4][3], true);

      // White ring (distance 2) around top-left finder center
      assert.equal(matrix[1][1], false);
      assert.equal(matrix[1][5], false);
      assert.equal(matrix[5][1], false);
      assert.equal(matrix[5][5], false);

      // Timing patterns on row 6 and col 6
      for (let i = 8; i < size - 8; i++) {
        assert.equal(matrix[6][i], i % 2 === 0);
        assert.equal(matrix[i][6], i % 2 === 0);
      }

      // Mandatory dark module at (x=8, y=size-8)
      assert.equal(matrix[size - 8][8], true);
    });
  });

  describe('round-trip decoding with jsQR', () => {
    it('encodes and decodes an empty string', () => {
      const matrix = generateQrCode('');
      assert.equal(matrix.length, 21);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, '');
    });

    it('encodes and decodes a TOTP otpauth URI', () => {
      const uri =
        'otpauth://totp/GitHub:octocat@github.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30';
      const matrix = generateQrCode(uri);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, uri);
    });

    it('encodes and decodes an HOTP otpauth URI', () => {
      const uri =
        'otpauth://hotp/Example:alice@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example&counter=42&digits=6';
      const matrix = generateQrCode(uri);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, uri);
    });

    it('encodes and decodes multi-block Version 6 (2 EC blocks)', () => {
      const longText = 'otpauth://totp/Service:' + 'x'.repeat(80) + '?secret=JBSWY3DPEHPK3PXP';
      const matrix = generateQrCode(longText);
      assert.equal(matrix.length, 41); // Version 6
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, longText);
    });

    it('encodes and decodes multi-block versions (Version 7+)', () => {
      const longText = 'otpauth://totp/Service:' + 'x'.repeat(140) + '?secret=JBSWY3DPEHPK3PXP';
      const matrix = generateQrCode(longText);
      assert.ok(matrix.length >= 45);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, longText);
    });

    it('encodes and decodes Version 10 with 16-bit length indicator (271 bytes)', () => {
      const maxText = 'M'.repeat(271);
      const matrix = generateQrCode(maxText);
      assert.equal(matrix.length, 57);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      assert.equal(decoded.data, maxText);
    });

    it('encodes and decodes UTF-8 multi-byte characters', () => {
      const text = 'TOTP äöüß € 🔐';
      const matrix = generateQrCode(text);
      const decoded = decodeMatrixWithJsQR(matrix);
      assert.ok(decoded);
      // Compare UTF-8 bytes because jsQR may expose raw binary bytes or UTF-8 string
      assert.equal(decoded.data, text);
    });
  });

  describe('capacity limits', () => {
    it('throws RangeError when ASCII text exceeds 271 bytes', () => {
      assert.throws(
        () => generateQrCode('a'.repeat(272)),
        {
          name: 'RangeError',
          message: 'The text is too long to encode as a QR code',
        }
      );
    });

    it('counts UTF-8 byte length rather than UTF-16 string length for capacity', () => {
      // 136 'ä' characters = 136 UTF-16 code units, but 272 UTF-8 bytes (> 271)
      assert.throws(
        () => generateQrCode('ä'.repeat(136)),
        { name: 'RangeError' }
      );
    });
  });
});
