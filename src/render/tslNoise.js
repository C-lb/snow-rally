// Seeded noise for shaders, on integer hashes so that every GPU agrees.
//
// Lattice cells wrap at `period` (an ivec2), which makes the noise repeat exactly
// after that many units. Pass ENDLESS for noise that should not repeat.

import { Fn, float, floor, fract, int, ivec2, mix, uint, uvec2, vec2, vec3 } from 'three/tsl';

export const ENDLESS = ivec2(1 << 24);

const fade = t => t.mul(t).mul(t).mul(t.mul(t.mul(6).sub(15)).add(10));

// 32 random bits for a cell. The same mixing as src/game/noise.js.
export const hashCell = /*@__PURE__*/ Fn(([cell, seed]) => {
  const h = uint(cell.x).mul(uint(0x27d4eb2d))
    .bitXor(uint(cell.y).mul(uint(0x165667b1)))
    .bitXor(seed.mul(uint(0x2c1b3c6d))).toVar();
  h.assign(h.bitXor(h.shiftRight(uint(15))).mul(uint(0x85ebca6b)));
  h.assign(h.bitXor(h.shiftRight(uint(13))).mul(uint(0xc2b2ae35)));
  return h.bitXor(h.shiftRight(uint(16)));
}, { cell: 'ivec2', seed: 'uint', return: 'uint' });

// Two values in [0, 1) from 32 random bits.
export const hashPair = /*@__PURE__*/ Fn(([bits]) =>
  vec2(uvec2(bits.bitAnd(uint(0xffff)), bits.shiftRight(uint(16)))).div(65536),
{ bits: 'uint', return: 'vec2' });

export const wrapCell = /*@__PURE__*/ Fn(([cell, period]) =>
  cell.mod(period).add(period).mod(period), { cell: 'ivec2', period: 'ivec2', return: 'ivec2' });

const corner = (cell, x, y, period, seed) => hashCell(wrapCell(cell.add(ivec2(x, y)), period), seed);

// Range [-1, 1].
export const valueNoise = /*@__PURE__*/ Fn(([p, period, seed]) => {
  const cell = ivec2(floor(p)).toVar();
  const f = fract(p).toVar();
  const u = fade(f.x), v = fade(f.y);
  const at = (x, y) => float(corner(cell, x, y, period, seed)).div(2147483648).sub(1);
  return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
}, { p: 'vec2', period: 'ivec2', seed: 'uint', return: 'float' });

// Range about [-1, 1]. Smoother looking than valueNoise, and zero at every cell corner.
export const gradientNoise = /*@__PURE__*/ Fn(([p, period, seed]) => {
  const cell = ivec2(floor(p)).toVar();
  const f = fract(p).toVar();
  const u = fade(f.x), v = fade(f.y);
  const at = (x, y) => hashPair(corner(cell, x, y, period, seed)).mul(2).sub(1).dot(f.sub(vec2(x, y)));
  return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v).mul(1.4);
}, { p: 'vec2', period: 'ivec2', seed: 'uint', return: 'float' });

// Cells round scattered points: (distance to the nearest, to the second nearest,
// a random number for the nearest cell).
export const voronoi = /*@__PURE__*/ Fn(([p, period, seed, jitter]) => {
  const cell = ivec2(floor(p)).toVar();
  const f = fract(p).toVar();
  const best = vec3(8, 8, 0).toVar();
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      const bits = corner(cell, x, y, period, seed).toVar();
      const point = hashPair(bits).sub(0.5).mul(jitter).add(0.5).add(vec2(x, y));
      const d = point.sub(f).length().toVar();
      best.assign(d.lessThan(best.x).select(
        vec3(d, best.x, float(bits.bitXor(uint(0x5bd1e995)).mul(uint(0x27d4eb2d)).shiftRight(uint(8))).div(16777216)),
        vec3(best.x, best.y.min(d), best.z),
      ));
    }
  }
  return best;
}, { p: 'vec2', period: 'ivec2', seed: 'uint', jitter: 'float', return: 'vec3' });

// Octaves double in frequency, so a tile stays a tile.
function octaveSum(p, period, seed, octaves, shape) {
  let sum = float(0), total = 0, amp = 1;
  for (let o = 0; o < octaves; o++) {
    sum = sum.add(shape(gradientNoise(p.mul(2 ** o), period.mul(int(2 ** o)), uint(seed + o))).mul(amp));
    total += amp;
    amp *= 0.5;
  }
  return sum.div(total);
}

// Range about [-1, 1]. seed and octaves are plain numbers.
export const fbm = (p, period, seed, octaves) => octaveSum(p, period, seed, octaves, n => n);

// Sharp crests where the noise crosses zero. Range [0, 1].
export const ridged = (p, period, seed, octaves) =>
  octaveSum(p, period, seed, octaves, n => n.abs().oneMinus().max(0).pow2());
