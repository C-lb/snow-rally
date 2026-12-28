// How much snow the wheels throw, and which way: the part of particles.js that needs
// no graphics card.

import { TRACK_HALF, AXLE, WHEEL_RADIUS } from '../game/car.js';
import { smooth } from '../game/terrain.js';

// What each surface gives up to a sliding tyre, as shares of what packed snow gives:
// `powder` hangs in the air, `grit` is clumps, or chips on ice. `trail` is the powder
// lifted just by driving fast, and `icy` how far the grit is chips.
const LOOSE = {
  snow: { powder: 1, grit: 1, trail: 0.2, icy: 0 },
  powder: { powder: 2, grit: 1.6, trail: 0.9, icy: 0 },
  ice: { powder: 0.07, grit: 1.1, trail: 0.012, icy: 1 },
  timber: { powder: 0.01, grit: 0.03, trail: 0, icy: 0 },
};
const FULL_SLIP = 9; // m/s
const MOST = 1.3; // no slide counts for more than this

// The share of the most that one wheel throws, about 0 to 3, from its slip and the car's
// speed in m/s.
export function emission({ slip, speed, surface, contact }) {
  const { powder, grit, trail, icy } = LOOSE[surface];
  if (!contact) return { powder: 0, grit: 0, icy };
  const work = Math.min(MOST, slip / FULL_SLIP) * (0.3 + 0.7 * Math.min(1, speed / 14));
  const lifted = trail * smooth((speed - 4) / 24);
  return { powder: powder * work + lifted, grit: grit * work + lifted * 0.5, icy };
}

const SIDES = [TRACK_HALF, -TRACK_HALF, TRACK_HALF, -TRACK_HALF];
const ALONG = [AXLE.front, AXLE.front, -AXLE.rear, -AXLE.rear];

// How the tread of wheel i moves over the ground, {x, z} in m/s: backwards when it
// spins, forwards when it is locked, and sideways in a slide. `rolled` is how far the
// wheel has turned since the last frame, in radians, over `dt` seconds.
export function treadSlide(state, i, rolled, dt) {
  const wheel = state.wheels[i], sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  const vx = state.vx + state.yawRate * (ALONG[i] * cos - SIDES[i] * sin);
  const vz = state.vz - state.yawRate * (ALONG[i] * sin + SIDES[i] * cos);
  const fx = Math.sin(state.heading + wheel.steer), fz = Math.cos(state.heading + wheel.steer);
  const forward = vx * fx + vz * fz, across = vx * fz - vz * fx;
  const side = Math.sign(across) * Math.min(Math.abs(across), wheel.slip);
  // The size of the slip is known, but not which way the tread runs.
  const rest = Math.sqrt(Math.max(0, wheel.slip ** 2 - side ** 2));
  const locked = Math.abs(rolled) * WHEEL_RADIUS < Math.abs(forward) * dt * 0.5;
  const along = rest * (locked ? 1 : -1) * (forward < -0.5 ? -1 : 1);
  return { x: fx * along + fz * side, z: fz * along - fx * side };
}

// Vapour from the tailpipe, 0 to about 1. `running` is the seconds since the car was put
// down, when the pipe is cold.
export function exhaustRate({ rpm, speed, running }) {
  const revs = Math.max(0, (rpm - 900) / 6500);
  return (0.2 + 0.7 * Math.exp(-running / 2.5) + 0.75 * revs) * (1 - smooth((speed - 5) / 14));
}

// Hands out places in a ring of particles. Fractions carry over to the next frame, so
// that a slow trickle comes out at the right rate however short the frames.
export function createDealer() {
  let next = 0, owed = [];
  return {
    // `rates` are per second. Returns {start, counts}: the first place, and how many each
    // source gets, never more than `slots` in all.
    deal(rates, dt, slots) {
      const wanted = rates.map((rate, i) => rate * dt + (owed[i] ?? 0));
      const total = wanted.reduce((a, b) => a + b, 0), share = total > slots ? slots / total : 1;
      const counts = wanted.map(n => Math.floor(n * share + 1e-9));
      owed = wanted.map((n, i) => Math.max(0, n * share - counts[i]));
      const start = next % slots;
      next = (start + counts.reduce((a, b) => a + b, 0)) % slots;
      return { start, counts };
    },
  };
}

// Where x lies in a repeating box of `size` that starts at `corner`. The shader has the
// same sum.
export const wrapInto = (x, corner, size) => {
  const off = x - corner;
  return corner + off - Math.floor(off / size) * size;
};
