const fs = require('node:fs');
const zlib = require('node:zlib');

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit non-interlaced PNG file (RGBA, RGB, or Grayscale) into an RGBA buffer.
 *
 * @param {string} filePath
 * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
 */
function decodePng(filePath) {
  const buf = fs.readFileSync(filePath);
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkData = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      const interlace = chunkData[12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, interlace=${interlace})`);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${colorType}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const unfilter = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + x];
      const a = x >= channels ? unfilter[outStart + x - channels] : 0;
      const b = y > 0 ? unfilter[outStart - stride + x] : 0;
      const c = y > 0 && x >= channels ? unfilter[outStart - stride + x - channels] : 0;

      let recon;
      if (filterType === 0) recon = val;
      else if (filterType === 1) recon = (val + a) & 0xff;
      else if (filterType === 2) recon = (val + b) & 0xff;
      else if (filterType === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter type: ${filterType}`);

      unfilter[outStart + x] = recon;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    const dst = i * 4;
    if (channels === 4) {
      rgba[dst] = unfilter[p];
      rgba[dst + 1] = unfilter[p + 1];
      rgba[dst + 2] = unfilter[p + 2];
      rgba[dst + 3] = unfilter[p + 3];
    } else if (channels === 3) {
      rgba[dst] = unfilter[p];
      rgba[dst + 1] = unfilter[p + 1];
      rgba[dst + 2] = unfilter[p + 2];
      rgba[dst + 3] = 255;
    } else {
      rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = unfilter[p];
      rgba[dst + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}

module.exports = { decodePng };
