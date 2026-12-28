import { describe, expect, it } from 'vitest';
import { createHeightWindow, mod } from '../src/render/heightWindow.js';

const SIZE = 16, CELL = 0.5;
const hill = (x, z) => x * 3 + z * 100;
const check = ({ data }, x, z) => {
  const ix = Math.round(x / CELL) - SIZE / 2, iz = Math.round(z / CELL) - SIZE / 2;
  for (let b = iz; b < iz + SIZE; b++) for (let a = ix; a < ix + SIZE; a++) {
    expect(data[mod(b, SIZE) * SIZE + mod(a, SIZE)]).toBeCloseTo(hill(a * CELL, b * CELL), 2);
  }
};

describe('createHeightWindow', () => {
  it('holds the right heights wherever it goes', () => {
    const around = createHeightWindow(SIZE, CELL, hill);
    for (const [x, z] of [[0, 0], [0.6, 0], [1.9, -2.2], [-3, -5], [400, -900], [400.5, -900]]) {
      around.follow(x, z);
      check(around, x, z);
    }
  });
  it('works out only what has come in', () => {
    const around = createHeightWindow(SIZE, CELL, hill);
    expect(around.follow(10, 10)).toBe(SIZE * SIZE);
    expect(around.follow(10.1, 10)).toBe(0);
    expect(around.follow(10.5, 10)).toBe(SIZE);
    expect(around.follow(11, 10.5)).toBe(SIZE * 2 - 1);
    expect(around.follow(500, 10)).toBe(SIZE * SIZE);
  });
});
