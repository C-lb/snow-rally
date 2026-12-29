// The shapes the car is made of. A shape is a flat list of triangle corners, three
// numbers each, and a point is [x, y, z].
//
// Most are drawn on a surface: a function from two coordinates and a height above it
// to a point. plane() makes a flat one. Seen from above, the first coordinate runs to
// the right and the second away from you. Outlines are lists of [a, b] on one.

import { BufferAttribute, BufferGeometry } from 'three/webgpu';

const CREASE = Math.cos(0.68); // edges sharper than this stay sharp

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mixed = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

// `right` and `away` are unit vectors at right angles.
export function plane(origin, right, away) {
  const up = cross(right, away);
  return (a, b, h = 0) => origin.map((v, k) => v + right[k] * a + away[k] * b + up[k] * h);
}

// Joins up rows of points. The outside is where the first row runs to the right with
// the next one above it.
export function grid(rows) {
  const shape = [];
  for (let r = 1; r < rows.length; r++) for (let c = 1; c < rows[r].length; c++) {
    const [a, b, d, e] = [rows[r - 1][c - 1], rows[r - 1][c], rows[r][c], rows[r][c - 1]];
    shape.push(...a, ...b, ...d, ...a, ...d, ...e);
  }
  return shape;
}

const closed = ring => [...ring, ring[0]];

// Fills a ring of points, which has to bulge outwards all the way round.
function fill(ring) {
  const middle = [0, 1, 2].map(k => ring.reduce((sum, p) => sum + p[k], 0) / ring.length);
  return closed(ring).slice(1).flatMap((p, i) => [...ring[i], ...p, ...middle]);
}

const area = outline => outline.reduce((sum, [a, b], i) => {
  const [c, d] = outline[(i + 1) % outline.length];
  return sum + a * d - b * c;
}, 0);
const anticlockwise = outline => (area(outline) < 0 ? [...outline].reverse() : outline);

export const rectangle = (width, depth, a = 0, b = 0) => [
  [a - width / 2, b - depth / 2], [a + width / 2, b - depth / 2], [a + width / 2, b + depth / 2], [a - width / 2, b + depth / 2]];

// Rounds off the corners of an outline, starting `radius` before each.
export function rounded(outline, radius, steps = 3) {
  const n = outline.length;
  return outline.flatMap((corner, i) => {
    const towards = other => mixed(corner, other, Math.min(0.5, radius / Math.hypot(other[0] - corner[0], other[1] - corner[1])));
    const from = towards(outline[(i + n - 1) % n]), to = towards(outline[(i + 1) % n]);
    return Array.from({ length: steps + 1 }, (_, k) => mixed(mixed(from, corner, k / steps), mixed(corner, to, k / steps), k / steps));
  });
}

// An anticlockwise outline drawn in by a distance.
function inset(outline, distance) {
  const n = outline.length;
  const inward = (p, q) => {
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return [(p[1] - q[1]) / length, (q[0] - p[0]) / length];
  };
  return outline.map((p, i) => {
    const u = inward(outline[(i + n - 1) % n], p), v = inward(p, outline[(i + 1) % n]);
    const reach = distance / (1 + u[0] * v[0] + u[1] * v[1]);
    return [p[0] + (u[0] + v[0]) * reach, p[1] + (u[1] + v[1]) * reach];
  });
}

// Builds up from an outline through `steps` of [distance in, height], and fills the top
// unless it is left open.
export function raised(surface, outline, steps, { open = false } = {}) {
  const round = anticlockwise(outline);
  const rings = steps.map(([distance, h]) => inset(round, distance).map(([a, b]) => surface(a, b, h)));
  const shape = grid(rings.map(closed));
  if (!open) shape.push(...fill(rings.at(-1)));
  return shape;
}

// A solid piece between two heights, its edges bevelled.
export function slab(surface, outline, low, high, bevel) {
  const bottom = inset(anticlockwise(outline), bevel).map(([a, b]) => surface(a, b, low));
  return [
    ...fill(bottom.reverse()),
    ...raised(surface, outline, [[bevel, low], [0, low + bevel], [0, high - bevel], [bevel, high]]),
  ];
}

// A four-cornered sheet that follows a curved surface.
export function sheet(surface, corners, height, across = 1, along = 1) {
  const [a, b, c, d] = anticlockwise(corners);
  return grid(Array.from({ length: along + 1 }, (_, j) => Array.from({ length: across + 1 }, (_, i) => {
    const p = mixed(mixed(a, b, i / across), mixed(d, c, i / across), j / along);
    return surface(p[0], p[1], height);
  })));
}

// Something turned on a lathe, standing on a surface at [a, b]. The profile is [radius,
// height] and runs out along the bottom, up, and in over the top.
export function turned(surface, profile, segments, a = 0, b = 0) {
  return grid(profile.map(([radius, h]) => Array.from({ length: segments + 1 }, (_, i) => {
    const angle = (i % segments) * 2 * Math.PI / segments;
    return surface(a + radius * Math.cos(angle), b + radius * Math.sin(angle), h);
  })));
}

// A six-sided solid from its corners: four round the bottom, then the four above them.
export function block(corners) {
  const middle = [0, 1, 2].map(k => corners.reduce((sum, c) => sum + c[k], 0) / 8);
  return [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].flatMap(face => {
    const [a, b, c, d] = face.map(i => corners[i]);
    const outwards = dot(cross(minus(b, a), minus(d, a)), minus(a, middle)) > 0;
    return (outwards ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flat();
  });
}

export const box = (w, h, d, x, y, z) => block([-h / 2, h / 2].flatMap(up =>
  [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [x + a / 2, y + up, z + b / 2])));

// The same on the other side of the car.
export function mirrored(shape) {
  const other = [];
  for (let i = 0; i < shape.length; i += 9) for (const k of [0, 6, 3]) other.push(-shape[i + k], shape[i + k + 1], shape[i + k + 2]);
  return other;
}
export const both = shape => [...shape, ...mirrored(shape)];

// One geometry from many shapes. Normals are shared across gentle edges, and big faces
// count for more, so that a bevel is shaded round while the panel beside it stays flat.
export function geometryOf(shapes) {
  const all = shapes.flat(), faces = [], meeting = new Map();
  for (let i = 0; i < all.length; i += 9) {
    const corners = [0, 3, 6].map(k => all.slice(i + k, i + k + 3)), [a, b, c] = corners;
    const normal = cross(minus(b, a), minus(c, a)), size = Math.hypot(...normal);
    if (size < 1e-9) continue; // shut to nothing, such as at the tip of a cone
    const face = { corners, normal, unit: normal.map(v => v / size), keys: corners.map(p => p.map(v => Math.round(v * 1e4)).join()) };
    faces.push(face);
    for (const key of face.keys) {
      if (!meeting.has(key)) meeting.set(key, []);
      meeting.get(key).push(face);
    }
  }
  const positions = new Float32Array(faces.length * 9), normals = new Float32Array(faces.length * 9);
  faces.forEach(({ corners, unit, keys }, i) => keys.forEach((key, k) => {
    const sum = [0, 0, 0];
    for (const other of meeting.get(key)) if (dot(unit, other.unit) > CREASE) for (let j = 0; j < 3; j++) sum[j] += other.normal[j];
    const length = Math.hypot(...sum);
    positions.set(corners[k], i * 9 + k * 3);
    normals.set(sum.map(v => v / length), i * 9 + k * 3);
  }));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return geometry;
}
