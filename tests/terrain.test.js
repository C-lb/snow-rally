import { describe, expect, test } from 'vitest';
import { makeRng } from '../src/game/rng.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';

const stages = ['pinewood', 'long lake', 'night crow'].map(code => {
  const stage = createStage(code);
  return { code, stage, terrain: createTerrain(stage) };
});

// World position `lat` metres left of the road at distance s.
function beside(stage, s, lat) {
  const i = Math.min(Math.floor(s / 2), stage.points.length - 2);
  const a = stage.points[i], b = stage.points[i + 1], t = (s - a.s) / 2;
  const h = a.heading + (b.heading - a.heading) * t;
  return [a.x + (b.x - a.x) * t + lat * Math.cos(h), a.z + (b.z - a.z) * t - lat * Math.sin(h)];
}

function brute(stage, x, z) {
  let best = Infinity, s = 0;
  const p = stage.points;
  for (let i = 0; i + 1 < p.length; i++) {
    const ex = p[i + 1].x - p[i].x, ez = p[i + 1].z - p[i].z;
    const t = Math.max(0, Math.min(1, ((x - p[i].x) * ex + (z - p[i].z) * ez) / (ex * ex + ez * ez)));
    const d = Math.hypot(x - p[i].x - t * ex, z - p[i].z - t * ez);
    if (d < best) { best = d; s = p[i].s + t * (p[i + 1].s - p[i].s); }
  }
  return { d: best, s };
}

