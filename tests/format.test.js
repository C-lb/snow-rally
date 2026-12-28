import { describe, expect, test } from 'vitest';
import { compareSectors, formatSplit, formatTime, ghostFileName } from '../src/game/format.js';

describe('formatTime', () => {
  test('shows minutes, padded seconds and hundredths', () => {
    expect(formatTime(0)).toBe('0:00.00');
    expect(formatTime(62.345)).toBe('1:02.35');
    expect(formatTime(605.1)).toBe('10:05.10');
  });

  test('carries when it rounds up to a minute, and takes other precisions', () => {
    expect(formatTime(59.999)).toBe('1:00.00');
    expect(formatTime(59.94, 1)).toBe('0:59.9');
    expect(formatTime(59.96, 1)).toBe('1:00.0');
  });
});

describe('formatSplit', () => {
  test('carries a sign, and says whether you are ahead', () => {
    expect(formatSplit(40, 41.049)).toEqual({ text: '\u22121.05', standing: 'ahead' });
    expect(formatSplit(40.42, 40)).toEqual({ text: '+0.42', standing: 'behind' });
  });

  test('a difference too small to show has no sign', () => {
    expect(formatSplit(40, 40.004)).toEqual({ text: '0.00', standing: 'level' });
    expect(formatSplit(40.0049, 40)).toEqual({ text: '0.00', standing: 'level' });
  });

  test('is the difference between the times as they are shown', () => {
    // 0.006 apart, on either side of a rounding, and 0.006 apart on the same one
    expect(formatSplit(164.184, 164.178)).toEqual({ text: '0.00', standing: 'level' });
    expect(formatSplit(164.186, 164.18).text).toBe('+0.01');
  });

  test('uses minutes past a minute', () => {
    expect(formatSplit(175.5, 100).text).toBe('+1:15.50');
  });
});

describe('compareSectors', () => {
  test('gives each sector time and its split', () => {
    expect(compareSectors([40, 80.5], [41, 80, 120, 160])).toEqual([
      { sector: 1, time: '0:40.00', split: { text: '\u22121.00', standing: 'ahead' } },
      { sector: 2, time: '1:20.50', split: { text: '+0.50', standing: 'behind' } },
    ]);
  });

  test('has no splits without a rival', () => {
    expect(compareSectors([40], null)).toEqual([{ sector: 1, time: '0:40.00', split: null }]);
  });
});

describe('ghostFileName', () => {
  const name = more => ghostFileName({ code: 'long lake', name: 'Ann', time: 179.11, penalty: 3, ...more });

  test('is the stage, the driver and the time with penalties', () => {
    expect(name()).toBe('long-lake-Ann-3m02.11s.rally.json');
  });

  test('leaves out whatever a file system may not take', () => {
    expect(name({ code: '../a:b\\c*?"<>|', name: 'x/y\u202e.' })).toBe('a-b-c-x-y-3m02.11s.rally.json');
    expect(name({ code: '🏔️🏔️', name: '🦊' })).toBe('stage-driver-3m02.11s.rally.json');
  });

  test('keeps letters of any script, and stays under 255 bytes', () => {
    expect(name({ code: 'žluťoučký kůň', name: '山田' })).toBe('žluťoučký-kůň-山田-3m02.11s.rally.json');
    const long = name({ code: '\u{20000}'.repeat(24) + '\u0301'.repeat(200), name: '\u{20000}'.repeat(24) });
    expect(new TextEncoder().encode(long).length).toBeLessThan(255);
  });
});
