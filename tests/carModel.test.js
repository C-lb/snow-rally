import { Box3, MeshBasicMaterial, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { AXLE, createState, TRACK_HALF, WHEEL_RADIUS } from '../src/game/car.js';
import { buildCar } from '../src/render/carModel.js';

const plain = () => new MeshBasicMaterial();
const materials = new Proxy({}, { get: (_, name) => (name === 'ghost' ? { haze: plain(), shade: plain(), depth: plain() } : plain()) });

const meshesOf = ({ group }) => {
  const meshes = [];
  group.traverse(o => { if (o.isMesh) meshes.push(o); });
  return meshes;
};

test('the car is the size the driving takes it to be, on wheels where the driving has them', () => {
  const { group } = buildCar(materials);
  group.updateMatrixWorld(true);
  const wheels = group.children.filter(child => child.name === 'wheel');
  expect(wheels.map(w => w.position.toArray())).toEqual(
    [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([side, end]) => [side * TRACK_HALF, WHEEL_RADIUS, end > 0 ? AXLE.front : -AXLE.rear]));
  const { min, max } = new Box3().setFromObject(group);
  expect(min.y).toBeGreaterThan(-0.01);
  expect(max.x).toBeLessThan(0.97);
  expect(max.z - min.z).toBeGreaterThan(4);
  expect(max.z - min.z).toBeLessThan(4.3);
});

test('it is cheap to draw, and every corner has a direction', () => {
  const meshes = meshesOf(buildCar(materials));
  expect(meshes.length).toBeLessThanOrEqual(15);
  expect(meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0)).toBeLessThan(20000);
  for (const { geometry } of meshes) {
    const normal = geometry.getAttribute('normal');
    for (let i = 0; i < normal.count; i++) expect(Math.abs(new Vector3().fromBufferAttribute(normal, i).length() - 1)).toBeLessThan(1e-3);
  }
}, 30000);

test('it leans, steers and rolls with the driving', () => {
  const car = buildCar(materials), state = { ...createState(), x: 5, y: 2, z: 9, heading: 1 };
  Object.assign(state.wheels[0], { steer: 0.3, spin: 2, y: 2 + WHEEL_RADIUS });
  car.sync(state);
  expect(car.group.position.toArray()).toEqual([5, 2, 9]);
  expect(car.group.rotation.y).toBe(1);
  const [wheel] = car.group.children.filter(child => child.name === 'wheel');
  expect(wheel.rotation.y).toBe(0.3);
  expect(wheel.children[0].rotation.x).toBe(2);
});
