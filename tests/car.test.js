import { describe, expect, test } from 'vitest';
import { BODY, createCar, interpolateState } from '../src/game/car.js';
import { createColliders } from '../src/game/colliders.js';
import { makeRng } from '../src/game/rng.js';
import { easeSteering } from '../src/input.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';
import { createDriver } from './driver.js';

const DT = 1 / 120;
const NONE = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
const input = part => ({ ...NONE, ...part });

const stub = (surface = 'snow', height = () => 0) => ({
  height,
  normal: () => [0, 1, 0],
  surface: () => surface,
  nearest: (x, z) => ({ s: z, lateral: x, index: 0 }),
  at: s => ({ x: 0, y: height(0, s), z: s, heading: 0 }),
});

function make(terrain = stub(), colliders = createColliders()) {
  const car = createCar(terrain, colliders);
  car.reset(0);
  return car;
}

function run(car, seconds, control, each) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    car.step(typeof control === 'function' ? control(car.state, i * DT) : control, DT);
    each?.(car.state, i * DT);
  }
  return car.state;
}

const launch = (car, speed) => { car.state.vz = speed; };

const everyNumber = (value, path = 'state') => {
  if (typeof value === 'number') expect(Number.isFinite(value), path).toBe(true);
  else if (value && typeof value === 'object') for (const k in value) everyNumber(value[k], `${path}.${k}`);
};

