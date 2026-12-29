import { describe, expect, test } from 'vitest';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';
import { chooseBearing, moonDirection, sunDirection, sunlitShare } from '../src/render/sunPath.js';

describe('sunDirection', () => {
  test('is a unit vector 9 degrees up, turning from +Z towards +X', () => {
    for (const bearing of [-60, 0, 45]) {
      const { x, y, z } = sunDirection(bearing);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 10);
      expect(Math.asin(y) * 180 / Math.PI).toBeCloseTo(9, 10);
      expect(Math.atan2(x, z) * 180 / Math.PI).toBeCloseTo(bearing, 10);
    }
  });
});

describe('sunlitShare', () => {
  // A straight road up +Z with a ridge 100m to its +X side.
  const ridge = height => ({
    at: s => ({ x: 0, y: 0, z: s }),
    height: x => x > 90 && x < 110 ? height : 0,
  });

  test('flat ground is all lit', () => {
    expect(sunlitShare(ridge(0), 1000, 50)).toBe(1);
  });

  test('a tall ridge on the sun side shades the road, and a low one does not', () => {
    expect(sunlitShare(ridge(60), 1000, 90)).toBe(0);
    expect(sunlitShare(ridge(5), 1000, 90)).toBe(1);
    expect(sunlitShare(ridge(60), 1000, -90)).toBe(1);
  });

  test('the bearing avoids a ridge', () => {
    expect(chooseBearing(ridge(60), 1000)).toBe(-60);
  });
});

test.each(['pinewood', 'long lake', 'night crow'])('%s keeps most of its road in sunlight', code => {
  const stage = createStage(code), terrain = createTerrain(stage);
  const bearing = chooseBearing(terrain, stage.length);
  expect(Math.abs(bearing)).toBeGreaterThanOrEqual(40);
  expect(Math.abs(bearing)).toBeLessThanOrEqual(60);
  expect(sunlitShare(terrain, stage.length, bearing)).toBeGreaterThan(0.65);
});

describe('moonDirection', () => {
  test('is ahead, higher than the sun, and on the other side of the road', () => {
    for (const bearing of [-60, -40, 40, 60]) {
      const moon = moonDirection(bearing), sun = sunDirection(bearing);
      expect(Math.hypot(moon.x, moon.y, moon.z)).toBeCloseTo(1, 10);
      expect(moon.y).toBeGreaterThan(sun.y);
      expect(moon.z).toBeGreaterThan(0.5);
      expect(Math.sign(moon.x)).toBe(-Math.sign(sun.x));
    }
  });
});
