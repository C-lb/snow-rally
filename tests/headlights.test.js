import { expect, test } from 'vitest';
import { createHeadlights } from '../src/render/headlights.js';

const car = { x: 10, y: 2, z: -30, heading: 0.7, pitch: 0.1 };

test('headlights come on and off with the lamps', () => {
  const lamps = createHeadlights();
  expect(lamps.power.value).toBe(0);
  lamps.update(car, 0.4, []);
  expect(lamps.power.value).toBe(0.4);
  lamps.update(car, 0, []);
  expect(lamps.power.value).toBe(0);
});