describe.each(stages)('$code', ({ stage, terrain }) => {
  const [lake0, lake1] = stage.features.lake;
  const [bridge0, bridge1] = stage.features.bridge;
  const midLake = (lake0 + lake1) / 2, midBridge = (bridge0 + bridge1) / 2;

  test('height matches the road at every 50th point', () => {
    for (let i = 0; i < stage.points.length; i += 50) {
      const p = stage.points[i];
      expect(Math.abs(terrain.height(p.x, p.z) - p.y)).toBeLessThan(0.02);
    }
  });

  test('road is level across its width', () => {
    for (let s = 20; s < stage.length - 20; s += 37) {
      const y = terrain.height(...beside(stage, s, 0));
      for (const lat of [-3.4, -1.7, 1.7, 3.4]) {
        expect(Math.abs(terrain.height(...beside(stage, s, lat)) - y)).toBeLessThan(0.02);
      }
    }
  });

  test('lake is flat ice at 0m and 40m', () => {
    const heights = [0, 40, -40].map(lat => {
      const [x, z] = beside(stage, midLake, lat);
      expect(terrain.surface(x, z)).toBe('ice');
      return terrain.height(x, z);
    });
    expect(heights).toEqual([0, 0, 0]);
    for (let s = lake0 + 1; s < lake1; s += 5) expect(terrain.surface(...beside(stage, s, 3))).toBe('ice');
  });

  test('shores rise from the ice', () => {
    expect(terrain.surface(...beside(stage, midLake, 130))).toBe('powder');
    expect(terrain.height(...beside(stage, midLake, 130))).toBeGreaterThan(0.5);
  });

  test('surfaces', () => {
    expect(terrain.surface(...beside(stage, midBridge, 0))).toBe('timber');
    expect(terrain.surface(...beside(stage, 300, 0))).toBe('snow');
    expect(terrain.surface(...beside(stage, 300, 6))).toBe('powder');
    expect(terrain.surface(...beside(stage, 300, -6))).toBe('powder');
  });

  test('lateral is positive to the left, s follows the road', () => {
    for (const lat of [-8, -2, 2, 8]) {
      const n = terrain.nearest(...beside(stage, 501, lat));
      expect(n.lateral).toBeCloseTo(lat, 1);
      expect(n.s).toBeCloseTo(501, 1);
      expect(n.index).toBe(250);
    }
  });

  test('s and lateral are continuous beside the road', () => {
    for (const lat of [-12, -3, 3, 12]) {
      let last = terrain.nearest(...beside(stage, 10, lat));
      for (let s = 10.25; s < stage.length - 10; s += 0.25) {
        const n = terrain.nearest(...beside(stage, s, lat));
        expect(Math.abs(n.s - last.s)).toBeLessThan(0.6);
        expect(Math.abs(n.lateral - last.lateral)).toBeLessThan(0.05);
        last = n;
      }
    }
  });

  test('nearest matches brute force at 200 seeded points', () => {
    const rng = makeRng(`near:${stage.code}`);
    for (let k = 0; k < 200; k++) {
      const p = stage.points[Math.floor(rng() * stage.points.length)];
      const spread = k < 150 ? 60 : 1200;
      const x = p.x + (rng() - 0.5) * spread, z = p.z + (rng() - 0.5) * spread;
      const want = brute(stage, x, z);
      if (want.s <= 0 || want.s >= stage.length) continue; // run-off, tested below
      const got = terrain.nearest(x, z);
      expect(Math.abs(Math.abs(got.lateral) - want.d)).toBeLessThan(0.05);
      // Beyond the inside of a bend two stretches can be all but equally near.
      if (want.d < 15) expect(Math.abs(got.s - want.s)).toBeLessThan(2);
    }
  });

  test('a run-off carries the road past both ends', () => {
    for (const [p, dist, s] of [[stage.points[0], -30, -30], [stage.points.at(-1), 80, stage.length + 80]]) {
      const x = p.x + dist * Math.sin(p.heading), z = p.z + dist * Math.cos(p.heading);
      expect(terrain.nearest(x, z).s).toBeCloseTo(s, 3);
      expect(terrain.height(x, z)).toBeCloseTo(p.y, 3);
      expect(terrain.surface(x, z)).toBe('snow');
    }
  });

  test('banks are 0.6m, gone on the lake and bridge', () => {
    for (const lat of [-4.6, 4.6]) {
      expect(terrain.height(...beside(stage, 300, lat)) - terrain.height(...beside(stage, 300, 0))).toBeGreaterThan(0.45);
      expect(terrain.height(...beside(stage, midLake, lat))).toBe(0);
      expect(terrain.height(...beside(stage, midBridge, lat))).toBeLessThan(terrain.height(...beside(stage, midBridge, 0)));
    }
  });

  test('gully either side of a level deck', () => {
    const deck = terrain.height(...beside(stage, midBridge, 0));
    for (const lat of [-12, -6, 6, 12]) {
      expect(deck - terrain.height(...beside(stage, midBridge, lat))).toBeGreaterThan(3);
    }
  });

  test('finite and continuous everywhere', () => {
    const rng = makeRng(`far:${stage.code}`);
    for (let k = 0; k < 3000; k++) {
      const x = (rng() - 0.5) * 1600, z = rng() * 4000 - 700;
      const h = terrain.height(x, z);
      expect(Number.isFinite(h)).toBe(true);
      expect(Math.abs(terrain.height(x + 0.05, z + 0.05) - h)).toBeLessThan(0.5);
    }
    expect(Number.isFinite(terrain.height(5e4, -5e4))).toBe(true);
  });

  test('normal on the bridge deck ignores the gully beside it', () => {
    for (const s of [bridge0, bridge0 + 0.1, midBridge - 6, midBridge, midBridge + 6, bridge1 - 0.1, bridge1]) {
      for (const lat of [-3.49, -3.4, 3.4, 3.49]) {
        const n = terrain.normal(...beside(stage, s, lat));
        expect(Math.hypot(...n)).toBeCloseTo(1, 6);
        expect(n[1]).toBeGreaterThan(0.9999); // the deck is level
      }
    }
  });

  test('at() gives the road point back for a point on the centre line', () => {
    for (let s = -59; s < stage.length + 149; s += 13.7) {
      const p = terrain.at(s);
      const q = terrain.at(terrain.nearest(p.x, p.z).s);
      expect(Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)).toBeLessThan(0.02);
    }
    for (const point of [stage.points[0], stage.points[777], stage.points.at(-1)]) {
      const { x, y, z, heading } = point;
      expect(terrain.at(point.s)).toEqual({ x, y, z, heading });
    }
  });

  test('at() is continuous and clamps to the run-off', () => {
    let last = terrain.at(-60);
    for (let s = -59.75; s <= stage.length + 150; s += 0.25) {
      const p = terrain.at(s);
      expect(Math.abs(p.heading - last.heading)).toBeLessThan(0.02);
      expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(0.26);
      last = p;
    }
    expect(terrain.at(-1000)).toEqual(terrain.at(-60));
    expect(terrain.at(1e6)).toEqual(terrain.at(stage.length + 150));
  });

  test('normal is unit length and up on the road', () => {
    const n = terrain.normal(...beside(stage, 300, 0));
    expect(Math.hypot(...n)).toBeCloseTo(1, 6);
    expect(n[1]).toBeGreaterThan(0.99);
  });
});

// The best of several goes, as other programs can only make it slower.
test('10,000 height calls take under 50ms', () => {
  const { stage, terrain } = stages[0];
  const rng = makeRng('speed');
  const at = Array.from({ length: 10000 }, () => beside(stage, rng() * 3190, (rng() - 0.5) * 60));
  let sum = 0, best = Infinity;
  for (let go = 0; go < 20 && best >= 50; go++) {
    const start = performance.now();
    for (const [x, z] of at) sum += terrain.height(x, z);
    best = Math.min(best, performance.now() - start);
  }
  console.log(`10,000 height calls: ${best.toFixed(1)}ms`);
  expect(Number.isFinite(sum)).toBe(true);
  expect(best).toBeLessThan(50);
});
