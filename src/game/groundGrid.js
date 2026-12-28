// Triangles for the ground, as plain arrays.
//
// The road only ever advances along +Z, so the ground is one grid of rows at
// constant z and columns that run beside the road. Neighbouring columns share
// rows, which leaves no seams to crack. Out to 14m a column is an exact offset of
// the centre line; further out it eases towards a smoothed line. Far columns use
// every 2nd, 4th, 8th or 16th row.

import { BANK_END, ROAD_HALF, smooth } from './terrain.js';

const ROW = 1.25; // metres of road between rows
const FAR_ROW = 8;
const MARGIN = 620; // rows carried beyond each end of the road
const CHUNK = 256; // rows
const EXACT = 14;

// [distance from the centre line, row stride]. Bank crest, foot and the gully's
// edge (5.1) need columns of their own.
const SIDE = [
  [1.75, 1], [3.5, 1], [3.85, 1], [4.2, 1], [4.6, 1], [5.1, 1], [5.65, 1], [6.25, 1], [6.8, 1],
  [8, 1], [9.5, 1], [11, 1], [12.5, 1], [14, 1], [15.75, 1], [17.5, 1], [19.25, 1], [21, 1], [23, 1], [25, 1], [28, 1], [31.5, 1], [34, 1], [37, 1],
  [40, 1], [43, 1], [47, 1], [52, 2], [58, 4], [65, 4], [85, 4], [110, 8], [145, 8], [190, 8],
  [250, 16], [330, 16], [440, 16], [580, 16], [750, 16], [950, 16],
];

// Ascending lateral, which is ascending x.
const COLUMNS = [
  ...SIDE.map(([u, stride]) => ({ u: -u, stride })).reverse(),
  { u: 0, stride: 1 },
  ...SIDE.map(([u, stride]) => ({ u, stride })),
];

const BANDS = [
  ['terrain', -Infinity, -47], ['terrain', -47, -BANK_END], ['bankR', -BANK_END, -ROAD_HALF],
  ['road', -ROAD_HALF, ROAD_HALF],
  ['bankL', ROAD_HALF, BANK_END], ['terrain', BANK_END, 47], ['terrain', 47, Infinity],
];

// x as a function of z for the line `lat` metres beside the path. Past the ends
// it carries on in the same direction, straightening out over 100m or so.
function offsetLine(path, lat) {
  const xs = path.map(p => p.x + lat * Math.cos(p.heading));
  const zs = path.map(p => p.z - lat * Math.sin(p.heading));
  const last = path.length - 1;
  const beyond = (i, dz) => xs[i] + Math.tan(path[i].heading) * 100 * Math.sign(dz) * (1 - Math.exp(-Math.abs(dz) / 100));
  return rows => {
    let i = 0;
    return rows.map(z => {
      if (z <= zs[0]) return beyond(0, z - zs[0]);
      if (z >= zs[last]) return beyond(last, z - zs[last]);
      while (zs[i + 1] < z) i++;
      return xs[i] + (xs[i + 1] - xs[i]) * (z - zs[i]) / (zs[i + 1] - zs[i]);
    });
  };
}

// Row positions: every ROW metres of road, opening out beyond its ends.
function planRows(path) {
  const rows = [];
  for (let s = path[0].s, i = 0; s <= path.at(-1).s; s += ROW) {
    while (i < path.length - 2 && path[i + 1].s <= s) i++;
    rows.push(path[i].z + (path[i + 1].z - path[i].z) * (s - path[i].s) / (path[i + 1].s - path[i].s));
  }
  const beyond = sign => {
    const out = [];
    const end = sign < 0 ? rows[0] : rows.at(-1);
    for (let z = end, step = ROW; Math.abs(z - end) < MARGIN;) {
      step = Math.min(FAR_ROW, step * 1.1);
      z += sign * step;
      out.push(z);
    }
    return out;
  };
  const all = [...beyond(-1).reverse(), ...rows, ...beyond(1)];
  // Every stride has to land on the last row.
  while ((all.length - 1) % 16) all.push(all.at(-1) + FAR_ROW);
  return all;
}

