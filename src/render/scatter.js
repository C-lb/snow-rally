// Draws the scenery: one InstancedMesh per kind, variant and square of ground.
//
// Trees have two levels of detail. The full ones reach FADE.detail and the simple
// ones start there; in between a tree is drawn as both, each taking some of the
// pixels. Beyond MERGE squares are drawn four at a time. Each mesh holds only the
// trees it has to draw, sorted out again as the viewer moves. Everything else is
// drawn close by only, and sinks into the snow at the end of its range.

import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Sphere, Vector3 } from 'three/webgpu';
import { FADE } from './materials.js';
import { createPlants, PINE_HEIGHTS, PINE_REACH } from './plants.js';
import { SHADOW_LAYER } from './softShadow.js';

const CHUNK = 100, MERGE = 240;
const STEP = 1.5; // metres the viewer moves before the trees are sorted again
const SLACK = STEP + 0.5;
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
    const thing = { p, sunk: kind === 'pine' ? 0.12 * p.scale : kind === 'dead' ? 0.15 * p.scale : kind === 'rock' ? 0.22 * p.scale : 0 };
    if (cells.has(k)) cells.get(k).push(thing);
    else cells.set(k, [thing]);
  }
  ground.traverse(mesh => {
    if (!mesh.isMesh || mesh.name === 'road' || mesh.userData.ice) return;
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
const LEAN = { pine: 0.055, dead: 0.13, rock: 0.22, grass: 0, pole: 0.09, post: 0.09 }; // radians, at most

// A list of placements as instance data: a matrix and a root each.
function lay(kind, list) {
  const matrices = new Float32Array(list.length * 16), roots = new Float32Array(list.length * 4);
  list.forEach((p, i) => {
    const { chance } = p;
    axis.set(Math.sin(chance * 97), 0, Math.cos(chance * 97));
    tilt.setFromAxisAngle(axis, LEAN[kind] * (chance * 7.7 % 1));
    turn.setFromAxisAngle(UP, p.rot).premultiply(tilt);
    size.setScalar(p.scale);
    if (kind === 'pine') size.y *= 0.88 + 0.26 * (chance * 13.3 % 1);
    matrix.compose(place.set(p.x, p.y, p.z), turn, size).toArray(matrices, i * 16);
    roots.set([p.x, p.y, p.z, chance], i * 4);
  });
  return { count: list.length, matrices, roots };
}

// A sphere round everything in the list, and its outline on the ground.
function measure(list, reach, height) {
  const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const { x, y, z } of list) {
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
    box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z);
    box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
  }
  const centre = new Vector3((box.x0 + box.x1) / 2, (box.y0 + box.y1 + height) / 2, (box.z0 + box.z1) / 2);
  const half = new Vector3((box.x1 - box.x0) / 2 + reach, (box.y1 - box.y0 + height) / 2, (box.z1 - box.z0) / 2 + reach);
  return { ...box, sphere: new Sphere(centre, half.length()) };
}