describe('on flat ground', () => {
  test('full throttle passes 25 m/s within 8s and never 48 m/s', () => {
    const car = make();
    let top = 0;
    run(car, 8, input({ throttle: 1 }));
    expect(car.state.speed).toBeGreaterThan(25);
    run(car, 90, input({ throttle: 1 }), s => { top = Math.max(top, s.speed); });
    expect(top).toBeLessThan(48);
    expect(top).toBeGreaterThan(35);
    expect(Math.abs(car.state.x)).toBeLessThan(0.01);
  });

  test('braking on ice takes at least 1.8 times as far as on snow', () => {
    const distance = surface => {
      const car = make(stub(surface));
      launch(car, 25);
      let stopped = null;
      run(car, 30, s => input({ brake: s.vz > 0.3 ? 1 : 0 }), s => {
        if (stopped === null && s.vz <= 0.3) stopped = s.z;
      });
      return stopped;
    };
    expect(distance('ice') / distance('snow')).toBeGreaterThan(1.8);
  });

  // A keyboard: control(state) picks keys, and steering eases as it does in play.
  const keyboard = control => {
    let steer = 0;
    return (state, t) => {
      const keys = control(state, t);
      steer = easeSteering(steer, keys.steer ?? 0);
      return input({ ...keys, steer });
    };
  };
  // Slides with the handbrake until slip passes 0.5 rad. Returns how long it took.
  const startSlide = (car, steer) => {
    let time = 0;
    const keys = keyboard(() => ({ handbrake: 1, steer }));
    while (Math.abs(car.state.slip) <= 0.5 && time < 3) {
      car.step(keys(car.state), DT);
      time += DT;
    }
    expect(Math.abs(car.state.slip)).toBeGreaterThan(0.5);
    return time;
  };
  // Steers against the slide at the given throttle. Returns when slip was last over 0.15.
  const catchSlide = (car, throttle) => {
    let caught = 0;
    run(car, 4, keyboard(s => ({ throttle, steer: Math.abs(s.slip) > 0.12 ? -Math.sign(s.slip) : 0 })), (s, t) => {
      if (Math.abs(s.slip) >= 0.15) caught = t;
    });
    return caught;
  };

  test.each([['left', -1], ['right', 1]])('handbrake turns %s and a keyboard can catch it', (_, steer) => {
    const car = make();
    launch(car, 20);
    expect(startSlide(car, steer)).toBeLessThan(1.05); // 1.2s if the rear kept its grip
    expect(Math.sign(car.state.heading)).toBe(-steer);
    expect(catchSlide(car, 0.5)).toBeLessThan(2.5);
  });

  test.each(['snow', 'ice'].flatMap(surface => [14, 18, 24].flatMap(speed =>
    [-1, 1].map(steer => ({ surface, speed, steer })))),
  )('on $surface at $speed m/s a slide holds on throttle and taps of steer $steer, then lets go', ({ surface, speed, steer }) => {
    const car = make(stub(surface));
    launch(car, speed);
    startSlide(car, steer);
    const side = Math.sign(car.state.slip);
    let least = Infinity, most = 0;
    // Negative slip goes with a left turn, which is negative steer.
    run(car, 2.5, keyboard(s => ({ throttle: 1, steer: side * s.slip < 0.4 ? steer : 0 })), s => {
      least = Math.min(least, side * s.slip);
      most = Math.max(most, Math.abs(s.slip));
    });
    expect(least).toBeGreaterThan(0.25);
    expect(most).toBeLessThan(1.2);
    expect(catchSlide(car, 0)).toBeLessThan(2.5);
  });

  // How far the direction of travel swings round in 2.5s, sliding on full throttle with taps of steer.
  const swing = (surface, speed) => {
    const car = make(stub(surface));
    launch(car, speed);
    startSlide(car, -1);
    let turned = 0, last = Math.atan2(car.state.vx, car.state.vz);
    run(car, 2.5, keyboard(s => ({ throttle: 1, steer: -s.slip < 0.6 ? -1 : 0 })), s => {
      const now = Math.atan2(s.vx, s.vz);
      turned += Math.atan2(Math.sin(now - last), Math.cos(now - last));
      last = now;
    });
    return turned;
  };
  test('a held slide on snow carries the car round a hairpin', () => {
    expect(swing('snow', 14)).toBeGreaterThan(1.45);
    expect(swing('ice', 14)).toBeLessThan(swing('snow', 14) * 0.6); // nothing to dig into there
  });

  test('full throttle leaves the tyres most of their cornering', () => {
    const car = make();
    launch(car, 16);
    run(car, 1, input({ throttle: 1, steer: -1 }));
    const from = Math.atan2(car.state.vx, car.state.vz);
    run(car, 0.5, input({ throttle: 1, steer: -1 }));
    const turn = (Math.atan2(car.state.vx, car.state.vz) - from) / 0.5;
    expect(turn * car.state.speed).toBeGreaterThan(5); // m/s²
  });

  test.each(['snow', 'ice'])('on %s a slide ends by itself once the steering is let go, even on full throttle', surface => {
    const car = make(stub(surface));
    launch(car, 18);
    startSlide(car, -1);
    run(car, 3, keyboard(() => ({ throttle: 1 })));
    expect(Math.abs(car.state.slip)).toBeLessThan(0.15);
  });

  test('a slide recovers with the steering simply released', () => {
    const car = make();
    launch(car, 20);
    while (Math.abs(car.state.slip) < 0.5) car.step(input({ handbrake: 1, steer: -1 }), DT);
    run(car, 3, input({ throttle: 0.4 }));
    expect(Math.abs(car.state.slip)).toBeLessThan(0.15);
  });

  test('steer +1 turns right: heading falls and x goes negative', () => {
    for (const speed of [2, 15]) {
      const car = make();
      launch(car, speed);
      run(car, 1, input({ throttle: 0.3, steer: 1 }));
      expect(car.state.heading).toBeLessThan(-0.05);
      expect(car.state.x).toBeLessThan(0);
      expect(car.state.wheels[0].steer).toBeLessThan(0);
      expect(car.state.wheels[2].steer).toBe(0);
    }
  });

  test('no input means no movement for 10s', () => {
    const car = make();
    const { x, y, z, heading } = car.state;
    run(car, 10, NONE);
    expect(Math.hypot(car.state.x - x, car.state.y - y, car.state.z - z)).toBeLessThan(1e-3);
    expect(car.state.heading).toBe(heading);
  });

  test('brake reverses once stopped, and steering reversed swings the nose the other way', () => {
    const car = make();
    launch(car, 10);
    run(car, 7, input({ brake: 1 }));
    expect(car.state.vz).toBeLessThan(-3);
    expect(car.state.speed).toBeLessThan(9);
    run(car, 1, input({ brake: 1, steer: 1 }));
    expect(car.state.heading).toBeGreaterThan(0.05);
  });

  test('braking while rolling backwards stops the car before reversing', () => {
    const car = make();
    launch(car, -10);
    let slowest = Infinity;
    run(car, 2.5, input({ brake: 1 }), s => { slowest = Math.min(slowest, s.speed); });
    expect(slowest).toBeLessThan(0.5);
    // Reverse itself still takes the car up to speed afterwards.
    run(car, 4, input({ brake: 1 }));
    expect(car.state.vz).toBeLessThan(-5);
  });

  test('cornering leans outwards, braking dips the nose', () => {
    const turning = make();
    launch(turning, 18);
    run(turning, 0.8, input({ throttle: 0.5, steer: -1 })); // left: weight goes right, left side up
    expect(turning.state.roll).toBeGreaterThan(0.02);
    const braking = make();
    launch(braking, 20);
    run(braking, 0.6, input({ brake: 1 }));
    expect(braking.state.pitch).toBeLessThan(-0.01);
  });

  test('60s of random input stays finite', () => {
    const rng = makeRng('mash');
    const car = make();
    let now = NONE;
    run(car, 60, (_, t) => {
      if (Math.floor(t / 0.3) !== Math.floor((t - DT) / 0.3)) {
        now = {
          throttle: rng() < 0.6 ? 1 : rng(), brake: rng() < 0.3 ? 1 : 0,
          steer: rng() * 2 - 1, handbrake: rng() < 0.2 ? 1 : 0,
        };
      }
      return now;
    }, s => expect(s.speed).toBeLessThan(48));
    everyNumber(car.state);
  });
});

