// The built things: a covered bridge, the hamlet's cabins, stone walls and the two
// gantries. Where they stand comes from planStructures(); this gives them shape.
//
// Parts are laid out in a building's own frame, +Z being its front (or down the road)
// and +X its left, then merged into one mesh per material. Uvs are in metres, u along
// the grain, and start somewhere else on every part so that no two boards match.

import { Box3, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Vector3 } from 'three/webgpu';
import { makeRng } from '../game/rng.js';
import { addStructureColliders, BRIDGE, CABINS, GANTRY, planStructures, WALL, wingOf } from '../game/scenery.js';
import { smooth } from '../game/terrain.js';
import { GANTRY_LAMP } from './headlights.js';
import { FADE } from './materials.js';
import { freeze } from './scatter.js';

const v = new Vector3(), n = new Vector3();
const at = (x, y, z) => new Matrix4().setPosition(x, y, z);
const turnZ = angle => new Matrix4().makeRotationZ(angle);
const turnX = angle => new Matrix4().makeRotationX(angle);
const standing = ({ x, y, z, heading }) => new Matrix4().makeRotationY(heading).setPosition(x, y, z);

// Collects faces by material. `sky` on the indoor materials is how much daylight gets
// to a point, from (x, y, z) in the building's frame.
function workshop(rng, sky = () => 1) {
  const parts = new Map(); // material name -> arrays
  let frame = new Matrix4(); // the building's place in the world

  const bin = name => {
    if (!parts.has(name)) parts.set(name, { position: [], normal: [], uv: [], sky: [], snowy: [], index: [] });
    return parts.get(name);
  };

  const put = (to, p, normal, uv, snowy = 0) => {
    to.sky.push(sky(p.x, p.y, p.z));
    p.applyMatrix4(frame);
    to.position.push(p.x, p.y, p.z);
    normal.transformDirection(frame);
    to.normal.push(normal.x, normal.y, normal.z);
    to.uv.push(...uv);
    to.snowy.push(snowy);
    return to.position.length / 3 - 1;
  };

  // A block of size [w, h, d] centred on `where`, a Matrix4. `grain` is the axis that u
  // runs along, 0, 1 or 2; `pieces` cuts it along z so that light can vary.
  function block(name, [w, h, d], where, { grain = w >= h && w >= d ? 0 : h >= d ? 1 : 2, pieces = 1 } = {}) {
    const to = bin(name), half = [w / 2, h / 2, d / 2], shift = [rng() * 9, rng() * 9];
    for (let axis = 0; axis < 3; axis++) for (const side of [1, -1]) {
      const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
      const along = grain === axis ? a : grain, across = 3 - axis - along;
      const cuts = axis === 2 ? 1 : pieces;
      for (let k = 0; k < cuts; k++) {
        const corner = (i, j) => {
          const p = [0, 0, 0], normal = [0, 0, 0];
          p[axis] = side * half[axis];
          p[a] = i * half[a];
          p[b] = j * half[b];
          if (cuts > 1) p[2] = half[2] * (2 * (k + (p[2] > 0 ? 1 : 0)) / cuts - 1);
          normal[axis] = side;
          const uv = [p[along] + shift[0] + axis * 0.37, p[across] + shift[1] + side * 0.61];
          return put(to, v.set(...p).applyMatrix4(where).clone(), n.set(...normal).transformDirection(where).clone(), uv);
        };
        const [p, q, r, s] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
        if (side > 0) to.index.push(p, q, r, p, r, s);
        else to.index.push(p, r, q, p, s, r);
      }
    }
  }

  // The triangle under a roof: a prism `thick` deep, standing on y = 0.
  function gable(name, halfWidth, rise, thick, where, grain = 1) {
    const to = bin(name), shift = [rng() * 9, rng() * 9];
    const outline = [[halfWidth, 0], [0, rise], [-halfWidth, 0]];
    for (const side of [1, -1]) {
      const [a, b, c] = outline.map(([x, y]) => put(
        to, v.set(x, y, side * thick / 2).applyMatrix4(where).clone(), n.set(0, 0, side).transformDirection(where).clone(),
        grain ? [y + shift[0], x + shift[1]] : [x + shift[0], y + shift[1]]));
      if (side > 0) to.index.push(a, b, c);
      else to.index.push(a, c, b);
    }
  }

  // A sheet from a grid of points: point(i, k) gives {p, uv, snowy}. Normals are smooth.
  function sheet(name, columns, rows, point) {
    const to = bin(name), grid = [];
    for (let i = 0; i <= columns; i++) for (let k = 0; k <= rows; k++) grid.push(point(i, k));
    const g = (i, k) => grid[Math.max(0, Math.min(columns, i)) * (rows + 1) + Math.max(0, Math.min(rows, k))];
    const ids = grid.map((spot, m) => {
      const i = Math.floor(m / (rows + 1)), k = m % (rows + 1);
      const a = g(i + 1, k).p, b = g(i - 1, k).p, c = g(i, k + 1).p, d = g(i, k - 1).p;
      n.crossVectors(new Vector3(c[0] - d[0], c[1] - d[1], c[2] - d[2]), new Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2])).normalize();
      return put(to, v.set(...spot.p).clone(), n.clone(), spot.uv ?? [spot.p[0], spot.p[2]], spot.snowy);
    });
    for (let i = 0; i < columns; i++) for (let k = 0; k < rows; k++) {
      const p = ids[i * (rows + 1) + k], q = ids[(i + 1) * (rows + 1) + k];
      to.index.push(p, p + 1, q, q, p + 1, q + 1);
    }
  }

  return {
    block, gable, sheet,
    place(matrix, dark = () => 1) { frame = matrix; sky = dark; },
    // One mesh per material.
    finish(name, materials) {
      const group = new Group();
      group.name = name;
      for (const [look, part] of parts) {
        const geometry = new BufferGeometry();
        for (const [key, items] of [['position', 3], ['normal', 3], ['uv', 2]]) {
          geometry.setAttribute(key, new BufferAttribute(new Float32Array(part[key]), items));
        }
        if (look === 'indoors' || look === 'deck') geometry.setAttribute('sky', new BufferAttribute(new Float32Array(part.sky), 1));
        if (look === 'deck') geometry.setAttribute('snowy', new BufferAttribute(new Float32Array(part.snowy), 1));
        geometry.setIndex(part.index);
        geometry.computeBoundingSphere();
        const mesh = new Mesh(geometry, materials[look]);
        mesh.name = `${name} ${look}`;
        mesh.castShadow = look !== 'window' && look !== 'deck' && look !== 'floodlight';
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      return group;
    },
  };
}

