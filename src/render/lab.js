// The ?lab page: every material on a sphere and a plane, backlit banks, turned
// instances with snow on them, the car, and a pole and trees for their shadows. Drag
// to look around; keys 1 to 5 switch noise, normal, roughness, ao and sss, and key 6
// switches between soft and crisp shadows.

import {
  BoxGeometry,
  BufferAttribute,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { smooth } from '../game/terrain.js';
import { buildCar } from './carModel.js';
import { createMaterials, drawWithoutPrePass, materialFlags } from './materials.js';
import { createSky } from './sky.js';
import { buildScatter } from './scatter.js';
import { applySoftShadow, followShadow } from './softShadow.js';
import { TILE } from './textures.js';

const FROM_ABOVE = ['ground', 'road', 'bank', 'snowCap', 'ice'];
const BUILT = ['timber', 'bark', 'stone', 'roofing', 'paintedMetal', 'cladding'];
const CAR = ['carPaint', 'glass', 'tyre', 'trim'];
const SPACING = 4.5;

// Uvs in metres, as the materials expect.
function scaleUv(geometry, w, h) {
  const at = geometry.getAttribute('uv');
  for (let i = 0; i < at.count; i++) at.setXY(i, at.getX(i) * w, at.getY(i) * h);
  return geometry;
}

// The attributes that the road, bank and ice materials read.
function withRoadside(geometry) {
  const { count } = geometry.getAttribute('position');
  const line = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) line[i * 3 + 1] = 1;
  geometry.setAttribute('crest', new BufferAttribute(new Float32Array(count).fill(0.5), 1));
  // Open ice, away from the shore and the road.
  geometry.setAttribute('lake', new BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => 60 - i % 3 * 30), 3));
  return geometry.setAttribute('line', new BufferAttribute(line, 3));
}

const flat = (width, depth) => scaleUv(new PlaneGeometry(width, depth), width, depth).rotateX(-Math.PI / 2);

// Road uvs are metres from the centre line, then metres along.
function road(length) {
  const geometry = withRoadside(flat(7, length));
  const at = geometry.getAttribute('uv');
  for (let i = 0; i < at.count; i++) at.setX(i, at.getX(i) - 3.5);
  return geometry;
}

// The bank's real cross section, `length` metres of it along x.
function bankGeometry(length) {
  const geometry = new PlaneGeometry(length, 3.3, 120, 24).rotateX(-Math.PI / 2);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const d = p.getZ(i) + 1.65;
    p.setY(i, 0.6 * (d < 1.1 ? smooth(d / 1.1) : smooth((3.3 - d) / 2.2)));
  }
  const crest = Float32Array.from({ length: p.count }, (_, i) => p.getY(i) / 0.6);
  geometry.setAttribute('crest', new BufferAttribute(crest, 1));
  geometry.computeVertexNormals();
  return geometry;
}

