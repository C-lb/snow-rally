import { describe, expect, test } from 'vitest';
import { daylightAt } from '../src/game/daylight.js';
import { KEYS, paletteAt } from '../src/render/skyPalette.js';

const degrees = Math.PI / 180, light = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('paletteAt', () => {
  test('gives each key its own colours, and stays put past the ends', () => {
    for (const key of KEYS) expect(paletteAt(key.elevation * degrees)).toEqual(key.colours);
    expect(paletteAt(1)).toEqual(KEYS[0].colours);
    expect(paletteAt(-1)).toEqual(KEYS.at(-1).colours);
  });

  test('every key has the same colours, all of them three numbers of 0 or more', () => {
    const names = Object.keys(KEYS[0].colours);
    for (const { colours } of KEYS) {
      expect(Object.keys(colours)).toEqual(names);
      for (const colour of Object.values(colours)) {
        expect(colour).toHaveLength(3);
        for (const c of colour) expect(c).toBeGreaterThanOrEqual(0);
      }
    }
  });

  test('no colour jumps over the sunset', () => {
    let last = paletteAt(daylightAt(29).elevation);
    for (let t = 29; t < 72; t += 1 / 60) {
      const now = paletteAt(daylightAt(t).elevation);
      for (const name of ['zenith', 'middle', 'away', 'towards', 'snowfield', 'skylight']) {
        const was = light(last[name]), is = light(now[name]);
        expect(Math.abs(is - was) / Math.max(is, was), `${name} at ${t}`).toBeLessThan(0.02);
      }
      last = now;
    }
  });

  test('the sky only gets darker, and never black', () => {
    const over = KEYS.map(({ colours }) => light(colours.zenith));
    for (let i = 1; i < over.length; i++) expect(over[i]).toBeLessThan(over[i - 1]);
    expect(over.at(-1)).toBeGreaterThan(0.002);
  });
});
