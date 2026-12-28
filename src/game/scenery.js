// Where everything beside the road stands. Placement only: no meshes here.
//
// placeScenery() gives the instanced things, {kind: [{x, y, z, rot, scale, variant, chance}]},
// and planStructures() the built ones. Both follow from the stage's code alone. Each
// spot on the ground draws its own random numbers, so what stands there does not
// depend on what was turned down before it.

import { fbm, noise2 } from './noise.js';
import { makeRng } from './rng.js';
import { rockShape } from './rockShape.js';
import { BANK_END, ROAD_HALF, smooth } from './terrain.js';

const SIGHT = 60; // metres of road a driver should see ahead
const FOREST_BEFORE = 160, FOREST_AFTER = 560; // metres of forest past the ends of the road
const HALF_PI = Math.PI / 2;

// Bands of forest: a jittered grid of the given pitch out to `to` metres from the
// road. Trees on far hills stand apart and larger, which looks the same from below.
const FOREST = [
  { from: 8, to: 70, pitch: 4.9, fill: 0.86, size: [0.62, 1.2] },
  { from: 70, to: 170, pitch: 8.2, fill: 0.84, size: [0.8, 1.35] },
  { from: 170, to: 430, pitch: 14, fill: 0.92, size: [1.05, 1.6] },
];

// How deep things stand in the snow, and how far they may lean in radians, at scale 1.
export const SINK = { pine: 0.12, dead: 0.15, rock: 0.22, grass: 0.04, pole: 0, post: 0 };
const LEAN = { pine: 0.055, dead: 0.13, rock: 0.22, grass: 0, pole: 0.09, post: 0.09 };

// Which way something leans, as a turn of `angle` about the level axis (x, z).
export const leanOf = (kind, { chance }) => ({
  x: Math.sin(chance * 97), z: Math.cos(chance * 97), angle: LEAN[kind] * (chance * 7.7 % 1),
});

// The space a rock is given, by variant. Its own outline is a little smaller.
const ROCK_ROOM = [0.95, 1.2, 0.8];
const TRUNK = { pine: [0.21, 0.25, 0.14], dead: [0.2], post: [0.08] }; // radius just above the snow
const BUMPER = { from: 0.1, to: 0.7 }; // metres above the snow
const LOW = 0.25; // a rock that rises less than this doesn't stop a car

// Built things, in metres. Widths are from the centre line.
export const BRIDGE = { wall: 3.65, thick: 0.3, eaves: 4.5, wing: { reach: 14, end: 8.4 } };
export const GANTRY = { leg: 4.95, radius: 0.32, clear: 5.2 };
export const WALL = { half: 0.27, height: 0.95 };
// Half width, half depth (front to back), wall height. The front faces +Z.
export const CABINS = [
  { hw: 3.6, hd: 2.9, wall: 2.6 }, { hw: 2.7, hd: 3.6, wall: 2.5 }, { hw: 4.6, hd: 3.4, wall: 3.1 },
];

// Four random numbers for a spot on a grid, whatever order spots are visited in.
function spot(ix, iz, seed, out) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x2c1b3c6d);
  for (let k = 0; k < out.length; k++) {
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) + 0x6d2b79f5 | 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    out[k] = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  return out;
}

const beside = (terrain, s, lateral) => {
  const p = terrain.at(s);
  return { x: p.x + lateral * Math.cos(p.heading), z: p.z - lateral * Math.sin(p.heading), heading: p.heading, y: p.y };
};

// ---- What stops a car ----

// Points spread evenly over each kind of rock.
const rocks = [0, 1, 2].map(variant => {
  const shape = rockShape(variant), count = 700;
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return shape(r * Math.sin(a), y, r * Math.cos(a));
  });
});

// Those points as the rock lies, from where it stands: `u` and `v` along its own
// sides, and the height above the snow.
function lying(p) {
  const { x, z, angle } = leanOf('rock', p), sin = Math.sin(angle), cos = Math.cos(angle);
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  // The leaning axis in the rock's own frame.
  const ax = x * c - z * s, az = x * s + z * c;
  return rocks[p.variant].map(([px, py, pz]) => {
    const along = (px * ax + pz * az) * (1 - cos);
    return {
      u: p.scale * (px * cos - az * py * sin + ax * along),
      v: p.scale * (pz * cos + ax * py * sin + az * along),
      height: p.scale * (py * cos + (az * px - ax * pz) * sin - SINK.rock),
    };
  });
}