describe('collisions', () => {
  const overlap = (state, colliders) => Math.max(0, ...BODY.flatMap(({ along, radius }) =>
    colliders.query(
      state.x + along * Math.sin(state.heading), state.z + along * Math.cos(state.heading), radius,
    ).map(hit => hit.depth)));

  test.each([0, 0.3, 0.9, -1.1])('hitting a circle at 30 m/s, %sm off centre, never ends inside it', offset => {
    const colliders = createColliders();
    colliders.addCircle(offset, 30, 0.4);
    const car = make(stub(), colliders);
    launch(car, 30);
    let worst = 0, hit = false;
    run(car, 3, input({ throttle: 1 }), s => {
      worst = Math.max(worst, overlap(s, colliders));
      if (s.speed < 25) hit = true;
    });
    expect(hit).toBe(true);
    expect(worst).toBeLessThan(1e-3);
  });

  test('a wall removes the inward speed and keeps 85% of the rest', () => {
    const colliders = createColliders();
    colliders.addBox(3, 0, 0.5, 500, 0);
    const car = make(stub(), colliders);
    car.state.vz = 20;
    car.state.vx = 5;
    let before = null;
    for (let i = 0; i < 120; i++) {
      const { vx, vz } = car.state;
      car.step(NONE, DT);
      if (car.state.vx < 0.01 && vx > 1) { before = vz; break; }
    }
    expect(before).not.toBeNull();
    expect(car.state.vz / before).toBeCloseTo(0.85, 1);
    expect(car.state.vx).toBeLessThan(0.01);
  });

  test('scraping along a wall does not glue the car to it', () => {
    const colliders = createColliders();
    colliders.addBox(2.2, 0, 0.5, 900, 0);
    const car = make(stub(), colliders);
    launch(car, 15);
    run(car, 4, input({ throttle: 1, steer: -0.3 }));
    expect(car.state.vz).toBeGreaterThan(8);
  });

  test('can back away from a tree', () => {
    const colliders = createColliders();
    colliders.addCircle(0, 12, 0.4);
    const car = make(stub('powder'), colliders);
    run(car, 4, input({ throttle: 1 }));
    const { z } = car.state;
    run(car, 3, input({ brake: 1 }));
    expect(car.state.z).toBeLessThan(z - 3);
  });
});

describe('over shaped ground', () => {
  test('sits level with a slope: nose up going uphill', () => {
    const car = make(stub('snow', (x, z) => 0.1 * z + 0.2 * x));
    run(car, 3, input({ brake: 0 }));
    expect(Math.abs(car.state.pitch - Math.atan(0.1))).toBeLessThan(0.01);
    expect(Math.abs(car.state.roll - Math.atan(0.2))).toBeLessThan(0.01);
    expect(car.state.y).toBeCloseTo(0.1 * car.state.z + 0.2 * car.state.x, 1);
  });

  test('stays parked on a hill', () => {
    const car = make(stub('snow', (x, z) => 0.1 * z));
    run(car, 10, NONE);
    expect(Math.abs(car.state.z)).toBeLessThan(0.01);
  });

  test('leaves the ground over a sharp crest and lands again', () => {
    const car = make(stub('snow', (x, z) => (z < 40 ? 0 : z < 60 ? (z - 40) * 0.12 : z < 61 ? 2.4 * (61 - z) : 0)));
    launch(car, 25);
    let air = 0;
    run(car, 5, input({ throttle: 0.5 }), s => { if (s.wheels.every(w => !w.contact)) air += DT; });
    expect(air).toBeGreaterThan(0.2);
    expect(air).toBeLessThan(2);
    expect(car.state.wheels.every(w => w.contact)).toBe(true);
    expect(Math.abs(car.state.y)).toBeLessThan(0.1);
  });

  test('a wall of ground stops the car instead of lifting it', () => {
    const car = make(stub('powder', (x, z) => 5 * Math.max(0, Math.min(1, (z - 30) / 1.6))));
    launch(car, 20);
    run(car, 4, input({ throttle: 1 }));
    expect(car.state.z).toBeLessThan(32);
    expect(car.state.y).toBeLessThan(2);
  });
});

