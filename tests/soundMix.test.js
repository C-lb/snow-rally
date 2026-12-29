import { describe, expect, test } from 'vitest';
import { createCar, createState } from '../src/game/car.js';
import { createKnocks, createMixer } from '../src/game/soundMix.js';

const DT = 1 / 60;
const state = more => ({ ...createState(), ...more });
const sliding = slip => createState().wheels.map(wheel => ({ ...wheel, slip }));
const mix = (car, more) => createMixer().mix(car, { throttle: 0, surface: 'snow', dt: DT, ...more });

describe('engine', () => {
  test('feels the bumps of the road at speed, and none in the air', () => {
    const rough = (surface, more) => createMixer().mix(state({ speed: 25, ...more }), { throttle: 1, surface, dt: 1 / 60 }).engine.rough;
    expect(rough('powder')).toBeGreaterThan(rough('snow'));
    expect(rough('snow')).toBeGreaterThan(rough('ice'));
    expect(rough('snow', { speed: 0 })).toBe(0);
    expect(rough('snow', { wheels: state({}).wheels.map(w => ({ ...w, contact: false })) })).toBe(0);
  });

  test('fires twice a turn, as four cylinders do', () => {
    expect(mix(state({ rpm: 900 })).engine.pitch).toBeCloseTo(30);
    expect(mix(state({ rpm: 6000 })).engine.pitch).toBeCloseTo(200);
  });

  test('is louder and brighter on the throttle', () => {
    const off = mix(state({ rpm: 4000 })), on = mix(state({ rpm: 4000 }), { throttle: 1 });
    expect(on.engine.gain).toBeGreaterThan(off.engine.gain);
    expect(on.engine.cutoff).toBeGreaterThan(off.engine.cutoff);
  });

  test('lets go of the power for a moment at each gear change', () => {
    const mixer = createMixer(), with_ = { throttle: 1, surface: 'snow', dt: DT };
    const before = mixer.mix(state({ rpm: 6000, gear: 2 }), with_).engine;
    const during = mixer.mix(state({ rpm: 6000, gear: 3 }), with_).engine;
    let after;
    for (let i = 0; i < 20; i++) after = mixer.mix(state({ rpm: 6000, gear: 3 }), with_).engine;
    expect(during.gain).toBeLessThan(before.gain * 0.6);
    expect(after.gain).toBeCloseTo(before.gain);
  });
});

describe('tyres and wind', () => {
  test('a standing car makes neither', () => {
    const { tyres, wind } = mix(state());
    expect([tyres.low, tyres.mid, tyres.high, tyres.planks, wind.gain]).toEqual([0, 0, 0, 0, 0]);
  });

  test('sliding is louder than rolling, on every surface, and airborne tyres are silent', () => {
    for (const surface of ['snow', 'powder', 'ice', 'timber']) {
      const total = ({ low, mid, high }) => low + mid + high;
      const rolling = total(mix(state({ speed: 20 }), { surface }).tyres);
      expect(total(mix(state({ speed: 20, wheels: sliding(8) }), { surface }).tyres)).toBeGreaterThan(rolling * 1.5);
      const flying = sliding(0).map(wheel => ({ ...wheel, contact: false }));
      expect(total(mix(state({ speed: 20, wheels: flying }), { surface }).tyres)).toBe(0);
    }
  });

  test('each surface has its own balance', () => {
    const on = surface => mix(state({ speed: 20, wheels: sliding(8) }), { surface }).tyres;
    expect(on('ice').high).toBeGreaterThan(on('ice').low);
    expect(on('powder').low).toBeGreaterThan(on('powder').high * 3);
    expect(on('timber').planks).toBeGreaterThan(0);
    expect(on('snow').planks).toBe(0);
  });

  test('wind grows with speed', () => {
    const at = speed => mix(state({ speed })).wind.gain;
    expect(at(10)).toBeLessThan(at(20) / 2);
    expect(at(30)).toBeGreaterThan(at(20));
  });
});

describe('createKnocks', () => {
  const flat = { surface: () => 'snow', height: () => 0, at: s => ({ x: 0, z: s, heading: 0 }), nearest: (x, z) => ({ s: z, lateral: x }) };
  const wall = z => ({ query: (x, zz, r) => (zz + r > z ? [{ nx: 0, nz: -1, depth: zz + r - z }] : []) });
  const drive = (colliders, steps, input) => {
    const car = createCar(flat, colliders), knocks = createKnocks(), heard = [];
    for (let i = 0; i < steps; i++) {
      car.step(input(i), 1 / 120);
      if (i % 2) heard.push(knocks.listen(car.state, DT));
    }
    return heard;
  };
  const idle = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };

  test('hears hitting a wall, once', () => {
    const heard = drive(wall(40), 900, () => ({ ...idle, throttle: 1 }));
    expect(Math.max(...heard)).toBeGreaterThan(0.4);
    expect(heard.filter(k => k > 0.4)).toHaveLength(1);
  });

  test('hears nothing in hard driving on open ground', () => {
    const heard = drive({ query: () => [] }, 2400, i => ({
      throttle: i % 700 < 400 ? 1 : 0, brake: i % 700 > 550 ? 1 : 0,
      steer: Math.sin(i / 60), handbrake: i % 500 > 450 ? 1 : 0,
    }));
    expect(Math.max(...heard)).toBe(0);
  });

  test('hears a landing, by how long the car was up', () => {
    const land = seconds => {
      const knocks = createKnocks(), up = sliding(0).map(wheel => ({ ...wheel, contact: false }));
      for (let t = 0; t < seconds; t += DT) knocks.listen(state({ wheels: up }), DT);
      return knocks.listen(state(), DT);
    };
    expect(land(0.05)).toBe(0);
    expect(land(0.3)).toBeGreaterThan(0);
    expect(land(0.6)).toBeGreaterThan(land(0.3));
  });

  test('being put back on the road is no knock', () => {
    const knocks = createKnocks();
    knocks.listen(state({ vz: 30, speed: 30 }), DT);
    knocks.reset();
    expect(knocks.listen(state(), DT)).toBe(0);
  });
});
