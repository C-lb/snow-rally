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

  test.each([400, 2000, 30000])('takes no notice of one gap of %dms, as when the tab was away', gap => {
    const scaler = createResolutionScaler();
    const { now } = play(scaler, 10.5, 16.67);
    expect(scaler.sample(gap, now + gap)).toBe(1);
    expect(play(scaler, 60, 16.67, now + gap).changes).toEqual([]);
  });

  test('takes no notice of a gap now and then', () => {
    const scaler = createResolutionScaler();
    let next = 5000;
    const { changes } = play(scaler, 120, (_, now) => {
      if (now < next) return 16.67;
      next = now + 8000;
      return 900;
    });
    expect(changes).toEqual([]);
  });

  test.each([300, 1000])('shrinks where every frame takes %dms', ms => {
    const scaler = createResolutionScaler();
    expect(play(scaler, 60, ms).scale).toBeCloseTo(0.6);
  });

  test('shrinks where every other frame takes 300ms', () => {
    const scaler = createResolutionScaler();
    let odd = false;
    expect(play(scaler, 60, () => ((odd = !odd) ? 300 : 40)).scale).toBeCloseTo(0.6);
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
  const BEAT = 16.67;
  const share = (changes, from, to, test) => { // of the time from..to ms that test(scale) holds
    let held = 0, at = from, scale = changes.filter(({ now }) => now <= from).at(-1)?.scale ?? 1;
    for (const change of [...changes.filter(({ now }) => now > from && now < to), { now: to }]) {
      if (test(scale)) held += change.now - at;
      at = change.now;
      scale = change.scale;
    }
    return held / (to - from);
  };

  test('spends little time finding out that only a smaller picture keeps up', () => {
    const { changes } = play(createResolutionScaler(), 900, scale => (scale > 0.85 ? 21 : BEAT));
    expect(share(changes, 300e3, 900e3, scale => scale > 0.85)).toBeLessThan(0.06);
    const tries = changes.filter(({ now, scale }) => now > 300e3 && scale > 0.85);
    expect(tries.length).toBeGreaterThan(5); // but goes on trying, at least once a minute or so
  });

  test('stays at the smallest size where even that is slow', () => {
    for (const frame of [33.3, scale => 20 + 40 * scale]) {
      const { scale, changes } = play(createResolutionScaler(), 300, frame);
      expect(scale).toBeCloseTo(0.6);
      expect(changes).toHaveLength(4);
    }
  });

  // 38ms at full size and 17.8ms at 0.6
  const slow = scale => 17.8 + (scale - 0.6) * 50.5;

  test.each([3, 7, 40])('a spike of 5s from second %d does not strand a slow machine at full size', from => {
    const { changes } = play(createResolutionScaler(), 300, (scale, now) => slow(scale) * (now > from * 1000 && now < from * 1000 + 5000 ? 2.5 : 1));
    expect(share(changes, 20e3, 300e3, scale => scale < 0.65)).toBe(1);
  });

  // 26ms at full size, on a 60Hz screen: 0.7 keeps up
  const middling = scale => 26 * (0.25 + 0.75 * scale * scale);

  test.each([12, 45, 100])('gets over a heavy stretch of 15s from second %d', from => {
    const heavy = now => now > from * 1000 && now < from * 1000 + 15000;
    const { changes } = play(createResolutionScaler(), 600, (scale, now) => Math.max(BEAT, middling(scale) * (heavy(now) ? 2.2 : 1)));
    const after = (from + 15) * 1000 + 1000;
    expect(share(changes, after, after + 200e3, scale => scale > 0.75)).toBeLessThan(0.12);
    expect(share(changes, after + 100e3, 600e3, scale => scale > 0.65)).toBeGreaterThan(0.8);
  });

  test('waits no more than about a minute, however often bigger pictures have failed', () => {
    const scaler = createResolutionScaler();
    const { now } = play(scaler, 1200, scale => (scale > 0.65 ? 30 : BEAT));
    expect(scaler.scale).toBeCloseTo(0.6);
    const { changes } = play(scaler, 240, BEAT, now);
    expect(changes[0].now - now).toBeLessThan(65e3);
    expect(changes.at(-1).scale).toBe(1);
  });

  test('one failure is one failure, though the picture has to shrink several steps after it', () => {
    const scaler = createResolutionScaler();
    // One step down, one up after 8s, and then a load that takes it to the smallest.
    const { now, changes } = play(scaler, 30, (scale, now) => (now < 2500 ? 20 : now < 11500 ? BEAT : slow(scale) * 1.5));
    expect(changes.map(({ scale }) => +scale.toFixed(1))).toEqual([0.9, 1, 0.9, 0.8, 0.7, 0.6]);
    const { changes: later } = play(scaler, 30, BEAT, now);
    expect(later[0].now - now).toBeLessThan(18e3);
  });

  test('starts again on reset', () => {
    const scaler = createResolutionScaler();
    play(scaler, 6, scale => 10 + 14 * scale);
    scaler.reset();
    expect(scaler.scale).toBe(1);
  });
});
