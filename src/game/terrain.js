// The ground under and around a stage: what the car drives on and the meshes show.
//
// nearest() gives {s, lateral, index}. lateral is metres from the centre line,
// POSITIVE to the LEFT of the direction of travel (like positive curvature; on a
// road heading +Z, left is +X). index is the path segment's stage point.
//
// The road runs on past both ends of the stage (RUN_OFF), straight and level, so
// s goes slightly below 0 and above stage.length there, and index stays clamped
// to the stage.
//
// height() includes the snow banks and the gully at the bridge. The lake surface
// is y = 0.

import { fbm, noise2, ridged } from './noise.js';
import { makeRng } from './rng.js';

export const ROAD_HALF = 3.5;
export const BANK_HEIGHT = 0.6;
export const BANK_CREST = 4.6; // lateral distance of the top of a bank
export const BANK_END = 6.8;
export const RUN_OFF = { before: 60, after: 150 };
export const GULLY = { depth: 5, edge: 5.1 };

const BLEND_END = 14; // road height gives way to open ground between ROAD_HALF and here
const MITER_REACH = 18;
const CELL = 20;
const POINT_STEP = 2;

const clamp01 = t => Math.max(0, Math.min(1, t));
export const smooth = t => { const u = clamp01(t); return u * u * (3 - 2 * u); };
const lerp = (a, b, t) => a + (b - a) * t;

// The stage points with the run-off added at each end.
function extend(points) {
  const straight = (end, s) => {
    const d = s - end.s;
    return {
      x: end.x + d * Math.sin(end.heading), y: end.y, z: end.z + d * Math.cos(end.heading),
      heading: end.heading, s,
    };
  };
  const first = points[0], last = points.at(-1);
  const before = [], after = [];
  for (let d = RUN_OFF.before; d > 0; d -= POINT_STEP) before.push(straight(first, first.s - d));
  for (let d = POINT_STEP; d <= RUN_OFF.after; d += POINT_STEP) after.push(straight(last, last.s + d));
  return [...before, ...points, ...after];
}

