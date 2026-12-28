import { describe, expect, it } from 'vitest';
import { grade, gradeCube } from '../src/render/grade.js';

const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const greys = Array.from({ length: 65 }, (_, i) => i / 64);

describe('grade', () => {
  it('leaves black and white where they are', () => {
    expect(grade([0, 0, 0])).toEqual([0, 0, 0]);
    for (const v of grade([1, 1, 1])) expect(v).toBeCloseTo(1, 2);
  });

  it('never turns a lighter grey into a darker one, or runs two together', () => {
    const out = greys.map(v => light(grade([v, v, v])));
    for (let i = 1; i < out.length; i++) expect(out[i]).toBeGreaterThan(out[i - 1]);
  });

  it('keeps detail in snow and in dark trees', () => {
    expect(Math.max(...grade([0.9, 0.9, 0.9]))).toBeLessThan(0.99);
    expect(light(grade([0.1, 0.1, 0.1]))).toBeGreaterThan(0.03);
  });

  it('warms the light and cools the shade', () => {
    const [r, , b] = grade([0.8, 0.8, 0.8]), [r2, , b2] = grade([0.25, 0.25, 0.25]);
    expect(r).toBeGreaterThan(b);
    expect(b2).toBeGreaterThan(r2);
  });

  it('turns salmon back into red', () => {
    const [r, g, b] = grade([0.72, 0.36, 0.34]);
    expect(r / Math.max(g, b)).toBeGreaterThan(0.72 / 0.36 * 1.4);
  });

  it('stays within a screen\'s range for every colour', () => {
    for (const r of [0, 0.3, 1]) for (const g of [0, 0.5, 1]) for (const b of [0, 0.2, 1]) {
      for (const v of grade([r, g, b])) expect(v >= 0 && v <= 1).toBe(true);
    }
  });
});

describe('gradeCube', () => {
  it('runs red fastest and blue slowest', () => {
    const cube = gradeCube(4), at = (r, g, b) => [...cube.slice((b * 16 + g * 4 + r) * 4, (b * 16 + g * 4 + r) * 4 + 3)];
    expect(cube).toHaveLength(4 ** 3 * 4);
    for (const [r, g, b] of [[3, 0, 0], [0, 2, 1], [1, 3, 2]]) {
      expect(at(r, g, b)).toEqual(grade([r / 3, g / 3, b / 3]).map(v => Math.round(v * 255)));
    }
  });
});
