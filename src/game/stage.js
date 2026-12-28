// The rally stage: a road centreline generated from a code.
//
// Axes: metres, Y up. heading is radians from +Z, so the direction of travel is
// (sin h, cos h) in (x, z). A camera looking along +Z has +X on its LEFT, so a
// rising heading turns left: curvature = d(heading)/ds is POSITIVE for 'L' and
// NEGATIVE for 'R'.
//
// s is distance along the road measured in plan view (x, z), ignoring height.

import { noise2 } from './noise.js';
import { makeRng } from './rng.js';

export const PRESETS = [
  { name: 'Pinewood', code: 'pinewood' },
  { name: 'Long Lake', code: 'long lake' },
  { name: 'Night Crow', code: 'night crow' },
];

const MAX_CODE = 24;
const LENGTH = 3200;
const STEP = 2;
const DEG = Math.PI / 180;
// Bends aim no further than this from +Z, inside the 70 degree limit. The road
// therefore always advances along +Z and cannot cross itself.
const AIM = 66 * DEG;
const LAKE = [0.45 * LENGTH, 0.58 * LENGTH];
const BRIDGE = [0.75 * LENGTH - 20, 0.75 * LENGTH + 20];
const HAMLET = [LENGTH - 170, LENGTH - 70];
const RUN_IN = 60;
const NOTE_CURVATURE = 1 / 200; // gentler than this counts as straight

export function normaliseCode(text) {
  // A broken half of a character would not survive in a link.
  const clean = String(text).toWellFormed().trim().toLowerCase().replace(/\s+/g, ' ');
  // Cap by grapheme so an emoji is never cut in half.
  const chars = Array.from(new Intl.Segmenter().segment(clean), g => g.segment);
  return chars.slice(0, MAX_CODE).join('').trim() || 'pinewood';
}

// Lays out bends as {s0, s1, k, ramp}. Everything between bends is straight.
function planBends(rng) {
  const bends = [];
  let s = RUN_IN;
  let heading = 0;

  const between = (a, b) => a + (b - a) * rng();
  const straight = (a, b) => { s += between(a, b); };

  // Turns to a new heading at the given radius, if it fits before `end`.
  const bend = (target, radius, ramp, end) => {
    const delta = target - heading;
    const arc = Math.abs(delta) * radius;
    const r = Math.min(ramp, arc);
    if (s + arc + r > end) return false;
    bends.push({ s0: s, s1: s + arc + r, k: Math.sign(delta) / radius, ramp: r });
    s += arc + r;
    heading = target;
    return true;
  };

  // A bend of roughly `angle`, more likely to head back towards +Z.
  const turn = (angle, radius, ramp, end) => {
    let dir = rng() < 0.5 + 0.4 * (heading / AIM) ? -1 : 1;
    if (Math.abs(heading + dir * angle) > AIM) dir = -dir;
    return bend(Math.max(-AIM, Math.min(AIM, heading + dir * angle)), radius, ramp, end);
  };

  // Free road: a random mix up to `end`.
  const mix = end => {
    let misses = 0;
    while (misses < 6 && s < end) {
      const before = s;
      straight(10, rng() < 0.15 ? 220 : 70);
      const roll = rng();
      const fitted =
        roll < 0.4 ? turn(between(20, 60) * DEG, between(80, 180), 30, end) : // sweeper
        roll < 0.75 ? turn(between(35, 90) * DEG, between(45, 80), 24, end) : // medium
        turn(between(50, 100) * DEG, between(28, 40), 20, end); // tight
      if (!fitted) { s = before; misses++; }
    }
    s = end;
  };

  // Lake and hamlet: only long, open curves.
  const gentle = end => {
    for (;;) {
      const before = s;
      straight(20, 90);
      if (!turn(between(8, 18) * DEG, between(170, 350), 40, end)) { s = before; break; }
    }
    s = end;
  };

  // Swing wide one way, then hook back the other: about 105 to 132 degrees. Needs
  // under 300m.
  const hairpin = () => {
    const side = rng() < 0.5 ? -1 : 1;
    const setup = side * between(56, 66) * DEG;
    if (Math.abs(setup - heading) > 8 * DEG) bend(setup, between(45, 60), 24, Infinity);
    straight(25, 50);
    bend(-side * between(56, 66) * DEG, between(19, 23), 14, Infinity);
  };

  // Free road with hairpins starting at random places in the given windows.
  // Each window ends at least 300m before `end`.
  const free = (end, windows) => {
    for (const [from, to] of windows) {
      mix(Math.max(s, between(from, to)));
      hairpin();
    }
    mix(end);
  };

  // One or two hairpins before the lake, up to one in each later section.
  const first = rng() < 0.5 ? [[200, 1100]] : [[150, 450], [800, 1100]];
  const beforeBridge = rng() < 0.5;
  const beforeHamlet = rng() < 0.5 || (!beforeBridge && first.length === 1);

  free(LAKE[0], first);
  gentle(LAKE[1]);
  free(BRIDGE[0] - 10, beforeBridge ? [[LAKE[1] + 10, LAKE[1] + 200]] : []);
  s = BRIDGE[1] + 10;
  free(HAMLET[0], beforeHamlet ? [[BRIDGE[1] + 20, HAMLET[0] - 310]] : []);
  gentle(HAMLET[1]);
  return bends;
}

