import { describe, expect, test, vi } from 'vitest';
import { createEffects, createResolutionScaler, PRESETS } from '../src/render/effects.js';

const TABLE = [
  ['1', 'Procedural noise'], ['2', 'Normal maps'], ['3', 'Roughness maps'], ['4', 'Ambient occlusion'], ['5', 'HDRI sky'],
  ['6', 'Soft shadows'], ['7', 'Planar reflection'], ['8', 'Subsurface scattering'], ['9', 'Particles'],
  ['0', 'Volumetric lighting'], ['-', 'Motion blur'], ['=', 'Colour grade'],
];
const find = (effects, id) => effects.list.find(effect => effect.id === id);

describe('the effects', () => {
  test('are the twelve in the table, with its keys', () => {
    const { list } = createEffects();
    expect(list.map(({ key, label }) => [key, label])).toEqual(TABLE);
    expect(new Set(list.map(({ id }) => id)).size).toBe(12);
  });

  test('all start on', () => {
    expect(createEffects().list.every(({ enabled }) => enabled)).toBe(true);
  });

  test('toggle by id or by key, one at a time', () => {
    const effects = createEffects();
    effects.toggle('grade');
    expect(effects.list.filter(({ enabled }) => !enabled).map(({ id }) => id)).toEqual(['grade']);
    effects.toggle('=');
    expect(find(effects, 'grade').enabled).toBe(true);
    expect(() => effects.toggle('bloom')).toThrow(/bloom/);
  });

  test('tell listeners of every change, with the settings', () => {
    const effects = createEffects(), heard = vi.fn();
    const stop = effects.onChange(heard);
    effects.toggle('motionBlur');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][0]).toMatchObject({ motionBlur: false, blurSamples: 0 });
    effects.setPreset('high');
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    effects.toggle('motionBlur');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('the presets', () => {
  test('match the table', () => {
    expect(PRESETS).toEqual({
      low: {
        maxPixelRatio: 1, flakes: 15000, spray: 3000, aoSamples: 0, shadowTaps: 8, reflectionScale: 0.25, shaftSteps: 0, blurSamples: 8,
      },
      medium: {
        maxPixelRatio: 1.25, flakes: 35000, spray: 8000, aoSamples: 8, shadowTaps: 16, reflectionScale: 0.5, shaftSteps: 32, blurSamples: 8,
      },
      high: {
        maxPixelRatio: 2, flakes: 60000, spray: 12000, aoSamples: 16, shadowTaps: 32, reflectionScale: 0.75, shaftSteps: 60, blurSamples: 16,
      },
    });
  });

  test.each(['low', 'medium', 'high'])('%s sets what is drawn', name => {
    const effects = createEffects(name === 'medium' ? 'low' : 'medium');
    effects.setPreset(name);
    expect(effects.preset).toBe(name);
    expect(effects.settings).toMatchObject(PRESETS[name]);
  });

  test('refuse a name that is not one', () => {
    expect(() => createEffects().setPreset('ultra')).toThrow(/ultra/);
  });

  test('low has no light shafts until they are asked for', () => {
    const effects = createEffects('low');
    expect(find(effects, 'shafts').enabled).toBe(false);
    effects.toggle('shafts');
    expect(effects.settings.shaftSteps).toBe(32);
    effects.setPreset('low');
    expect(effects.settings.shaftSteps).toBe(0);
    effects.setPreset('medium');
    expect(find(effects, 'shafts').enabled).toBe(true);
  });

  test('leave alone what the player turned off', () => {
    const effects = createEffects('medium');
    effects.toggle('shafts');
    effects.toggle('ao');
    effects.setPreset('high');
    expect(effects.settings).toMatchObject({ shaftSteps: 0, aoSamples: 0, ao: false, blurSamples: 16 });
  });
});

describe('the resolution scaler', () => {
  // Feeds it frames for some seconds. `frame(scale)` is how long one takes.
  function play(scaler, seconds, frame, from = 0) {
    const changes = [];
    let now = from, scale = scaler.scale;
    while (now < from + seconds * 1000) {
      const ms = typeof frame === 'function' ? frame(scale, now) : frame;
      now += ms;
      const next = scaler.sample(ms, now);
      if (next !== scale) changes.push({ now, scale: next });
      scale = next;
    }
    return { changes, scale, now };
  }

  test('starts at full size and drops one step after sustained slow frames', () => {
    const scaler = createResolutionScaler();
    expect(scaler.scale).toBe(1);
    const { changes } = play(scaler, 3, 20);
    expect(changes).toHaveLength(1);
    expect(changes[0].scale).toBeCloseTo(0.9);
  });

  test('takes no notice of a short stutter', () => {
    const scaler = createResolutionScaler();
    const { changes } = play(scaler, 30, (_, now) => (now % 5000 < 150 ? 45 : 16.6));
    expect(changes).toEqual([]);
  });

  test('takes no notice of long gaps, as when the tab was away', () => {
    const scaler = createResolutionScaler();
    const { changes } = play(scaler, 60, 1000);
    expect(changes).toEqual([]);
  });

  test('stays between 0.6 and 1, and changes at most once in two seconds', () => {
    const scaler = createResolutionScaler();
    const { changes } = play(scaler, 300, scale => 24 + 40 * scale);
    expect(changes.length).toBeGreaterThan(2);
    for (const { scale } of changes) {
      expect(scale).toBeGreaterThanOrEqual(0.6);
      expect(scale).toBeLessThanOrEqual(1);
    }
    for (let i = 1; i < changes.length; i++) expect(changes[i].now - changes[i - 1].now).toBeGreaterThanOrEqual(2000);
  });

  test('sits still at a steady 16.5ms', () => {
    expect(play(createResolutionScaler(), 300, 16.5).changes).toEqual([]);
  });

  test('comes back to full size once the load has gone', () => {
    const scaler = createResolutionScaler();
    const { now } = play(scaler, 6, 22);
    expect(scaler.scale).toBeLessThan(1);
    expect(play(scaler, 120, 16.6, now).scale).toBe(1);
  });

  // A screen at 60Hz shows a frame that is late at the next beat, and gives no sign of
  // how much time was left over.
  test('settles where only a smaller picture keeps up', () => {
    const scaler = createResolutionScaler();
    const { changes } = play(scaler, 600, scale => (scale > 0.85 ? 21 : 16.67));
    const late = changes.filter(({ now }) => now > 300e3);
    expect(late.length).toBeLessThanOrEqual(2);
  });

  test('gives up where a smaller picture does not help', () => {
    const scaler = createResolutionScaler();
    const { scale, changes } = play(scaler, 120, 33.3);
    expect(scale).toBe(1);
    expect(changes.length).toBeLessThanOrEqual(5);
  });

  test('starts again on reset', () => {
    const scaler = createResolutionScaler();
    play(scaler, 6, scale => 10 + 14 * scale);
    scaler.reset();
    expect(scaler.scale).toBe(1);
  });
});