const rockTop = p => lying(p).reduce((top, { height }) => Math.max(top, height), -Infinity);

// The circles, {x, z, r}, that stand for something in the way of a car. A rock gets
// two, side by side along whichever axis fits what shows at bumper height the best.
const WAYS = Array.from({ length: 24 }, (_, i) => [Math.sin(i * Math.PI / 12), Math.cos(i * Math.PI / 12)]);
export function solidsOf(kind, p) {
  if (TRUNK[kind]) return [{ x: p.x, z: p.z, r: TRUNK[kind][p.variant] * p.scale }];
  if (kind !== 'rock' || rockTop(p) < LOW) return [];
  const shown = lying(p).filter(({ height }) => height > BUMPER.from && height < BUMPER.to);
  // How far out it goes each way, and how far the circles would.
  const outline = WAYS.map(([x, z]) => shown.reduce((most, { u, v }) => Math.max(most, u * x + v * z), -Infinity));
  let best = null;
  for (let i = 0; i < 12; i++) {
    const [ax, az] = WAYS[i], along = [outline[i], outline[i + 12]], across = [outline[i + 6], outline[(i + 18) % 24]];
    const mid = (along[0] - along[1]) / 2, off = (across[0] - across[1]) / 2;
    const u = ax * mid + WAYS[i + 6][0] * off, v = az * mid + WAYS[i + 6][1] * off;
    const wide = (across[0] + across[1]) / 2, apart = Math.max(0, (along[0] + along[1]) / 2 - wide);
    const over = WAYS.map(([x, z], k) => u * x + v * z + apart * Math.abs(ax * x + az * z) + wide - outline[k]);
    const most = Math.max(...over), least = Math.min(...over);
    // Shrunk to stick out as far at one place as it falls short at another.
    if (!best || most - least < best.miss) best = { miss: most - least, u, v, ax, az, apart, r: wide - (most + least) / 2 };
  }
  const { u, v, ax, az, apart, r } = best, c = Math.cos(p.rot), s = Math.sin(p.rot);
  return [1, -1].map(side => {
    const a = u + side * apart * ax, b = v + side * apart * az;
    return { x: p.x + a * c + b * s, z: p.z - a * s + b * c, r };
  });
}

// Trees, rocks and fence posts stop a car. Grass doesn't, and snow poles bend.
export function addSceneryColliders(placements, colliders) {
  for (const [kind, list] of Object.entries(placements)) for (const p of list) {
    for (const { x, z, r } of solidsOf(kind, p)) colliders.addCircle(x, z, r);
  }
}

// ---- Structures ----

