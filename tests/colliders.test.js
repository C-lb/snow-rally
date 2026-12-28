import { describe, expect, test } from 'vitest';
import { createColliders } from '../src/game/colliders.js';

describe('colliders', () => {
  test('a circle pushes out along the line between centres', () => {
    const c = createColliders();
    c.addCircle(10, 5, 1);
    const [hit, ...rest] = c.query(11.5, 5, 1);
    expect(rest).toEqual([]);
    expect(hit.nx).toBeCloseTo(1);
    expect(hit.nz).toBeCloseTo(0);
    expect(hit.depth).toBeCloseTo(0.5);
    expect(c.query(12.01, 5, 1)).toEqual([]);
  });

  test('sharing a centre still gives a usable direction', () => {
    const c = createColliders();
    c.addCircle(0, 0, 1);
    const [hit] = c.query(0, 0, 0.5);
    expect(Math.hypot(hit.nx, hit.nz)).toBeCloseTo(1);
    expect(hit.depth).toBeCloseTo(1.5);
  });

  test('a turned box has its long side along the angle', () => {
    const c = createColliders();
    // 1m wide, 10m long, pointing along +X.
    c.addBox(0, 0, 0.5, 5, Math.PI / 2);
    expect(c.query(4.5, 1.2, 1)).toHaveLength(1);
    expect(c.query(1.6, 4.5, 1)).toHaveLength(0);
    const [side] = c.query(4, 1.2, 1);
    expect(side.nx).toBeCloseTo(0);
    expect(side.nz).toBeCloseTo(1);
    expect(side.depth).toBeCloseTo(0.3);
  });

  test('box angles follow headings: (sin a, cos a)', () => {
    const c = createColliders();
    c.addBox(0, 0, 0.5, 5, Math.PI / 4);
    expect(c.query(3, 3, 0.5)).toHaveLength(1);
    expect(c.query(3, -3, 0.5)).toHaveLength(0);
  });

  test('a box corner pushes diagonally, and a centre inside leaves by the nearest face', () => {
    const c = createColliders();
    c.addBox(0, 0, 2, 3, 0);
    const [corner] = c.query(2.5, 3.5, 1);
    expect(corner.nx).toBeCloseTo(Math.SQRT1_2);
    expect(corner.nz).toBeCloseTo(Math.SQRT1_2);
    const [inside] = c.query(1.8, 0, 0.5);
    expect(inside.nx).toBeCloseTo(1);
    expect(inside.depth).toBeCloseTo(0.7);
  });

  test('finds things across cells, each once', () => {
    const c = createColliders();
    c.addBox(-300, 40, 1, 60, 0.3);
    for (let i = 0; i < 2000; i++) c.addCircle(i * 3, -i * 2, 0.4);
    expect(c.query(-300 + 50 * Math.sin(0.3), 40 + 50 * Math.cos(0.3), 1)).toHaveLength(1);
    expect(c.query(3000, -2000, 0.5)).toHaveLength(1);
    expect(c.query(3000, 2000, 0.5)).toHaveLength(0);
  });
});
