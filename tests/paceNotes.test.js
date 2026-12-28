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
