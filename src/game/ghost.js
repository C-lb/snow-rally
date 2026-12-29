// Ghosts: a recorded run, as positions, so it replays the same on any machine.
//
// {v: VERSION, code, name, time, penalty, sectors: number[4], samples}
// time is driving time without penalties, sectors are as in race.js, and a sample
// is [x, y, z, heading, pitch, roll]. There are 20 samples a second of driving
// time, sample i at i / 20s, except the last, which is at `time` exactly.

import { normaliseCode } from './stage.js';

// Must rise whenever the road or the car's physics change. A ghost from before would fly
// over the new road or run under it, and its time would no longer be a fair one to beat.
const VERSION = 2;

export const RATE = 20;
export const NAME_MAX = 24;
export const MAX_BYTES = 5 * 1024 * 1024;

const CODE_MAX = 512; // UTF-16 units; 24 emoji fit with room to spare
const TIME_MAX = 3600;
const REACH = 1e5; // metres, or radians: nothing real is further out
const DECIMALS = [2, 2, 2, 3, 3, 3];
const EPSILON = 1e-6;

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places + 0; // + 0 turns -0 into 0
const countFor = time => Math.max(1, Math.ceil(time * RATE - EPSILON) + 1);

// Anything but spaces, characters that draw nothing, and the blank braille cell.
const VISIBLE = /[^\p{Cc}\p{Z}\p{Default_Ignorable_Code_Point}\ufff9-\ufffb\u2800]/u;

// A name as it is kept: no control characters, trimmed, at most 24 characters.
// '' if there is nothing to see in what is left.
export function cleanName(name) {
  if (typeof name !== 'string') return '';
  const kept = Array.from(name.replace(/\p{Cc}/gu, '').trim()).slice(0, NAME_MAX).join('').trim();
  return VISIBLE.test(kept) ? kept : '';
}

// Call push(race.time, car.state) every fixed step from the countdown to the
// finish, then finish({code, name, time, penalty, sectors}).
export function createRecorder() {
  const samples = [];
  let last = null;
  const take = s => [s.x, s.y, s.z, s.heading, s.pitch, s.roll];
  const tidy = sample => sample.map((v, k) => round(v, DECIMALS[k]));

  return {
    push(time, state) {
      last = take(state);
      while (time >= samples.length / RATE - EPSILON) samples.push(tidy(last));
    },
    finish({ code, name, time, penalty, sectors }) {
      const total = round(time, 3);
      const count = countFor(total);
      const kept = samples.slice(0, count - 1);
      while (kept.length < count) kept.push(tidy(last));
      return {
        v: VERSION, code, name: cleanName(name) || 'Driver', time: total, penalty,
        sectors: sectors.map(s => round(s, 3)), samples: kept,
      };
    },
  };
}

const lerpAngle = (a, b, t) => {
  const turn = b - a;
  const to = a + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
  return Math.atan2(Math.sin(to), Math.cos(to));
};

// Where the ghost is after `time` seconds of driving: {x, y, z, heading, pitch, roll}.
export function sampleGhost({ samples, time: end }, time) {
  const at = Math.max(0, Math.min(end, time));
  const i = Math.max(0, Math.min(samples.length - 2, Math.floor(at * RATE)));
  const a = samples[i], b = samples[i + 1] ?? a;
  const from = i / RATE;
  const to = i + 2 >= samples.length ? end : (i + 1) / RATE;
  const t = to > from ? Math.min(1, (at - from) / (to - from)) : 1;
  const mix = k => a[k] + (b[k] - a[k]) * t;
  return {
    x: mix(0), y: mix(1), z: mix(2),
    heading: lerpAngle(a[3], b[3], t), pitch: lerpAngle(a[4], b[4], t), roll: lerpAngle(a[5], b[5], t),
  };
}

// Whether a run took longer than parseGhost allows, so that it can't be saved or sent.
export const tooLong = ({ time, penalty }) => Math.max(time, penalty) > TIME_MAX;

const number = (value, min, max) => typeof value === 'number' && value >= min && value <= max; // false for NaN

// The text of a ghost file, which may be anything at all. Returns
// {ok: true, ghost} with only the known fields, or {ok: false, error}. A ghost for
// another stage is fine here: the caller compares ghost.code.
export function parseGhost(text) {
  const fail = error => ({ ok: false, error });
  const damaged = () => fail('This ghost file is damaged.');
  if (typeof text !== 'string') return fail('This is not a ghost file.');
  if (text.length > MAX_BYTES
    || (text.length > MAX_BYTES / 3 && new TextEncoder().encode(text).length > MAX_BYTES)) {
    return fail('This file is too large to be a ghost. The limit is 5 MB.');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('This is not a ghost file.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('This is not a ghost file.');
  if (data.v !== VERSION) return fail('This ghost file is from a different version of the game.');

  const { code, name, time, penalty, sectors, samples } = data;
  if (typeof code !== 'string' || code.length > CODE_MAX || normaliseCode(code) !== code) return damaged();
  if (!cleanName(name) || Array.from(name).length > NAME_MAX) return damaged();
  if (!number(time, 0, TIME_MAX) || !number(penalty, 0, TIME_MAX)) return damaged();
  if (!Array.isArray(sectors) || sectors.length !== 4) return damaged();
  if (!sectors.every((s, i) => number(s, i ? sectors[i - 1] : 0, TIME_MAX * 2))) return damaged();
  if (Math.abs(sectors[3] - time - penalty) > 0.01) return damaged();
  if (!Array.isArray(samples) || samples.length !== countFor(time)) return damaged();
  const sound = s => Array.isArray(s) && s.length === 6 && s.every(v => number(v, -REACH, REACH));
  if (!samples.every(sound)) return damaged();

  return {
    ok: true,
    ghost: {
      v: VERSION, code, name: cleanName(name), time, penalty, sectors: [...sectors], samples: samples.map(s => [...s]),
    },
  };
}
