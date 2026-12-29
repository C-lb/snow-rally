import { Matrix4, Vector3 } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { BODY, createCar } from '../src/game/car.js';
import { createColliders } from '../src/game/colliders.js';
import {
  addSceneryColliders, addStructureColliders, bridgeRoom, placeScenery, planStructures, SINK, solidsOf,
} from '../src/game/scenery.js';
import { createStage, PRESETS } from '../src/game/stage.js';
import { createTerrain, ROAD_HALF } from '../src/game/terrain.js';
import { createPlants } from '../src/render/plants.js';
import { buildScatter } from '../src/render/scatter.js';
import { createDriver } from './driver.js';
import { fakeMaterials } from './fakeMaterials.js';

const DT = 1 / 120;
const SOLID = ['pine', 'dead', 'rock', 'post'];

const stages = PRESETS.map(({ code }) => {
  const stage = createStage(code), terrain = createTerrain(stage);
  const placements = placeScenery(stage, terrain), plan = planStructures(stage, terrain);
  const colliders = createColliders();
  addSceneryColliders(placements, colliders);
  addStructureColliders(plan, colliders);
  return { code, stage, terrain, placements, plan, colliders };
});
const lateral = (terrain, p) => Math.abs(terrain.nearest(p.x, p.z).lateral);

// What a car would meet of each thing as it is drawn, 0.1 to 0.7m above the snow:
// calls visit(placement, points, top) with those vertices, and its height above the snow.
function drawn(kind, list, visit) {
  const group = buildScatter({ pine: [], dead: [], rock: [], grass: [], pole: [], post: [], [kind]: list }, fakeMaterials()).group;
  const by = new Map(list.map(p => [`${Math.fround(p.x)},${Math.fround(p.z)}`, p]));
  const matrix = new Matrix4(), v = new Vector3();
  let seen = 0;
  group.traverse(mesh => {
    if (mesh.name !== kind) return;
    const at = mesh.geometry.getAttribute('position'), root = mesh.root.array;
    for (let i = 0; i < root.length / 4; i++) {
      const p = by.get(`${root[i * 4]},${root[i * 4 + 2]}`), snow = p.y + SINK[kind] * p.scale;
      matrix.fromArray(mesh.instanceMatrix.array, i * 16);
      const points = [];
      let top = -Infinity;
      for (let k = 0; k < at.count; k++) {
        v.fromBufferAttribute(at, k).applyMatrix4(matrix);
        top = Math.max(top, v.y - snow);
        if (v.y > snow + 0.1 && v.y < snow + 0.7) points.push([v.x, v.z]);
      }
      visit(p, points, top);
      seen++;
    }
  });
  expect(seen).toBe(list.length);
}

// How far the circles stick out past the points, and fall short of them, at worst.
function misfit(circles, points) {
  let over = 0, under = 0;
  for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, x = Math.sin(a), z = Math.cos(a);
    const by = Math.max(...circles.map(c => c.x * x + c.z * z + c.r)) - Math.max(...points.map(p => p[0] * x + p[1] * z));
    over = Math.max(over, by);
    under = Math.max(under, -by);
  }
  return { over, under };
}

// Distance from a point to the segment a-b, in plan.
function offSegment(p, a, b) {
  const ex = b.x - a.x, ez = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.z - a.z) * ez) / (ex * ex + ez * ez)));
  return Math.hypot(p.x - a.x - t * ex, p.z - a.z - t * ez);
}

