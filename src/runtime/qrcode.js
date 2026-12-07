/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Versions 1-10, EC levels M & L).
 * Used for Forgot Password QR codes and Live TV StreamLink Pairing overlays on Tizen TV.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

const ALIGNMENT_COORDS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

// EC Level M (format bits = 00) and EC Level L (format bits = 01) block definitions
const VERSION_SPECS = {
  M: [
    null,
    { v: 1, ec: 10, blocks: [16] },
    { v: 2, ec: 16, blocks: [28] },
    { v: 3, ec: 26, blocks: [44] },
    { v: 4, ec: 18, blocks: [32, 32] },
    { v: 5, ec: 24, blocks: [43, 43] },
    { v: 6, ec: 16, blocks: [27, 27, 27, 27] },
    { v: 7, ec: 18, blocks: [31, 31, 31, 31] },
    { v: 8, ec: 22, blocks: [38, 38, 39, 39] },
    { v: 9, ec: 22, blocks: [36, 36, 36, 37, 37] },
    { v: 10, ec: 26, blocks: [43, 43, 43, 43, 44] },
  ],
  L: [
    null,
    { v: 1, ec: 7, blocks: [19] },
    { v: 2, ec: 10, blocks: [34] },
    { v: 3, ec: 15, blocks: [55] },
    { v: 4, ec: 20, blocks: [80] },
    { v: 5, ec: 26, blocks: [108] },
    { v: 6, ec: 18, blocks: [68, 68] },
    { v: 7, ec: 20, blocks: [78, 78] },
    { v: 8, ec: 24, blocks: [97, 97] },
    { v: 9, ec: 30, blocks: [116, 116] },
    { v: 10, ec: 18, blocks: [68, 68, 69, 69] },
  ],
};

function selectSpec(byteLen, preferredLevel = 'M') {
  const levels = preferredLevel === 'L' ? ['L'] : ['M', 'L'];
  for (const level of levels) {
    const list = VERSION_SPECS[level];
    for (let v = 1; v <= 10; v++) {
      const spec = list[v];
      const totalDataBytes = spec.blocks.reduce((a, b) => a + b, 0);
      const countIndicatorBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countIndicatorBits + byteLen * 8;
      if (neededBits <= totalDataBytes * 8) {
        return { ...spec, level, totalDataBytes, countIndicatorBits };
      }
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 271 bytes)`);
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.countIndicatorBits);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const capacityBits = spec.totalDataBytes * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminator);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords[byteIdx++] = b;
  }

  const padBytes = [0xec, 0x11];
  let padToggle = 0;
  while (byteIdx < spec.totalDataBytes) {
    codewords[byteIdx++] = padBytes[padToggle % 2];
    padToggle++;
  }

  return codewords;
}

function interleaveBlocks(dataCodewords, spec) {
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const blockLen of spec.blocks) {
    const slice = dataCodewords.subarray(offset, offset + blockLen);
    offset += blockLen;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ec));
  }

  const out = [];
  const maxDataLen = Math.max(...spec.blocks);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const ec of ecBlocks) {
      out.push(ec[i]);
    }
  }
  return new Uint8Array(out);
}

function computeFormatBits(level, mask) {
  const ecBits = level === 'M' ? 0b00 : 0b01;
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if ((rem >>> (i + 10)) & 1) {
      rem ^= 0x537 << i;
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if ((rem >>> (i + 12)) & 1) {
      rem ^= 0x1f25 << i;
    }
  }
  return (version << 12) | rem;
}

function placeFunctionPatterns(size, version) {
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (topR, leftC) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(topR + dr, leftC + dc, inOuter && (onBorder || inInner));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const coords = ALIGNMENT_COORDS[version] || [];
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0)
      ) {
        continue;
      }
      const cr = coords[i];
      const cc = coords[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(cr + dr, cc + dc, dark);
        }
      }
    }
  }

  // Dark module & reserved format info modules
  setFunc(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunc[8][size - 1 - i]) setFunc(8, size - 1 - i, false);
    if (!isFunc[size - 1 - i][8]) setFunc(size - 1 - i, 8, false);
  }

  // Version info (v >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  return { modules, isFunc };
}

function drawFormatBits(modules, size, level, mask) {
  const bits = computeFormatBits(level, mask);
  for (let i = 0; i <= 5; i++) modules[8][i] = (bits >>> i) & 1;
  modules[8][7] = (bits >>> 6) & 1;
  modules[8][8] = (bits >>> 7) & 1;
  modules[7][8] = (bits >>> 8) & 1;
  for (let i = 9; i < 15; i++) modules[14 - i][8] = (bits >>> i) & 1;

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = (bits >>> i) & 1;
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = (bits >>> i) & 1;
  modules[size - 8][8] = 1;
}

function placeCodewords(modules, isFunc, size, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const upward = ((right + 1) & 2) === 0;
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          modules[r][c] = dark;
        }
      }
    }
  }
}

function maskPredicate(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function computePenalty(modules, size) {
  let score = 0;

  // Rule 1: runs of >= 5 identical modules in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[r][c];
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[r][c];
        runLen = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        color === modules[r][c + 1] &&
        color === modules[r + 1][c] &&
        color === modules[r + 1][c + 1]
      ) {
        score += 3;
      }
    }
  }

  // Rule 4: dark module balance
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  if (k > 0) score += k * 10;

  return score;
}

/**
 * Encodes UTF-8 string into a square boolean matrix (true = dark module).
 */
export function encodeQrMatrix(text, options = {}) {
  const str = String(text || '');
  if (!str) throw new Error('QR text must not be empty');
  const bytes = new TextEncoder().encode(str);
  const spec = selectSpec(bytes.length, options.ecLevel || 'M');
  const size = spec.v * 4 + 17;

  const dataCw = encodeDataCodewords(bytes, spec);
  const allCw = interleaveBlocks(dataCw, spec);
  const base = placeFunctionPatterns(size, spec.v);
  placeCodewords(base.modules, base.isFunc, size, allCw);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.modules.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!base.isFunc[r][c] && maskPredicate(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    drawFormatBits(candidate, size, spec.level, mask);
    const penalty = computePenalty(candidate, size);
    if (penalty < bestScore) {
      bestScore = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  const matrix = bestModules.map((row) => Array.from(row, (v) => v === 1));
  return {
    version: spec.v,
    size,
    mask: bestMask,
    level: spec.level,
    matrix,
  };
}

/**
 * Renders a crisp vector `<svg>` QR code with quiet zone.
 */
export function renderQrSvg(text, sizePx = 220, options = {}) {
  const { size, matrix } = encodeQrMatrix(text, options);
  const margin = options.margin !== undefined ? Number(options.margin) : 3;
  const viewSize = size + margin * 2;
  const fg = options.foreground || '#000000';
  const bg = options.background || '#FFFFFF';

  let pathD = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        pathD += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${viewSize}" height="${viewSize}" fill="${bg}"/><path d="${pathD}" fill="${fg}"/></svg>`;
}
