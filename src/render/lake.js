// The frozen lake: one sheet of ice at y = 0, and what it mirrors.
//
// The reflection is three's ReflectorNode: the scene drawn again from under the ice,
// at a fraction of the size, and never shown as it is. The ice bends it by its own
// slope and blurs it by its roughness, both by how far behind the ice a thing is, so
// that a tyre meets its own reflection sharply and trees far off run down the ice.
//
// Only what is on REFLECTED_LAYER is drawn into it.

import { BufferAttribute, BufferGeometry, Frustum, Matrix4, Mesh, Object3D, Sphere, Vector2, Vector3, Vector4 } from 'three/webgpu';
import {
  Fn, If, cameraProjectionMatrix, cameraViewMatrix, context, float, log2, max, positionView, reflector, screenUV, smoothstep,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { smooth } from '../game/terrain.js';

export const REFLECTED_LAYER = 2;
export const reflect = object => object.traverse(o => o.layers.enable(REFLECTED_LAYER));

// Seen from further off than this the ice mirrors only the sky, which saves the
// reflection for where it can be told apart. In metres from the nearest ice.
const RANGE = [90, 150];
const SURROUNDINGS = 120; // metres from the ice, past which trees are not mirrored
const CELL = 24;
const EYE = 5; // metres above the road, higher than any camera rides
const STATION = 15; // metres of road

// ---- The sheet ----

// Joins the ice triangles from buildGroundGrid(). `lake` holds, for each vertex, metres
// in from the shore, metres left of the road's middle and metres along it. `shore` is
// the outline, as pairs of vertices.
export function mergeIce(chunks, terrain) {
  const ids = new Map(), positions = [], normals = [], indices = [];
  for (const chunk of chunks) {
    const own = Array.from({ length: chunk.positions.length / 3 }, (_, v) => {
      const at = chunk.positions.subarray(v * 3, v * 3 + 3), key = `${at[0]},${at[2]}`;
      if (!ids.has(key)) {
        ids.set(key, positions.length / 3);
        positions.push(...at);
        normals.push(...chunk.normals.subarray(v * 3, v * 3 + 3));
      }
      return ids.get(key);
    });
    for (const i of chunk.indices) indices.push(own[i]);
  }
  // An edge with a triangle on one side only is on the shore.
  const edges = new Map(), count = positions.length / 3;
  for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = indices[i + k], b = indices[i + (k + 1) % 3], back = b * count + a;
    if (edges.has(back)) edges.delete(back);
    else edges.set(a * count + b, [a, b]);
  }
  const shore = [...edges.values()], onShore = new Set(shore.flat());
  const lake = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) {
    const x = positions[v * 3], z = positions[v * 3 + 2], { s, lateral } = terrain.nearest(x, z);
    lake.set([onShore.has(v) ? 0 : Math.max(0, -terrain.iceEdge(x, z)), lateral, s], v * 3);
  }
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals), lake, indices: new Uint32Array(indices), shore,
  };
}

// The ice in squares, each a sphere round the triangles whose middles are in it.
export function iceCells({ positions, indices }) {
  const squares = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    const corners = [0, 1, 2].map(k => [positions[indices[i + k] * 3], positions[indices[i + k] * 3 + 2]]);
    const key = [0, 1].map(k => Math.floor((corners[0][k] + corners[1][k] + corners[2][k]) / 3 / CELL)).join();
    const box = squares.get(key) ?? { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const [x, z] of corners) {
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
      box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z);
    }
    squares.set(key, box);
  }
  return [...squares.values()].map(({ x0, x1, z0, z1 }) =>
    new Sphere(new Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2), Math.hypot(x1 - x0, z1 - z0) / 2));
}

// ---- Whether it can be seen ----

// Metres from a point on the ground to the nearest ice, 0 on it.
export const awayFrom = (cells, { x, z }) =>
  Math.max(0, Math.min(...cells.map(({ center, radius }) => Math.hypot(center.x - x, center.z - z) - radius)));

