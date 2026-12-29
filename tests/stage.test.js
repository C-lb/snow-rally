import { expect, test } from 'vitest';
import { makeRng } from '../src/game/rng.js';
import { fbm, noise2, ridged } from '../src/game/noise.js';
import { PRESETS, createStage, normaliseCode } from '../src/game/stage.js';

const codes = ['pinewood', 'long lake', 'night crow', '🏔️', 'a', 'x'.repeat(24)];
const HEADING_LIMIT = 70 * Math.PI / 180 + 1e-6;

const randomCodes = (() => {
  const rng = makeRng('stage tests');
  return Array.from({ length: 200 }, () =>
    Array.from({ length: 1 + Math.floor(rng() * 10) }, () =>
      String.fromCharCode(97 + Math.floor(rng() * 26))).join(''));
})();

const maxGradient = ({ points }) =>
  Math.max(...points.slice(1).map((p, i) => Math.abs(p.y - points[i].y) / (p.s - points[i].s)));

// Stretches of same-direction curvature tighter than the given radius.
function bends(points, radius) {
  const out = [];
  let open = null;
  points.forEach((p, i) => {
    const sign = Math.abs(p.curvature) > 1 / radius ? Math.sign(p.curvature) : 0;
    if (open && sign !== open.sign) open = null;
    if (sign && !open) out.push(open = { sign, start: i, peak: 0 });
    if (open) open.peak = Math.max(open.peak, Math.abs(p.curvature));
  });
  return out;
}

function expectDrivable(s) {
  expect(s.length).toBeCloseTo(3200, -1);
  expect(s.points.at(-1).s).toBe(s.length);
  for (const p of s.points) {
    expect(Math.abs(p.heading)).toBeLessThanOrEqual(HEADING_LIMIT);
    expect(Math.abs(p.curvature)).toBeLessThanOrEqual(1 / 18);
    if (p.s <= 60 || p.s >= s.length - 60) expect(p.curvature).toBe(0);
    if (p.s >= s.features.bridge[0] && p.s <= s.features.bridge[1]) expect(p.curvature).toBe(0);
  }
  const onLake = s.points.filter(p => p.s > s.features.lake[0] && p.s < s.features.lake[1]);
  expect(Math.max(...onLake.map(p => Math.abs(p.curvature)))).toBeLessThanOrEqual(1 / 120);
  expect(new Set(onLake.map(p => p.y)).size).toBe(1);
  expect(maxGradient(s)).toBeLessThanOrEqual(0.12);
  const hairpins = s.notes.filter(n => n.grade === 1).length;
  expect(hairpins).toBeGreaterThanOrEqual(2);
  expect(hairpins).toBeLessThanOrEqual(4);
}

test.each(codes)('%s is drivable', code => expectDrivable(createStage(code)));

test('200 random codes are drivable', () => {
  for (const code of randomCodes) expectDrivable(createStage(code));
});

test('same code, same stage', () => expect(createStage('abc')).toEqual(createStage('abc')));
test('case and spaces ignored', () => expect(normaliseCode('  Long Lake ')).toBe('long lake'));
test('different codes differ', () => expect(createStage('a').points[400]).not.toEqual(createStage('b').points[400]));

test('an accented code is the same stage however the accents were typed', () => {
  expect(normaliseCode('cafe\u0301')).toBe('caf\u00e9');
  expect(createStage('NOE\u0308L')).toEqual(createStage('no\u00ebl'));
  expect(normaliseCode('e\u0301'.repeat(30))).toBe('\u00e9'.repeat(24));
});

// Some letters have a joined form with an accent only when small, such as \u1e97.
test('a code is settled the first time, whatever letter and accent are in it', () => {
  const range = (from, to) => Array.from({ length: to - from }, (_, i) => String.fromCodePoint(from + i));
  const capitals = range(0x41, 0x2000).filter(c => /\p{Lu}|\p{Lt}/u.test(c)), marks = range(0x300, 0x370);
  const pairs = capitals.flatMap(c => marks.map(m => c + m)).filter(pair => {
    const small = pair.normalize('NFC').toLowerCase();
    return small.normalize('NFC') !== small;
  });
  expect(pairs.length).toBeGreaterThan(50);
  expect(pairs.filter(pair => normaliseCode(normaliseCode(pair)) !== normaliseCode(pair))).toEqual([]);
  expect(normaliseCode('T\u0308est')).toBe('\u1e97est');
});

test('codes are collapsed, capped and defaulted', () => {
  expect(normaliseCode(' Long \t\n  LAKE ')).toBe('long lake');
  expect(normaliseCode('x'.repeat(30))).toBe('x'.repeat(24));
  expect(normaliseCode('a'.repeat(23) + '🏔️b')).toBe('a'.repeat(23) + '🏔️');
  expect(normaliseCode('a'.repeat(23) + ' b')).toBe('a'.repeat(23));
  expect(normaliseCode('   ')).toBe('pinewood');
  expect(createStage('  Long Lake ')).toEqual(createStage('long lake'));
});

test('presets', () => {
  expect(PRESETS).toEqual([
    { name: 'Pinewood', code: 'pinewood' },
    { name: 'Long Lake', code: 'long lake' },
    { name: 'Night Crow', code: 'night crow' },
  ]);
});