// A little unevenness, the same at the same place.
const lumps = (x, z) => Math.sin(x * 1.7 + z * 0.6) * 0.5 + Math.sin(z * 2.3 - x * 0.9) * 0.3 + Math.sin(x * 4.1 + z * 3.7) * 0.2;

// A pitched roof with its ridge along z, its eaves at y = 0: slates, and snow lying
// thick on them. `half` and `long` are half its width and length, overhangs included.
function roof(shop, half, rise, long, where, { depth = 0.3, lining = null } = {}) {
  const slope = Math.atan2(rise, half), side = Math.hypot(half, rise);
  for (const s of [1, -1]) {
    const tilted = new Matrix4().multiplyMatrices(where, at(s * half / 2, rise / 2, 0)).multiply(turnZ(-s * slope));
    shop.block('roofing', [side + 0.06, 0.12, long * 2], tilted, { grain: 2 });
    if (lining) shop.block(lining, [side - 0.1, 0.06, long * 2 - 0.1], tilted.clone().multiply(at(0, -0.095, 0)), { grain: 2, pieces: 10 });
  }
  const columns = 14, rows = Math.max(8, Math.round(long * 1.5));
  shop.sheet('snowCap', columns, rows, (i, k) => {
    const a = i / columns * 2 - 1, b = k / rows * 2 - 1;
    // Rounded over at every edge, bulging at the eaves, thinner on the ridge.
    const edge = Math.min(1 - Math.abs(a), (1 - Math.abs(b)) * long / half);
    const full = Math.sqrt(smooth(edge / 0.22));
    const x = a * (half + 0.1), z = b * (long + 0.07);
    const y = rise * (1 - Math.abs(x) / half) + 0.05 + full * depth * (0.95 + 0.22 * lumps(x, z)) * (1 - 0.2 * smooth(1 - Math.abs(a) * 5));
    return { p: v.set(x, y - (edge <= 0 ? 0.03 : 0), z).applyMatrix4(where).toArray() };
  });
}

