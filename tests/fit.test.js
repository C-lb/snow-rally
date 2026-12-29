import { afterEach, expect, test, vi } from 'vitest';
import { createFit } from '../src/render/renderer.js';

afterEach(() => vi.unstubAllGlobals());

function setUp() {
  const sizes = [], camera = { aspect: 0, updateProjectionMatrix() {} };
  let ratio = 1;
  const renderer = { setPixelRatio(value) { ratio = value; }, setSize(w, h) { sizes.push([w * ratio, h * ratio].map(Math.floor)); } };
  const fit = createFit(renderer, camera);
  return { sizes, camera, at(innerWidth, innerHeight, ratio) { vi.stubGlobal('window', { innerWidth, innerHeight }); return fit(ratio); } };
}

test('the picture follows the window and the ratio, and only when they change', () => {
  const { sizes, camera, at } = setUp();
  expect(at(800, 400, 1)).toBe(true);
  expect(at(800, 400, 1)).toBe(false);
  expect(at(800, 400, 0.7)).toBe(true);
  expect(sizes).toEqual([[800, 400], [560, 280]]);
  expect(camera.aspect).toBe(2);
});

test('a window too small for one pixel is left until it grows', () => {
  const { sizes, at } = setUp();
  for (const size of [[0, 400, 1], [1, 400, 0.7], [800, 1, 0.99], [1, 1, 0.5]]) expect(at(...size), String(size)).toBe(false);
  expect(sizes).toEqual([]);
  expect(at(1, 400, 1)).toBe(true);
  expect(at(2, 400, 0.5)).toBe(true);
  expect(sizes).toEqual([[1, 400], [1, 200]]);
});
