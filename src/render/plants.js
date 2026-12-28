// Shapes for everything that grows, lies about or is stuck in the ground, one to
// four per kind. The same every time: only where they stand depends on the stage.
//
// Trees carry an attribute of their own besides the usual ones: `look` holds how much
// snow lies there, how open to the sky it is, whether it is wood (1) or needles (0),
// and how near the rim of a bough, 0 to 1. Their uvs run across and along each bough, in metres.

import { BufferAttribute, BufferGeometry, IcosahedronGeometry } from 'three/webgpu';
import { makeRng } from '../game/rng.js';

const TURN = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

// Collects vertices and triangles. Normals come from the triangles unless given.
function sketch() {
  const position = [], normal = [], uv = [], look = [], index = [];
  return {
    vertex(p, { n = [0, 0, 0], at = [0, 0], snow = 0, open = 1, wood = 0, rim = 0 } = {}) {
      position.push(...p);
      normal.push(...n);
      uv.push(...at);
      look.push(snow, open, wood, rim);
      return position.length / 3 - 1;
    },
    face: (...corners) => index.push(...corners),
    get triangles() { return index.length / 3; },
    build() {
      const p = i => position.slice(i * 3, i * 3 + 3);
      const sum = new Float32Array(position.length);
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = index.slice(i, i + 3);
        const n = cross(add(p(b), p(a), -1), add(p(c), p(a), -1));
        for (const v of [a, b, c]) for (let k = 0; k < 3; k++) sum[v * 3 + k] += n[k];
      }
      const normals = new Float32Array(position.length);
      for (let v = 0; v < position.length; v += 3) {
        const given = normal[v] || normal[v + 1] || normal[v + 2];
        normals.set(unit(given ? normal.slice(v, v + 3) : sum.slice(v, v + 3)), v);
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
      geometry.setAttribute('normal', new BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
      geometry.setAttribute('look', new BufferAttribute(new Float32Array(look), 4));
      geometry.setIndex(index);
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
      return geometry;
    },
  };
}

// A tube through `points`, [{p, r}], closed to a tip if the last radius is 0.
function tube(to, points, sides, { snow = 0, open = 1 } = {}) {
  let last = null, along = 0;
  points.forEach(({ p, r }, i) => {
    if (i) along += Math.hypot(...add(p, points[i - 1].p, -1));
    const ahead = unit(add((points[i + 1] ?? points[i]).p, (points[i - 1] ?? points[i]).p, -1));
    const side = unit(cross(ahead, Math.abs(ahead[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), up = cross(side, ahead);
    const ring = [];
    for (let k = 0; k <= sides; k++) {
      const a = k / sides * TURN;
      const n = add(add([0, 0, 0], side, Math.cos(a)), up, Math.sin(a));
      ring.push(to.vertex(add(p, n, r), {
        n, at: [k / sides * TURN * Math.max(r, 0.05), along], wood: 1, open, snow: snow * Math.max(0, n[1]),
      }));
    }
    if (last) for (let k = 0; k < sides; k++) {
      to.face(last[k], ring[k], last[k + 1]);
      if (r > 0) to.face(ring[k], ring[k + 1], last[k + 1]);
    }
    last = ring;
  });
}

// ---- Pines ----

// Metres at scale 1. `reach` is the length of the longest bough, `skirt` where the
// lowest ones start, `sag` how far their tips hang.
const PINES = [
  { height: 11.5, reach: 2.5, skirt: 0.07, whorls: 23, boughs: 6, sag: 0.62, taper: 0.88, load: 0.74 },
  { height: 14, reach: 1.9, skirt: 0.08, whorls: 28, boughs: 5, sag: 0.85, taper: 0.8, load: 0.66 },
  { height: 6.8, reach: 2.05, skirt: 0.04, whorls: 15, boughs: 7, sag: 0.45, taper: 0.95, load: 0.86 },
];
export const PINE_HEIGHTS = PINES.map(p => p.height), PINE_REACH = PINES.map(p => p.reach);

// Every bough of a pine as numbers, so that each level of detail draws the same tree.
function growPine({ height, reach, skirt, whorls, boughs, sag, taper, load }, rng) {
  const out = [];
  const between = (a, b) => a + (b - a) * rng();
  let turn = rng() * TURN;
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1); // 0 at the lowest whorl
    const level = lerp(skirt, 0.955, t ** 0.92);
    const long = reach * (1 - t) ** taper * (t < 0.12 ? 0.86 : 1) + 0.16;
    const gone = rng() < 0.3 ? Math.floor(rng() * boughs) : -1; // a gap here and there
    const count = Math.max(4, Math.round(boughs * (t > 0.75 ? 0.75 : 1)));
    turn += 2.4 + between(-0.25, 0.25);
    for (let k = 0; k < count; k++) {
      if (k === gone && t < 0.8) continue;
      const length = long * between(0.72, 1.16);
      out.push({
        y: level * height + between(-0.5, 0.5) * height / whorls * 0.8,
        angle: turn + (k + between(-0.3, 0.3)) / count * TURN,
        length,
        rise: lerp(0.12, 0.75, t * t) + between(-0.1, 0.1),
        sag: sag * between(0.75, 1.35) * lerp(1, 0.7, t),
        wide: between(0.34, 0.46) * lerp(1, 0.85, t),
        twist: between(-0.22, 0.22),
        snow: Math.max(0.15, Math.min(1.1, load + between(-0.35, 0.25))),
        open: lerp(0.62, 1, t),
        tier: t,
      });
    }
  }
  return out;
}

// Points on a bough: t along it from 0 to 1, side -1 to 1 across it.
function onBough(b) {
  const sin = Math.sin(b.angle), cos = Math.cos(b.angle);
  return (t, side) => {
    const half = side * b.length * b.wide;
    const out = b.length * t * (1 - 0.1 * t);
    const bend = b.twist * t * t * b.length;
    // Weight of snow bows it down; its edges hang below its spine.
    const y = b.y + b.length * (b.rise * t - b.sag * t * t) - Math.abs(half) * 0.62;
    return [sin * out + cos * (half + bend), y, cos * out - sin * (half + bend)];
  };
}

// Adds points of a bough, with how they are lit and covered.
function boughVertex(to, b) {
  const at = onBough(b);
  const out = [Math.sin(b.angle), 0, Math.cos(b.angle)], across = [Math.cos(b.angle), 0, -Math.sin(b.angle)];
  return (t, side, snow, open) => to.vertex(at(t, side), {
    n: unit(add(add([0, 0.85, 0], out, 0.25 + 0.75 * t), across, side * 0.8)),
    at: [side * b.length * b.wide, t * b.length], snow: snow * b.snow, open: open * b.open,
    rim: side || t > 1 ? 1 : 0,
  });
}

// A folded, drooping blade. The material cuts it into twigs, so it is drawn wide.
function boughFull(to, b) {
  const put = boughVertex(to, b);
  const root = put(0, 0, 0.6, 0.3), middle = put(0.5, 0, 1.05, 0.82), tip = put(1.04, 0, 0.8, 1);
  for (const side of [-1, 1]) {
    const inner = put(0.36, side * 0.95, 0.62, 0.68), outer = put(0.8, side * 0.92, 0.62, 0.95);
    for (const [a, c, d] of [[root, inner, middle], [middle, inner, outer], [middle, outer, tip]]) {
      side > 0 ? to.face(a, d, c) : to.face(a, c, d);
    }
  }
}

// The same bough in two triangles, folded where it droops.
function boughSimple(to, b, wide = 0.8) {
  const put = boughVertex(to, b);
  const root = put(0, 0, 0.8, 0.45), tip = put(1, 0, 0.8, 1);
  const left = put(0.58, -wide, 0.8, 0.85), right = put(0.58, wide, 0.8, 0.85);
  to.face(root, left, right);
  to.face(left, tip, right);
}

// What shows between the boughs: the dark inside of the tree.
function core(to, { height, reach, skirt }, sides) {
  const ring = [], base = (skirt + 0.02) * height;
  for (let k = 0; k <= sides; k++) {
    const a = k / sides * TURN, n = [Math.sin(a), 0.25, Math.cos(a)];
    ring.push(to.vertex([n[0] * reach * 0.2, base, n[2] * reach * 0.2], {
      n: unit(n), at: [a * reach * 0.2, 0], open: 0.12, snow: 0,
    }));
  }
  const top = to.vertex([0, height * 0.97, 0], { n: [0, 1, 0], at: [0, height], open: 0.25, snow: 0.1 });
  for (let k = 0; k < sides; k++) to.face(ring[k], ring[k + 1], top);
}

const trunk = (to, height, sides) => tube(to, [
  { p: [0, -0.9, 0], r: height * 0.021 + 0.05 }, { p: [0, 0.25, 0], r: height * 0.016 + 0.03 },
  { p: [0, height * 0.4, 0], r: height * 0.009 },
], sides, { open: 0.6 });

function pine(variant) {
  const shape = PINES[variant];
  const boughs = growPine(shape, makeRng(`pine ${variant}`));
  const near = sketch(), far = sketch(), shade = sketch();
  trunk(near, shape.height, 7);
  core(near, shape, 7);
  for (const b of boughs) boughFull(near, b);
  // The leading shoot.
  tube(near, [{ p: [0, shape.height * 0.93, 0], r: 0.05 }, { p: [0.03, shape.height * 1.02, 0.02], r: 0 }], 4, { snow: 1 });
  trunk(far, shape.height, 3);
  core(far, shape, 5);
  boughs.forEach((b, i) => { if (i % 2 || b.tier > 0.85) boughSimple(far, b, 1.2); });
  // For the shadow map: a third of the boughs, drawn wider.
  trunk(shade, shape.height, 4);
  core(shade, shape, 5);
  boughs.forEach((b, i) => { if (i % 3 === 0 || b.tier > 0.85) boughSimple(shade, b, 1.3); });
  return { near: near.build(), far: far.build(), shade: shade.build() };
}

// ---- Dead trees ----

function deadTree() {
  const rng = makeRng('dead tree');
  const between = (a, b) => a + (b - a) * rng();
  const height = 9, spine = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    spine.push({ p: [between(-0.16, 0.16) * t * 2, t * height - (i ? 0 : 0.9), between(-0.16, 0.16) * t * 2], r: lerp(0.2, 0.035, t ** 0.8) });
  }
  const near = sketch(), far = sketch();
  tube(near, spine, 7, { snow: 0.7 });
  tube(far, [spine[0], spine[3], spine[5]], 3, { snow: 0.7 });
  for (let i = 0; i < 26; i++) {
    const t = lerp(0.2, 0.97, (i + rng() * 0.6) / 26), f = t * 5, k = Math.min(4, Math.floor(f));
    const root = spine[k].p.map((v, c) => lerp(Math.max(c === 1 ? 0 : v, v), spine[k + 1].p[c], f - k));
    const a = i * 2.4 + between(-0.4, 0.4), long = lerp(2.3, 0.5, t) * between(0.45, 1.15);
    const out = [Math.sin(a), 0, Math.cos(a)];
    const droop = between(-0.32, 0.12);
    const elbow = add(add(root, out, long * 0.5), [0, 1, 0], long * (droop * 0.5 + 0.12));
    const end = add(add(root, out, long), [0, 1, 0], long * droop);
    const thick = lerp(0.05, 0.02, t);
    tube(near, [{ p: root, r: thick }, { p: elbow, r: thick * 0.7 }, { p: end, r: 0 }], 4, { snow: 1.3 });
    if (long > 0.8) {
      const side = [Math.cos(a), 0, -Math.sin(a)], way = rng() < 0.5 ? 1 : -1;
      const twig = add(add(add(elbow, out, long * 0.25), side, way * long * 0.3), [0, 1, 0], long * between(-0.1, 0.12));
      tube(near, [{ p: elbow, r: thick * 0.55 }, { p: twig, r: 0 }], 3, { snow: 1.3 });
    }
    // One thin triangle from far away.
    const tall = [0, thick * 1.6, 0], n = [0, 1, 0], common = { n, wood: 1, snow: 0.6 };
    far.face(far.vertex(add(root, tall), common), far.vertex(add(root, tall, -1), common), far.vertex(end, common));
  }
  const geometry = { near: near.build(), far: far.build() };
  return { ...geometry, shade: geometry.far };
}

// ---- Rocks ----

// A ball cut by random planes, which leaves broad faces and blunt edges.
function rock(variant) {
  const rng = makeRng(`rock ${variant}`);
  const [wide, tall, cuts] = [[1, 0.78, 9], [1.3, 0.5, 8], [0.85, 1.05, 11]][variant];
  const geometry = new IcosahedronGeometry(1, 4);
  const p = geometry.getAttribute('position');
  const planes = Array.from({ length: cuts }, () => {
    const a = rng() * TURN, y = rng() * 1.5 - 0.5, r = Math.sqrt(Math.max(0, 1 - y * y));
    return { n: unit([Math.sin(a) * r, y, Math.cos(a) * r]), d: 0.62 + 0.26 * rng() };
  });
  const lump = (x, y, z) => 0.03 * (Math.sin(x * 7 + y * 5) + Math.sin(z * 8 - y * 6 + variant) + Math.sin((x + z) * 11));
  const at = new Map(), points = [], index = [];
  for (let i = 0; i < p.count; i++) {
    let v = [p.getX(i), p.getY(i), p.getZ(i)];
    const key = v.map(c => Math.round(c * 1e4)).join();
    if (!at.has(key)) {
      const k = 1 + lump(...v);
      v = v.map(c => c * k);
      for (const { n, d } of planes) {
        const over = v[0] * n[0] + v[1] * n[1] + v[2] * n[2] - d;
        if (over > 0) v = add(v, n, -over * 0.92);
      }
      at.set(key, points.length / 3);
      points.push(v[0] * wide, v[1] * tall + 0.18, v[2]);
    }
    index.push(at.get(key));
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  out.setIndex(index);
  out.computeVertexNormals();
  out.computeBoundingSphere();
  geometry.dispose();
  return { near: out };
}

// ---- Grass, poles and posts ----

function grass(variant) {
  const rng = makeRng(`grass ${variant}`);
  const to = sketch();
  const blades = variant ? 12 : 16, tall = variant ? 0.62 : 0.4;
  for (let i = 0; i < blades; i++) {
    const a = rng() * TURN, r = 0.16 * Math.sqrt(rng()), lean = 0.12 + 0.55 * rng() ** 1.5;
    const h = tall * (0.5 + 0.6 * rng()), w = 0.011 + 0.007 * rng();
    const out = [Math.sin(a), 0, Math.cos(a)], side = [Math.cos(a), 0, -Math.sin(a)];
    const root = [out[0] * r, -0.06, out[2] * r];
    const bend = add(add(root, out, h * lean * 0.4), [0, 1, 0], h * 0.62);
    const tip = add(add(root, out, h * lean * 1.25), [0, 1, 0], h * (1 - 0.35 * lean));
    const n = unit(add([0, 1, 0], out, 0.5));
    const put = (p, t) => to.vertex(p, { n, at: [0, t], open: 0.45 + 0.55 * t });
    const [l0, r0] = [put(add(root, side, w), 0), put(add(root, side, -w), 0)];
    const [l1, r1] = [put(add(bend, side, w * 0.8), 0.6), put(add(bend, side, -w * 0.8), 0.6)];
    const end = put(tip, 1);
    to.face(l0, r0, l1);
    to.face(r0, r1, l1);
    to.face(l1, r1, end);
  }
  return { near: to.build() };
}

function pole() {
  const to = sketch();
  tube(to, [{ p: [0, -0.6, 0], r: 0.036 }, { p: [0, 1.75, 0], r: 0.03 }, { p: [0, 1.78, 0], r: 0 }], 7);
  return { near: to.build() };
}

// A squared post with a cap of snow on it.
function post() {
  const to = sketch(), half = 0.065, top = 1.12;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  corners.forEach(([x, z], k) => {
    const [x2, z2] = corners[(k + 1) % 4], n = unit([x + x2, 0, z + z2]);
    const v = [[x, -0.5, z, 0], [x2, -0.5, z2, 0.13], [x2, top, z2, 0.13], [x, top, z, 0]]
      .map(([a, y, b, u]) => to.vertex([a * half, y, b * half], { n, at: [y, u + k * 0.13] }));
    to.face(v[0], v[2], v[1]);
    to.face(v[0], v[3], v[2]);
  });
  const rim = [], n = 8;
  for (let k = 0; k < n; k++) {
    const a = k / n * TURN;
    rim.push(to.vertex([Math.sin(a) * 0.095, top - 0.015, Math.cos(a) * 0.095], { n: unit([Math.sin(a) * 0.5, 0.9, Math.cos(a) * 0.5]) }));
  }
  const peak = to.vertex([0.01, top + 0.085, 0], { n: [0, 1, 0] });
  for (let k = 0; k < n; k++) to.face(rim[k], rim[(k + 1) % n], peak);
  return { near: to.build() };
}

// {kind: [{near, far, shade}]}, by variant. Only trees have `far`, for the distance,
// and `shade`, for the shadow map.
export const createPlants = () => ({
  pine: [0, 1, 2].map(pine), dead: [deadTree()], rock: [0, 1, 2].map(rock), grass: [0, 1].map(grass),
  pole: [pole()], post: [post()],
});