// {bridge, gantries, walls, cabins}. Angles are headings.
export function planStructures(stage, terrain) {
  const rng = makeRng(`structures:${stage.code}`);
  const between = (a, b) => a + (b - a) * rng();
  const [b0, b1] = stage.features.bridge, [h0, h1] = stage.features.hamlet;
  const [lake0, lake1] = stage.features.lake;

  const middle = terrain.at((b0 + b1) / 2);
  const bridge = { s0: b0, s1: b1, x: middle.x, y: middle.y, z: middle.z, heading: middle.heading, half: (b1 - b0) / 2 };

  const gantries = [['start', 0], ['finish', stage.length]].map(([name, s]) => {
    const p = terrain.at(s);
    return { name, s, x: p.x, y: p.y, z: p.z, heading: p.heading };
  });

  // Stone walls follow the road in short straight pieces.
  const walls = [];
  const wall = (from, to, side, lateral) => {
    const pieces = [];
    const n = Math.max(1, Math.round((to - from) / 2.5));
    for (let i = 0; i < n; i++) {
      const a = beside(terrain, from + (to - from) * i / n, side * lateral);
      const b = beside(terrain, from + (to - from) * (i + 1) / n, side * lateral);
      const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
      pieces.push({
        x, z, heading: Math.atan2(b.x - a.x, b.z - a.z), half: Math.hypot(b.x - a.x, b.z - a.z) / 2,
        y0: terrain.height(a.x, a.z), y1: terrain.height(b.x, b.z),
      });
    }
    walls.push({ s0: from, s1: to, side, lateral, pieces });
  };
  // Through the hamlet, with gaps to walk through, and in two places in the open.
  for (const side of [1, -1]) {
    for (let s = h0 - 46 + between(0, 10); s < h1 + 30;) {
      const length = between(16, 34);
      wall(s, Math.min(s + length, h1 + 40), side, 8.1);
      s += length + between(5, 9);
    }
  }
  const bends = (from, to) => {
    let most = 0;
    for (let s = from; s <= to; s += 4) most = Math.max(most, Math.abs(terrain.at(s + 2).heading - terrain.at(s - 2).heading) / 4);
    return most;
  };
  for (const [from, to] of [[60, lake0 - 160], [lake1 + 60, b0 - 130]]) {
    for (let tries = 0; tries < 30; tries++) {
      const s = between(from, to), length = between(45, 80);
      if (bends(s - 20, s + length + 20) > 1 / 70) continue;
      wall(s, s + length, rng() < 0.5 ? 1 : -1, 8.6);
      break;
    }
  }

  // Cabins face the road from both sides, a second row behind the first.
  const cabins = [];
  const stands = (side, s, lateral, turn, variant) => {
    const { hw, hd } = CABINS[variant];
    const at = beside(terrain, s, side * lateral);
    const heading = at.heading - side * HALF_PI + turn; // the front looks back at the road
    const reach = Math.hypot(hw, hd);
    if (Math.abs(terrain.nearest(at.x, at.z).lateral) - reach < 9.6) return false;
    if (cabins.some(c => Math.hypot(c.x - at.x, c.z - at.z) < reach + Math.hypot(CABINS[c.variant].hw, CABINS[c.variant].hd) + 1.5)) return false;
    let low = Infinity, high = -Infinity;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (const w of [-hw, 0, hw]) for (const d of [-hd, 0, hd]) {
      const y = terrain.height(at.x + w * cos + d * sin, at.z - w * sin + d * cos);
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    if (high - low > 2.6) return false;
    cabins.push({ x: at.x, y: Math.max((low + high) / 2, high - 0.7), z: at.z, low, heading, variant, side });
    return true;
  };
  for (const [row, near, far, pitch] of [[0, 14.5, 19, 19], [1, 30, 40, 26]]) for (const side of [1, -1]) {
    for (let s = h0 - 8 + between(0, 12) + row * 9; s < h1 + 12; s += pitch) {
      for (let tries = 0; tries < 8; tries++) {
        if (stands(side, s + between(-3, 3), between(near, far), between(-0.35, 0.35), Math.floor(rng() * 3))) break;
      }
    }
  }
  return { bridge, gantries, walls, cabins };
}

// Adds the structures' colliders. Bridge walls run the length of the deck and open
// out in wings at both ends, which steer a car in rather than stopping it dead.
export function addStructureColliders(plan, colliders) {
  const { bridge, gantries, walls, cabins } = plan;
  const across = [Math.cos(bridge.heading), -Math.sin(bridge.heading)];
  const along = [Math.sin(bridge.heading), Math.cos(bridge.heading)];
  const at = (lateral, u) => ({
    x: bridge.x + across[0] * lateral + along[0] * u, z: bridge.z + across[1] * lateral + along[1] * u,
  });
  const thick = 0.45; // more than the wall you see, so nothing gets through at speed
  for (const side of [1, -1]) {
    const wall = at(side * (BRIDGE.wall + thick), 0);
    colliders.addBox(wall.x, wall.z, thick, bridge.half + 0.3, bridge.heading);
    for (const end of [1, -1]) {
      const { half, centre, heading } = wingOf(side, end, bridge);
      const p = at(centre.lateral, centre.u);
      colliders.addBox(p.x, p.z, 0.16, half, bridge.heading + heading);
    }
  }
  for (const g of gantries) for (const side of [1, -1]) {
    colliders.addCircle(
      g.x + side * GANTRY.leg * Math.cos(g.heading), g.z - side * GANTRY.leg * Math.sin(g.heading), GANTRY.radius);
  }
  for (const wall of walls) for (const p of wall.pieces) colliders.addBox(p.x, p.z, WALL.half, p.half + 0.05, p.heading);
  for (const c of cabins) {
    const { hw, hd } = CABINS[c.variant];
    colliders.addBox(c.x, c.z, hw + 0.1, hd + 0.1, c.heading);
  }
}

// A wing wall in the bridge's own frame: its middle, half length and turn.
export function wingOf(side, end, bridge) {
  const { wall, wing } = BRIDGE;
  const from = { lateral: side * (wall + 0.15), u: end * bridge.half };
  const to = { lateral: side * wing.end, u: end * (bridge.half + wing.reach) };
  return {
    from, to,
    centre: { lateral: (from.lateral + to.lateral) / 2, u: (from.u + to.u) / 2 },
    half: Math.hypot(to.lateral - from.lateral, to.u - from.u) / 2,
    heading: Math.atan2(to.lateral - from.lateral, to.u - from.u),
  };
}

// Keeps a camera between the bridge's walls. Takes a position and gives {x, z,
// ceiling}: moved in if it is inside or close to either end, and as it was elsewhere.
export function bridgeRoom({ bridge }) {
  const REACH = 24, INSIDE = 2.95;
  const sin = Math.sin(bridge.heading), cos = Math.cos(bridge.heading);
  return (x, z) => {
    const dx = x - bridge.x, dz = z - bridge.z;
    const u = dx * sin + dz * cos, v = dx * cos - dz * sin;
    const out = Math.abs(u) - bridge.half;
    if (out > REACH || Math.abs(v) > 40) return { x, z, ceiling: Infinity };
    const most = INSIDE + 0.42 * Math.max(0, out);
    const ceiling = out < 1 ? bridge.y + 3.9 : Infinity;
    if (Math.abs(v) <= most) return { x, z, ceiling };
    const move = Math.sign(v) * most - v;
    return { x: x + move * cos, z: z - move * sin, ceiling };
  };
}

// ---- Scenery ----

// Ground that has to stay clear for the driver to see the road ahead through bends,
// as a set of 2m cells round the lines from each point to one SIGHT further on.
function sightLines(stage, terrain) {
  const CELL = 2, clear = new Set();
  const key = (ix, iz) => (ix + 32768) * 65536 + iz + 32768;
  for (let s = -20; s < stage.length + 40; s += 4) for (const ahead of [SIGHT * 0.6, SIGHT]) {
    const a = terrain.at(s), b = terrain.at(s + ahead);
    for (let t = 0; t <= 1; t += 1.5 / ahead) {
      const ix = Math.floor((a.x + (b.x - a.x) * t) / CELL), iz = Math.floor((a.z + (b.z - a.z) * t) / CELL);
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) clear.add(key(ix + i, iz + k));
    }
  }
  return (x, z) => clear.has(key(Math.floor(x / CELL), Math.floor(z / CELL)));
}

