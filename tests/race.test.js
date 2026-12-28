import { describe, expect, test } from 'vitest';
import { createCar } from '../src/game/car.js';
import { createColliders } from '../src/game/colliders.js';
import { createRace, START_S } from '../src/game/race.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';

const DT = 1 / 120;
const LENGTH = 400; // sectors end at 100, 200, 300 and 400
const stage = { code: 'test', length: LENGTH };
// A road along +Z, so z is the distance down it and x the distance from it.
const terrain = { nearest: (x, z) => ({ s: z, lateral: x, index: 0 }) };
const car = (z = 0, x = 0, more) => ({ x, y: 0, z, heading: 0, pitch: 0, roll: 0, speed: 0, ...more });

const make = () => createRace(stage, terrain);
// Holds the car in one place for some seconds. Returns any places it asked to recover to.
function hold(race, seconds, state = car()) {
  const recovered = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const at = race.update(state, DT);
    if (at !== null) recovered.push(at);
  }
  return recovered;
}
function started() {
  const race = make();
  hold(race, 3);
  return race;
}
// Drives down the road in half metre steps, one per update.
function driveTo(race, z) {
  for (let at = race.progress + 0.5; at < z; at += 0.5) race.update(car(at), DT);
  race.update(car(z), DT);
}

describe('countdown', () => {
  test('lasts 3 seconds, on no clock', () => {
    const race = make();
    expect(race.phase).toBe('countdown');
    hold(race, 2.99);
    expect(race.phase).toBe('countdown');
    expect(race.countdown).toBeGreaterThan(0);
    hold(race, 0.01);
    expect(race.phase).toBe('running');
    expect(race.countdown).toBe(0);
    expect(race.time).toBe(0);
  });

  test('throttle, brake and handbrake are ignored, steering is not', () => {
    const controls = make().controls({ throttle: 1, brake: 1, steer: -0.5, handbrake: 1 }, 0);
    expect(controls).toEqual({ throttle: 0, brake: 0, steer: -0.5, handbrake: 0 });
    const input = { throttle: 1, brake: 0, steer: 0, handbrake: 0 };
    expect(started().controls(input, 0)).toBe(input);
  });

  test('the car is held still on the start line at full throttle', () => {
    const real = createStage('pinewood');
    const ground = createTerrain(real);
    const vehicle = createCar(ground, createColliders());
    vehicle.reset(START_S);
    const race = createRace(real, ground);
    const { x, z } = vehicle.state;
    while (race.phase === 'countdown') {
      vehicle.step(race.controls({ throttle: 1, brake: 1, steer: 1, handbrake: 0 }, vehicle.state.speed), DT);
      race.update(vehicle.state, DT);
    }
    expect(Math.hypot(vehicle.state.x - x, vehicle.state.z - z)).toBeLessThan(0.001);
    expect(START_S).toBeLessThan(-2); // the whole car is behind the line
  });

  test('recovery does nothing', () => {
    const race = make();
    expect(race.recover()).toBeNull();
    expect(hold(race, 2.9, car(0, 40))).toEqual([]);
    expect(race.penalty).toBe(0);
  });
});

describe('clock and sectors', () => {
  test('counts driving time', () => {
    const race = started();
    hold(race, 2.5);
    expect(race.time).toBeCloseTo(2.5, 6);
  });

  test('pausing adds no time and resumes where it was', () => {
    const race = make();
    hold(race, 1);
    race.pause();
    expect(race.phase).toBe('paused');
    hold(race, 5);
    race.resume();
    expect(race.phase).toBe('countdown');
    expect(race.countdown).toBeCloseTo(2, 6);
    hold(race, 3);
    race.pause();
    race.pause();
    expect(race.recover()).toBeNull();
    hold(race, 60, car(0, 40));
    race.resume();
    expect(race.phase).toBe('running');
    expect(race.time).toBeCloseTo(1, 6);
    expect(race.penalty).toBe(0);
  });

  test('resume without a pause changes nothing', () => {
    const race = make();
    race.resume();
    expect(race.phase).toBe('countdown');
  });

  test('sectors are cumulative, include penalties so far, and the last is the result', () => {
    const race = started();
    hold(race, 1);
    driveTo(race, 100);
    expect(race.sectors).toHaveLength(1);
    expect(race.sectors[0]).toBeCloseTo(race.time, 9);
    race.recover();
    driveTo(race, 200);
    expect(race.sectors[1]).toBeCloseTo(race.time + 3, 9);
    driveTo(race, 300);
    const third = race.time + 3;
    race.recover();
    driveTo(race, LENGTH);
    expect(race.phase).toBe('finished');
    expect(race.penalty).toBe(6);
    expect(race.sectors).toHaveLength(4);
    expect(race.sectors[2]).toBeCloseTo(third, 9); // the second penalty came after it
    expect(race.sectors[3]).toBe(race.time + race.penalty);
    expect([...race.sectors].sort((a, b) => a - b)).toEqual(race.sectors);
  });

  test('finishes exactly on the line and not a millimetre before', () => {
    const race = started();
    driveTo(race, LENGTH - 0.001);
    expect(race.phase).toBe('running');
    race.update(car(LENGTH), DT);
    expect(race.phase).toBe('finished');
    expect(race.progress).toBe(LENGTH);
    const { time } = race;
    hold(race, 5, car(LENGTH + 50));
    race.pause();
    expect(race.phase).toBe('finished');
    expect(race.recover()).toBeNull();
    expect(race.time).toBe(time);
    expect(race.sectors).toHaveLength(4);
  });

  test('brakes to a stop after the finish without ever reversing', () => {
    const race = started();
    driveTo(race, LENGTH);
    const input = { throttle: 1, brake: 0, steer: 1, handbrake: 0 };
    expect(race.controls(input, 30)).toEqual({ throttle: 0, brake: 1, steer: 1, handbrake: 0 });
    expect(race.controls(input, 0.5)).toEqual({ throttle: 0, brake: 0, steer: 1, handbrake: 0 });
  });
});

