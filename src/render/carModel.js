// The rally car and its ghost: an original boxy hatchback made from code.
//
// Built facing +Z with +X on its left and the origin on the ground between the
// wheels, to match the car state. Parts are merged into one mesh per material,
// and both meshes and materials carry the part's name: paint, accent, glass, trim,
// lights, tail, and on each wheel tyre and rim.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Shape,
  Vector2,
} from 'three/webgpu';
import { AXLE, TRACK_HALF, WHEEL_RADIUS } from '../game/car.js';

// Placeholder looks until the real materials.
const LOOK = {
  paint: { color: 0xd8491f, roughness: 0.35, metalness: 0.1 },
  accent: { color: 0x14213a, roughness: 0.4, metalness: 0.1 },
  glass: { color: 0x0c131b, roughness: 0.08 },
  trim: { color: 0x17191c, roughness: 0.8 },
  lights: { color: 0xfff4dc, roughness: 0.2, emissive: 0xffe9c0, emissiveIntensity: 1.2 },
  tail: { color: 0x7a0d0d, roughness: 0.3, emissive: 0xff1a10, emissiveIntensity: 0.5 },
  tyre: { color: 0x101112, roughness: 0.95 },
  rim: { color: 0xe6e2d6, roughness: 0.4, metalness: 0.2 },
};

const HALF_WIDTH = 0.84;
const ARCH = { y: 0.37, radius: 0.42 };

const box = (w, h, d, x, y, z, tilt = 0) =>
  new BoxGeometry(w, h, d).applyMatrix4(new Matrix4().makeRotationX(tilt).setPosition(x, y, z));

// A drum lying along Z, such as a lamp.
const lamp = (radius, depth, x, y, z, segments = 20) =>
  new CylinderGeometry(radius, radius, depth, segments)
    .applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, y, z));

const both = make => [make(1), make(-1)];

// A six-sided solid from its corners: four round the bottom, then the four above
// them. Either winding will do, as long as the shape is convex.
function block(corners) {
  const middle = [0, 1, 2].map(k => corners.reduce((sum, c) => sum + c[k], 0) / 8);
  const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = [], uvs = [];
  for (const face of faces) {
    const [a, b, c, d] = face.map(i => corners[i]);
    const e = b.map((v, k) => v - a[k]), f = d.map((v, k) => v - a[k]);
    const facing = (e[1] * f[2] - e[2] * f[1]) * (a[0] - middle[0])
      + (e[2] * f[0] - e[0] * f[2]) * (a[1] - middle[1])
      + (e[0] * f[1] - e[1] * f[0]) * (a[2] - middle[2]);
    positions.push(...(facing > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flat());
    uvs.push(...(facing > 0 ? [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1] : [0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1]));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.computeVertexNormals();
  return geometry;
}

function merge(parts) {
  const flat = parts.flat().map(g => (g.index ? g.toNonIndexed() : g));
  const merged = new BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    const arrays = flat.map(g => g.getAttribute(name).array);
    const all = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
    let at = 0;
    for (const a of arrays) { all.set(a, at); at += a.length; }
    merged.setAttribute(name, new BufferAttribute(all, size));
  }
  merged.computeBoundingSphere();
  return merged;
}

// Extrudes an outline drawn in (z, y), centred across the car.
const ACROSS = new Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
function extrude(shape, width, bevel, x = 0) {
  const depth = width - 2 * bevel;
  const geometry = new ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel,
    bevelSegments: 2, curveSegments: 14,
  });
  return geometry.translate(0, 0, -depth / 2).applyMatrix4(ACROSS).translate(x, 0, 0);
}

// Side view of the lower body, wheel arches cut out.
function shellOutline() {
  const sill = 0.27, { y, radius } = ARCH;
  const reach = Math.sqrt(radius ** 2 - (y - sill) ** 2);
  const low = Math.atan2(sill - y, reach);
  const s = new Shape();
  s.moveTo(-1.9, sill + 0.08);
  s.lineTo(-AXLE.rear - reach, sill);
  s.absarc(-AXLE.rear, y, radius, Math.PI - low, low, true);
  s.lineTo(AXLE.front - reach, sill);
  s.absarc(AXLE.front, y, radius, Math.PI - low, low, true);
  s.lineTo(1.94, sill + 0.06);
  s.lineTo(1.98, 0.62);
  s.lineTo(1.9, 0.76);
  s.lineTo(0.86, 0.9); // foot of the windscreen
  s.lineTo(-1.84, 0.95);
  s.lineTo(-1.93, 0.86);
  s.closePath();
  return s;
}

function flareOutline(centre) {
  const s = new Shape();
  s.absarc(centre, ARCH.y, ARCH.radius + 0.07, -0.2, Math.PI + 0.2, false);
  s.absarc(centre, ARCH.y, ARCH.radius - 0.01, Math.PI + 0.2, -0.2, true);
  s.closePath();
  return s;
}

