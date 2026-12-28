// Draws the scenery: one InstancedMesh per kind, variant and square of ground.
//
// Trees have two levels of detail. The full ones reach FADE.detail and the simple
// ones start there; in between a tree is drawn as both, each taking some of the
// pixels. Beyond MERGE squares are drawn four at a time. Each mesh holds only the
// trees it has to draw, chosen again as the viewer moves and turns: those in view, and
// for the shadow map those whose shadows are. Everything else is drawn close by only,
// and sinks into the snow at the end of its range.
//
// The lake mirrors a list of its own, of simple trees only: the camera under the ice
// sees other trees than the one above it.

import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3 } from 'three/webgpu';
import { leanOf, SINK } from '../game/scenery.js';
import { REFLECTED_LAYER } from './lake.js';
import { FADE } from './materials.js';
import { createPlants, PINE_HEIGHTS, PINE_REACH } from './plants.js';
import { BOX } from './shadowBox.js';
import { SHADOW_LAYER } from './softShadow.js';

const CHUNK = 100, MERGE = 240;
const STEP = 1.5; // metres the viewer moves before the trees are chosen again
const TURN = 4 * Math.PI / 180; // and how far they turn
const SLACK = STEP + 0.5;
const SWAY = 1; // metres a treetop may lean in the wind
const TREES = ['pine', 'dead'];
const SMALL = ['rock', 'grass', 'pole', 'post'];
const CASTS = ['rock', 'pole', 'post'];

// Stands things on the ground as it is drawn. Far from the road the mesh is coarse
// and can be metres off terrain.height(), which would leave trees in the air.
export function settle(placements, ground) {
  const CELL = 16, cells = new Map();
  const key = (ix, iz) => (ix + 32768) * 65536 + iz + 32768;
  for (const [kind, list] of Object.entries(placements)) for (const p of list) {
    const k = key(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
    const thing = { p, sunk: SINK[kind] * p.scale };
    if (cells.has(k)) cells.get(k).push(thing);
    else cells.set(k, [thing]);
  }
  ground.traverse(mesh => {
    if (!mesh.isMesh || mesh.name === 'road') return;
    const at = mesh.geometry.getAttribute('position').array, index = mesh.geometry.index.array;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
      const ax = at[a], az = at[a + 2], bx = at[b] - ax, bz = at[b + 2] - az, cx = at[c] - ax, cz = at[c + 2] - az;
      const area = bx * cz - bz * cx;
      if (area === 0) continue;
      const ix1 = Math.floor((ax + Math.max(0, bx, cx)) / CELL), iz1 = Math.floor((az + Math.max(0, bz, cz)) / CELL);
      for (let ix = Math.floor((ax + Math.min(0, bx, cx)) / CELL); ix <= ix1; ix++) {
        for (let iz = Math.floor((az + Math.min(0, bz, cz)) / CELL); iz <= iz1; iz++) {
          for (const { p, sunk } of cells.get(key(ix, iz)) ?? []) {
            const px = p.x - ax, pz = p.z - az;
            const u = (px * cz - pz * cx) / area, v = (bx * pz - bz * px) / area;
            if (u >= 0 && v >= 0 && u + v <= 1) p.y = at[a + 1] + u * (at[b + 1] - at[a + 1]) + v * (at[c + 1] - at[a + 1]) - sunk;
          }
        }
      }
    }
  });
}

// The trees as bakeTreeShade() wants them.
export const treeOutlines = ({ pine, dead }) => [
  ...pine.map(p => ({ x: p.x, z: p.z, height: PINE_HEIGHTS[p.variant] * p.scale, reach: PINE_REACH[p.variant] * p.scale })),
  ...dead.map(p => ({ x: p.x, z: p.z, height: 6 * p.scale, reach: 0.4 })),
];

const matrix = new Matrix4(), turn = new Quaternion(), tilt = new Quaternion(), size = new Vector3(), place = new Vector3(), axis = new Vector3();
const UP = new Vector3(0, 1, 0);

