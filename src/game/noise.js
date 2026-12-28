// Seeded 2D value noise. Seeds are 32-bit integers.

function lattice(ix, iz, seed) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1;
}

const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

// Range [-1, 1].
export function noise2(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const u = fade(x - ix), v = fade(z - iz);
  return lerp(
    lerp(lattice(ix, iz, seed), lattice(ix + 1, iz, seed), u),
    lerp(lattice(ix, iz + 1, seed), lattice(ix + 1, iz + 1, seed), u),
    v,
  );
}

function octaveSum(x, z, seed, octaves, shape) {
  let sum = 0, total = 0, amp = 1, freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * shape(noise2(x * freq, z * freq, seed + o));
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / total;
}

// Range [-1, 1].
export const fbm = (x, z, seed, octaves) => octaveSum(x, z, seed, octaves, n => n);

// Sharp crests where the noise crosses zero. Range [0, 1].
export const ridged = (x, z, seed, octaves) =>
  octaveSum(x, z, seed, octaves, n => (1 - Math.abs(n)) ** 2);