const frustum = new Frustum(), matrix = new Matrix4();
export function inView(cells, camera) {
  frustum.setFromProjectionMatrix(
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
  return cells.some(cell => frustum.intersectsSphere(cell));
}

// Which stretches of road have the ice in sight, looking over the hills but not
// through them. Trees are left out, so it errs towards seeing. Returns a function of
// a position; well off the road it always says yes.
export function createSight(stage, terrain, cells) {
  const [start, end] = stage.features.lake;
  const clear = (eye, { center }) => {
    const dx = center.x - eye.x, dz = center.z - eye.z, steps = Math.ceil(Math.hypot(dx, dz) / 8);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (terrain.height(eye.x + dx * t, eye.z + dz * t) > eye.y * (1 - t) + 0.3) return false;
    }
    return true;
  };
  const seen = new Map();
  const look = k => {
    const s = k * STATION;
    if (s > start && s < end) return true;
    if (s < start - 2 * RANGE[1] || s > end + 2 * RANGE[1]) return false;
    if (!seen.has(k)) {
      const { x, y, z } = terrain.at(s), eye = { x, y: y + EYE, z };
      // The nearest first: they are the likeliest to be in sight.
      const near = cells.map(cell => ({ cell, away: Math.hypot(cell.center.x - x, cell.center.z - z) }))
        .filter(({ away }) => away < RANGE[1] + CELL * 2).sort((a, b) => a.away - b.away);
      seen.set(k, near.some(({ cell }) => clear(eye, cell)));
    }
    return seen.get(k);
  };
  for (let k = Math.floor(start / STATION) - 20; k <= Math.ceil(end / STATION) + 20; k++) look(k);
  return ({ x, z }) => {
    const { s, lateral } = terrain.nearest(x, z);
    if (Math.abs(lateral) > 12) return true;
    const k = Math.floor(s / STATION);
    return look(k - 1) || look(k) || look(k + 1) || look(k + 2);
  };
}

// ---- What it mirrors ----

const TAPS = [-1.4, -0.7, 0, 0.7, 1.4];
const WEIGHT = TAPS.map(x => Math.exp(-x * x / 2)).reduce((a, b) => a + b);
const UNEVEN = 0.004; // how much even clean ice tips, as a slope, which draws reflections out

// The mirrored colour, and in alpha how much of it to use. `plane` is the third row of
// the mirrored camera's projection.
const mirrored = (mirror, { snow, slope, roughness, view, away }, { strength, plane, size }) => Fn(() => {
  const out = vec4(0).toVar();
  const amount = smoothstep(1, 0.6, snow).mul(strength).toVar();
  If(amount.greaterThan(0), () => {
    // The camera under the ice sees this same point, the other way round across.
    const near = positionView.z.negate().toVar();
    const ray = vec3(positionView.x.negate(), positionView.y, positionView.z).div(near).toVar();
    const at = vec2(screenUV.x.oneMinus(), screenUV.y).toVar();
    // How much of the way to what is mirrored lies beyond the ice: 0 where they touch.
    const depth = mirror.getDepthNode().sample(at).level(0).r;
    const beyond = depth.sub(plane.xyz.dot(ray)).mul(near).div(plane.w).oneMinus().clamp();
    const reach = beyond.mul(away).div(near).toVar();

    // Tipping the ice by a small slope moves the reflection by this much on the screen.
    const project = way => {
      const q = cameraViewMatrix.mul(vec4(way, 0)).xyz;
      return vec2(q.x.mul(cameraProjectionMatrix.element(0).x), q.y.mul(cameraProjectionMatrix.element(1).y)).mul(-0.5);
    };
    const level = view.xz.length().max(1e-3).toVar(), along = view.xz.div(level).negate().toVar();
    const shift = project(vec3(0, view.dot(slope), 0).sub(slope.mul(view.y)).mul(2)).mul(reach);
    // Tips towards and away from the viewer count in full, and tips to the side hardly
    // at all when looking along the ice. So it is up and down that things are drawn out.
    const spread = roughness.mul(roughness).mul(0.7).add(UNEVEN).mul(reach).mul(2).toVar();
    const long = project(vec3(along.x.mul(view.y), level, along.y.mul(view.y))).mul(spread).toVar();
    const wide = project(vec3(along.y.negate(), 0, along.x).mul(view.y)).mul(spread);
    const step = max(long.mul(size).length().mul(TAPS[1] - TAPS[0]), wide.mul(size).length().mul(1.5));
    const level_ = log2(step.max(1)).min(6).toVar();
    const middle = at.add(shift).toVar(), sum = vec3(0).toVar();
    for (const x of TAPS) sum.addAssign(mirror.sample(middle.add(long.mul(x))).level(level_).rgb.mul(Math.exp(-x * x / 2) / WEIGHT));
    out.assign(vec4(sum, amount));
  });
  return out;
})();

