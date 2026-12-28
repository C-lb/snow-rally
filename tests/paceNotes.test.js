import { describe, expect, test } from 'vitest';
import { arrowPoints, createPaceReader } from '../src/game/paceNotes.js';

const NOTES = [
  { s: 200, dir: 'L', grade: 4 }, { s: 260, dir: 'R', grade: 1 }, { s: 600, dir: 'R', grade: 6 },
];
const read = (...calls) => {
  const reader = createPaceReader(NOTES);
  let last;
  for (const [s, speed] of calls) last = reader.read(s, speed);
  return last;
};

describe('createPaceReader', () => {
  test('shows a bend three seconds ahead at the speed now', () => {
    expect(read([109, 30])).toEqual([]);
    expect(read([111, 30])[0]).toBe(NOTES[0]);
    expect(read([139, 20])).toEqual([]);
    expect(read([141, 20])[0]).toBe(NOTES[0]);
  });

  test('a slow car still gets some warning', () => {
    expect(read([170, 0])[0]).toBe(NOTES[0]);
    expect(read([150, 0])).toEqual([]);
  });

  test('braking for a bend does not take its note away', () => {
    expect(read([115, 30], [150, 8])[0]).toBe(NOTES[0]);
  });

  test('adds the bend after it when that follows closely, always second', () => {
    expect(read([150, 20])).toEqual([NOTES[0], NOTES[1]]);
    expect(read([540, 30])).toEqual([NOTES[2]]);
  });

  test('keeps the note until the car is in the bend, unless the next is due', () => {
    expect(read([590, 30], [606, 30])).toEqual([NOTES[2]]);
    expect(read([590, 30], [640, 30])).toEqual([]);
    expect(read([190, 25], [202, 25])).toEqual([NOTES[1]]);
  });

  test('starts afresh when the car goes back', () => {
    const reader = createPaceReader(NOTES);
    reader.read(590, 30);
    expect(reader.read(-4, 0)).toEqual([]);
    expect(reader.read(160, 20)[0]).toBe(NOTES[0]);
  });

  test('returns the same list while nothing changes', () => {
    const reader = createPaceReader(NOTES);
    expect(reader.read(150, 20)).toBe(reader.read(151, 20));
  });
});

describe('warning for bends that take longer to slow for', () => {
  const at = (s, grade, dir = 'L') => ({ s, dir, grade });
  // How many metres before the last bend its note first shows, driving up to it at one speed.
  const warning = (notes, speed, ice) => {
    const reader = createPaceReader(notes, ice), target = notes.at(-1);
    for (let s = 0; s < target.s; s++) if (reader.read(s, speed).includes(target)) return target.s - s;
    return 0;
  };

  test('gentle bends, and any bend at low speed, keep the three seconds', () => {
    expect(warning([at(1000, 6)], 35)).toBeCloseTo(105, -1);
    expect(warning([at(1000, 5)], 30)).toBeCloseTo(90, -1);
    expect(warning([at(1000, 1)], 15)).toBeCloseTo(45, -1);
  });

  test('a tight bend at speed gets the distance it takes to slow down', () => {
    expect(warning([at(1000, 1)], 32)).toBeGreaterThan(110);
    expect(warning([at(1000, 1)], 32)).toBeLessThan(135);
    expect(warning([at(1000, 2)], 32)).toBeLessThanOrEqual(warning([at(1000, 1)], 32));
  });

  test('ice on the way makes it longer, by as much of it as there is', () => {
    const none = warning([at(1000, 2)], 32), some = warning([at(1000, 2)], 32, [900, 974]), all = warning([at(1000, 2)], 32, [0, 974]);
    expect(some).toBeGreaterThan(none + 20);
    expect(all).toBeGreaterThan(some);
    expect(all).toBeGreaterThan(170);
    expect(all).toBeLessThan(230);
    expect(warning([at(1000, 2)], 32, [1010, 1400])).toBe(none); // beyond the bend
  });

  test('a nearer bend always comes first, and the far one is never shown without it', () => {
    const notes = [at(900, 6, 'R'), at(1000, 1)];
    const reader = createPaceReader(notes, [0, 990]);
    for (let s = 0; s < 900; s++) {
      const list = reader.read(s, 34);
      if (list.length) expect(list[0]).toBe(notes[0]);
    }
    expect(warning(notes, 34, [0, 990])).toBeGreaterThan(150);
  });

  test('a far bend waits while a nearer tight one slows the car enough for both', () => {
    const notes = [at(900, 1, 'R'), at(1000, 1)];
    expect(warning(notes, 32)).toBeLessThanOrEqual(100);
  });

  test('a note shown early does not cut short the note of the bend the car is entering', () => {
    const notes = [at(900, 6, 'R'), at(1040, 1)];
    const reader = createPaceReader(notes, [0, 1030]);
    expect(reader.read(899, 34)).toEqual(notes);
    expect(reader.read(904, 34)).toEqual(notes);
    expect(reader.read(911, 34)).toEqual([notes[1]]);
  });
});

describe('arrowPoints', () => {
  test('turns further for tighter bends', () => {
    const turns = [1, 2, 3, 4, 5, 6].map(grade => arrowPoints(grade).turn);
    for (let i = 1; i < 6; i++) expect(turns[i]).toBeLessThan(turns[i - 1]);
  });

  test('stays inside its 64 by 64 box', () => {
    for (let grade = 1; grade <= 6; grade++) {
      const { line, head } = arrowPoints(grade);
      for (const [x, y] of [...line, ...head]) {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(4);
        expect(Math.max(x, y)).toBeLessThanOrEqual(60);
      }
    }
  });
});