// Stretches of road, one side each, left open for the view: where the land falls away.
function chooseVistas(stage, terrain, rng) {
  const { lake, bridge, hamlet } = stage.features;
  const found = [];
  for (let tries = 0; tries < 60 && found.length < 4; tries++) {
    const s0 = 150 + rng() * (stage.length - 400), s1 = s0 + 80 + rng() * 60;
    if ([lake, bridge, hamlet, ...found.map(v => [v.s0, v.s1])].some(([a, b]) => s1 > a - 60 && s0 < b + 60)) continue;
    const drop = side => {
      const p = beside(terrain, (s0 + s1) / 2, side * 60);
      return p.y - terrain.height(p.x, p.z);
    };
    const side = drop(1) > drop(-1) ? 1 : -1;
    if (drop(side) > -9) found.push({ s0, s1, side });
  }
  return found;
}

// Runs of fence beside gentle stretches of road.
function chooseFences(stage, terrain, plan, rng) {
  const { lake, bridge, hamlet } = stage.features;
  const taken = [lake, bridge, hamlet].map(([a, b]) => [a - 25, b + 25]);
  for (const wall of plan.walls) taken.push([wall.s0 - 10, wall.s1 + 10]);
  const fences = [];
  for (let tries = 0; tries < 200 && fences.length < 9; tries++) {
    const s0 = 30 + rng() * (stage.length - 200), s1 = s0 + 45 + rng() * 80;
    if (taken.some(([a, b]) => s1 > a && s0 < b)) continue;
    if (Math.abs(terrain.at(s1).heading - terrain.at(s0).heading) > 0.9) continue;
    taken.push([s0 - 60, s1 + 60]);
    fences.push({ s0, s1, side: rng() < 0.5 ? 1 : -1, lateral: 9.6 + rng() * 1.6 });
  }
  return fences;
}

