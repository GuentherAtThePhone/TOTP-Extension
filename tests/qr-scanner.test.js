const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadExtensionScripts } = require('./helpers/load-script.js');
const { decodePng } = require('./helpers/png-decoder.js');

const TEST_FILES_DIR = path.resolve(__dirname, 'TestFiles');

/**
 * Minimal 2D canvas + document mock that supports scaling and 90-degree rotations
 * so processImageForQR() can run real jsQR decoding on pixel buffers.
 */
function createCanvasEnvironment(existingDebugCanvas = null) {
  const createdCanvases = [];

  function createMockCanvas(id = '') {
    let buffer = new Uint8ClampedArray(0);
    const operations = [];

    const canvas = {
      id,
      width: 0,
      height: 0,
      style: {},
      operations,
      getContext() {
        let tx = 0;
        let ty = 0;
        let angle = 0;
        const stack = [];

        return {
          strokeStyle: '',
          lineWidth: 1,
          save() {
            stack.push({ tx, ty, angle });
          },
          restore() {
            const state = stack.pop();
            if (state) {
              tx = state.tx;
              ty = state.ty;
              angle = state.angle;
            }
          },
          translate(x, y) {
            tx += x;
            ty += y;
          },
          rotate(rad) {
            angle += rad;
          },
          clearRect() {
            buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4);
          },
          drawImage(img, dx, dy, dw, dh) {
            const w = canvas.width;
            const h = canvas.height;
            if (buffer.length !== w * h * 4) {
              buffer = new Uint8ClampedArray(w * h * 4);
            }
            const cos = Math.round(Math.cos(angle));
            const sin = Math.round(Math.sin(angle));

            // Nearest-neighbor copy with affine transform (0, 90, 180, 270 deg)
            for (let sy = 0; sy < Math.round(dh); sy++) {
              for (let sx = 0; sx < Math.round(dw); sx++) {
                const lx = dx + sx;
                const ly = dy + sy;
                const cx = Math.round(tx + lx * cos - ly * sin);
                const cy = Math.round(ty + lx * sin + ly * cos);
                if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;

                const srcX = Math.min(img.width - 1, Math.floor((sx * img.width) / dw));
                const srcY = Math.min(img.height - 1, Math.floor((sy * img.height) / dh));
                const srcIdx = (srcY * img.width + srcX) * 4;
                const dstIdx = (cy * w + cx) * 4;

                buffer[dstIdx] = img.data[srcIdx];
                buffer[dstIdx + 1] = img.data[srcIdx + 1];
                buffer[dstIdx + 2] = img.data[srcIdx + 2];
                buffer[dstIdx + 3] = img.data[srcIdx + 3];
              }
            }
          },
          getImageData(x, y, w, h) {
            return { width: w, height: h, data: buffer };
          },
          putImageData(imgData) {
            buffer = new Uint8ClampedArray(imgData.data);
          },
          beginPath() {
            operations.push('beginPath');
          },
          moveTo(x, y) {
            operations.push(['moveTo', x, y]);
          },
          lineTo(x, y) {
            operations.push(['lineTo', x, y]);
          },
          stroke() {
            operations.push('stroke');
          },
        };
      },
    };
    return canvas;
  }

  const document = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`Unexpected element: ${tag}`);
      const c = createMockCanvas();
      createdCanvases.push(c);
      return c;
    },
    getElementById(id) {
      if (id === 'qrDebugCanvas') return existingDebugCanvas;
      return null;
    },
  };

  return { document, createdCanvases, createMockCanvas };
}

function loadScanner(env, customConsole = { debug() {}, warn() {}, error() {} }) {
  return loadExtensionScripts(['librarys/jsQR.js', 'Models/qr-scanner.js'], {
    document: env.document,
    console: customConsole,
  });
}