// A list of placements as instance data: a matrix and a root each. `reach` and `top`
// are how far each goes out from its root, and the height it goes up to.
function lay(kind, list, { boundingBox: { min, max } }) {
  const matrices = new Float32Array(list.length * 16), roots = new Float32Array(list.length * 4);
  const reach = new Float32Array(list.length), top = new Float32Array(list.length);
  const wide = Math.hypot(Math.max(-min.x, max.x), Math.max(-min.z, max.z));
  list.forEach((p, i) => {
    const { chance } = p, lean = leanOf(kind, p);
    tilt.setFromAxisAngle(axis.set(lean.x, 0, lean.z), lean.angle);
    turn.setFromAxisAngle(UP, p.rot).premultiply(tilt);
    size.setScalar(p.scale);
    if (kind === 'pine') size.y *= 0.88 + 0.26 * (chance * 13.3 % 1);
    matrix.compose(place.set(p.x, p.y, p.z), turn, size).toArray(matrices, i * 16);
    roots.set([p.x, p.y, p.z, chance], i * 4);
    reach[i] = wide * p.scale + max.y * size.y * Math.sin(lean.angle) + SWAY;
    top[i] = p.y + max.y * size.y + wide * p.scale * Math.sin(lean.angle);
  });
  return { count: list.length, matrices, roots, reach, top };
}

// The outline on the ground of everything in some instance data, and a sphere round it.
function measure(sets) {
  const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  let low = Infinity, high = -Infinity, wide = 0;
  for (const { count, roots, reach, top } of sets) for (let i = 0; i < count; i++) {
    const x = roots[i * 4], y = roots[i * 4 + 1], z = roots[i * 4 + 2];
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
    box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z);
    low = Math.min(low, y); high = Math.max(high, top[i]);
    wide = Math.max(wide, reach[i]);
  }
  const centre = new Vector3((box.x0 + box.x1) / 2, (low + high) / 2, (box.z0 + box.z1) / 2);
  const half = new Vector3((box.x1 - box.x0) / 2 + wide, (high - low) / 2 + 1, (box.z1 - box.z0) / 2 + wide);
  return { ...box, x: centre.x, z: centre.z, round: Math.hypot(half.x, half.z), sphere: new Sphere(centre, half.length()) };
}

// The nearest and furthest the box can be from a point on the ground.
function range(box, x, z) {
  const near = Math.hypot(Math.max(box.x0 - x, 0, x - box.x1), Math.max(box.z0 - z, 0, z - box.z1));
  const far = Math.hypot(Math.max(x - box.x0, box.x1 - x), Math.max(z - box.z0, box.z1 - z));
  return { near, far };
}

// What the camera sees, from above: a wedge of ground, wide enough to last until the
// next time. It takes no account of height, so it holds for a reflection too.
function lookFrom(camera) {
  camera.updateWorldMatrix(true, false);
  const m = camera.matrixWorld.elements, p = camera.projectionMatrix.elements;
  const x = m[12], z = m[14], heading = Math.atan2(-m[8], -m[10]);
  const ahead = [Math.sin(heading), Math.cos(heading)];
  let half = 0;
  for (const u of [-1, 1]) for (const v of [-1, 1]) {
    const cx = u / p[0], cy = v / p[5];
    const dx = m[0] * cx + m[4] * cy - m[8], dz = m[2] * cx + m[6] * cy - m[10];
    half = Math.max(half, Math.abs(Math.atan2(dx * ahead[1] - dz * ahead[0], dx * ahead[0] + dz * ahead[1])));
  }
  return { x, z, heading, half };
}

// Tests a circle on the ground, or one drawn along from (x, z) to (x2, z2), against it.
function wedge({ x, z, heading, half }) {
  const open = half + TURN;
  if (open > 1.5) return () => true; // looking up or down, or very wide
  const [ax, az, bx, bz] = [
    Math.sin(heading + open - Math.PI / 2), Math.cos(heading + open - Math.PI / 2),
    Math.sin(heading - open + Math.PI / 2), Math.cos(heading - open + Math.PI / 2)];
  return (px, pz, r, px2 = px, pz2 = pz) =>
    Math.max((px - x) * ax + (pz - z) * az, (px2 - x) * ax + (pz2 - z) * az) > -r - SLACK &&
    Math.max((px - x) * bx + (pz - z) * bz, (px2 - x) * bx + (pz2 - z) * bz) > -r - SLACK;
}