// The nearest and furthest the box can be from a point on the ground.
function range(box, x, z) {
  const near = Math.hypot(Math.max(box.x0 - x, 0, x - box.x1), Math.max(box.z0 - z, 0, z - box.z1));
  const far = Math.hypot(Math.max(x - box.x0, box.x1 - x), Math.max(z - box.z0, box.z1 - z));
  return { near, far };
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
function chosen(name, geometry, data, sphere, sorted = false) {
  const own = { count: 0, matrices: new Float32Array(data.matrices), roots: new Float32Array(data.roots) };
  const mesh = instanced(name, geometry, null, own, sphere);
  mesh.receiveShadow = true;
  mesh.visible = false;
  const away = new Float32Array(data.count), order = [];
  let whole = true; // whether the buffers hold everything
  // Shows the trees between two distances from (x, z).
  const show = (x, z, from, to, box) => {
    const all = box.near >= from && box.far <= to;
    if (box.near > to || box.far < from) mesh.count = 0;
    else if (all && whole && !sorted) mesh.count = data.count;
    else {
      order.length = 0;
      for (let i = 0; i < data.count; i++) {
        away[i] = Math.hypot(data.roots[i * 4] - x, data.roots[i * 4 + 2] - z);
        if (away[i] >= from && away[i] <= to) order.push(i);
      }
      if (sorted) order.sort((a, b) => away[a] - away[b]);
      order.forEach((i, n) => {
        for (let k = 0; k < 16; k++) own.matrices[n * 16 + k] = data.matrices[i * 16 + k];
        for (let k = 0; k < 4; k++) own.roots[n * 4 + k] = data.roots[i * 4 + k];
      });
      mesh.count = order.length;
      whole = order.length === data.count;
      mesh.instanceMatrix.needsUpdate = mesh.root.needsUpdate = true;
    }
    mesh.visible = mesh.count > 0;
  };
  // The same trees again in another material, drawn first.
  const depth = () => {
    const first = instanced(`${name} depth`, geometry, null, own, sphere);
    first.instanceMatrix = mesh.instanceMatrix;
    first.root = mesh.root;
    return first;
  };
  return { mesh, show, depth };
}

// Returns {group, update}. Call update(cameraPos, seconds) once a frame, before
// rendering; `seconds` drives the wind, and follows the page's clock if left out.
export function buildScatter(placements, materials) {
  const plants = createPlants();
  const { air } = materials;
  const group = new Group();
  group.name = 'scenery';

  for (const list of Object.values(placements)) list.forEach((p, i) => { p.chance = (i * 0.6180339887) % 1; });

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
    const whole = new Group(), all = Object.values(lists).flat(2);
    const block = { whole, chunks: [], far: [], box: measure(all, 4, 22) };
    group.add(whole);
    for (const [kind, variants] of Object.entries(lists)) variants.forEach((list, variant) => {
      const far = chosen(`${kind} block`, plants[kind][variant].far, lay(kind, list), block.box.sphere);
      whole.add(far.mesh);
      block.far.push(far);
    });
    for (const parts of chunks.values()) {
      const near = new Group(), box = measure(parts.flatMap(p => p.list), 4, 22);
      group.add(near);
      block.chunks.push({
        near, box,
        parts: parts.map(({ kind, variant, list }) => {
          const plant = plants[kind][variant], data = lay(kind, list);
          const full = chosen(kind, plant.near, data, box.sphere, true), simple = chosen(`${kind} far`, plant.far, data, box.sphere);
          const shade = instanced(`${kind} shadow`, plant.shade, materials.treeShadow, data, box.sphere);
          const first = full.depth();
          // Before the ground, much of which they hide.
          first.renderOrder = -2;
          full.mesh.renderOrder = simple.mesh.renderOrder = -1;
          shade.castShadow = true;
          shade.layers.set(SHADOW_LAYER);
          near.add(first, full.mesh, simple.mesh, shade);
          return { full, first, simple };
        }),
      });
    }
    trees.push(block);
  }

  // Everything else.
  const small = [];
  for (const kind of SMALL) for (const { variants } of squares(placements[kind], CHUNK)) variants.forEach((list, variant) => {
    const box = measure(list, 1.5, 2);
    const mesh = instanced(kind, plants[kind][variant].near, materials[kind], lay(kind, list), box.sphere);
    mesh.castShadow = CASTS.includes(kind);
    mesh.receiveShadow = true;
    group.add(mesh);
    small.push({ mesh, box });
  });

  function arrange(x, z) {
    const [start, stop] = FADE.detail, [thin, end] = FADE.end;
    for (const { whole, chunks, far, box } of trees) {
      const reach = range(box, x, z);
      const merged = reach.near >= MERGE;
      whole.visible = merged && reach.near < end;
      if (whole.visible) for (const { mesh, show } of far) {
        mesh.material = reach.far > thin - SLACK ? materials.treeFar : materials.tree;
        show(x, z, 0, end + SLACK, reach);
      }
      for (const { near, box, parts } of chunks) {
        near.visible = !merged;
        if (merged) continue;
        const own = range(box, x, z);
        for (const { full, first, simple } of parts) {
          full.mesh.material = own.far < start - SLACK ? materials.treeFull : materials.treeNear;
          full.show(x, z, 0, stop + SLACK, own);
          first.material = full.mesh.material.first;
          first.count = full.mesh.count;
          first.visible = full.mesh.visible;
          simple.mesh.material = own.near > stop + SLACK && own.far < thin - SLACK ? materials.tree : materials.treeFar;
          simple.show(x, z, start - SLACK, end + SLACK, own);
        }
      }
    }
    for (const { mesh, box } of small) mesh.visible = range(box, x, z).near < FADE.small[1] + SLACK;
  }

  let sorted = null;
  function update(cameraPos, seconds = performance.now() / 1000) {
    const { x, z } = cameraPos;
    air.eye.value.set(x, z);
    air.before.value = sorted ? air.now.value : seconds;
    air.now.value = seconds;
    if (sorted && Math.hypot(sorted.x - x, sorted.z - z) < STEP) return;
    sorted = { x, z };
    arrange(x, z);
  }

  return { group, update };
}