describe('QR scanner (processImageForQR)', () => {
  describe('decoding TestFiles QR-Code PNGs', () => {
    const testFiles = ['qrcode.png', 'qrcode(1).png', 'qrcode(2).png', 'qrcode(3).png'];

    for (const filename of testFiles) {
      it(`decodes ${filename} from TestFiles`, () => {
        const env = createCanvasEnvironment();
        const { processImageForQR } = loadScanner(env);
        const img = decodePng(path.join(TEST_FILES_DIR, filename));

        const result = processImageForQR(img);
        assert.equal(typeof result, 'string');
        assert.ok(result.length > 0, `Expected non-empty QR payload for ${filename}`);
        assert.ok(
          result.startsWith('otpauth://') || result.startsWith('otpauth-migration://'),
          `Expected otpauth URI in ${filename}, got: ${result}`
        );
      });
    }
  });

  describe('rotation and scaling behavior', () => {
    it('tries 90/180/270 degree rotations and swaps dimensions for 90/270', () => {
      const env = createCanvasEnvironment();
      const debugCanvas = env.createMockCanvas('qrDebugCanvas');
      env.document.getElementById = (id) => (id === 'qrDebugCanvas' ? debugCanvas : null);

      const calls = [];
      const mockJsQR = (data, width, height) => {
        calls.push({ width, height });
        // Succeed on 3rd attempt (180 degrees)
        if (calls.length === 3) {
          return {
            data: 'otpauth://totp/Rotated?secret=JBSWY3DPEHPK3PXP',
            location: {
              topLeftCorner: { x: 1, y: 1 },
              topRightCorner: { x: 10, y: 1 },
              bottomRightCorner: { x: 10, y: 10 },
              bottomLeftCorner: { x: 1, y: 10 },
            },
          };
        }
        return null;
      };

      const { processImageForQR } = loadExtensionScripts('Models/qr-scanner.js', {
        document: env.document,
        jsQR: mockJsQR,
        console: { debug() {}, warn() {}, error() {} },
      });

      const img = {
        width: 400,
        height: 200,
        data: new Uint8ClampedArray(400 * 200 * 4),
      };

      const result = processImageForQR(img);
      assert.equal(result, 'otpauth://totp/Rotated?secret=JBSWY3DPEHPK3PXP');
      assert.deepEqual(calls, [
        { width: 400, height: 200 }, // 0 deg
        { width: 200, height: 400 }, // 90 deg (swapped)
        { width: 400, height: 200 }, // 180 deg
      ]);
      // Bounding box lines drawn on debugCanvas
      assert.equal(debugCanvas.operations.filter((op) => op === 'stroke').length, 4);
    });

    it('scales down images larger than maxDim (1000px)', () => {
      const env = createCanvasEnvironment();
      const recordedSizes = [];

      const { processImageForQR } = loadExtensionScripts('Models/qr-scanner.js', {
        document: env.document,
        jsQR: (_data, width, height) => {
          recordedSizes.push({ width, height });
          return { data: 'otpauth://totp/Scaled?secret=JBSWY3DPEHPK3PXP' };
        },
        console: { debug() {}, warn() {}, error() {} },
      });

      const largeImg = {
        width: 2000,
        height: 1000,
        data: new Uint8ClampedArray(2000 * 1000 * 4),
      };

      const result = processImageForQR(largeImg);
      assert.equal(result, 'otpauth://totp/Scaled?secret=JBSWY3DPEHPK3PXP');
      assert.deepEqual(recordedSizes, [{ width: 1000, height: 500 }]);
    });
  });

  describe('error and no-QR handling', () => {
    it('returns undefined when no QR code is present in the image', () => {
      const env = createCanvasEnvironment();
      const errors = [];
      const { processImageForQR } = loadScanner(env, {
        debug() {},
        warn() {},
        error: (msg) => errors.push(msg),
      });

      const blankImg = {
        width: 100,
        height: 100,
        data: new Uint8ClampedArray(100 * 100 * 4).fill(255),
      };

      const result = processImageForQR(blankImg);
      assert.equal(result, undefined);
      assert.ok(errors.includes('no qr-code found in picture'));
    });

    it('handles invalid image input gracefully without throwing', () => {
      const env = createCanvasEnvironment();
      const errors = [];
      const { processImageForQR } = loadScanner(env, {
        debug() {},
        warn() {},
        error: (msg) => errors.push(msg),
      });

      const result = processImageForQR(null);
      assert.equal(result, undefined);
      assert.equal(errors.length, 1);
    });
  });
});