// Builds the lake from the ice that buildGround() left out of `ground`. `sky` is the
// result of createSky(). Returns
//
//   mesh                      add it to the scene
//   update(camera)            once a frame, once the camera is in place and before
//                             scatter.update()
//   reflecting                whether the coming frame draws the reflection
//   setReflection(on, scale)  scale is of the screen's own size, each way
//   mirrors(place)            whether something there is near enough to be mirrored
//   dispose()
export function buildLake(stage, terrain, materials, ground, sky) {
  const { ice } = ground.userData;
  const sheet = mergeIce(ice, terrain), cells = iceCells(sheet), sight = createSight(stage, terrain, cells);
  const { sun } = sky;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(sheet.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(sheet.normals, 3));
  geometry.setAttribute('lake', new BufferAttribute(sheet.lake, 3));
  geometry.setIndex(new BufferAttribute(sheet.indices, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, materials.ice);
  mesh.name = 'lake';
  mesh.receiveShadow = true;
  mesh.renderOrder = 1; // after all that hides it, and once the shadow map is drawn

  // The packed snow of the road runs a little way out before the ice takes over.
  const ends = ice.filter(chunk => chunk.line).map(chunk => {
    const shape = new BufferGeometry();
    const fade = Float32Array.from({ length: chunk.uvs.length / 2 }, (_, v) => {
      const s = chunk.uvs[v * 2 + 1], [start, end] = stage.features.lake;
      return 1 - smooth(Math.min(s - start, end - s) / 34);
    });
    for (const [name, array, size] of [['position', chunk.positions, 3], ['normal', chunk.normals, 3], ['uv', chunk.uvs, 2], ['line', chunk.line, 3], ['fade', fade, 1]]) {
      shape.setAttribute(name, new BufferAttribute(array, size));
    }
    // Only the triangles where some of it shows.
    const kept = [];
    for (let i = 0; i < chunk.indices.length; i += 3) {
      const corners = chunk.indices.subarray(i, i + 3);
      if (corners.some(v => fade[v] > 0)) kept.push(...corners);
    }
    shape.setIndex(new BufferAttribute(new Uint32Array(kept), 1));
    const end = new Mesh(shape, materials.roadEnd);
    end.name = 'road end';
    end.receiveShadow = true;
    mesh.add(end);
    return end;
  });

  // The reflector takes its plane from an object facing +Z.
  const target = new Object3D();
  target.rotation.x = -Math.PI / 2;
  target.updateMatrixWorld();
  const mirror = reflector({ target, resolutionScale: 0.5, bounces: false, generateMipmaps: true, depth: true });
  const strength = uniform(0), plane = uniform(new Vector4(0, 0, 0, 1)), size = uniform(new Vector2(1, 1));
  let on = true, reflecting = false;

  // Without bounces three calls this once per camera and frame, however many passes draw
  // the ice, and the first of them renders.
  const base = mirror.reflector, draw = base.updateBefore.bind(base), plain = context();
  base.updateBefore = frame => {
    if (!reflecting) return;
    const { renderer } = frame, { contextNode } = renderer;
    const { shadow } = sun, { autoUpdate, needsUpdate } = shadow;
    const camera = base.getVirtualCamera(frame.camera);
    camera.layers.set(REFLECTED_LAYER);
    // The shadow map is as it was, or would be drawn a second time for this camera.
    shadow.autoUpdate = shadow.needsUpdate = false;
    // The light already puts the sun on the ice, so its picture is taken out.
    // The moon's stays: it is seen in the ice as well as glittering on it, which is intended.
    const glare = sky.glare.value;
    sky.glare.value = 4;
    // What a pass adds to every material, such as ambient occlusion read from the
    // screen, is not for this view of the scene.
    renderer.contextNode = plain;
    try {
      draw(frame);
    } finally {
      renderer.contextNode = contextNode;
      sky.glare.value = glare;
      Object.assign(shadow, { autoUpdate, needsUpdate });
    }
    const m = camera.projectionMatrix.elements;
    plane.value.set(m[2], m[6], m[10], m[14]);
    const { width, height } = mirror.value.image;
    size.value.set(width, height);
  };
  materials.ice.mirrorNode = mirrored(mirror, materials.ice.layers, { strength, plane, size });
  materials.ice.needsUpdate = true;
  sun.layers.enable(REFLECTED_LAYER);

  function update(camera) {
    camera.updateWorldMatrix(true, false);
    const { position } = camera;
    mesh.visible = inView(cells, camera);
    strength.value = on ? 1 - smooth((awayFrom(cells, position) - RANGE[0]) / (RANGE[1] - RANGE[0])) : 0;
    reflecting = mesh.visible && strength.value > 0 && position.y > 0 && sight(position);
    if (!reflecting) strength.value = 0;
  }

  return {
    mesh, update,
    reflector: base, // for tests
    mirrors: place => awayFrom(cells, place) < SURROUNDINGS,
    get reflecting() { return reflecting; },
    setReflection(enabled, scale = base.resolutionScale) {
      on = enabled;
      base.resolutionScale = scale;
    },
    dispose() {
      materials.ice.mirrorNode = null;
      materials.ice.needsUpdate = true;
      mirror.dispose();
      geometry.dispose();
      for (const end of ends) end.geometry.dispose();
    },
  };
}