// ---- Cabins ----

function cabin(shop, plan, terrain, rng, lamps) {
  const { hw, hd, wall } = CABINS[plan.variant];
  const wood = plan.variant === 0 || rng() < 0.3 ? 'cladding' : 'timber';
  const place = standing(plan);
  shop.place(place);
  const floor = 0.35;

  const deep = plan.y - plan.low + 1;
  shop.block('stone', [hw * 2 + 0.16, deep + floor, hd * 2 + 0.16], at(0, (floor - deep) / 2, 0), { grain: 0 });
  // Boards lie across the walls; the corners are posts.
  for (const s of [1, -1]) {
    shop.block(wood, [hw * 2, wall, 0.14], at(0, floor + wall / 2, s * (hd - 0.07)), { grain: 0 });
    shop.block(wood, [0.14, wall, hd * 2 - 0.28], at(s * (hw - 0.07), floor + wall / 2, 0), { grain: 2 });
    for (const t of [1, -1]) shop.block('timber', [0.2, wall, 0.2], at(s * (hw - 0.05), floor + wall / 2, t * (hd - 0.05)));
  }

  // The ridge runs across the front, or from front to back on the narrow cabins.
  const turned = plan.variant === 1 ? new Matrix4() : new Matrix4().makeRotationY(Math.PI / 2);
  const [span, length] = plan.variant === 1 ? [hw, hd] : [hd, hw];
  const pitch = 0.82, over = 0.55, top = floor + wall;
  const up = at(0, top - over * pitch + 0.06, 0).multiply(turned);
  roof(shop, span + over, (span + over) * pitch, length + 0.5, up, { depth: 0.34 });
  for (const s of [1, -1]) shop.gable(wood, span, span * pitch, 0.14, at(0, top, 0).multiply(turned).multiply(at(0, 0, s * (length - 0.07))));

  const chimney = { x: span * 0.45, z: length * (rng() < 0.5 ? 0.5 : -0.5), y: top + span * pitch + 0.25 };
  const flue = at(0, 0, 0).multiply(turned).multiply(at(chimney.x, chimney.y - 0.65, chimney.z));
  shop.block('stone', [0.62, 1.7, 0.62], flue, { grain: 0 });

  // Openings stand proud of the wall by a hair. `face` is which side: 0 front, then
  // round to the left.
  const opening = (face, x, y, w, h, lit) => {
    const spin = new Matrix4().makeRotationY(face * Math.PI / 2);
    const out = face % 2 ? hw : hd;
    const on = (dx, dy, dz) => spin.clone().multiply(at(x + dx, y + dy, out + dz));
    shop.block(lit ? 'window' : 'indoors', [w, h, 0.03], on(0, 0, 0.01), { grain: 1 });
    for (const s of [1, -1]) {
      shop.block('timber', [0.09, h + 0.18, 0.08], on(s * (w / 2 + 0.045), 0, 0.03));
      shop.block('timber', [w + 0.28, 0.09, s < 0 ? 0.16 : 0.08], on(0, s * (h / 2 + 0.045), s < 0 ? 0.06 : 0.03));
    }
    if (!lit) return;
    shop.block('timber', [0.045, h, 0.05], on(0, 0, 0.03));
    shop.block('timber', [w, 0.045, 0.05], on(0, h * 0.12, 0.03));
    const p = v.setFromMatrixPosition(new Matrix4().multiplyMatrices(place, on(0, 0, 0.1))).clone();
    const d = n.set(0, 0, 1).transformDirection(spin).transformDirection(place);
    lamps.push({ x: p.x, z: p.z, dx: d.x, dz: d.z });
  };
  const doorX = hw * (rng() < 0.5 ? -0.42 : 0.42), sill = floor + 1.45;
  opening(0, doorX, floor + 1.02, 0.95, 2.04, false);
  opening(0, -doorX * 0.95, sill, 1.15, 1.05, true);
  if (hw > 4) opening(0, -Math.sign(doorX) * hw * 0.78, sill, 0.8, 1.05, true);
  for (const face of [1, 3]) opening(face, hd * 0.25 * (rng() < 0.5 ? 1 : -1), sill, 1, 1.05, rng() < 0.75);
  shop.block('stone', [1.5, 0.5, 0.9], at(doorX, floor - 0.3, hd + 0.45), { grain: 0 });
}

