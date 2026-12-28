import { expect, test } from 'vitest';
import { DirectionalLight } from 'three/webgpu';
import { applySoftShadow } from '../src/render/softShadow.js';

const makeSun = () => {
  const sun = new DirectionalLight();
  sun.position.set(-0.6, 0.16, 0.75);
  return sun;
};

test('gives the light a soft shadow of 16 taps unless told otherwise', () => {
  const sun = makeSun();
  expect(applySoftShadow(sun)).toEqual({ taps: 16, search: 8, soft: true, turn: 0 });
  expect(sun.castShadow).toBe(true);
  expect(sun.shadow.filterNode).toBeTruthy();
});

test.each([0, 12, 64, '16px', null])('refuses %s taps and changes nothing', taps => {
  const fresh = makeSun();
  expect(() => applySoftShadow(fresh, { taps })).toThrow(/8, 16 or 32/);
  expect(fresh.castShadow).toBe(false);

  const sun = makeSun();
  const before = applySoftShadow(sun, { taps: 32 });
  expect(() => applySoftShadow(sun, { taps, soft: false })).toThrow(/8, 16 or 32/);
  expect(applySoftShadow(sun)).toEqual(before);
});

test('switches live, one setting at a time, keeping the same filter', () => {
  const sun = makeSun();
  applySoftShadow(sun);
  const { filterNode } = sun.shadow;
  expect(applySoftShadow(sun, { taps: 32 })).toMatchObject({ taps: 32, search: 16, soft: true });
  expect(applySoftShadow(sun, { soft: false })).toMatchObject({ taps: 32, soft: false });
  expect(applySoftShadow(sun, { turn: 0.25 })).toMatchObject({ taps: 32, soft: false, turn: 0.25 });
  expect(applySoftShadow(sun, { soft: true, taps: 8 })).toMatchObject({ taps: 8, soft: true, turn: 0.25 });
  expect(sun.shadow.filterNode).toBe(filterNode); // a new one would rebuild every shader
});

test('two lights keep their own settings', () => {
  const a = makeSun(), b = makeSun();
  applySoftShadow(a, { taps: 8 });
  applySoftShadow(b, { taps: 32 });
  expect(applySoftShadow(a).taps).toBe(8);
});