const smooth = t => t * t * (3 - 2 * t);

// Integrates the curvature profile into positions every STEP metres.
function trace(bends) {
  const points = [];
  let x = 0, z = 0, heading = 0, b = 0;
  for (let i = 0; i <= LENGTH / STEP; i++) {
    const s = i * STEP;
    while (b < bends.length && bends[b].s1 <= s) b++;
    const bend = bends[b];
    const curvature = bend && s > bend.s0
      ? bend.k * smooth(Math.min(1, (s - bend.s0) / bend.ramp, (bend.s1 - s) / bend.ramp))
      : 0;
    if (i > 0) {
      const next = heading + (points[i - 1].curvature + curvature) * STEP / 2;
      const mid = (heading + next) / 2;
      x += STEP * Math.sin(mid);
      z += STEP * Math.cos(mid);
      heading = next;
    }
    points.push({ x, y: 0, z, heading, curvature, s });
  }
  return points;
}

// Rolling hills from a noise gradient, so the slope limit holds by construction.
// The gradient fades to nothing at the lake and bridge, which leaves them level.
function addHeight(points, seed) {
  const level = s => Math.min(...[LAKE, BRIDGE].map(
    ([s0, s1]) => smooth(Math.max(0, Math.min(1, Math.max(s0 - s, s - s1) / 80)))));
  let y = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].s, b = points[i].s;
    // Zero if either end of the step is in a level zone.
    const gradient = 0.1 * noise2((a + b) / 2 / 240, 0.5, seed) * Math.min(level(a), level(b));
    y += gradient * STEP;
    points[i].y = y;
  }
  // The lake surface is height zero.
  const lakeY = points.find(p => p.s > LAKE[0]).y;
  for (const p of points) p.y -= lakeY;
}

// Grade 1 is a hairpin, 6 is flat out; by the tightest radius in the bend.
const gradeFor = radius => 1 + [25, 35, 50, 70, 100].filter(limit => radius >= limit).length;

// One note at the start of each stretch of same-direction curvature.
function paceNotes(points) {
  const notes = [];
  let sign = 0, peak = 0;
  for (const p of points) {
    const now = Math.abs(p.curvature) > NOTE_CURVATURE ? Math.sign(p.curvature) : 0;
    if (now && now !== sign) {
      notes.push({ s: p.s, dir: now > 0 ? 'L' : 'R', grade: 6 });
      peak = 0;
    }
    sign = now;
    if (now) {
      peak = Math.max(peak, Math.abs(p.curvature));
      notes.at(-1).grade = gradeFor(1 / peak);
    }
  }
  return notes;
}

export function createStage(code) {
  const name = normaliseCode(code);
  const rng = makeRng(name);
  const heightSeed = Math.floor(rng() * 4294967296);
  const points = trace(planBends(rng));
  addHeight(points, heightSeed);
  return {
    code: name,
    length: LENGTH,
    points,
    features: { lake: [...LAKE], bridge: [...BRIDGE], hamlet: [...HAMLET] },
    notes: paceNotes(points),
  };
}
