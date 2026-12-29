import { describe, expect, test } from 'vitest';
import { DAY_ELEVATION, daylightAt } from '../src/game/daylight.js';

const DAY = { sun: 1, dusk: 0, moon: 0, stars: 0, lamps: 0, elevation: DAY_ELEVATION };
const every = (step, to, look) => { for (let t = 0; t <= to; t += step) look(daylightAt(t), t); };

describe('daylightAt', () => {
  test('is day until 30 seconds', () => {
    for (const time of [0, 12, 30]) expect(daylightAt(time)).toEqual(DAY);
  });

  test('is night from 70 seconds on', () => {
    const night = daylightAt(70);
    expect(night).toMatchObject({ sun: 0, dusk: 0, moon: 1, stars: 1, lamps: 1 });
    expect(night.elevation).toBeLessThan(-10 * Math.PI / 180);
    expect(daylightAt(600)).toEqual(night);
  });

  test('is on its way soon after 30 seconds', () => {
    expect(daylightAt(33).elevation).toBeLessThan(DAY_ELEVATION);
    expect(daylightAt(50)).toMatchObject({ sun: 0, moon: 0, lamps: 1 });
    expect(daylightAt(50).dusk).toBeGreaterThan(0.9);
  });

  test('never jumps', () => {
    let last = daylightAt(0);
    every(1 / 60, 100, (now, time) => {
      for (const key of Object.keys(DAY)) {
        expect(Math.abs(now[key] - last[key]), `${key} at ${time}`).toBeLessThanOrEqual(0.02);
      }
      last = now;
    });
  });

  test('never has the sun and the moon out together, and leaves a gap to turn the light in', () => {
    let dark = 0;
    every(1 / 60, 100, ({ sun, moon }) => {
      expect(Math.min(sun, moon)).toBe(0);
      if (sun === 0 && moon === 0) dark++;
    });
    expect(dark / 60).toBeGreaterThan(2);
  });

  test('keeps to 0 and 1, and only ever goes one way', () => {
    let last = daylightAt(0);
    every(0.1, 100, now => {
      for (const key of ['sun', 'dusk', 'moon', 'stars', 'lamps']) {
        expect(now[key]).toBeGreaterThanOrEqual(0);
        expect(now[key]).toBeLessThanOrEqual(1);
      }
      expect(now.elevation).toBeLessThanOrEqual(last.elevation);
      expect(now.sun).toBeLessThanOrEqual(last.sun);
      for (const key of ['moon', 'stars', 'lamps']) expect(now[key]).toBeGreaterThanOrEqual(last[key]);
      last = now;
    });
  });

  test('is always day when turned off', () => {
    for (const time of [0, 30, 45, 70, 600]) expect(daylightAt(time, false)).toEqual(DAY);
  });

  test('takes a time that makes no sense for the start', () => {
    for (const time of [-5, NaN, undefined, null]) expect(daylightAt(time)).toEqual(DAY);
  });
});
