import { expect, test } from 'vitest';
import { DirectionalLight, Vector3 } from 'three/webgpu';
import { BOX, snapToTexels } from '../src/render/shadowBox.js';
import { sunDirection } from '../src/render/sunPath.js';

const wide = 2 * BOX.half / BOX.size, tall = (BOX.above + BOX.below) / BOX.size;
const points = Array.from({ length: 60 }, (_, i) => ({ x: 12.3 + i * 1.71, y: Math.sin(i) * 4, z: 900 + i * 33.37 }));

// Where the world's origin falls on the map, in texels, once three has aimed the
// light at a snapped point.
function originOnMap(bearing, point) {
  const direction = sunDirection(bearing), sun = new DirectionalLight(), at = snapToTexels(point, direction);
  sun.target.position.set(at.x, at.y, at.z);
  sun.position.set(direction.x, direction.y, direction.z).multiplyScalar(BOX.sunward).add(sun.target.position);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  const origin = new Vector3().applyMatrix4(sun.shadow.camera.matrixWorldInverse);
  return [origin.x / wide, origin.y / tall];
}

test.each([-60, -40, 50])('the world keeps its place on the texel grid, sun at %i', bearing => {
  for (const point of points) {
    for (const texel of originOnMap(bearing, point)) expect(Math.abs(texel - Math.round(texel))).toBeLessThan(1e-3);
  }
});

test('the box stays on its target, to within half a texel or half a metre of depth', () => {
  const direction = sunDirection(-50);
  for (const point of points) {
    const at = snapToTexels(point, direction);
    const off = Math.hypot(at.x - point.x, at.y - point.y, at.z - point.z);
    expect(off).toBeLessThan(0.51);
  }
});