// Vertex x positions, one array per column.
function placeColumns(path, rows) {
  const centre = offsetLine(path, 0);
  const step = 10, reach = 15;
  const samples = [];
  for (let z = rows[0]; z <= rows.at(-1) + step; z += step) samples.push(z);
  const raw = centre(samples);
  const table = raw.map((_, k) => {
    let sum = 0;
    for (let o = -reach; o <= reach; o++) sum += raw[Math.max(0, Math.min(raw.length - 1, k + o))];
    return sum / (2 * reach + 1);
  });
  const smoothX = rows.map(z => {
    const f = (z - rows[0]) / step;
    const k = Math.min(table.length - 2, Math.floor(f));
    return table[k] + (table[k + 1] - table[k]) * (f - k);
  });

  return COLUMNS.map(({ u }) => {
    const lat = Math.sign(u) * Math.min(Math.abs(u), EXACT);
    const near = offsetLine(path, lat)(rows);
    const extra = u - lat;
    const w = smooth((Math.abs(u) - EXACT) / 250);
    return near.map((x, r) => (x + extra) * (1 - w) + (smoothX[r] + u) * w);
  });
}

// Triangles between column j and the next, zipped along both by always adding
// the shorter diagonal. Where the road runs at a slant to the rows this pairs up
// vertices that are square to the road, not ones that share a row, and it joins
// columns with different strides without cracks.
function strip(j, rowCount, at, positions, emit) {
  const a = COLUMNS[j].stride, b = COLUMNS[j + 1].stride;
  const x = v => positions[v * 3], z = v => positions[v * 3 + 2];
  const span = (p, q) => (x(p) - x(q)) ** 2 + (z(p) - z(q)) ** 2;
  const up = (p, q, r) => (z(q) - z(p)) * (x(r) - x(p)) - (x(q) - x(p)) * (z(r) - z(p)) > 0;
  let ra = 0, rb = 0;
  while (ra + a < rowCount || rb + b < rowCount) {
    const p = at(j, ra), q = at(j + 1, rb);
    const nextA = ra + a < rowCount && up(p, at(j, ra + a), q) ? span(at(j, ra + a), q) : Infinity;
    const nextB = rb + b < rowCount && up(p, at(j + 1, rb + b), q) ? span(p, at(j + 1, rb + b)) : Infinity;
    if (nextA === Infinity && nextB === Infinity) throw new Error(`ground columns ${j} fold at row ${ra}`);
    const row = Math.min(ra, rb);
    if (nextA <= nextB) {
      emit(row, p, at(j, ra + a), q);
      ra += a;
    } else {
      emit(row, p, at(j + 1, rb + b), q);
      rb += b;
    }
  }
}