// The cabin, as corners at belt height and roof height for a given inset.
const BELT = { y: 0.9, half: 0.76, front: 0.86, back: -1.8 };
const ROOF = { y: 1.38, half: 0.6, front: 0.2, back: -1.45 };
// A post up the side of the cabin, from z0..z1 at the belt to z2..z3 at the roof.
const post = (side, z0, z1, z2, z3) => {
  const layer = (row, a, b) => [
    [side * (row.half + 0.012), row.y, a], [side * (row.half + 0.012), row.y, b],
    [side * (row.half - 0.06), row.y, b], [side * (row.half - 0.06), row.y, a],
  ];
  return block([...layer({ ...BELT, y: BELT.y - 0.03 }, z0, z1), ...layer(ROOF, z2, z3)]);
};

function buildParts() {
  const { front, rear } = AXLE;
  const paint = [
    extrude(shellOutline(), HALF_WIDTH * 2, 0.045),
    // Roof, with a slight crown
    block([
      [ROOF.half + 0.02, ROOF.y, ROOF.front + 0.03], [-ROOF.half - 0.02, ROOF.y, ROOF.front + 0.03],
      [-ROOF.half - 0.02, ROOF.y, ROOF.back - 0.03], [ROOF.half + 0.02, ROOF.y, ROOF.back - 0.03],
      [ROOF.half - 0.07, ROOF.y + 0.05, ROOF.front - 0.1], [-ROOF.half + 0.07, ROOF.y + 0.05, ROOF.front - 0.1],
      [-ROOF.half + 0.07, ROOF.y + 0.05, ROOF.back + 0.05], [ROOF.half - 0.07, ROOF.y + 0.05, ROOF.back + 0.05],
    ]),
    ...both(side => [
      post(side, 0.76, 0.87, 0.12, 0.21), post(side, -0.36, -0.24, -0.4, -0.3), post(side, -1.81, -1.32, -1.46, -1.2),
      extrude(flareOutline(front), 0.09, 0.02, side * (HALF_WIDTH + 0.01)),
      extrude(flareOutline(-rear), 0.09, 0.02, side * (HALF_WIDTH + 0.01)),
      box(0.17, 0.11, 0.1, side * 0.88, 0.98, 0.62), // mirrors
      box(0.03, 0.17, 0.3, side * 0.66, 1.41, -1.72), // wing end plates
    ]),
    box(1.3, 0.035, 0.26, 0, 1.44, -1.72, 0.12), // rear wing
  ].flat();

  const accent = [
    // Bonnet and roof stripe, and a flash along each side
    block([
      [0.42, 0.89, 0.88], [0.1, 0.89, 0.88], [0.1, 0.76, 1.84], [0.3, 0.76, 1.84],
      [0.42, 0.908, 0.88], [0.1, 0.908, 0.88], [0.1, 0.779, 1.84], [0.3, 0.779, 1.84],
    ]),
    box(0.32, 0.012, 1.4, 0.26, ROOF.y + 0.052, -0.65),
    ...both(side => block([
      [side * 0.835, 0.5, 0.78], [side * 0.835, 0.34, -0.74], [side * 0.835, 0.62, -0.74], [side * 0.835, 0.6, 0.78],
      [side * 0.85, 0.5, 0.78], [side * 0.85, 0.34, -0.74], [side * 0.85, 0.62, -0.74], [side * 0.85, 0.6, 0.78],
    ])),
    ...both(side => box(0.02, 0.1, 0.24, side * 0.672, 1.41, -1.72)),
  ];

  const inset = 0.012;
  const glass = [block([BELT, ROOF].flatMap(row => [
    [row.half - inset, row.y - 0.02, row.front], [-row.half + inset, row.y - 0.02, row.front],
    [-row.half + inset, row.y - 0.02, row.back], [row.half - inset, row.y - 0.02, row.back],
  ]))];

  const lampX = [-0.42, -0.14, 0.14, 0.42];
  const trim = [
    box(1.72, 0.17, 0.2, 0, 0.38, 1.95), // front bumper
    box(1.5, 0.03, 0.26, 0, 0.27, 2.0), // splitter
    box(1.72, 0.17, 0.18, 0, 0.4, -1.9), // rear bumper
    box(0.86, 0.12, 0.04, 0, 0.62, 1.97), // grille
    box(1.2, 0.5, 3.5, 0, 0.49, 0), // underneath, and between the wheel arches
    box(1.1, 0.03, 0.06, 0, 0.7, 2.0), // lamp bar
    ...lampX.map(x => lamp(0.105, 0.1, x, 0.79, 2.03)),
    box(0.34, 0.07, 0.3, 0, ROOF.y + 0.08, -0.12, 0.1), // roof vent
    lamp(0.04, 0.16, -0.5, 0.3, -2.0, 12), // exhaust
    ...both(side => [
      box(0.05, 0.1, 1.62, side * 0.83, 0.27, 0), // sills
      box(0.03, 0.5, 0.13, side * 0.45, 1.18, -1.74, 0.1), // wing uprights
      box(0.24, 0.26, 0.02, side * 0.78, 0.26, front - 0.5, 0.12), // mudflaps
      box(0.24, 0.26, 0.02, side * 0.78, 0.26, -rear - 0.5, 0.12),
      box(0.03, 0.03, 0.16, side * 0.842, 0.78, -0.12), // door handles
      box(0.012, 0.5, 0.014, side * 0.836, 0.62, -0.3), // door shuts
    ]).flat(),
  ];

  const lights = [
    ...lampX.map(x => lamp(0.09, 0.02, x, 0.79, 2.085)),
    ...both(side => box(0.3, 0.13, 0.03, side * 0.62, 0.62, 1.975)),
  ];
  const tail = both(side => box(0.17, 0.24, 0.03, side * 0.7, 0.74, -1.925));

  return Object.fromEntries(
    Object.entries({ paint, accent, glass, trim, lights, tail }).map(([name, parts]) => [name, merge(parts)]));
}