test('features sit where the design says', () => {
  const { length, features: { lake, bridge, hamlet } } = createStage('pinewood');
  expect(lake[0] / length).toBeCloseTo(0.45);
  expect(lake[1] / length).toBeCloseTo(0.58);
  expect((bridge[0] + bridge[1]) / 2 / length).toBeCloseTo(0.75);
  expect(bridge[1] - bridge[0]).toBeLessThanOrEqual(60);
  expect(hamlet[0]).toBeGreaterThan(bridge[1]);
  expect(length - hamlet[1]).toBeLessThanOrEqual(100);
});

test.each(codes)('%s: points are 2m apart and agree with heading and curvature', code => {
  const { points } = createStage(code);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    expect(b.s - a.s).toBe(2);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(2, 2);
    expect(Math.atan2(b.x - a.x, b.z - a.z)).toBeCloseTo((a.heading + b.heading) / 2, 6);
    expect((b.heading - a.heading) / 2).toBeCloseTo((a.curvature + b.curvature) / 2, 6);
    expect(b.z).toBeGreaterThan(a.z);
  }
});

test('positive curvature turns toward +X, the left of a camera looking along +Z', () => {
  const { points, notes } = createStage('pinewood');
  for (const note of notes.filter(n => n.grade <= 3)) {
    const i = note.s / 2;
    const a = points[i], b = points[i + 10];
    // Sideways offset from the entry tangent; (cos h, -sin h) points left.
    const left = (b.x - a.x) * Math.cos(a.heading) - (b.z - a.z) * Math.sin(a.heading);
    expect(left > 0 ? 'L' : 'R').toBe(note.dir);
  }
});

test.each(codes)('%s: gradient stays under 12%', code => {
  const s = createStage(code);
  expect(maxGradient(s)).toBeLessThanOrEqual(0.12);
  expect(maxGradient(s)).toBeGreaterThan(0.02); // not a billiard table
});

test('crests stand on open road, away from what must be level', () => {
  let count = 0;
  for (const code of [...codes, ...randomCodes]) {
    const { points, crests, features } = createStage(code);
    count += crests.length;
    for (const s of crests) {
      const at = d => points[(s + d) / 2];
      // Up one side and down the other, about as high after as before.
      expect((at(-6).y - at(-14).y) / 8, `${code} ${s}`).toBeGreaterThan(0.055);
      expect((at(6).y - at(14).y) / 8, `${code} ${s}`).toBeGreaterThan(0.055);
      expect(at(0).y - at(-26).y).toBeGreaterThan(0.9);
      // Nothing to steer round until the car has landed and settled.
      for (let d = -30; d <= 60; d += 2) expect(Math.abs(at(d).curvature)).toBeLessThan(1 / 140);
      for (const [from, to] of Object.values(features)) expect(s + 26 < from || s - 26 > to).toBe(true);
    }
    crests.slice(1).forEach((s, i) => expect(s - crests[i]).toBeGreaterThanOrEqual(120));
  }
  expect(count / 206).toBeGreaterThan(1);
  for (const { code } of PRESETS) expect(createStage(code).crests.length, code).toBeGreaterThanOrEqual(2);
});

test.each(codes)('%s: notes are in order and every bend tighter than 60m radius has one', code => {
  const { points, notes } = createStage(code);
  notes.slice(1).forEach((n, i) => expect(n.s).toBeGreaterThan(notes[i].s));
  for (const n of notes) {
    expect(['L', 'R']).toContain(n.dir);
    expect([1, 2, 3, 4, 5, 6]).toContain(n.grade);
    const i = n.s / 2, sign = n.dir === 'L' ? 1 : -1;
    expect(points[i].curvature * sign).toBeGreaterThan(0);
    // Start of the bend: the road just before is straight or turning the other way.
    expect(points[i - 1].curvature * sign).toBeLessThanOrEqual(1 / 200);
  }
  const tight = bends(points, 60);
  expect(tight.length).toBeGreaterThan(0);
  for (const bend of tight) {
    const note = notes.findLast(n => n.s <= points[bend.start].s);
    expect(note.dir).toBe(bend.sign > 0 ? 'L' : 'R');
    expect(note.grade).toBeLessThanOrEqual(4);
    // No straight or direction change between the note and the tight part.
    for (let i = note.s / 2; i <= bend.start; i++) {
      expect(points[i].curvature * bend.sign).toBeGreaterThan(1 / 200);
    }
    if (bend.peak > 1 / 25) expect(note.grade).toBe(1);
  }
});

test('noise is deterministic and in range', () => {
  const rng = makeRng(1);
  for (let i = 0; i < 2000; i++) {
    const x = rng() * 200 - 100, z = rng() * 200 - 100;
    for (const v of [noise2(x, z, 7), fbm(x, z, 7, 4), ridged(x, z, 7, 4)]) {
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
    expect(noise2(x, z, 7)).toBe(noise2(x, z, 7));
  }
  expect(noise2(1.5, 2.5, 7)).not.toBe(noise2(1.5, 2.5, 8));
  expect(noise2(3 - 1e-6, 2.5, 7)).toBeCloseTo(noise2(3 + 1e-6, 2.5, 7), 4);
});

test('rng repeats per seed and stays in [0, 1)', () => {
  const a = makeRng('abc'), b = makeRng('abc');
  for (let i = 0; i < 1000; i++) {
    const v = a();
    expect(v).toBe(b());
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
  }
  expect(makeRng('a')()).not.toBe(makeRng('b')());
});

test('a code broken in the middle of a character survives being put in a link', () => {
  const code = normaliseCode('a\ud800b');
  expect(new URLSearchParams(`${new URLSearchParams({ stage: code })}`).get('stage')).toBe(code);
});