export function placeScenery(stage, terrain) {
  const plan = planStructures(stage, terrain);
  const rng = makeRng(`scenery:${stage.code}`);
  const seed = Math.floor(rng() * 4294967296);
  const inSight = sightLines(stage, terrain);
  const vistas = chooseVistas(stage, terrain, rng), fences = chooseFences(stage, terrain, plan, rng);
  const { lake: [lake0, lake1], bridge: [b0, b1], hamlet: [h0, h1] } = stage.features;
  const placed = { pine: [], dead: [], rock: [], grass: [], pole: [], post: [] };
  const { path } = terrain;

  // `chance` is a number from 0 to 1 for whatever else sets one apart from the next.
  const made = (kind, x, z, rot, scale, variant) => ({
    x, y: terrain.height(x, z) - SINK[kind] * scale, z, rot, scale, variant, chance: placed[kind].length * 0.6180339887 % 1,
  });
  const put = (kind, ...where) => placed[kind].push(made(kind, ...where));

  // Not on the ice, the bridge's approach, or anything built. `room` is how much
  // space the thing itself needs.
  const free = (x, z, at, room) => {
    const d = Math.abs(at.lateral);
    if (at.s > b0 - 46 && at.s < b1 + 46 && d < 12.5 + room) return false;
    if (d < 60) {
      for (const wall of plan.walls) {
        if (at.s > wall.s0 - 2 && at.s < wall.s1 + 2 && Math.sign(at.lateral) === wall.side && Math.abs(d - wall.lateral) < 0.8 + room) return false;
      }
      for (const c of plan.cabins) {
        if (Math.hypot(x - c.x, z - c.z) < Math.hypot(CABINS[c.variant].hw, CABINS[c.variant].hd) + 0.8 + room) return false;
      }
      for (const fence of fences) {
        if (at.s > fence.s0 - 1 && at.s < fence.s1 + 1 && Math.sign(at.lateral) === fence.side && Math.abs(d - fence.lateral) < 0.3 + room) return false;
      }
    }
    return terrain.iceEdge(x, z) > 1 + room;
  };

  // Visits a jittered grid within `reach` metres of the road.
  const scan = (pitch, reach, salt, visit) => {
    const luck = new Float64Array(6);
    let i = 0;
    const first = path[0], last = path.at(-1);
    const past = reach > 60;
    const iz0 = Math.floor((first.z - (past ? FOREST_BEFORE : 0)) / pitch), iz1 = Math.floor((last.z + (past ? FOREST_AFTER : 0)) / pitch);
    for (let iz = iz0; iz <= iz1; iz++) {
      const z = iz * pitch;
      while (i < path.length - 2 && path[i + 1].z < z) i++;
      const middle = path[i].x;
      const wide = z < first.z || z > last.z ? reach : Math.min(reach / Math.cos(path[i].heading) + 20, reach * 1.7 + 20);
      for (let ix = Math.floor((middle - wide) / pitch); ix <= (middle + wide) / pitch; ix++) {
        spot(ix, iz, seed + salt, luck);
        visit((ix + 0.12 + 0.76 * luck[0]) * pitch, (iz + 0.12 + 0.76 * luck[1]) * pitch, luck);
      }
    }
  };

  // How much forest stands somewhere, 0 to 1: dense stands with clearings between.
  const standing = (x, z) => {
    const n = fbm(x / 88, z / 88, seed, 3) + 0.35 * noise2(x / 300, z / 300, seed + 7);
    return smooth((n + 0.33) / 0.42);
  };

  FOREST.forEach(({ from, to, pitch, fill, size }, band) => scan(pitch, to, 100 + band, (x, z, luck) => {
    const density = standing(x, z) * fill;
    if (luck[2] > Math.max(density, 0.05)) return;
    const at = terrain.nearest(x, z), d = Math.abs(at.lateral);
    if (d < from || d >= to) return;
    const side = Math.sign(at.lateral);
    let keep = density;
    // A lone tree here and there in the clearings.
    if (keep < 0.05) keep = 0.05;
    if (vistas.some(v => v.side === side && at.s > v.s0 && at.s < v.s1) && d < 170) keep *= 0.05;
    if (at.s > h0 - 30 && at.s < h1 + 30 && d < 48) keep *= 0.3;
    const shore = d < 220 && at.s > lake0 - 120 && at.s < lake1 + 120 ? terrain.iceEdge(x, z) : Infinity;
    if (shore < 34) keep *= 0.35;
    if (luck[2] > keep) return;
    if (d < 45 && inSight(x, z)) return;
    if (!free(x, z, at, 0.9)) return;
    const scale = size[0] + (size[1] - size[0]) * luck[3] * (0.55 + 0.45 * density);
    // Dead trees gather where the stand is thin.
    if (d < 170 && luck[4] < (density < 0.4 ? 0.13 : 0.022)) {
      put('dead', x, z, luck[5] * 2 * Math.PI, scale, 0);
      return;
    }
    // Slim trees keep together, young broad ones stand at the edges.
    const kind = noise2(x / 45, z / 45, seed + 31) + (luck[4] - 0.5) * 1.5;
    const variant = density < 0.5 && luck[5] < 0.5 ? 2 : kind > 0.12 ? 1 : 0;
    put('pine', x, z, luck[5] * 2 * Math.PI, scale, variant);
  }));

  // Rocks lie in groups, half buried.
  scan(4.3, 75, 200, (x, z, luck) => {
    const chance = smooth((fbm(x / 26, z / 26, seed + 50, 2) - 0.22) / 0.5) * 0.4 + 0.004;
    if (luck[2] > chance) return;
    const at = terrain.nearest(x, z), d = Math.abs(at.lateral);
    const scale = 0.35 + 1.15 * luck[3] ** 2.2, variant = Math.floor(luck[4] * 3);
    const radius = ROCK_ROOM[variant] * scale;
    if (d > 75 || d - radius < BANK_END + 0.3 || !free(x, z, at, radius)) return;
    if (radius > 0.7 && d < 45 && inSight(x, z)) return;
    const rock = made('rock', x, z, luck[5] * 2 * Math.PI, scale, variant);
    // Near the road, nothing that looks solid may let a car through.
    if (d < 21 && rockTop(rock) < LOW) return;
    placed.rock.push(rock);
  });

  // Grass that stands clear of the snow, thickest where the wind has thinned it.
  scan(1.7, 42, 300, (x, z, luck) => {
    const chance = smooth((fbm(x / 17, z / 17, seed + 60, 3) - 0.1) / 0.55) * 0.55;
    if (luck[2] > chance) return;
    const at = terrain.nearest(x, z), d = Math.abs(at.lateral);
    if (d > 42 || d < BANK_END + 0.25 || !free(x, z, at, 0)) return;
    put('grass', x, z, luck[4] * 2 * Math.PI, 0.6 + 0.8 * luck[3], luck[5] < 0.5 ? 0 : 1);
  });

  // Snow poles down both edges, closer together through bends.
  for (let s = 14; s < stage.length - 6;) {
    const bend = Math.abs(terrain.at(s + 8).heading - terrain.at(s - 8).heading) / 16;
    const skip = (s > lake0 - 4 && s < lake1 + 4) || (s > b0 - 18 && s < b1 + 18);
    if (!skip) for (const side of [1, -1]) {
      const p = beside(terrain, s, side * 5.35);
      if (terrain.iceEdge(p.x, p.z) > 1) put('pole', p.x, p.z, rng() * 2 * Math.PI, 0.92 + 0.16 * rng(), 0);
    }
    s += bend > 1 / 90 ? 12 : 24;
  }

  for (const { s0, s1, side, lateral } of fences) for (let s = s0; s <= s1; s += 2.6) {
    const p = beside(terrain, s, side * lateral);
    const gone = rng() < 0.06, scale = 0.9 + 0.2 * rng();
    const near = Math.abs(terrain.nearest(p.x, p.z).lateral);
    if (!gone && near > ROAD_HALF + 3 && terrain.iceEdge(p.x, p.z) > 1) put('post', p.x, p.z, p.heading + (rng() - 0.5) * 0.3, scale, 0);
  }
  return placed;
}
