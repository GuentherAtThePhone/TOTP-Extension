describe('QR Code Generator', () => {
  function decodeMatrix(matrix) {
    const scale = 4;
    const quietZone = 4;
    const size = (matrix.length + quietZone * 2) * scale;
    const imageData = new Uint8ClampedArray(size * size * 4);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const moduleX = Math.floor(x / scale) - quietZone;
        const moduleY = Math.floor(y / scale) - quietZone;
        const isDark = moduleX >= 0 && moduleY >= 0 &&
          moduleX < matrix.length && moduleY < matrix.length &&
          matrix[moduleY][moduleX];
        const color = isDark ? 0 : 255;
        const offset = (y * size + x) * 4;
        imageData[offset] = imageData[offset + 1] = imageData[offset + 2] = color;
        imageData[offset + 3] = 255;
      }
    }

    return jsQR(imageData, size, size);
  }

  it('should generate a square version 1 matrix for short text', () => {
    const matrix = generateQrCode('hello');

    expect(matrix).toHaveLength(21);
    expect(matrix.every(row => row.length === 21)).toBe(true);
    expect(matrix.every(row => row.every(module => typeof module === 'boolean'))).toBe(true);
    expect(decodeMatrix(matrix).data).toBe('hello');
  });

  it('should support the largest configured QR version and reject oversized text', () => {
    const text = 'A'.repeat(271);
    const matrix = generateQrCode(text);

    expect(matrix).toHaveLength(57);
    expect(decodeMatrix(matrix).data).toBe(text);
    expect(() => generateQrCode('A'.repeat(272))).toThrow();
  });
});