describe.each(stages)('scenery on $code', ({ code, stage, terrain, placements, plan, colliders }) => {
  test('the same code gives the same scenery', () => {
    const again = createStage(code), ground = createTerrain(again);
    expect(placeScenery(again, ground)).toEqual(placements);
    expect(planStructures(again, ground)).toEqual(plan);
  });

  test('has every kind and variant, all numbers finite', () => {
    expect(Object.keys(placements).sort()).toEqual(['dead', 'grass', 'pine', 'pole', 'post', 'rock']);
    expect(placements.pine.length).toBeGreaterThanOrEqual(6000);
    for (const kind of ['pine', 'rock']) {
      expect([...new Set(placements[kind].map(p => p.variant))].sort()).toEqual([0, 1, 2]);
    }
    for (const list of Object.values(placements)) {
      expect(list.length).toBeGreaterThan(20);
      for (const p of list) for (const key of ['x', 'y', 'z', 'rot', 'scale', 'variant']) expect(Number.isFinite(p[key])).toBe(true);
    }
  });

  test('nothing solid within 5m of the centre line, nothing at all on the road', () => {
    for (const kind of SOLID) {
      for (const p of placements[kind]) for (const c of solidsOf(kind, p)) expect(lateral(terrain, c) - c.r, kind).toBeGreaterThan(5);
    }
    for (const list of Object.values(placements)) for (const p of list) expect(lateral(terrain, p)).toBeGreaterThan(5);
  });

  test('nothing on the lake', () => {
    for (const [kind, list] of Object.entries(placements)) {
      for (const p of list) expect(terrain.iceEdge(p.x, p.z), kind).toBeGreaterThan(0);
    }
  });

  test('nothing on or beside the bridge approach', () => {
    const [b0, b1] = stage.features.bridge;
    for (const kind of SOLID) for (const p of placements[kind]) {
      const at = terrain.nearest(p.x, p.z);
      if (at.s > b0 - 40 && at.s < b1 + 40) expect(Math.abs(at.lateral)).toBeGreaterThan(11);
    }
  });

  test('every pine and rock within 20m of the road has a collider', () => {
    for (const kind of ['pine', 'rock']) for (const p of placements[kind]) {
      if (lateral(terrain, p) <= 20) expect(colliders.query(p.x, p.z, 0.01).length).toBeGreaterThan(0);
    }
  });

  test('rocks stop a car where they are drawn, and none is too low to see', () => {
    drawn('rock', placements.rock, (p, points, top) => {
      const circles = solidsOf('rock', p);
      if (lateral(terrain, p) <= 20) expect(top).toBeGreaterThan(0.23);
      if (!circles.length) return expect(top).toBeLessThan(0.27);
      const { over, under } = misfit(circles, points);
      expect(over).toBeLessThan(0.25 * p.scale);
      expect(under).toBeLessThan(0.25 * p.scale);
    });
  });

  test('trunks and posts stop a car where they are drawn', () => {
    // Trunks have no vertices at bumper height, so this goes by the ring just below.
    const plants = createPlants();
    for (const kind of ['pine', 'dead', 'post']) plants[kind].forEach(({ near }, variant) => {
      const at = near.getAttribute('position'), look = near.getAttribute('look');
      let wide = 0;
      for (let i = 0; i < at.count; i++) {
        const y = at.getY(i);
        if (y < 0 || y > 0.3 || (kind === 'pine' && look.getZ(i) < 1)) continue;
        wide = Math.max(wide, Math.hypot(at.getX(i), at.getZ(i)));
      }
      const [{ r }] = solidsOf(kind, { x: 0, z: 0, scale: 1, variant });
      if (wide) expect(Math.abs(r - wide), `${kind} ${variant}`).toBeLessThan(0.05);
    });
  });

  test('scenery stays out of cabins and off walls', () => {
    const only = createColliders();
    addStructureColliders(plan, only);
    for (const kind of SOLID) for (const p of placements[kind]) expect(only.query(p.x, p.z, 0.3)).toEqual([]);
  });

  test('the road 60m ahead can be seen past the trees on most of the stage', () => {
    let clear = 0, all = 0;
    const tall = [...placements.pine, ...placements.dead].filter(p => lateral(terrain, p) < 40);
    for (let s = 0; s < stage.length - 60; s += 10) {
      const a = terrain.at(s), b = terrain.at(s + 60);
      all++;
      if (!tall.some(p => Math.abs(p.z - a.z) < 70 && offSegment(p, a, b) < 1)) clear++;
    }
    expect(clear / all).toBeGreaterThan(0.95);
  });

  test('forest both sides, with clearings and dense stands', () => {
    const counts = [];
    for (let s = 0; s < stage.length; s += 25) for (const side of [1, -1]) {
      const p = terrain.at(s), x = p.x + side * 28 * Math.cos(p.heading), z = p.z - side * 28 * Math.sin(p.heading);
      if (terrain.iceEdge(x, z) > 25) counts.push(placements.pine.filter(t => Math.hypot(t.x - x, t.z - z) < 14).length);
    }
    const share = test => counts.filter(test).length / counts.length;
    expect(share(n => n <= 2)).toBeGreaterThan(0.08);
    expect(share(n => n >= 8)).toBeGreaterThan(0.25);
  });

  test('structures leave the full road clear', () => {
    const only = createColliders();
    addStructureColliders(plan, only);
    for (let s = -20; s <= stage.length + 60; s += 0.5) {
      const p = terrain.at(s);
      for (const side of [-ROAD_HALF, 0, ROAD_HALF]) {
        expect(only.query(p.x + side * Math.cos(p.heading), p.z - side * Math.sin(p.heading), 0.02)).toEqual([]);
      }
    }
  });

  test('bridge walls keep a car on the deck', () => {
    const [b0, b1] = stage.features.bridge;
    for (const speed of [10, 25, 38]) for (const angle of [-1.2, -0.5, -0.2, 0.2, 0.5, 1.2]) for (const from of [b0 - 6, b0 + 4, b0 + 18]) {
      const car = createCar(terrain, colliders);
      car.reset(from);
      car.place(car.state.x, car.state.z, car.state.heading + angle);
      car.state.vx = speed * Math.sin(car.state.heading);
      car.state.vz = speed * Math.cos(car.state.heading);
      for (let t = 0; t < 3; t += DT) {
        car.step({ throttle: 1, brake: 0, steer: -Math.sign(angle), handbrake: 0 }, DT);
        const at = terrain.nearest(car.state.x, car.state.z);
        if (at.s < b0 || at.s > b1) continue;
        expect(Math.abs(at.lateral)).toBeLessThan(ROAD_HALF);
        expect(car.state.y).toBeGreaterThan(terrain.at(at.s).y - 0.4);
      }
    }
  });

  test('the camera has room inside the bridge and is left alone elsewhere', () => {
    const room = bridgeRoom(plan);
    const at = (s, side) => {
      const p = terrain.at(s);
      return { x: p.x + side * Math.cos(p.heading), z: p.z - side * Math.sin(p.heading) };
    };
    const [b0, b1] = stage.features.bridge;
    const wide = at((b0 + b1) / 2, 6);
    const kept = room(wide.x, wide.z);
    expect(lateral(terrain, kept)).toBeLessThan(ROAD_HALF);
    expect(kept.ceiling).toBeGreaterThan(terrain.at(b0).y + 2.5);
    const inside = at((b0 + b1) / 2, 1);
    expect(room(inside.x, inside.z)).toMatchObject(inside);
    const far = at(b0 - 60, 6);
    expect(room(far.x, far.z)).toEqual({ ...far, ceiling: Infinity });
    // No jump in position on the way in.
    let last = null;
    for (let s = b0 - 30; s < b0 + 10; s += 0.25) {
      const p = at(s, 5), q = room(p.x, p.z);
      if (last) expect(Math.hypot(q.x - last.x, q.z - last.z)).toBeLessThan(0.6);
      last = q;
    }
  });

  test('the scripted driver still finishes cleanly', () => {
    const car = createCar(terrain, colliders);
    const drive = createDriver(terrain);
    let time = 0, touches = 0;
    while (terrain.nearest(car.state.x, car.state.z).s < stage.length && time < 400) {
      car.step(drive(car.state), DT);
      time += DT;
      if (BODY.some(({ along, radius }) => colliders.query(
        car.state.x + along * Math.sin(car.state.heading), car.state.z + along * Math.cos(car.state.heading), radius + 0.01).length)) touches++;
    }
    console.log(`${code}: ${time.toFixed(1)}s, ${touches} steps touching something, ${placements.pine.length} pines`);
    expect(time).toBeLessThan(180);
    expect(touches).toBe(0);
  }, 30000);
});

