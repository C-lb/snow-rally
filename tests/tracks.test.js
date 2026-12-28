import { describe, expect, it } from 'vitest';
import { createRibbons } from '../src/render/tracks.js';

const ROW = 6, PER = 12;
const flat = (x, z, out) => Object.assign(out, { y: 0, nx: 0, ny: 1, nz: 0 });

function setUp({ segments = 4000, surface = () => 'snow' } = {}) {
  const ribbons = createRibbons({ segments, groundAt: flat, surfaceAt: surface });
  const { position, mark, born } = ribbons.data;
  const at = (slot, end) => {
    const v = (slot * PER + end * ROW + 2);
    return { x: (position[v * 3] + position[v * 3 + 3]) / 2, z: (position[v * 3 + 2] + position[v * 3 + 5]) / 2, depth: mark[v * 4 + 1], slide: mark[v * 4 + 2], ice: mark[v * 4 + 3], born: born[v] };
  };
  const push = (x, z, { contact = true, slip = 0, heading = 0 } = {}) => ribbons.push({
    heading, wheels: [0, 1, 2, 3].map(i => ({ x: x + i * 10, y: 0, z, slip, contact, steer: 0 })),
  });
  // Every segment of the first wheel that shows, oldest first.
  const strip = () => {
    const out = [];
    for (let n = Math.max(0, ribbons.laid - segments); n < ribbons.laid; n++) {
      const a = at(n % segments, 0), b = at(n % segments, 1);
      if (a.x < 5 && (a.depth || b.depth)) out.push([a, b]);
    }
    return out;
  };
  return { ribbons, push, strip };
}

describe('createRibbons', () => {
  it('joins each segment to the one before', () => {
    const { push, strip } = setUp();
    for (let i = 0; i <= 100; i++) push(Math.sin(i / 20), i * 0.3);
    const got = strip();
    expect(got.length).toBeGreaterThan(70);
    for (let i = 1; i < got.length; i++) {
      expect(got[i][0].x).toBeCloseTo(got[i - 1][1].x, 4);
      expect(got[i][0].z).toBeCloseTo(got[i - 1][1].z, 4);
      expect(got[i][0].depth).toBeCloseTo(got[i - 1][1].depth, 5);
      expect(got[i][0].born).toBe(got[i - 1][1].born);
    }
    expect(got[0][0].depth).toBe(0);
    expect(got.at(-1)[1].z).toBeCloseTo(30, 3); // right up to the wheel
  });

  it('lays the same however long the frames are', () => {
    const lay = step => {
      const { push, strip } = setUp();
      for (let z = 0; z < 24.001; z += step) push(0, z);
      return strip().length;
    };
    expect(Math.abs(lay(3) - lay(0.05))).toBeLessThanOrEqual(1);
  });

  it('goes round the ring without a join across it', () => {
    const { ribbons, push, strip } = setUp({ segments: 40 });
    for (let i = 0; i <= 200; i++) push(0, i * 0.3);
    expect(ribbons.laid).toBeGreaterThan(120);
    const got = strip();
    expect(got.length).toBeLessThanOrEqual(10);
    for (const [a, b] of got) expect(b.z - a.z).toBeLessThan(0.41);
  });

  it('breaks across a jump, and runs out at both ends', () => {
    const { push, strip } = setUp();
    for (let z = 0; z < 5; z += 0.25) push(0, z);
    for (let z = 5; z < 9; z += 0.25) push(0, z, { contact: false });
    for (let z = 9; z < 14; z += 0.25) push(0, z);
    const got = strip();
    expect(got.some(([a, b]) => a.z < 8.9 && b.z > 5.1)).toBe(false);
    const gap = got.findIndex(([a]) => a.z >= 8.9);
    expect(got[gap - 1][1].depth).toBe(0);
    expect(got[gap][0].depth).toBe(0);
  });

  it('breaks when the car is put elsewhere, near or far', () => {
    const { ribbons, push, strip } = setUp();
    for (let z = 0; z < 5; z += 0.25) push(0, z);
    for (let z = 100; z < 105; z += 0.25) push(0, z);
    ribbons.lift();
    for (let z = 102; z < 104; z += 0.25) push(2, z);
    for (const [a, b] of strip()) expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.41);
  });

  it('starts afresh when the car backs up', () => {
    const { push, strip } = setUp();
    for (let z = 0; z < 4; z += 0.25) push(0, z);
    for (let z = 4; z > 1; z -= 0.25) push(0, z);
    const got = strip();
    expect(got.at(-1)[1].z).toBeLessThan(1.5);
    expect(got.some(([, b]) => b.depth === 0)).toBe(true);
  });

  it('marks ice faintly and timber not at all', () => {
    const { push, strip } = setUp({ surface: (x, z) => (z < 10 ? 'snow' : z < 20 ? 'ice' : 'timber') });
    for (let z = 0; z < 30; z += 0.25) push(0, z);
    const got = strip(), snow = got.filter(([a]) => a.z > 5 && a.z < 9), ice = got.filter(([a]) => a.z > 13 && a.z < 19);
    expect(Math.max(...ice.map(([a]) => a.depth))).toBeLessThan(Math.min(...snow.map(([a]) => a.depth)) / 2);
    expect(ice.every(([a]) => a.depth > 0 && a.ice === 1)).toBe(true);
    expect(got.some(([, b]) => b.z > 20.5)).toBe(false);
  });

  it('is wider when the wheel slides', () => {
    const width = heading => {
      const { ribbons, push } = setUp();
      for (let z = 0; z < 5; z += 0.25) push(0, z, { heading });
      const v = 6 * 4 * PER * 3; // a segment of the first wheel
      return Math.abs(ribbons.data.position[v] - ribbons.data.position[v + (ROW - 1) * 3]);
    };
    expect(width(1)).toBeGreaterThan(width(0) * 1.5);
  });

  it('lays nothing while the car stands still', () => {
    const { ribbons, push } = setUp();
    for (let i = 0; i < 50; i++) push(0, 0);
    expect(ribbons.laid).toBe(0);
  });

  it('clears', () => {
    const { ribbons, push, strip } = setUp();
    for (let z = 0; z < 5; z += 0.25) push(0, z);
    ribbons.clear();
    expect(strip()).toEqual([]);
    push(0, 5);
    expect(ribbons.laid).toBe(0);
  });
});