// Tells which trees can put a shadow where it is seen. A shadow runs straight away
// from the sun: it has to pass through the box the map covers, and through the wedge.
function shadowsSeen(sun, sees) {
  const at = sun.target.position, to = place.copy(sun.position).sub(at).normalize();
  const flat = Math.hypot(to.x, to.z), sx = to.x / flat, sz = to.z / flat, sy = to.y;
  const LOWER = 10; // metres the ground may fall away below the tree or the road
  const MOVE = SLACK + 5; // how far the box can move before the next time
  return ({ roots, reach, top }, i) => {
    const x = roots[i * 4], y = roots[i * 4 + 1], z = roots[i * 4 + 2], r = reach[i];
    const dx = x - at.x, dz = z - at.z;
    if (Math.abs(dx * sz - dz * sx) > BOX.half + r + MOVE) return false;
    // How high it is in the box, up the light's own axis.
    const level = -(dx * sx + dz * sz) * sy, spare = (r + MOVE) * sy + 1;
    if (level + (top[i] - at.y) * flat < -BOX.below - spare || level + (y - at.y) * flat > BOX.above + spare) return false;
    const long = (top[i] - Math.min(y, at.y) + LOWER) * flat / sy;
    return sees(x, z, r, x - sx * long, z - sz * long);
  };
}

// Sorts a kind's placements into squares, {x, z, variants: [list, ...]}.
function squares(list, cell) {
  const found = new Map();
  for (const p of list) {
    const x = Math.floor(p.x / cell), z = Math.floor(p.z / cell), key = `${x},${z}`;
    if (!found.has(key)) found.set(key, { x, z, variants: [] });
    (found.get(key).variants[p.variant] ??= []).push(p);
  }
  return [...found.values()];
}

