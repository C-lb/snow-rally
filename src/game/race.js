// The rules of a timed stage: countdown, clock, sectors and recovery.
//
//   const race = createRace(stage, terrain);
//   race.controls(input, speed)   what the car may be given of the player's input
//   race.update(carState, dt)     once per fixed step, after the car has moved
//   race.recover()                the recover button
//
// update() and recover() return null, or the distance down the road to put the
// car back to (car.reset(at)), stopped. The race never moves the car itself.
//
// time is driving time, penalty is kept apart, and the result is time + penalty.
// sectors are the times at each quarter of the stage, from the start, penalties
// so far included, so the fourth is the result.
//
// progress is the furthest the car has got, from 0 on the start line to
// stage.length on the finish. It only follows a car within ON_COURSE of the road
// and only by MAX_JUMP at a time, so a cut across country counts for nothing and
// can't skip a sector. A car back on the road further on than that has `missed`
// part of the stage: it can drive back to within MAX_JUMP, or recover, which
// always returns it to progress. So there is always a way on.

import { createTerrain } from './terrain.js';

export const START_S = -4; // where the car waits: all of it just behind the line
export const PENALTY = 3;

const COUNTDOWN = 3;
const SECTORS = 4;
const ON_COURSE = 10; // metres from the centre line that still count as progress
const MAX_JUMP = 60;
const LOST = 25; // further from the road than this, or upside down...
const LOST_TIME = 3; // ...for this long, and the car is recovered
const STOPPED = 1; // m/s, below which the brake is let go after the finish
const EPSILON = 1e-6; // so that 360 steps of 1/120s make 3 seconds

export function createRace(stage, terrain = createTerrain(stage)) {
  let phase, held, countdown, time, penalty, progress, missed, lost;
  const sectors = [];

  function restart() {
    phase = 'countdown';
    countdown = COUNTDOWN;
    time = penalty = progress = lost = 0;
    missed = false;
    sectors.length = 0;
  }

  function pause() {
    if (phase !== 'countdown' && phase !== 'running') return;
    held = phase;
    phase = 'paused';
  }

  function resume() {
    if (phase === 'paused') phase = held;
  }

  function recover() {
    if (phase !== 'running') return null;
    penalty += PENALTY;
    lost = 0;
    missed = false;
    return progress;
  }

  function controls(input, speed) {
    if (phase === 'running') return input;
    // Countdown: the car is held. Finished: it pulls up, and never into reverse.
    const brake = phase === 'finished' && speed > STOPPED ? 1 : 0;
    return { throttle: 0, brake, steer: input.steer, handbrake: 0 };
  }

  function update(car, dt) {
    if (phase === 'countdown') {
      countdown -= dt;
      if (countdown < EPSILON) {
        countdown = 0;
        phase = 'running';
      }
      return null;
    }
    if (phase !== 'running') return null;
    time += dt;

    const road = terrain.nearest(car.x, car.z);
    const distance = Math.abs(road.lateral);
    const onCourse = distance < ON_COURSE;
    missed = onCourse && road.s - progress > MAX_JUMP;
    if (onCourse && !missed) progress = Math.max(progress, Math.min(stage.length, road.s));

    while (sectors.length < SECTORS && progress >= stage.length * (sectors.length + 1) / SECTORS - EPSILON) {
      sectors.push(time + penalty);
    }
    if (sectors.length === SECTORS) {
      phase = 'finished';
      return null;
    }

    const over = Math.abs(car.roll) > Math.PI / 2 || Math.abs(car.pitch) > Math.PI / 2;
    lost = distance > LOST || over ? lost + dt : 0;
    return lost >= LOST_TIME - EPSILON ? recover() : null;
  }

  restart();
  return {
    get phase() { return phase; },
    get countdown() { return countdown; },
    get time() { return time; },
    get penalty() { return penalty; },
    get progress() { return progress; },
    get missed() { return missed; },
    sectors,
    controls, update, recover, pause, resume, restart,
  };
}