// ---- Bridge ----

const DARK = 0.22; // the share of daylight in the middle of the bridge

function coveredBridge(shop, { bridge }, terrain) {
  const { half } = bridge;
  const { wall, thick, eaves } = BRIDGE;
  // Daylight comes in at the ends and through the open band along both sides.
  const inside = (x, y, z) => {
    const end = smooth(1 - (half - Math.abs(z)) / 9);
    return Math.min(1, DARK + 0.12 * smooth(1 - Math.abs(y - 2.3) / 2) + (1 - DARK) * end * 0.85);
  };
  shop.place(standing(bridge), inside);

  // The deck lies on the road's own surface, a finger's breadth up: enough to hide the
  // snow under it and too little to feel.
  const rows = 40;
  shop.sheet('deck', 6, rows, (i, k) => {
    const x = -(wall + 0.05) + (wall + 0.05) * 2 * i / 6, z = -half - 0.1 + (half + 0.1) * 2 * k / rows;
    const end = Math.max(0, 1 - (half - Math.abs(z)) / 6);
    // Swept clear where the wheels run, drifted up along the walls.
    return { p: [x, 0.012, z], uv: [x + 4, z], snowy: end * 1.05 + 0.34 * smooth((Math.abs(x) - 2.6) / 1.1) * (0.35 + end) };
  });

  const bays = 10, bay = half * 2 / bays;
  const z = i => -half + i * bay;
  for (const s of [1, -1]) {
    const face = s * (wall + 0.04), outer = s * (wall + thick - 0.06);
    for (let i = 0; i < bays; i++) {
      const middle = z(i) + bay / 2;
      shop.block('indoors', [0.08, 1.15, bay], at(face, 0.575, middle), { grain: 2 });
      shop.block('indoors', [0.08, 0.8, bay], at(face, eaves - 0.4, middle), { grain: 2 });
      // Crossed braces in the open band.
      const tall = eaves - 0.8 - 1.15, lean = Math.atan2(tall, bay - 0.24);
      for (const t of [1, -1]) {
        shop.block('indoors', [0.09, 0.15, Math.hypot(tall, bay - 0.24)],
          at(s * (wall + 0.1 + (t > 0 ? 0.09 : 0)), 1.15 + tall / 2, middle).multiply(turnX(t * lean)), { grain: 2 });
      }
    }
    for (let i = 0; i <= bays; i++) shop.block('indoors', [0.24, eaves, 0.26], at(s * (wall + 0.14), eaves / 2, z(i)));
    shop.block('cladding', [0.1, 1.3, half * 2], at(outer, 0.5, 0), { grain: 1 });
    shop.block('cladding', [0.1, 0.9, half * 2], at(outer, eaves - 0.4, 0), { grain: 1 });
    shop.block('timber', [thick + 0.22, 0.14, half * 2 + 0.1], at(s * (wall + thick / 2 + 0.03), 1.2, 0), { grain: 2 });
    shop.block('timber', [0.7, 0.34, half * 2 + 0.2], at(s * (wall + 0.25), -0.2, 0), { grain: 2 });

    // Stone up both sides from the gully's floor, closing the space below the deck.
    // It leans outwards a little further out than the ground behind it.
    const strip = 20, top = [s * (wall + 0.4), -0.06], foot = [s * 5.5, -5.9];
    shop.sheet('stone', 2, strip, (i, k) => {
      const t = s > 0 ? i / 2 : 1 - i / 2, along = -half - 0.1 + (half + 0.1) * 2 * k / strip;
      return { p: [top[0] + (foot[0] - top[0]) * t, top[1] + (foot[1] - top[1]) * t, along], uv: [along + s * 3.1, -t * 6.1] };
    });
    for (const u of [-9, -3, 3, 9]) {
      shop.block('stone', [1.1, 5.9, 1.3], at(s * 5.15, -3.15, u).multiply(turnZ(s * 0.2)), { grain: 2 });
      // Struts from the stonework out to the eaves of the wall.
      shop.block('timber', [0.2, 2.6, 0.2], at(s * (wall + 0.85), -1.05, u).multiply(turnZ(-s * 0.32)));
    }
  }
  for (let i = 0; i <= bays; i++) {
    shop.block('indoors', [wall * 2 + 0.4, 0.26, 0.2], at(0, eaves - 0.05, z(i)));
  }

  const over = 0.75, span = wall + thick, pitch = 0.68;
  roof(shop, span + over, (span + over) * pitch, half + 0.55, at(0, eaves - over * pitch + 0.1, 0), { depth: 0.38, lining: 'indoors' });
  for (const s of [1, -1]) {
    shop.gable('cladding', span, span * pitch, 0.12, at(0, eaves, s * (half + 0.06)));
    shop.gable('indoors', span - 0.1, (span - 0.1) * pitch, 0.06, at(0, eaves, s * (half - 0.04)));
    shop.block('timber', [span * 2 + 0.1, 0.34, 0.2], at(0, eaves - 0.02, s * (half + 0.1)));
    for (const t of [1, -1]) shop.block('timber', [0.34, eaves, 0.3], at(t * (wall + 0.17), eaves / 2, s * (half + 0.08)));
  }

  // Wing walls, in the world's frame since they follow the ground.
  shop.place(new Matrix4());
  const cos = Math.cos(bridge.heading), sin = Math.sin(bridge.heading);
  for (const side of [1, -1]) for (const end of [1, -1]) {
    const { from, to } = wingOf(side, end, bridge);
    const steps = 8, line = [];
    for (let i = 0; i <= steps; i++) {
      const lateral = from.lateral + (to.lateral - from.lateral) * i / steps, u = from.u + (to.u - from.u) * i / steps;
      const x = bridge.x + lateral * cos + u * sin, zz = bridge.z - lateral * sin + u * cos;
      line.push({ x, z: zz, y: Math.max(terrain.height(x, zz), i < 2 ? bridge.y - 0.1 : -Infinity) });
    }
    stoneWall(shop, line, { deep: 1.4 });
  }
}