// Nearest-point queries on the path, backed by a 20m grid. Each cell lists, on
// first use, every segment that could be nearest to some point inside it.
function createLocator(path) {
  const n = path.length - 1;
  const px = Float64Array.from(path, p => p.x), pz = Float64Array.from(path, p => p.z);
  const tx = Float64Array.from(path, p => Math.sin(p.heading));
  const tz = Float64Array.from(path, p => Math.cos(p.heading));
  const cells = new Map();
  const scratch = new Float64Array(n);

  function distance(i, x, z) {
    const ex = px[i + 1] - px[i], ez = pz[i + 1] - pz[i];
    const ax = x - px[i], az = z - pz[i];
    let t = (ax * ex + az * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = ax - t * ex, dz = az - t * ez;
    return Math.sqrt(dx * dx + dz * dz);
  }

  function candidates(x, z) {
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    const key = (ix + 32768) * 65536 + (iz + 32768);
    let list = cells.get(key);
    if (list === undefined) {
      const cx = (ix + 0.5) * CELL, cz = (iz + 0.5) * CELL;
      let min = Infinity;
      for (let i = 0; i < n; i++) {
        scratch[i] = distance(i, cx, cz);
        if (scratch[i] < min) min = scratch[i];
      }
      const limit = min + CELL * Math.SQRT2 + 1e-6;
      list = [];
      for (let i = 0; i < n; i++) if (scratch[i] <= limit) list.push(i);
      cells.set(key, list);
    }
    return list;
  }

  // Returns {s, lateral, i}, i being the path segment.
  return function locate(x, z) {
    let i = 0, best = Infinity;
    for (const k of candidates(x, z)) {
      const d = distance(k, x, z);
      if (d < best) { best = d; i = k; }
    }

    let t;
    if (best < MITER_REACH) {
      // Projecting straight onto segments makes s jump at every joint, by more
      // the further out you are. Instead find the t whose interpolated normal
      // passes through the point, which joins up exactly.
      for (let walk = 0; walk < 8; walk++) {
        if (i > 0 && (x - px[i]) * tx[i] + (z - pz[i]) * tz[i] < 0) i--;
        else if (i < n - 1 && (x - px[i + 1]) * tx[i + 1] + (z - pz[i + 1]) * tz[i + 1] > 0) i++;
        else break;
      }
      const ex = px[i + 1] - px[i], ez = pz[i + 1] - pz[i];
      const dtx = tx[i + 1] - tx[i], dtz = tz[i + 1] - tz[i];
      const ax = x - px[i], az = z - pz[i];
      const c0 = ax * tx[i] + az * tz[i];
      const c1 = ax * dtx + az * dtz - ex * tx[i] - ez * tz[i];
      const c2 = -(ex * dtx + ez * dtz);
      t = clamp01(2 * c0 / (-c1 + Math.sqrt(Math.max(0, c1 * c1 - 4 * c2 * c0))));
    } else {
      const ex = px[i + 1] - px[i], ez = pz[i + 1] - pz[i];
      t = clamp01(((x - px[i]) * ex + (z - pz[i]) * ez) / (ex * ex + ez * ez));
    }

    const dx = x - lerp(px[i], px[i + 1], t), dz = z - lerp(pz[i], pz[i + 1], t);
    const side = dx * lerp(tz[i], tz[i + 1], t) - dz * lerp(tx[i], tx[i + 1], t);
    const d = Math.sqrt(dx * dx + dz * dz);
    return { s: lerp(path[i].s, path[i + 1].s, t), lateral: side < 0 ? -d : d, i };
  };
}

// Road height as a function of z alone, smoothed. The road always advances along
// +Z, so this is a continuous base for the landscape to sit on.
function createBase(path) {
  const DZ = 4, REACH = 6;
  const z0 = path[0].z;
  const raw = [];
  let i = 0;
  for (let z = z0; z <= path.at(-1).z; z += DZ) {
    while (i < path.length - 2 && path[i + 1].z < z) i++;
    const a = path[i], b = path[i + 1];
    raw.push(lerp(a.y, b.y, clamp01((z - a.z) / (b.z - a.z))));
  }
  const at = k => raw[Math.max(0, Math.min(raw.length - 1, k))];
  const table = raw.map((_, k) => {
    let sum = 0;
    for (let o = -REACH; o <= REACH; o++) sum += at(k + o);
    return sum / (2 * REACH + 1);
  });
  return z => {
    const f = Math.max(0, Math.min(table.length - 1, (z - z0) / DZ));
    const k = Math.min(table.length - 2, Math.floor(f));
    return lerp(table[k], table[k + 1], f - k);
  };
}

export function createTerrain(stage) {
  const path = extend(stage.points);
  const locate = createLocator(path);
  const base = createBase(path);
  const seed = Math.floor(makeRng(`terrain:${stage.code}`)() * 4294967296);
  const [lake0, lake1] = stage.features.lake;
  const [bridge0, bridge1] = stage.features.bridge;
  const added = Math.round(RUN_OFF.before / POINT_STEP);

  // The lake: an ice sheet either side of the road, narrowing to 14m at its ends.
  const shoreline = (s, lateral) => {
    const taper = smooth(Math.min(s - lake0, lake1 - s) / 90);
    const side = lateral < 0 ? -3.5 : 3.5;
    // The two sides share a shoreline where it meets the road, so there is no step.
    const wobble = noise2(s / 70, side * smooth(Math.abs(lateral) / 14), seed + 20);
    return lerp(14, 90 + 12 * wobble, taper);
  };
  const lakePoints = stage.points.filter(p => p.s >= lake0 && p.s <= lake1);
  const lakeBox = {
    x0: Math.min(...lakePoints.map(p => p.x)) - 200, x1: Math.max(...lakePoints.map(p => p.x)) + 200,
    z0: lakePoints[0].z - 200, z1: lakePoints.at(-1).z + 200,
  };

  // How far outside the ice a point is, measured against the lake's own stretch
  // of road so that it stays continuous where the nearest road is elsewhere.
  function offShore(x, z, road) {
    if (road.s >= lake0 && road.s <= lake1) return Math.abs(road.lateral) - shoreline(road.s, road.lateral);
    if (x < lakeBox.x0 || x > lakeBox.x1 || z < lakeBox.z0 || z > lakeBox.z1) return Infinity;
    let best = Infinity;
    for (let i = 0; i + 1 < lakePoints.length; i++) {
      const a = lakePoints[i], b = lakePoints[i + 1];
      const ex = b.x - a.x, ez = b.z - a.z;
      const t = clamp01(((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez));
      const dx = x - a.x - t * ex, dz = z - a.z - t * ez;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best) - 14;
  }

  // Metres outside the ice, roughly: zero on its edge, negative on it.
  const edge = road => Math.max(
    Math.abs(road.lateral) - shoreline(road.s, road.lateral), lake0 - road.s, road.s - lake1);
  const onIce = road => road.s >= lake0 && road.s <= lake1 && edge(road) <= 0;
  const iceEdge = (x, z) => edge(locate(x, z));

  // Open ground away from the road: a rolling valley with ridges further out.
  function wild(x, z, d) {
    let y = base(z) + fbm(x / 90, z / 90, seed, 3) * (1.2 + 7 * smooth((d - 20) / 120));
    if (d > 25) y += 28 * smooth((d - 25) / 220);
    if (d > 60) y += 22 * ridged(x / 170, z / 170, seed + 10, 4) * smooth((d - 60) / 180);
    return y;
  }

  // The bridge is on a straight, so the gully is laid out in the bridge's own
  // frame and stays continuous however far from the road it runs.
  const bridgeAt = stage.points[Math.round((bridge0 + bridge1) / 2 / POINT_STEP)];
  const bx = Math.sin(bridgeAt.heading), bz = Math.cos(bridgeAt.heading);
  const halfSpan = (bridge1 - bridge0) / 2;

  function gully(x, z) {
    const u = Math.abs((x - bridgeAt.x) * bx + (z - bridgeAt.z) * bz);
    if (u >= halfSpan) return 0;
    const v = Math.abs((x - bridgeAt.x) * bz - (z - bridgeAt.z) * bx);
    if (v <= ROAD_HALF + 1e-6 || v >= 90) return 0;
    // Linear side walls: mesh columns at both ends then reproduce them exactly.
    const wall = clamp01((v - ROAD_HALF) / (GULLY.edge - ROAD_HALF));
    return GULLY.depth * wall * (1 - smooth((v - 40) / 50)) * smooth((halfSpan - u) / 12);
  }

  // Zero on the lake and bridge, easing in over 10m either side.
  const bankScale = s => smooth(Math.max(lake0 - s, s - lake1) / 10)
    * smooth(Math.max(bridge0 - s, s - bridge1) / 10);

  function bank(s, d) {
    if (d <= ROAD_HALF || d >= BANK_END) return 0;
    const shape = d < BANK_CREST
      ? smooth((d - ROAD_HALF) / (BANK_CREST - ROAD_HALF))
      : smooth((BANK_END - d) / (BANK_END - BANK_CREST));
    return BANK_HEIGHT * shape * bankScale(s);
  }

  // The road's own height at a located point, without banks or gully.
  function levelAt(road) {
    const a = path[road.i], b = path[road.i + 1];
    return lerp(a.y, b.y, (road.s - a.s) / (b.s - a.s));
  }

  const onDeck = road => road.s >= bridge0 && road.s <= bridge1 && Math.abs(road.lateral) <= ROAD_HALF;

  // The centre line at distance s, run-off included; s is clamped to that range.
  function at(s) {
    const f = Math.max(0, Math.min(path.length - 1, (s - path[0].s) / POINT_STEP));
    const i = Math.min(path.length - 2, Math.floor(f)), t = f - i;
    const a = path[i], b = path[i + 1];
    return {
      x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t),
      heading: lerp(a.heading, b.heading, t),
    };
  }

  function height(x, z) {
    const road = locate(x, z);
    if (onIce(road)) return 0;
    const d = Math.abs(road.lateral);
    const roadY = levelAt(road);
    let y = roadY;
    if (d > ROAD_HALF) {
      let ground = wild(x, z, d);
      const out = offShore(x, z, road);
      if (out < 115) {
        // Shores climb from the ice, then ease back to the natural ground.
        const shore = lerp(0, Math.max(ground, 1.2), smooth(out / 35));
        ground = lerp(shore, ground, smooth((out - 35) / 80));
      }
      y = lerp(roadY, ground, smooth((d - ROAD_HALF) / (BLEND_END - ROAD_HALF))) + bank(road.s, d);
    }
    return y - gully(x, z);
  }

  function normal(x, z) {
    const e = 0.25;
    // On the bridge deck the samples must not reach over its edge into the gully.
    const sample = onDeck(locate(x, z)) ? (sx, sz) => levelAt(locate(sx, sz)) : height;
    const nx = sample(x - e, z) - sample(x + e, z);
    const nz = sample(x, z - e) - sample(x, z + e);
    const length = Math.hypot(nx, 2 * e, nz);
    return [nx / length, 2 * e / length, nz / length];
  }

  function surface(x, z) {
    const road = locate(x, z);
    if (onIce(road)) return 'ice';
    if (Math.abs(road.lateral) > ROAD_HALF) return 'powder';
    return onDeck(road) ? 'timber' : 'snow';
  }

  function nearest(x, z) {
    const { s, lateral, i } = locate(x, z);
    return { s, lateral, index: Math.max(0, Math.min(stage.points.length - 2, i - added)) };
  }

  // path is the stage points plus run-off, for building meshes along the road.
  return { height, normal, surface, nearest, iceEdge, at, path };
}
