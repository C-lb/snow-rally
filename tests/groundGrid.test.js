import { describe, expect, test } from 'vitest';
import { buildGroundGrid } from '../src/game/groundGrid.js';
import { makeRng } from '../src/game/rng.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';

const CELL = 8;
const NAMES = ['terrain', 'road', 'bankL', 'bankR'];

function collect(groups) {
  const triangles = [];
  for (const name of NAMES) {
    for (const chunk of groups[name]) {
      const p = chunk.positions;
      for (let i = 0; i < chunk.indices.length; i += 3) {
        const t = [0, 1, 2].map(k => {
          const v = chunk.indices[i + k] * 3;
          return [p[v], p[v + 1], p[v + 2]];
        });
        t.name = name;
        t.ice = chunk.ice;
        triangles.push(t);
      }
    }
  }
  return triangles;
}

// Heights of every triangle above or below (x, z).
function sampler(triangles) {
  const cells = new Map();
  for (const t of triangles) {
    const xs = t.map(v => v[0]), zs = t.map(v => v[2]);
    for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) {
      for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(t);
      }
    }
  }
  return (x, z) => {
    const hits = [];
    for (let t of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const [a, b, c] = t;
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
      const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
      const w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-7) {
        hits.push(u * a[1] + v * b[1] + w * c[1]);
        hits.ice = t.ice;
      }
    }
    return hits;
  };
}

describe.each(['pinewood', 'long lake', 'night crow'])('%s', code => {
  const stage = createStage(code);
  const terrain = createTerrain(stage);
  const groups = buildGroundGrid(stage, terrain);
  const triangles = collect(groups);

  test('under 500k triangles', () => {
    console.log(`${code}: ${triangles.length} triangles, ${NAMES.map(n => `${n} ${groups[n].length}`).join(', ')} chunks`);
    expect(triangles.length).toBeLessThan(500_000);
  });

  test('every triangle faces up, so nothing folds over', () => {
    let down = 0;
    for (const [a, b, c] of triangles) {
      if ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) <= 0) down++;
    }
    expect(down).toBe(0);
  });

  test('no cracks, and the outer edge is at least 600m from the road', () => {
    const edges = new Map();
    for (const t of triangles) {
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3];
        const ka = `${a[0]},${a[2]},${a[1]}`, kb = `${b[0]},${b[2]},${b[1]}`;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const e = edges.get(key);
        if (e) e.n++;
        else edges.set(key, { n: 1, x: (a[0] + b[0]) / 2, z: (a[2] + b[2]) / 2 });
      }
    }
    let shared = 0, inner = 0;
    for (const e of edges.values()) {
      if (e.n > 2) shared++;
      if (e.n === 1) {
        let d = Infinity;
        for (let i = 0; i < stage.points.length; i += 4) {
          d = Math.min(d, Math.hypot(e.x - stage.points[i].x, e.z - stage.points[i].z));
        }
        if (d < 600) inner++;
      }
    }
    expect([shared, inner]).toEqual([0, 0]);
  });

  test('mesh matches height() where a car can drive', () => {
    const sample = sampler(triangles);
    const rng = makeRng(`mesh:${code}`);
    const worst = { road: 0, near: 0 };
    let holes = 0;
    const check = (s, lat) => {
      const i = Math.max(0, Math.min(terrain.path.length - 2, Math.floor((s - terrain.path[0].s) / 2)));
      const a = terrain.path[i], b = terrain.path[i + 1], t = (s - a.s) / 2;
      const h = a.heading + (b.heading - a.heading) * t;
      const x = a.x + (b.x - a.x) * t + lat * Math.cos(h), z = a.z + (b.z - a.z) * t - lat * Math.sin(h);
      const hits = sample(x, z);
      if (!hits.length) holes++;
      const want = terrain.height(x, z);
      const key = Math.abs(terrain.nearest(x, z).lateral) <= 3.5 ? 'road' : 'near';
      for (const y of hits) worst[key] = Math.max(worst[key], Math.abs(y - want));
    };
    for (let k = 0; k < 6000; k++) check(-55 + rng() * (stage.length + 200), (rng() - 0.5) * 7);
    for (let k = 0; k < 6000; k++) check(-55 + rng() * (stage.length + 200), (rng() - 0.5) * 50);
    // The awkward places: gully, bank ends, lake ends.
    const [b0, b1] = stage.features.bridge, [l0, l1] = stage.features.lake;
    for (const at of [b0, b1, l0, l1]) {
      for (let k = 0; k < 1000; k++) check(at + (rng() - 0.5) * 40, (rng() - 0.5) * 30);
    }
    console.log(`${code}: worst road ${(worst.road * 100).toFixed(1)}cm, within 25m ${(worst.near * 100).toFixed(1)}cm`);
    expect(holes).toBe(0);
    expect(worst.road).toBeLessThan(0.03);
    expect(worst.near).toBeLessThan(0.10);
  });

  test('the shoreline in the mesh follows the one in the terrain', () => {
    const sample = sampler(triangles);
    const rng = makeRng(`shore:${code}`);
    const [l0, l1] = stage.features.lake;
    let checked = 0, wrong = 0;
    for (let k = 0; k < 20000; k++) {
      const p = stage.points[Math.floor((l0 - 20 + rng() * (l1 - l0 + 40)) / 2)];
      const lat = (rng() - 0.5) * 240;
      const x = p.x + lat * Math.cos(p.heading), z = p.z - lat * Math.sin(p.heading);
      // Within 2m of the edge either answer will do.
      const around = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].map(([dx, dz]) => terrain.surface(x + dx, z + dz) === 'ice');
      if (around.some(v => v !== around[0])) continue;
      checked++;
      if (sample(x, z).ice !== around[0]) wrong++;
    }
    expect(checked).toBeGreaterThan(15000);
    expect(wrong / checked).toBeLessThan(0.001);
  });

  test('ice is flat and split off for the lake task', () => {
    const ice = triangles.filter(t => t.ice);
    expect(ice.length).toBeGreaterThan(1000);
    expect(ice.every(t => t.every(v => v[1] === 0))).toBe(true);
    expect(new Set(ice.map(t => t.name))).toEqual(new Set(NAMES));
  });
});