// A wheel round the X axis, its face towards +X.
function buildWheel() {
  const R = WHEEL_RADIUS, half = 0.105;
  const upright = new Matrix4().makeRotationZ(-Math.PI / 2);
  const tread = [
    [0.21, -half + 0.01], [0.27, -half], [R - 0.03, -half], [R, -half + 0.03],
    [R, half - 0.03], [R - 0.03, half], [0.27, half], [0.21, half - 0.01],
  ].map(([r, y]) => new Vector2(r, y));
  const spokes = Array.from({ length: 6 }, (_, i) =>
    box(0.035, 0.19, 0.055, half - 0.03, 0.115, 0).applyMatrix4(new Matrix4().makeRotationX(i * Math.PI / 3)));
  const drum = (r, depth, x, segments) =>
    new CylinderGeometry(r, r, depth, segments).applyMatrix4(upright).translate(x, 0, 0);
  const hoop = new LatheGeometry(
    [[0.195, half - 0.03], [0.215, half - 0.005], [0.225, half - 0.03]].map(([r, y]) => new Vector2(r, y)), 28);
  return {
    tyre: merge([new LatheGeometry(tread, 28).applyMatrix4(upright), drum(0.215, 0.06, 0.02, 28)]),
    rim: merge([...spokes, drum(0.055, 0.05, half - 0.03, 16), hoop.applyMatrix4(upright)]),
  };
}

let shared; // every car uses the same geometry

export function buildCar({ ghost = false } = {}) {
  shared ??= { body: buildParts(), wheel: buildWheel() };

  // The ghost is two flat tints, the darker one for windows, trim and tyres.
  const tint = color => Object.assign(
    new MeshBasicNodeMaterial({ color, transparent: true, opacity: 0.45, depthWrite: false }), { name: 'ghost' });
  const haze = ghost && tint(0x9fd4ff);
  const shade = ghost && tint(0x2b5c8f);
  // Drawn before the haze, depth only, so that just the ghost's nearest surface
  // shows and not every part inside it.
  const depth = ghost && new MeshBasicNodeMaterial({ transparent: true, colorWrite: false });
  const materials = {};
  const part = (name, geometry) => {
    if (!materials[name]) {
      materials[name] = ghost
        ? (['glass', 'trim', 'tyre'].includes(name) ? shade : haze)
        : new MeshStandardNodeMaterial(LOOK[name]);
      if (!ghost) materials[name].name = name;
    }
    const mesh = new Mesh(geometry, materials[name]);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = !ghost;
    if (ghost) {
      const first = new Mesh(geometry, depth);
      first.renderOrder = 1;
      mesh.renderOrder = 2;
      mesh.add(first);
    }
    return mesh;
  };

  const group = new Group();
  group.name = ghost ? 'ghost' : 'car';
  group.rotation.order = 'YXZ';
  for (const [name, geometry] of Object.entries(shared.body)) group.add(part(name, geometry));

  // Order as in the car state: front left, front right, rear left, rear right.
  const mounts = [[1, AXLE.front], [-1, AXLE.front], [1, -AXLE.rear], [-1, -AXLE.rear]].map(([side, along]) => {
    const steering = new Group(), rolling = new Group(), face = new Group();
    steering.name = 'wheel';
    steering.position.set(side * TRACK_HALF, WHEEL_RADIUS, along);
    if (side < 0) face.rotation.y = Math.PI; // outer face outwards
    face.add(part('tyre', shared.wheel.tyre), part('rim', shared.wheel.rim));
    rolling.add(face);
    steering.add(rolling);
    group.add(steering);
    return { steering, rolling, side: side * TRACK_HALF, along };
  });

  // Poses the car from a car state.
  function sync(state) {
    group.position.set(state.x, state.y, state.z);
    group.rotation.set(-state.pitch, state.heading, state.roll);
    const pitch = Math.sin(state.pitch), roll = Math.sin(state.roll);
    mounts.forEach(({ steering, rolling, side, along }, i) => {
      const wheel = state.wheels[i];
      steering.position.y = wheel.y - (state.y + along * pitch + side * roll);
      steering.rotation.y = wheel.steer;
      rolling.rotation.x = wheel.spin;
    });
  }

  return { group, sync };
}
