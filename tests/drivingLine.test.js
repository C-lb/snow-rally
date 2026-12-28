import { describe, expect, test } from 'vitest';
import { drivingLine, LINE_MAX } from '../src/game/drivingLine.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain, ROAD_HALF } from '../src/game/terrain.js';
import { TRACK_HALF } from '../src/game/car.js';

const straight = Array.from({ length: 100 }, (_, i) => ({ s: i * 2, heading: 0.3 }));

describe('drivingLine', () => {
  test('stays on the centre line of a straight', () => {
    expect(drivingLine(straight).every(x => x === 0)).toBe(true);
  });

  test('cuts inside a bend and runs wide before and after it', () => {
    // 40m of left-hand bend in the middle of a long straight.
    const path = Array.from({ length: 200 }, (_, i) =>
      ({ s: i * 2, heading: Math.max(0, Math.min(1, (i * 2 - 180) / 40)) }));
    const line = drivingLine(path);
    expect(line[100]).toBeGreaterThan(0.7);
    expect(line[75]).toBeLessThan(-0.3);
    expect(line[125]).toBeLessThan(-0.3);
  });

  test('keeps both wheels on the road and never steps sideways', () => {
    for (const code of ['', 'frost', 'taiga']) {
      const { path } = createTerrain(createStage(code));
      const line = drivingLine(path);
      expect(line).toHaveLength(path.length);
      expect(LINE_MAX + TRACK_HALF + 0.4).toBeLessThan(ROAD_HALF);
      line.forEach((x, i) => {
        expect(Math.abs(x)).toBeLessThanOrEqual(LINE_MAX);
        if (i) expect(Math.abs(x - line[i - 1])).toBeLessThan(0.36); // over 2m of road
      });
    }
  });
});
