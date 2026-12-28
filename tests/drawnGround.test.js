import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { createDrawnGround } from '../src/render/drawnGround.js';

// A 20m square, 10m to a side of each triangle, with its middle raised to 5m.
function bump() {
  const at = [], normal = [], index = [];
  for (let z = 0; z <= 2; z++) for (let x = 0; x <= 2; x++) {
    at.push(x * 10, x === 1 && z === 1 ? 5 : 0, z * 10);
    normal.push(0, 1, 0);
  }
  for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) {
    const a = z * 3 + x;
    index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  geometry.setIndex(index);
  return new Group().add(new Mesh(geometry));
}
const terrain = { height: () => -7, normal: () => [0, 0, 1] };

describe('createDrawnGround', () => {
  const groundAt = createDrawnGround(bump(), terrain);
  it('follows the triangles, not the terrain', () => {
    expect(groundAt(10, 10, {}).y).toBeCloseTo(5);
    expect(groundAt(15, 10, {}).y).toBeCloseTo(2.5);
    expect(groundAt(10, 2, {}).y).toBeCloseTo(1);
    expect(groundAt(10, 2, {}).ny).toBeCloseTo(1);
  });
  it('covers all of the mesh', () => {
    for (let x = 0; x <= 20; x += 1.25) for (let z = 0; z <= 20; z += 1.25) expect(groundAt(x, z, {}).y).toBeGreaterThanOrEqual(-1e-4);
  });
  it('falls back on the terrain where nothing is drawn', () => {
    expect(groundAt(-50, 3, {})).toEqual({ y: -7, nx: 0, ny: 0, nz: 1 });
  });
});