// ---- Walls ----

// A dry stone wall along points {x, y, z} on the ground, rounded over with snow.
function stoneWall(shop, line, { deep = 0.5, half = WALL.half, height = WALL.height } = {}) {
  // Points at both ends and every metre or so between, with the direction across.
  const spots = [];
  let run = Math.abs(line[0].x * 0.37 + line[0].z * 0.21) % 17; // each wall starts elsewhere on the stone
  line.forEach((p, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (i) run += Math.hypot(p.x - line[i - 1].x, p.z - line[i - 1].z);
    spots.push({ ...p, run, ax: (b.z - a.z) / d, az: -(b.x - a.x) / d, tall: height * (1 + 0.07 * lumps(p.x * 0.8, p.z * 0.8)) });
  });
  const first = spots[0], last = spots.at(-1);
  // Its outline from one foot over the top to the other, as [across, up].
  const outline = [[-half - 0.05, -deep], [-half + 0.03, 1], [half - 0.03, 1], [half + 0.05, -deep]];
  for (let part = 0; part < 3; part++) shop.sheet('stone', 1, spots.length - 1, (i, k) => {
    const s = spots[k], [w, h] = outline[part + 1 - i], y = h === 1 ? s.tall : h;
    return { p: [s.x + s.ax * w, s.y + y, s.z + s.az * w], uv: [s.run, part === 1 ? w + 5 : y] };
  });
  for (const [s, side] of [[first, -1], [last, 1]]) shop.sheet('stone', 1, 1, (i, k) => {
    const w = (side > 0 ? 1 - 2 * i : 2 * i - 1) * half, y = k ? s.tall : -deep;
    return { p: [s.x + s.ax * w, s.y + y, s.z + s.az * w], uv: [s.run + w, y] };
  });
  const columns = 6, rows = (spots.length - 1) * 3;
  shop.sheet('snowCap', columns, rows, (i, k) => {
    const f = k / 3, m = Math.min(spots.length - 2, Math.floor(f)), t = f - m, a = spots[m], b = spots[m + 1];
    const mix = key => a[key] + (b[key] - a[key]) * t;
    const c = 1 - i / columns * 2, end = Math.min(k, rows - k) / 1.5;
    const x = mix('x'), z = mix('z');
    const full = Math.sqrt(Math.max(0, 1 - c * c)) * Math.sqrt(smooth(end));
    const w = c * (half + 0.05);
    return { p: [x + mix('ax') * w, mix('y') + mix('tall') - 0.03 + full * (0.26 + 0.08 * lumps(x * 1.5, z * 1.5)), z + mix('az') * w] };
  });
}