function instanced(name, geometry, material, { count, matrices, roots }, sphere) {
  const mesh = new InstancedMesh(geometry, material, 0);
  mesh.instanceMatrix = new InstancedBufferAttribute(matrices, 16);
  mesh.root = new InstancedBufferAttribute(roots, 4);
  mesh.count = count;
  mesh.name = name;
  mesh.boundingSphere = sphere;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// A mesh that shows a changing choice from `data`. With `sorted` the nearest come
// first, so that they hide the rest before those are shaded.
function chosen(name, geometry, material, data, sphere, sorted = false) {
  const own = { count: 0, matrices: new Float32Array(data.matrices), roots: new Float32Array(data.roots) };
  const mesh = instanced(name, geometry, material, own, sphere);
  mesh.visible = false;
  const away = new Float32Array(data.count), shown = new Int32Array(data.count).map((_, i) => i);
  let order = [], held = data.count; // the buffers start with everything, in order
  // Shows the trees that `keep(i)` lets through.
  const show = (x, z, keep) => {
    order.length = 0;
    for (let i = 0; i < data.count; i++) if (keep(i)) order.push(i);
    if (sorted) {
      for (const i of order) away[i] = Math.hypot(data.roots[i * 4] - x, data.roots[i * 4 + 2] - z);
      order.sort((a, b) => away[a] - away[b]);
    }
    mesh.count = order.length;
    mesh.visible = mesh.count > 0;
    if (order.length <= held && order.every((i, n) => shown[n] === i)) return;
    order.forEach((i, n) => {
      shown[n] = i;
      for (let k = 0; k < 16; k++) own.matrices[n * 16 + k] = data.matrices[i * 16 + k];
      for (let k = 0; k < 4; k++) own.roots[n * 4 + k] = data.roots[i * 4 + k];
    });
    held = order.length;
    for (const attribute of [mesh.instanceMatrix, mesh.root]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, held * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };
  const hide = () => {
    mesh.count = 0;
    mesh.visible = false;
  };
  // The same trees again in another material, drawn first.
  const depth = () => {
    const first = instanced(`${name} depth`, geometry, null, own, sphere);
    first.instanceMatrix = mesh.instanceMatrix;
    first.root = mesh.root;
    return first;
  };
  return { mesh, data, show, hide, depth };
}

// Works out where everything in a group is, once. After that it must not be moved.
export function freeze(group) {
  group.updateMatrixWorld(true);
  group.traverse(o => { o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false; });
}

// Returns {group, update, dispose}. Call update(camera, {sun, seconds, reflecting}) once a frame,
// before rendering and after followShadow(). `sun` is the light whose shadow map is
// drawn; without it every near tree casts. `seconds` drives the wind, and follows the
// page's clock if left out. `reflecting` says whether the lake's reflection is drawn, of
// the trees for which `mirrors(tree)` is true. dispose() frees the shapes and lists, not
// the materials.
export function buildScatter(placements, materials, mirrors = () => false) {
  const plants = createPlants();
  const { air } = materials;
  const group = new Group();
  group.name = 'scenery';

  // Trees: blocks of four squares, each square with its own near and far meshes.
  const blocks = new Map();
  for (const kind of TREES) for (const { x, z, variants } of squares(placements[kind], CHUNK)) {
    const key = `${Math.floor(x / 2)},${Math.floor(z / 2)}`;
    if (!blocks.has(key)) blocks.set(key, { chunks: new Map(), lists: {} });
    const { chunks, lists } = blocks.get(key);
    if (!chunks.has(`${x},${z}`)) chunks.set(`${x},${z}`, []);
    variants.forEach((list, variant) => {
      chunks.get(`${x},${z}`).push({ kind, variant, list });
      ((lists[kind] ??= [])[variant] ??= []).push(...list);
    });
  }
  const trees = [];
  for (const { chunks, lists } of blocks.values()) {
    const block = { whole: new Group(), chunks: [], far: [] };
    const laid = Object.entries(lists).flatMap(([kind, variants]) =>
      variants.map((list, variant) => ({ kind, plant: plants[kind][variant], data: lay(kind, list, plants[kind][variant].near) })));
    block.box = measure(laid.map(({ data }) => data));
    group.add(block.whole);
    laid.forEach(({ kind, plant, data }) => {
      const far = chosen(`${kind} block`, plant.far, null, data, block.box.sphere);
      far.mesh.renderOrder = -1;
      far.mesh.receiveShadow = true;
      block.whole.add(far.mesh);
      block.far.push(far);
    });
    for (const parts of chunks.values()) {
      const near = new Group();
      const sets = parts.map(({ kind, variant, list }) => ({ kind, plant: plants[kind][variant], data: lay(kind, list, plants[kind][variant].near) }));
      const box = measure(sets.map(({ data }) => data));
      group.add(near);
      block.chunks.push({
        near, box,
        parts: sets.map(({ kind, plant, data }) => {
          const full = chosen(kind, plant.near, null, data, box.sphere, true), simple = chosen(`${kind} far`, plant.far, null, data, box.sphere);
          const shade = chosen(`${kind} shadow`, plant.shade, materials.treeShadow, data, box.sphere);
          const first = full.depth();
          // Before the ground, much of which they hide.
          first.renderOrder = -2;
          full.mesh.renderOrder = simple.mesh.renderOrder = -1;
          full.mesh.receiveShadow = simple.mesh.receiveShadow = true;
          shade.mesh.castShadow = true;
          shade.mesh.layers.set(SHADOW_LAYER);
          near.add(first, full.mesh, simple.mesh, shade.mesh);
          return { full, first, simple, shade, data };
        }),
      });
    }
    trees.push(block);
  }

  // The lake's own trees, one mesh for each shape.
  const twins = [];
  for (const kind of TREES) plants[kind].forEach((plant, variant) => {
    const list = placements[kind].filter(p => p.variant === variant && mirrors(p));
    if (!list.length) return;
    const data = lay(kind, list, plant.near), twin = chosen(`${kind} reflected`, plant.far, materials.tree, data, measure([data]).sphere);
    twin.mesh.layers.set(REFLECTED_LAYER);
    twin.mesh.receiveShadow = true;
    group.add(twin.mesh);
    twins.push(twin);
  });

  // Everything else.
  const small = [];
  for (const kind of SMALL) for (const { variants } of squares(placements[kind], CHUNK)) variants.forEach((list, variant) => {
    const { near } = plants[kind][variant], data = lay(kind, list, near), box = measure([data]);
    const mesh = instanced(kind, near, materials[kind], data, box.sphere);
    mesh.castShadow = CASTS.includes(kind);
    mesh.receiveShadow = true;
    group.add(mesh);
    small.push({ mesh, box });
  });
  freeze(group);

  // Chooses what to draw from where the viewer stands and looks.
  function arrange(look, sun, reflecting) {
    const { x, z } = look, sees = wedge(look), casts = sun ? shadowsSeen(sun, sees) : () => true;
    const [start, stop] = FADE.detail, [thin, end] = FADE.end;
    // Trees in view, between two distances.
    const between = ({ roots, reach }, from, to) => i => {
      const px = roots[i * 4], pz = roots[i * 4 + 2], d = Math.hypot(px - x, pz - z);
      return d >= from && d <= to && sees(px, pz, reach[i]);
    };
    for (const { whole, chunks, far, box } of trees) {
      const reach = range(box, x, z);
      const merged = reach.near >= MERGE;
      whole.visible = merged && reach.near < end + SLACK && sees(box.x, box.z, box.round);
      if (whole.visible) for (const { mesh, data, show } of far) {
        mesh.material = reach.far > thin - SLACK ? materials.treeFar : materials.tree;
        show(x, z, between(data, 0, end + SLACK));
      }
      for (const { near, box, parts } of chunks) {
        near.visible = !merged;
        if (merged) continue;
        const own = range(box, x, z), inView = sees(box.x, box.z, box.round);
        for (const { full, first, simple, shade, data } of parts) {
          if (inView && own.near <= stop + SLACK) full.show(x, z, between(data, 0, stop + SLACK));
          else full.hide();
          full.mesh.material = own.far < start - SLACK ? materials.treeFull : materials.treeNear;
          first.material = full.mesh.material.first;
          first.count = full.mesh.count;
          first.visible = full.mesh.visible;
          if (inView && own.far >= start - SLACK) simple.show(x, z, between(data, start - SLACK, end + SLACK));
          else simple.hide();
          simple.mesh.material = own.near > stop + SLACK && own.far < thin - SLACK ? materials.tree : materials.treeFar;
          shade.show(x, z, i => casts(data, i));
        }
      }
    }
    for (const { data, show, hide } of twins) {
      if (reflecting) show(x, z, between(data, 0, end));
      else hide();
    }
    for (const { mesh, box } of small) mesh.visible = range(box, x, z).near < FADE.small[1] + SLACK;
  }

  let last = null;
  function update(camera, { sun = null, seconds = performance.now() / 1000, reflecting = false } = {}) {
    const look = lookFrom(camera);
    air.eye.value.set(look.x, look.z);
    air.before.value = last ? air.now.value : seconds;
    air.now.value = seconds;
    if (last && last.reflecting === reflecting && Math.hypot(last.x - look.x, last.z - look.z) < STEP) {
      const turned = Math.abs(Math.atan2(Math.sin(look.heading - last.heading), Math.cos(look.heading - last.heading)));
      if (turned + Math.max(0, look.half - last.half) < TURN) return;
    }
    last = { ...look, reflecting };
    arrange(look, sun, reflecting);
  }

  function dispose() {
    group.traverse(mesh => {
      if (!mesh.isInstancedMesh) return;
      mesh.dispose();
      mesh.root.dispose();
      mesh.geometry.dispose();
    });
  }

  return { group, update, dispose };
}
