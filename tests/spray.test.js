import { describe, expect, it } from 'vitest';
import { GRIT_LIFE, PUFF_LIFE, createDealer, emission, exhaustRate, sprayRates, treadSlide } from '../src/render/spray.js';
import { WHEEL_RADIUS } from '../src/game/car.js';

const wheelOn = (surface, slip = 8, speed = 20, contact = true) => emission({ slip, speed, surface, contact });

describe('emission', () => {
  it('grows with slip and with speed', () => {
    expect(wheelOn('snow', 8).powder).toBeGreaterThan(wheelOn('snow', 4).powder * 1.5);
    expect(wheelOn('snow', 8, 20).powder).toBeGreaterThan(wheelOn('snow', 8, 3).powder * 1.5);
  });
  it('throws nothing from a wheel in the air or at rest', () => {
    expect(wheelOn('powder', 12, 30, false)).toMatchObject({ powder: 0, grit: 0 });
    expect(wheelOn('snow', 0, 0)).toMatchObject({ powder: 0, grit: 0 });
  });
  it('lifts a small trail driving straight at speed', () => {
    const trail = wheelOn('snow', 0, 28).powder;
    expect(trail).toBeGreaterThan(0.05);
    expect(trail).toBeLessThan(wheelOn('snow', 8, 28).powder / 3);
  });
  it('gives most in powder, chips on ice and next to nothing on timber', () => {
    expect(wheelOn('powder').powder).toBeGreaterThan(wheelOn('snow').powder * 1.5);
    const ice = wheelOn('ice');
    expect(ice.powder).toBe(0);
    expect(wheelOn('ice', 0, 30).powder).toBe(0);
    expect(ice.grit).toBeGreaterThan(wheelOn('snow').grit);
    expect(ice.icy).toBe(1);
    expect(wheelOn('timber').powder).toBeLessThan(wheelOn('snow').powder / 20);
  });
  it('has a limit', () => {
    expect(wheelOn('snow', 500, 50).powder).toBeLessThan(2);
    expect(wheelOn('powder', 500, 50).powder).toBeLessThan(4);
  });
});

describe('sprayRates', () => {
  const SLOTS = { puffs: 2000, grit: 6000 };
  const ratesOn = (surface, slip = 11, speed = 20) => sprayRates(Array(4).fill(wheelOn(surface, slip, speed)), 0, SLOTS);
  const sum = list => list.reduce((a, b) => a + b, 0);
  const most = ratesOn('powder', 1000, 100);

  it('never laps the ring while particles are still in the air', () => {
    const starting = exhaustRate({ rpm: 9000, speed: 0, running: 0 });
    for (const surface of ['snow', 'powder', 'ice', 'timber']) for (const slip of [0, 5, 12, 1000]) {
      for (const slots of [{ puffs: 750, grit: 2250 }, SLOTS, { puffs: 3000, grit: 9000 }]) {
        const { puffs, grit } = sprayRates(Array(4).fill(wheelOn(surface, slip, 100)), starting, slots);
        expect(sum(puffs) * PUFF_LIFE).toBeLessThanOrEqual(slots.puffs);
        expect(sum(grit) * GRIT_LIFE).toBeLessThanOrEqual(slots.grit);
      }
    }
  });
  it('comes to about half the most in the hardest slide on packed snow', () => {
    const snow = ratesOn('snow', 1000, 30);
    for (const [got, limit] of [
      [snow.puffs[0], most.puffs[0]], [snow.density[0], most.density[0]], [snow.grit[0], most.grit[0]],
    ]) {
      expect(got / limit).toBeGreaterThan(0.4);
      expect(got / limit).toBeLessThan(0.65);
    }
  });
  it('gives far more in deep powder than on packed snow in the same slide', () => {
    for (const slip of [4, 8, 12]) {
      const snow = ratesOn('snow', slip), powder = ratesOn('powder', slip);
      expect(powder.puffs[0]).toBeGreaterThan(snow.puffs[0] * 1.5);
      expect(powder.density[0]).toBeGreaterThan(snow.density[0] * 1.5);
      expect(powder.grit[0]).toBeGreaterThan(snow.grit[0] * 1.4);
    }
  });
  it('still tells a hard slide from a mild one', () => {
    for (const surface of ['snow', 'powder']) {
      const mild = ratesOn(surface, 4), hard = ratesOn(surface, 9);
      expect(hard.puffs[0]).toBeGreaterThan(mild.puffs[0] * 1.3);
      expect(hard.density[0]).toBeGreaterThan(mild.density[0] * 1.3);
    }
  });
  it('lifts no powder off ice', () => {
    expect(ratesOn('ice').puffs[0]).toBe(0);
  });
});