describe('a car between overlapping colliders', () => {
  const flat = {
    at: () => ({ x: 0, y: 0, z: 0, heading: 0 }), height: () => 0, surface: () => 'snow', nearest: () => ({ s: 0, lateral: 0, index: 0 }),
  };
  const setups = {
    'two overlapping trees': c => { c.addCircle(-0.4, 12, 0.5); c.addCircle(0.4, 12.2, 0.5); },
    'a gap too narrow': c => { c.addCircle(-1.0, 12, 0.5); c.addCircle(1.0, 12, 0.5); },
    'a corner of two walls': c => { c.addBox(-1, 12, 0.3, 4, 0.6); c.addBox(1, 12, 0.3, 4, -0.6); },
    'a tree in a wall': c => { c.addBox(0, 12, 6, 0.3, 0); c.addCircle(0.3, 11.8, 0.4); },
  };
  test.each(Object.entries(setups))('%s: not thrown, not stuck', (_, setup) => {
    for (const speed of [4, 15, 35]) for (const offset of [-0.6, 0, 0.35]) {
      const colliders = createColliders();
      setup(colliders);
      const car = createCar(flat, colliders);
      car.place(offset, 0, 0);
      car.state.vz = speed;
      let last = { ...car.state, speed };
      const drive = (seconds, input) => {
        for (let t = 0; t < seconds; t += DT) {
          car.step({ throttle: 0, brake: 0, steer: 0, handbrake: 0, ...input }, DT);
          const moved = Math.hypot(car.state.x - last.x, car.state.z - last.z);
          expect(moved).toBeLessThan(1.2); // no teleporting out of an overlap
          expect(car.state.speed).toBeLessThan(last.speed + 0.3); // nor being flung
          expect(Number.isFinite(car.state.x + car.state.z + car.state.heading)).toBe(true);
          last = { ...car.state };
        }
      };
      drive(4, { throttle: 1 });
      // Backing away may bring it past where it began, so what counts is the furthest it got.
      const { x, z } = car.state;
      let furthest = 0;
      for (let i = 0; i < 30; i++) {
        drive(0.1, { brake: 1 });
        furthest = Math.max(furthest, Math.hypot(car.state.x - x, car.state.z - z));
      }
      expect(furthest).toBeGreaterThan(2);
    }
  });
});