describe('progress', () => {
  test('follows the road forwards and never goes back', () => {
    const race = started();
    driveTo(race, 50);
    race.update(car(30), DT);
    expect(race.progress).toBe(50);
  });

  test('ignores the car away from the road', () => {
    const race = started();
    race.update(car(20, 12), DT);
    expect(race.progress).toBe(0);
  });

  test('cannot jump more than 60m in one update, so a cut cannot skip sectors', () => {
    const race = started();
    driveTo(race, 50);
    race.update(car(111), DT);
    expect(race.progress).toBe(50);
    expect(race.missed).toBe(true);
    expect(race.sectors).toEqual([]);
    // Driving on from there still counts for nothing.
    for (let z = 111; z <= LENGTH + 20; z += 0.5) race.update(car(z), DT);
    expect(race.progress).toBe(50);
    expect(race.phase).toBe('running');
    race.update(car(110), DT);
    expect(race.progress).toBe(110);
    expect(race.missed).toBe(false);
  });

  test('after a long cut, recovery goes back to the last good place, and driving on works', () => {
    const race = started();
    driveTo(race, 150);
    race.update(car(390), DT);
    expect(race.phase).toBe('running');
    expect(race.recover()).toBe(150);
    expect(race.missed).toBe(false);
    driveTo(race, LENGTH);
    expect(race.phase).toBe('finished');
  });
});

describe('recovery', () => {
  test('adds 3s and returns the last progress', () => {
    const race = started();
    driveTo(race, 70);
    expect(race.recover()).toBe(70);
    expect(race.penalty).toBe(3);
  });

  test('triggers by itself after 3s at 26m from the road, either side', () => {
    for (const x of [26, -26]) {
      const race = started();
      driveTo(race, 70);
      expect(hold(race, 2.99, car(80, x))).toEqual([]);
      expect(hold(race, 0.01, car(80, x))).toEqual([70]);
      expect(race.penalty).toBe(3);
    }
  });

  test('does not trigger at 24m', () => {
    const race = started();
    expect(hold(race, 10, car(0, 24))).toEqual([]);
    expect(race.penalty).toBe(0);
  });

  test('needs the 3 seconds in one go', () => {
    const race = started();
    hold(race, 2, car(0, 30));
    hold(race, 0.1);
    expect(hold(race, 2, car(0, 30))).toEqual([]);
  });

  test('triggers upside down, even on the road', () => {
    for (const tilt of [{ roll: 3 }, { pitch: -2 }]) {
      const race = started();
      expect(hold(race, 3, car(0, 0, tilt))).toEqual([0]);
    }
  });

  test('a manual recovery starts the 3 seconds again', () => {
    const race = started();
    hold(race, 2, car(0, 30));
    race.recover();
    expect(hold(race, 2, car(0, 30))).toEqual([]);
  });
});

test('restart puts everything back', () => {
  const race = started();
  driveTo(race, 150);
  race.recover();
  race.update(car(390), DT);
  race.pause();
  race.restart();
  expect(race.phase).toBe('countdown');
  expect(race).toMatchObject({ countdown: 3, time: 0, penalty: 0, sectors: [], progress: 0, missed: false });
});
