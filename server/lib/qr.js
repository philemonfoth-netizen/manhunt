'use strict';

const SIZE = 37;
const DATA_CODEWORDS = 108;
const ECC_CODEWORDS = 26;

function multiply(x, y) {
  let result = 0;
  while (y) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>>= 1;
  }
  return result;
}

function errorCorrection(data) {
  let generator = [1];
  let root = 1;
  for (let i = 0; i < ECC_CODEWORDS; i++) {
    const next = Array(generator.length + 1).fill(0);
    generator.forEach((value, index) => {
      next[index] ^= value;
      next[index + 1] ^= multiply(value, root);
    });
    generator = next;
    root = multiply(root, 2);
  }
  const work = [...data, ...Array(ECC_CODEWORDS).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = work[i];
    if (factor) generator.forEach((value, index) => { work[i + index] ^= multiply(value, factor); });
  }
  return work.slice(data.length);
}

function codewords(text) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > 106) throw new Error('QR-Inhalt ist zu lang');
  const bits = [];
  const append = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  append(4, 4);
  append(bytes.length, 8);
  for (const byte of bytes) append(byte, 8);
  const capacity = DATA_CODEWORDS * 8;
  for (let i = 0; i < Math.min(4, capacity - bits.length); i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let pad = 0; data.length < DATA_CODEWORDS; pad++) data.push(pad % 2 ? 0x11 : 0xec);
  return [...data, ...errorCorrection(data)].flatMap((byte) =>
    Array.from({ length: 8 }, (_, bit) => (byte >>> (7 - bit)) & 1));
}

function qrSvg(text) {
  const modules = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, dark) => {
    if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) modules[y][x] = !!dark;
  };
  const finder = (cx, cy) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const x = cx + dx, y = cy + dy;
      const dark = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6
        && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
      set(x, y, dark);
    }
  };
  finder(0, 0);
  finder(SIZE - 7, 0);
  finder(0, SIZE - 7);
  for (let i = 8; i < SIZE - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    set(30 + dx, 30 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }

  const formatData = 0b01000;
  let remainder = formatData << 10;
  for (let bit = 14; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x537 << (bit - 10);
  const format = ((formatData << 10) | remainder) ^ 0x5412;
  const formatBit = (i) => ((format >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) set(8, i, formatBit(i));
  set(8, 7, formatBit(6));
  set(8, 8, formatBit(7));
  set(7, 8, formatBit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, formatBit(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, formatBit(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, formatBit(i));
  set(8, SIZE - 8, true);

  const bits = codewords(text);
  let bitIndex = 0, upward = true;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < SIZE; step++) {
      const y = upward ? SIZE - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const x = right - offset;
        if (modules[y][x] !== null) continue;
        let dark = bitIndex < bits.length ? bits[bitIndex++] === 1 : false;
        if ((x + y) % 2 === 0) dark = !dark;
        set(x, y, dark);
      }
    }
    upward = !upward;
  }

  const quiet = 4;
  const cells = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if (modules[y][x]) cells.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
  }
  const extent = SIZE + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges" role="img" aria-label="QR-Code"><path fill="#fff" d="M0 0h${extent}v${extent}H0z"/><path fill="#000" d="${cells.join('')}"/></svg>`;
}

module.exports = { qrSvg };