export async function createLab(renderer, textures) {
  const scene = new Scene();
  const sky = await createSky(renderer, scene);
  renderer.shadowMap.enabled = true;
  applySoftShadow(sky.sun, { taps: 16 });
  const materials = createMaterials(textures, sky.uniforms);
  drawWithoutPrePass(materials);
  const camera = new PerspectiveCamera(45, 1, 0.1, 500);
  const controls = new OrbitControls(camera, renderer.domElement);
  const views = {};

  const add = (geometry, material, x, y, z, parent = scene) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  add(flat(400, 400), materials.ground, 0, -0.02, 0);

  const ball = withRoadside(scaleUv(new SphereGeometry(0.8, 64, 40), 5, 2.5));
  [...FROM_ABOVE, ...BUILT, ...CAR].forEach((name, i) => {
    const x = (i % 5 - 2) * SPACING, z = -Math.floor(i / 5) * SPACING;
    add(ball, materials[name], x - 0.9, 0.8, z);
    const plane = withRoadside(flat(1.9, 1.9));
    if (!FROM_ABOVE.includes(name)) plane.rotateX(Math.PI / 2).translate(0, 0.97, 0);
    add(plane, materials[name], x + 1, 0.02, z);
    views[name] = { from: [x + 0.2, 1.9, z + 4], to: [x, 0.7, z] };
  });
  views.all = { from: [0, 9, 13], to: [0, 0, -6] };
  views.sunward = { from: [9, 3.2, -14], to: [-6, 0.4, -3] };

  // Four tiles each way, square on.
  BUILT.slice(0, 5).forEach((name, i) => {
    const size = TILE[name] * 4;
    add(scaleUv(new PlaneGeometry(size, size), size, size), materials[name], 40 + i * 12, 4, 0);
    views[`tiled ${name}`] = { from: [40 + i * 12, 4, size * 1.25], to: [40 + i * 12, 4, 0] };
  });
  for (const [i, name] of ['ground', 'packed', 'ice'].entries()) {
    const material = { ground: materials.ground, packed: materials.road, ice: materials.ice }[name];
    const x = -45, z = i * 45;
    add(name === 'packed' ? road(36) : withRoadside(flat(36, 36)), material, x, 0, z);
    views[`tiled ${name}`] = { from: [x, 30, z + 12], to: [x, 0, z] };
    views[`low ${name}`] = { from: [x, 1.5, z - 18], to: [x, 0, z] };
  }

  // The bank lies across the sun's direction, so its near side is in shade.
  const towards = new Vector3().copy(sky.sunDirection).setY(0).normalize();
  const bank = new Group();
  bank.position.set(0, -0.02, 22); // level with the ground, or light gets in under its edge
  bank.rotation.y = Math.atan2(towards.x, towards.z);
  add(bankGeometry(24), materials.bank, 0, 0, 0, bank);
  scene.add(bank);
  const beside = (across, up, along) => [
    bank.position.x + towards.x * across + towards.z * along, up, bank.position.z + towards.z * across - towards.x * along];
  views.backlit = { from: beside(-5.5, 1.5, 1.5), to: beside(1, 0.35, 0) };
  views.frontlit = { from: beside(6, 1.8, 1.5), to: beside(0, 0.3, 0) };

  // Boxes turned every way. Snow belongs only on what faces up in the world.
  const turned = new InstancedMesh(scaleUv(new BoxGeometry(1.5, 1.5, 1.5), 1.5, 1.5), materials.timber, 6);
  const stones = new InstancedMesh(scaleUv(new BoxGeometry(1.5, 1.5, 1.5), 1.5, 1.5), materials.stone, 6);
  const capped = new InstancedMesh(new SphereGeometry(0.7, 32, 20), materials.snowCap, 6);
  for (let i = 0; i < 6; i++) {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0.4).normalize(), i * Math.PI / 5);
    const put = (mesh, z) => mesh.setMatrixAt(
      i, new Matrix4().compose(new Vector3(18 + i * 2.6, 1.3, z), turn, new Vector3(1, 1, 1)));
    put(turned, 0);
    put(stones, -4);
    put(capped, 3);
  }
  for (const mesh of [turned, stones, capped]) mesh.castShadow = mesh.receiveShadow = true;
  scene.add(turned, stones, capped);
  views.instances = { from: [24.5, 4, 11], to: [24.5, 1, -1] };

  const car = buildCar(materials).group;
  car.position.set(18, 0, 14);
  const ghost = buildCar(materials, { ghost: true }).group;
  ghost.position.set(21, 0, 14);
  scene.add(car, ghost);
  views.car = { from: [14.6, 1.7, 9.6], to: [18, 0.6, 14] };
  views['car side'] = { from: [13, 1.1, 15], to: [18, 0.6, 14] };
  views['car front'] = { from: [16.4, 1.3, 19], to: [18.4, 0.6, 14] };

  // A 6m pole, whose shadow is 38m long, and a row of trees that shade a bank.
  const pole = [20, 0, 60];
  add(new CylinderGeometry(0.07, 0.07, 6.2, 16), materials.trim, pole[0], 2.9, pole[2]);
  const downSun = (at, distance, across, up) => [
    at[0] - towards.x * distance + towards.z * across, up, at[2] - towards.z * distance - towards.x * across];
  views.pole = { from: downSun(pole, -3, 6, 5), to: downSun(pole, 13, -1, 0) };
  views['pole base'] = { from: downSun(pole, 1.5, 2.2, 1.3), to: downSun(pole, 1.2, 0, 0) };
  views['pole tip'] = { from: downSun(pole, 14, 4, 2.5), to: downSun(pole, 24, 0, 0) };
  const wood = [-10, 0, 100];
  const trees = { pine: [], dead: [], rock: [], grass: [], pole: [], post: [] };
  const plant = (kind, x, z, variant = 0, scale = 1) => trees[kind].push({
    x, y: 0, z, rot: x * 7 + z, scale, variant, chance: trees[kind].length * 0.6180339887 % 1,
  });
  for (let i = 0; i < 7; i++) {
    const [x, , z] = downSun(wood, (i * 7) % 5, (i - 3) * 3.4, 0);
    plant('pine', x, z, i % 3, 0.7 + (i * 5) % 7 * 0.07);
  }
  // One of everything in a row.
  [['pine', 0], ['pine', 1], ['pine', 2], ['dead', 0], ['rock', 0], ['rock', 1], ['rock', 2], ['grass', 0], ['grass', 1], ['pole', 0], ['post', 0]]
    .forEach(([kind, variant], i) => {
      const x = 60 + (i < 4 ? i * 7 : 24 + (i - 3) * 3), z = 60;
      plant(kind, x, z, variant);
      const near = i < 4 ? 14 : 3.5;
      views[`${kind} ${variant}`] = { from: [x - near * 0.3, near * 0.25 + 0.4, z - near], to: [x, i < 4 ? 5 : 0.5, z] };
    });
  const scatter = buildScatter(trees, materials);
  scene.add(scatter.group);
  const shady = new Group();
  shady.position.set(...downSun(wood, 14, 0, -0.02));
  shady.rotation.y = bank.rotation.y;
  add(bankGeometry(60), materials.bank, 0, 0, 0, shady);
  scene.add(shady);
  views.wood = { from: downSun(wood, 55, 16, 5), to: downSun(wood, 14, 0, 2) };
  views['shaded bank'] = { from: downSun(wood, 21, 3, 1.8), to: downSun(wood, 13, 0, 0.4) };
  views['sky sunward'] = { from: [0, 2, 40], to: [towards.x * 9, 4, 40 + towards.z * 9] };
  views['sky away'] = { from: [0, 2, 40], to: [-towards.x * 9, 4, 40 - towards.z * 9] };

  const view = name => {
    camera.position.set(...views[name].from);
    controls.target.set(...views[name].to);
    controls.update();
  };
  view('all');

  let soft = true;
  addEventListener('keydown', event => {
    if (event.key === '6') applySoftShadow(sky.sun, { soft: soft = !soft });
    const chosen = Object.values(materialFlags)[Number(event.key) - 1];
    if (chosen) chosen.value = 1 - chosen.value;
  });

  return {
    scene, camera, sky, materials, flags: materialFlags, views: Object.keys(views), view,
    softShadow: options => applySoftShadow(sky.sun, options),
    // Call before each render.
    update() {
      followShadow(sky.sun, controls.target);
      scatter.update(camera);
    },
  };
}