function addNormal(normals, positions, a, b, c) {
  const ax = positions[b * 3] - positions[a * 3];
  const ay = positions[b * 3 + 1] - positions[a * 3 + 1];
  const az = positions[b * 3 + 2] - positions[a * 3 + 2];
  const bx = positions[c * 3] - positions[a * 3];
  const by = positions[c * 3 + 1] - positions[a * 3 + 1];
  const bz = positions[c * 3 + 2] - positions[a * 3 + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  for (const v of [a, b, c]) {
    normals[v * 3] += nx;
    normals[v * 3 + 1] += ny;
    normals[v * 3 + 2] += nz;
  }
}

// Returns {terrain, road, bankL, bankR}, each a list of chunks
// {positions, normals, uvs, indices, ice}. Ice triangles have chunks of their
// own so the lake can replace them. uvs are world (x, z) in metres, except on
// the road, where they are (lateral, s).
export function buildGroundGrid(stage, terrain) {
  const rows = planRows(terrain.path);
  const xs = placeColumns(terrain.path, rows);
  const rowCount = rows.length;
  const count = COLUMNS.length * rowCount;
  const spare = 20000; // room for the vertices made by cutting at the shoreline
  const at = (j, r) => j * rowCount + r;

  const positions = new Float32Array((count + spare) * 3);
  const edge = new Float64Array(count); // terrain.iceEdge, negative on the ice
  COLUMNS.forEach(({ stride }, j) => {
    for (let r = 0; r < rowCount; r += stride) {
      const v = at(j, r), x = xs[j][r], z = rows[r];
      positions[v * 3] = x;
      positions[v * 3 + 2] = z;
      // Height at the stored (rounded) position, so the two agree exactly.
      const sx = positions[v * 3], sz = positions[v * 3 + 2];
      positions[v * 3 + 1] = terrain.height(sx, sz);
      edge[v] = terrain.iceEdge(sx, sz);
    }
  });

  // The point where the shoreline crosses the edge a-b. Both triangles on that
  // edge get the same vertex, so cutting them leaves no crack.
  const cuts = new Map();
  let next = count;
  function cut(a, b) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = lo * count + hi;
    let v = cuts.get(key);
    if (v === undefined) {
      if (next === count + spare) throw new Error('shoreline is longer than planned for');
      v = next++;
      // Kept off the ends, where it would leave a triangle with no area.
      const t = Math.max(0.02, Math.min(0.98, edge[lo] / (edge[lo] - edge[hi])));
      positions[v * 3] = positions[lo * 3] + (positions[hi * 3] - positions[lo * 3]) * t;
      positions[v * 3 + 2] = positions[lo * 3 + 2] + (positions[hi * 3 + 2] - positions[lo * 3 + 2]) * t;
      positions[v * 3 + 1] = 0;
      cuts.set(key, v);
    }
    return v;
  }

  // Passes a triangle on as it is, or in three parts if the shoreline crosses it.
  function split(a, b, c, emit) {
    const wet = [a, b, c].map(v => edge[v] <= 0);
    if (wet[0] === wet[1] && wet[1] === wet[2]) return emit(a, b, c, wet[0]);
    // Turn the triangle so that a is the corner on its own side.
    const lone = wet[0] === wet[1] ? 2 : wet[0] === wet[2] ? 1 : 0;
    const [p, q, r] = [[a, b, c], [b, c, a], [c, a, b]][lone];
    const pq = cut(p, q), pr = cut(p, r);
    emit(p, pq, pr, wet[lone]);
    emit(pq, q, r, !wet[lone]);
    emit(pq, r, pr, !wet[lone]);
  }

  const groups = { terrain: [], road: [], bankL: [], bankR: [] };
  const normals = new Float32Array((count + spare) * 3);
  const roadNormals = new Float32Array((count + spare) * 3); // keeps the bridge deck's edges flat
  const pending = [];

  for (const [name, from, to] of BANDS) {
    const chunks = new Map();
    for (let j = 0; j + 1 < COLUMNS.length; j++) {
      if (COLUMNS[j].u < from || COLUMNS[j + 1].u > to) continue;
      strip(j, rowCount, at, positions, (r, a0, b0, c0) => split(a0, b0, c0, (a, b, c, frozen) => {
        addNormal(normals, positions, a, b, c);
        if (name === 'road') addNormal(roadNormals, positions, a, b, c);
        const key = Math.floor(r / CHUNK) * 2 + (frozen ? 1 : 0);
        if (!chunks.has(key)) chunks.set(key, { ice: frozen, corners: [] });
        chunks.get(key).corners.push(a, b, c);
      }));
    }
    for (const chunk of chunks.values()) pending.push([name, chunk]);
  }

  for (const [name, chunk] of pending) {
    const remap = new Map();
    const indices = new Uint32Array(chunk.corners.length);
    chunk.corners.forEach((v, i) => {
      if (!remap.has(v)) remap.set(v, remap.size);
      indices[i] = remap.get(v);
    });
    const out = {
      positions: new Float32Array(remap.size * 3),
      normals: new Float32Array(remap.size * 3),
      uvs: new Float32Array(remap.size * 2),
      indices,
      ice: chunk.ice,
    };
    const source = name === 'road' ? roadNormals : normals;
    for (const [v, i] of remap) {
      const x = positions[v * 3], z = positions[v * 3 + 2];
      out.positions.set(positions.subarray(v * 3, v * 3 + 3), i * 3);
      const length = Math.hypot(source[v * 3], source[v * 3 + 1], source[v * 3 + 2]);
      for (let k = 0; k < 3; k++) out.normals[i * 3 + k] = source[v * 3 + k] / length;
      if (name === 'road') {
        const road = terrain.nearest(x, z);
        out.uvs.set([road.lateral, road.s], i * 2);
      } else {
        out.uvs.set([x, z], i * 2);
      }
    }
    groups[name].push(out);
  }
  return groups;
}