// ---- Gantries ----

// Letters on a grid of five by seven, a row to a number, the left column highest.
const LETTERS = {
  A: [14, 17, 17, 31, 17, 17, 17], F: [31, 16, 16, 30, 16, 16, 16], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], N: [17, 25, 21, 21, 19, 17, 17], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
};

function gantry(shop, plan, terrain) {
  shop.place(standing(plan));
  const { leg, clear } = GANTRY, tall = 1.25, cell = 0.13;
  for (const s of [1, -1]) {
    const ground = terrain.height(plan.x + s * leg * Math.cos(plan.heading), plan.z - s * leg * Math.sin(plan.heading)) - plan.y;
    const foot = ground - 0.4, top = clear + tall + 0.1;
    // Four tubes, braced.
    for (const dx of [0.17, -0.17]) for (const dz of [0.17, -0.17]) shop.block('paintedMetal', [0.07, top - foot, 0.07], at(s * leg + dx, (top + foot) / 2, dz));
    for (let y = ground + 0.35, k = 0; y < top - 0.4; y += 0.6, k++) {
      for (const dz of [0.17, -0.17]) shop.block('paintedMetal', [0.62, 0.035, 0.035], at(s * leg, y, dz).multiply(turnZ(k % 2 ? 0.95 : -0.95)));
      for (const dx of [0.17, -0.17]) shop.block('paintedMetal', [0.035, 0.035, 0.62], at(s * leg + dx, y, 0).multiply(turnX(k % 2 ? 0.95 : -0.95)));
    }
    shop.block('stone', [0.95, 0.75, 0.95], at(s * leg, ground - 0.02, 0), { grain: 0 });
  }
  for (const y of [clear + 0.05, clear + tall]) for (const dz of [0.17, -0.17]) {
    shop.block('paintedMetal', [leg * 2 + 0.4, 0.07, 0.07], at(0, y, dz));
  }
  shop.block('paintedDark', [leg * 2 - 0.5, tall - 0.12, 0.16], at(0, clear + tall / 2 + 0.03, 0));
  // Floodlights on arms, held out so that they light the sign and the road under it.
  const [aside, height, before] = GANTRY_LAMP;
  for (const s of [1, -1]) {
    shop.block('paintedDark', [0.05, 0.05, -before], at(s * aside, height + 0.1, before / 2));
    shop.block('paintedDark', [0.62, 0.1, 0.24], at(s * aside, height + 0.07, before));
    shop.block('floodlight', [0.54, 0.05, 0.18], at(s * aside, height, before));
  }
  // Readers face down the road, so words run from +X to -X.
  const word = plan.name.toUpperCase(), wide = word.length * 6 - 1;
  [...word].forEach((letter, i) => LETTERS[letter].forEach((bits, row) => {
    for (let k = 0; k < 5; k++) {
      if (!(bits >> (4 - k) & 1)) continue;
      shop.block('paintedWhite', [cell, cell, 0.03], at((wide / 2 - i * 6 - k - 0.5) * cell, clear + tall / 2 + 0.03 + (3 - row) * cell, -0.09));
    }
  }));
  // Chequers either side of the word at the finish, stripes at the start.
  const from = wide * cell / 2 + 0.35, to = leg - 0.35, step = 0.18;
  for (const s of [1, -1]) for (let x = from, i = 0; x + step <= to; x += step, i++) for (let row = 0; row < 6; row++) {
    if (plan.name === 'finish' ? (i + row) % 2 : (i + row) % 6 > 2) continue;
    shop.block(plan.name === 'finish' ? 'paintedWhite' : 'paintedMetal', [step, step, 0.03], at(s * (x + step / 2), clear + tall / 2 + 0.03 + (row - 2.5) * step, -0.09));
  }
}

