const qrCodeVersions = [
  null,
  { dataCodewords: 19, errorCodewords: 7, blocks: [19] },
  { dataCodewords: 34, errorCodewords: 10, blocks: [34] },
  { dataCodewords: 55, errorCodewords: 15, blocks: [55] },
  { dataCodewords: 80, errorCodewords: 20, blocks: [80] },
  { dataCodewords: 108, errorCodewords: 26, blocks: [108] },
  { dataCodewords: 136, errorCodewords: 18, blocks: [68, 68] },
  { dataCodewords: 156, errorCodewords: 20, blocks: [78, 78] },
  { dataCodewords: 194, errorCodewords: 24, blocks: [97, 97] },
  { dataCodewords: 232, errorCodewords: 30, blocks: [116, 116] },
  { dataCodewords: 274, errorCodewords: 18, blocks: [68, 68, 69, 69] }
];

function generateQrCode(text) {
  const bytes = new TextEncoder().encode(text);
  const version = qrCodeVersions.findIndex((config, index) =>
    index > 0 && 4 + (index < 10 ? 8 : 16) + bytes.length * 8 <= config.dataCodewords * 8
  );
  if (version === -1) {
    throw new RangeError("The text is too long to encode as a QR code");
  }

  const config = qrCodeVersions[version];
  const bitBuffer = [];
  appendQrBits(bitBuffer, 4, 4);
  appendQrBits(bitBuffer, bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) appendQrBits(bitBuffer, byte, 8);

  const capacity = config.dataCodewords * 8;
  appendQrBits(bitBuffer, 0, Math.min(4, capacity - bitBuffer.length));
  while (bitBuffer.length % 8) bitBuffer.push(0);

  const data = [];
  for (let i = 0; i < bitBuffer.length; i += 8) {
    data.push(bitBuffer.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let pad = 0; data.length < config.dataCodewords; pad++) {
    data.push(pad % 2 === 0 ? 0xec : 0x11);
  }

  const blocks = [];
  let offset = 0;
  for (const blockLength of config.blocks) {
    const blockData = data.slice(offset, offset + blockLength);
    offset += blockLength;
    blocks.push({
      data: blockData,
      error: calculateQrErrorCorrection(blockData, config.errorCodewords)
    });
  }

  const codewords = [];
  for (let i = 0; i < Math.max(...config.blocks); i++) {
    for (const block of blocks) {
      if (i < block.data.length) codewords.push(block.data[i]);
    }
  }
  for (let i = 0; i < config.errorCodewords; i++) {
    for (const block of blocks) codewords.push(block.error[i]);
  }

  return buildQrMatrix(version, codewords);
}

function appendQrBits(buffer, value, length) {
  for (let i = length - 1; i >= 0; i--) {
    buffer.push((value >>> i) & 1);
  }
}

function calculateQrErrorCorrection(data, degree) {
  const divisor = new Array(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = multiplyQrField(divisor[j], root);
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1];
    }
    root = multiplyQrField(root, 2);
  }

  const result = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.shift();
    result.push(0);
    for (let i = 0; i < degree; i++) {
      result[i] ^= multiplyQrField(divisor[i], factor);
    }
  }
  return result;
}

function multiplyQrField(x, y) {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((y >>> i) & 1) * x;
  }
  return product;
}

function buildQrMatrix(version, codewords) {
  const size = version * 4 + 17;
  const matrix = Array.from({ length: size }, () => new Array(size).fill(null));

  const setFinder = (centerX, centerY) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = centerX + dx;
        const y = centerY + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        matrix[y][x] = distance !== 2 && distance !== 4;
      }
    }
  };
  setFinder(3, 3);
  setFinder(size - 4, 3);
  setFinder(3, size - 4);

  for (let i = 8; i < size - 8; i++) {
    if (matrix[6][i] === null) matrix[6][i] = i % 2 === 0;
    if (matrix[i][6] === null) matrix[i][6] = i % 2 === 0;
  }

  const alignmentPositions = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ][version];
  for (const centerY of alignmentPositions) {
    for (const centerX of alignmentPositions) {
      if (matrix[centerY][centerX] !== null) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          matrix[centerY + dy][centerX + dx] =
            Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
        }
      }
    }
  }

  if (version >= 7) {
    let remainder = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((remainder >>> i) & 1) remainder ^= 0x1f25 << (i - 12);
    }
    const versionBits = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const bit = ((versionBits >>> i) & 1) !== 0;
      const a = size - 11 + i % 3;
      const b = Math.floor(i / 3);
      matrix[b][a] = bit;
      matrix[a][b] = bit;
    }
  }

  let formatData = (1 << 3);
  let formatRemainder = formatData << 10;
  for (let i = 14; i >= 10; i--) {
    if ((formatRemainder >>> i) & 1) formatRemainder ^= 0x537 << (i - 10);
  }
  const formatBits = ((formatData << 10) | formatRemainder) ^ 0x5412;
  for (let i = 0; i <= 5; i++) matrix[i][8] = ((formatBits >>> i) & 1) !== 0;
  matrix[7][8] = ((formatBits >>> 6) & 1) !== 0;
  matrix[8][8] = ((formatBits >>> 7) & 1) !== 0;
  matrix[8][7] = ((formatBits >>> 8) & 1) !== 0;
  for (let i = 9; i < 15; i++) matrix[8][14 - i] = ((formatBits >>> i) & 1) !== 0;
  for (let i = 0; i < 8; i++) matrix[8][size - 1 - i] = ((formatBits >>> i) & 1) !== 0;
  for (let i = 8; i < 15; i++) matrix[size - 15 + i][8] = ((formatBits >>> i) & 1) !== 0;
  matrix[size - 8][8] = true;

  const bits = [];
  for (const codeword of codewords) appendQrBits(bits, codeword, 8);
  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        if (matrix[y][x] !== null) continue;
        const bit = bitIndex < bits.length ? bits[bitIndex++] !== 0 : false;
        matrix[y][x] = bit !== ((x + y) % 2 === 0);
      }
    }
    upward = !upward;
  }

  return matrix;
}
