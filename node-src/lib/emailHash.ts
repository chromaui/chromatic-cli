const RFC1321_SINE_CONSTANTS = Array.from({ length: 64 }, (_, index) =>
  Math.floor(Math.abs(Math.sin(index + 1)) * 2 ** 32)
);

const ROUND_SHIFTS = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
] as const;

const ROUND_FUNCTIONS: readonly ((b: number, c: number, d: number) => number)[] = [
  (b, c, d) => (b & c) | (~b & d),
  (b, c, d) => (d & b) | (~d & c),
  (b, c, d) => b ^ c ^ d,
  (b, c, d) => c ^ (b | ~d),
];

const WORD_INDEXERS: readonly ((step: number) => number)[] = [
  (step) => step,
  (step) => (5 * step + 1) & 15,
  (step) => (3 * step + 5) & 15,
  (step) => (7 * step) & 15,
];

function padMd5Input(input: string) {
  const utf8 = new TextEncoder().encode(input);
  const blockCount = Math.floor((utf8.length + 8) / 64) + 1;
  const padded = new Uint8Array(blockCount * 64);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(utf8.length) * 8n, true);
  return view;
}

function toLittleEndianHex(word: number) {
  return [word & 255, (word >>> 8) & 255, (word >>> 16) & 255, (word >>> 24) & 255]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function md5Hex(input: string) {
  const view = padMd5Input(input);
  // RFC 1321 IV: 0x67452301, 0xefcdab89 (~d0), 0x98badcfe (~a0), 0x10325476.
  let [a0, b0, c0, d0] = [0x67_45_23_01, ~0x10_32_54_76 >>> 0, ~0x67_45_23_01 >>> 0, 0x10_32_54_76];

  for (let offset = 0; offset < view.byteLength; offset += 64) {
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let step = 0; step < 64; step++) {
      const round = Math.floor(step / 16);
      const word = view.getUint32(offset + WORD_INDEXERS[round](step) * 4, true);
      const shift = ROUND_SHIFTS[round][step & 3];
      const sum = (a + ROUND_FUNCTIONS[round](b, c, d) + RFC1321_SINE_CONSTANTS[step] + word) >>> 0;
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      [a, b, c, d] = [d, (b + rotated) >>> 0, b, c];
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return [a0, b0, c0, d0].map((word) => toLittleEndianHex(word)).join('');
}

/**
 * Create a hash of the provided email address.
 *
 * Uses a pure-JS RFC 1321 MD5 implementation so FIPS-enabled Node.js environments
 * (where `crypto.createHash('md5')` throws) still compute the Gravatar-compatible digest.
 *
 * Inspired by https://en.gravatar.com/site/implement/hash
 */
export function emailHash(email: string) {
  return md5Hex(email.trim().toLowerCase());
}