describe('treadSlide', () => {
  const car = (more, wheel) => ({
    heading: 0, vx: 0, vz: 0, yawRate: 0, ...more,
    wheels: Array.from({ length: 4 }, () => ({ steer: 0, slip: 0, spin: 0, ...wheel })),
  });
  const dt = 1 / 60;
  it('runs backwards when the wheel spins', () => {
    const slide = treadSlide(car({ vz: 5 }, { slip: 6 }), 2, 11 / WHEEL_RADIUS * dt, dt);
    expect(slide.x).toBeCloseTo(0);
    expect(slide.z).toBeCloseTo(-6);
  });
  it('runs forwards when it is locked', () => {
    expect(treadSlide(car({ vz: 20 }, { slip: 20 }), 2, 0, dt).z).toBeCloseTo(20);
  });
  it('runs sideways in a slide, whichever way the car faces', () => {
    const slide = treadSlide(car({ vx: 6, vz: 10 }, { slip: 6 }), 0, 10 / WHEEL_RADIUS * dt, dt);
    expect(slide.x).toBeCloseTo(6);
    expect(slide.z).toBeCloseTo(0);
    const turned = treadSlide(car({ heading: Math.PI / 2, vx: 10, vz: -6 }, { slip: 6 }), 0, 10 / WHEEL_RADIUS * dt, dt);
    expect(turned.x).toBeCloseTo(0);
    expect(turned.z).toBeCloseTo(-6);
  });
  it('is as fast as the slip', () => {
    const slide = treadSlide(car({ vx: 4, vz: 10, yawRate: 1 }, { slip: 7 }), 1, 3, dt);
    expect(Math.hypot(slide.x, slide.z)).toBeCloseTo(7);
  });
});

describe('exhaustRate', () => {
  it('is strongest at start-up and on the throttle, and gone at speed', () => {
    const idle = exhaustRate({ rpm: 900, speed: 0, running: 20 });
    expect(exhaustRate({ rpm: 900, speed: 0, running: 0 })).toBeGreaterThan(idle * 2);
    expect(exhaustRate({ rpm: 6000, speed: 3, running: 20 })).toBeGreaterThan(idle * 2);
    expect(exhaustRate({ rpm: 6000, speed: 25, running: 20 })).toBeCloseTo(0);
  });
});

describe('createDealer', () => {
  it('keeps to the rate however the time is cut up', () => {
    for (const dt of [1 / 240, 1 / 60, 0.1]) {
      const dealer = createDealer(), got = [0, 0];
      for (let t = 0; t < Math.round(4 / dt); t++) dealer.deal([33, 7], dt, 1000).counts.forEach((n, i) => { got[i] += n; });
      expect(Math.abs(got[0] - 132)).toBeLessThanOrEqual(1);
      expect(Math.abs(got[1] - 28)).toBeLessThanOrEqual(1);
    }
  });
  it('follows on round the ring', () => {
    const dealer = createDealer(), starts = [];
    for (let i = 0; i < 4; i++) starts.push(dealer.deal([4], 1, 10).start);
    expect(starts).toEqual([0, 4, 8, 2]);
  });
  it('never hands out more than there are, nor saves the rest up', () => {
    const dealer = createDealer();
    const { counts } = dealer.deal([300, 100], 1, 100);
    expect(counts[0] + counts[1]).toBeLessThanOrEqual(100);
    expect(dealer.deal([0, 0], 1, 100).counts).toEqual([0, 0]);
  });
  it('stays in the ring when it shrinks', () => {
    const dealer = createDealer();
    dealer.deal([90], 1, 100);
    expect(dealer.deal([1], 1, 20).start).toBeLessThan(20);
  });
});
