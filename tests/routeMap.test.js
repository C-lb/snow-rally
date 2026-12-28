import { expect, test } from 'vitest';
import { createRouteMap } from '../src/game/routeMap.js';
import { createStage } from '../src/game/stage.js';

test('fits any stage in the box, its start on the left', () => {
  for (const code of ['pinewood', 'long lake', 'night crow', '🏔️', 'x']) {
    const { points } = createStage(code);
    const map = createRouteMap(points, { width: 240, height: 70, margin: 4 });
    const drawn = points.map(p => map.at(p.x, p.z));
    for (const [x, y] of drawn) {
      expect(x).toBeGreaterThanOrEqual(3.99);
      expect(x).toBeLessThanOrEqual(236.01);
      expect(y).toBeGreaterThanOrEqual(3.99);
      expect(y).toBeLessThanOrEqual(66.01);
    }
    expect(drawn[0][0]).toBeLessThan(drawn.at(-1)[0]);
    const [left, top, wide, high] = map.box.split(' ').map(Number);
    expect(Math.min(...drawn.map(p => p[1])) - top).toBeCloseTo(4, 0);
    expect(top + high - Math.max(...drawn.map(p => p[1]))).toBeCloseTo(4, 0);
    expect(drawn[0][0] - left).toBeCloseTo(4, 0);
    expect(left + wide).toBeLessThanOrEqual(240);
    expect(map.path).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+$/);
  }
});

test('a left bend on the road is a left bend on the map', () => {
  // +X is to the left of a car heading along +Z, so it is up when going right.
  const map = createRouteMap([{ x: 0, z: 0, s: 0 }, { x: 0, z: 100, s: 100 }, { x: 50, z: 200, s: 212 }],
    { width: 100, height: 50, margin: 0 });
  expect(map.at(50, 200)[1]).toBeLessThan(map.at(0, 0)[1]);
});

test('draws a part of the road alone', () => {
  const { points } = createStage('pinewood');
  const map = createRouteMap(points, { width: 240, height: 70 });
  expect(map.part([1440, 1856]).length).toBeLessThan(map.path.length / 4);
});