// Builds every structure and adds its colliders. The group's userData has the `plan`,
// and `lamps`, the lit windows as bakeTreeShade() takes them. Besides what a Group has
// it gets update(cameraPos), to call once a frame, which hides what is too far off, and
// dispose(), which frees the shapes but not the materials.
export function buildStructures(stage, terrain, materials, colliders) {
  const plan = planStructures(stage, terrain);
  addStructureColliders(plan, colliders);
  const rng = makeRng(`building:${stage.code}`);
  const group = new Group();
  group.name = 'structures';
  const lamps = [];
  const build = (name, make) => {
    const shop = workshop(rng);
    make(shop);
    group.add(shop.finish(name, materials));
  };

  build('bridge', shop => coveredBridge(shop, plan, terrain));
  build('hamlet', shop => { for (const c of plan.cabins) cabin(shop, c, terrain, rng, lamps); });
  const line = pieces => [
    ...pieces.map(p => ({ x: p.x - p.half * Math.sin(p.heading), z: p.z - p.half * Math.cos(p.heading), y: p.y0 })),
    { x: pieces.at(-1).x + pieces.at(-1).half * Math.sin(pieces.at(-1).heading), z: pieces.at(-1).z + pieces.at(-1).half * Math.cos(pieces.at(-1).heading), y: pieces.at(-1).y1 },
  ];
  const [h0] = stage.features.hamlet;
  build('hamlet walls', shop => { for (const w of plan.walls) if (w.s0 > h0 - 60) stoneWall(shop, line(w.pieces)); });
  for (const w of plan.walls) if (w.s0 <= h0 - 60) build('field wall', shop => stoneWall(shop, line(w.pieces)));
  for (const g of plan.gantries) build(`${g.name} gantry`, shop => gantry(shop, g, terrain));

  group.userData = { plan, lamps };
  freeze(group);
  const boxes = group.children.map(building => new Box3().setFromObject(building));
  return Object.assign(group, {
    update({ x, z }) {
      group.children.forEach((building, i) => {
        const { min, max } = boxes[i];
        building.visible = Math.hypot(Math.max(min.x - x, 0, x - max.x), Math.max(min.z - z, 0, z - max.z)) < FADE.end[1];
      });
    },
    dispose() {
      group.traverse(mesh => mesh.geometry?.dispose());
    },
  });
}