const stages = ['pinewood', 'long lake', 'night crow'].map(code => {
  const stage = createStage(code);
  return { code, stage, terrain: createTerrain(stage) };
});

describe('on the real stages', () => {
  test('standing at the start line stays put', () => {
    for (const { terrain } of stages) {
      const car = make(terrain);
      const { x, z } = car.state;
      run(car, 10, NONE);
      expect(Math.hypot(car.state.x - x, car.state.z - z)).toBeLessThan(0.05);
    }
  });

  test.each(stages)('scripted driver completes $code', ({ code, stage, terrain }) => {
    const car = make(terrain);
    const drive = createDriver(terrain);
    let time = 0, off = 0, longestOff = 0, widest = 0, top = 0;
    while (terrain.nearest(car.state.x, car.state.z).s < stage.length && time < 400) {
      car.step(drive(car.state), DT);
      time += DT;
      const lateral = Math.abs(terrain.nearest(car.state.x, car.state.z).lateral);
      widest = Math.max(widest, lateral);
      top = Math.max(top, car.state.speed);
      off = lateral > 6 ? off + DT : 0;
      longestOff = Math.max(longestOff, off);
    }
    console.log(`${code}: ${time.toFixed(1)}s, widest ${widest.toFixed(1)}m, top ${top.toFixed(1)} m/s`);
    expect(time).toBeLessThan(180);
    expect(time).toBeGreaterThan(100);
    expect(longestOff).toBeLessThan(1.5);
  }, 30000);

  test('random driving never falls through the ground or flies away', () => {
    for (const { code, terrain, stage } of stages) {
      const rng = makeRng(`wild:${code}`);
      const car = make(terrain);
      let now = NONE;
      for (let k = 0; k < 12; k++) {
        car.reset(rng() * stage.length);
        run(car, 8, (_, t) => {
          if (Math.floor(t / 0.5) !== Math.floor((t - DT) / 0.5)) {
            now = { throttle: rng() < 0.8 ? 1 : 0, brake: 0, steer: rng() * 2 - 1, handbrake: rng() < 0.2 ? 1 : 0 };
          }
          return now;
        }, s => {
          const over = s.y - terrain.height(s.x, s.z);
          expect(over).toBeGreaterThan(-0.6);
          expect(over).toBeLessThan(9);
          expect(s.speed).toBeLessThan(48);
        });
        everyNumber(car.state);
      }
    }
  }, 30000);

  test('can always drive off from rest near the road', () => {
    const stuck = [];
    for (const { code, stage, terrain } of stages) {
      const [b0, b1] = stage.features.bridge;
      for (let s = 20; s < stage.length; s += 170) {
        if (s > b0 - 15 && s < b1 + 15) continue; // the gully
        for (const lateral of [-14, -9, -5, 5, 9, 14]) {
          const car = make(terrain);
          car.reset(s);
          const p = terrain.at(s);
          // Worst case: pointing straight away from or at the road.
          for (const turn of [Math.PI / 2, -Math.PI / 2]) {
            car.place(p.x + lateral * Math.cos(p.heading), p.z - lateral * Math.sin(p.heading), p.heading + turn);
            const { x, z } = car.state;
            run(car, 4, input({ throttle: 1 }));
            const forward = Math.hypot(car.state.x - x, car.state.z - z);
            if (forward < 3) stuck.push(`${code} s${s} lat${lateral} turn${turn.toFixed(1)}: ${forward.toFixed(1)}m`);
          }
        }
      }
    }
    expect(stuck).toEqual([]);
  }, 30000);
});

test('interpolation takes the short way round across ±π', () => {
  const a = make().state, b = make().state, out = make().state;
  a.heading = 3.1; b.heading = -3.1; a.x = 0; b.x = 2;
  interpolateState(a, b, 0.5, out);
  expect(Math.abs(Math.sin(out.heading))).toBeLessThan(1e-6);
  expect(Math.cos(out.heading)).toBeCloseTo(-1);
  expect(out.x).toBe(1);
  expect(out.wheels).not.toBe(b.wheels);
});
