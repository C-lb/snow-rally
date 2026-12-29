import { describe, expect, test } from 'vitest';
import { createCar } from '../src/game/car.js';
import { createColliders } from '../src/game/colliders.js';
import { cleanName, createRecorder, parseGhost, sampleGhost, tooLong } from '../src/game/ghost.js';
import { createRace, START_S } from '../src/game/race.js';
import { createStage, normaliseCode } from '../src/game/stage.js';
import { createStorage } from '../src/game/storage.js';
import { createTerrain } from '../src/game/terrain.js';
import { createDriver } from './driver.js';

const DT = 1 / 120;
const state = (x, more) => ({ x, y: 0, z: 2 * x, heading: 0, pitch: 0, roll: 0, ...more });

// A ghost lasting `time` seconds, moving 1m along x per second.
function ghost({ time = 2, penalty = 0, code = 'pinewood', name = 'Ann' } = {}) {
  const recorder = createRecorder();
  for (let i = 0; i <= Math.round(time / DT); i++) recorder.push(i * DT, state(i * DT));
  const total = time + penalty;
  return recorder.finish({ code, name, time, penalty, sectors: [total / 4, total / 2, total * 0.75, total] });
}

// A localStorage with switches to make it fail, and room for so many characters.
function fake({ fail = {}, room = Infinity } = {}) {
  const items = new Map();
  const used = () => [...items].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    items,
    get length() { return items.size; },
    key(i) { return [...items.keys()][i] ?? null; },
    removeItem(key) { items.delete(key); },
    getItem(key) {
      if (fail.get) throw new Error('blocked');
      return items.get(key) ?? null;
    },
    setItem(key, value) {
      if (fail.set) throw new Error('full');
      const before = items.get(key)?.length ?? -key.length;
      if (used() - before + String(value).length > room) throw new DOMException('no room', 'QuotaExceededError');
      items.set(key, String(value));
    },
  };
}

// Version 1 was driven on a road without crests.
describe('ghosts from before the road changed', () => {
  const old = (more = {}) => ({ ...ghost(more), v: 1 });

  test('new ones are version 2, and are read back as that', () => {
    expect(ghost().v).toBe(2);
    expect(parseGhost(JSON.stringify(ghost())).ghost).toEqual(ghost());
  });
  test('importing one says why not', () => {
    expect(parseGhost(JSON.stringify(old()))).toEqual({ ok: false, error: 'This ghost file is from a different version of the game.' });
  });
  test('a stored best or import reads as none', () => {
    const backend = fake();
    for (const kind of ['best', 'import']) backend.setItem(`snow-rally:${kind}:pinewood`, JSON.stringify(old()));
    const storage = createStorage(backend);
    expect(storage.getBest('pinewood')).toBeNull();
    expect(storage.getImport('pinewood')).toBeNull();
    for (const rival of ['best', 'import']) {
      storage.settings.rival = rival;
      expect(storage.getRival('pinewood')).toBeNull();
    }
  });
  test('a new best takes the place of an old one, though it is slower', () => {
    const backend = fake(), slower = ghost({ time: 3 });
    backend.setItem('snow-rally:best:pinewood', JSON.stringify(old({ time: 2 })));
    expect(createStorage(backend).saveBest(slower)).toBe('saved');
    expect(createStorage(backend).getBest('pinewood')).toEqual(slower);
  });
});

test('a best is kept for a code that only joins its accent once in small letters', () => {
  const code = normaliseCode('T\u0308est'), storage = createStorage(fake());
  expect(storage.saveBest(ghost({ code }))).toBe('saved');
  expect(storage.getBest(code)?.code).toBe(code);
});

describe('recorder', () => {
  test('takes 20 samples a second, the last at the finish', () => {
    expect(ghost({ time: 2 }).samples).toHaveLength(41);
    const odd = ghost({ time: 2 + 1 / 120 });
    expect(odd.samples).toHaveLength(42);
    expect(odd.samples.at(-1)[0]).toBeCloseTo(2.008, 2);
    expect(odd.time).toBe(2.008);
  });

  test('takes one sample however long the countdown', () => {
    const recorder = createRecorder();
    for (let i = 0; i < 360; i++) recorder.push(0, state(0));
    recorder.push(DT, state(DT));
    const made = recorder.finish({ code: 'a', name: 'b', time: DT, penalty: 0, sectors: [0, 0, 0, DT] });
    expect(made.samples).toHaveLength(2);
  });

  test('rounds to the centimetre and milliradian', () => {
    const recorder = createRecorder();
    recorder.push(0, state(1.23456, { heading: 3.14159265, roll: -0.00004 }));
    const made = recorder.finish({ code: 'a', name: 'b', time: 0, penalty: 0, sectors: [0, 0, 0, 0] });
    expect(made.samples[0]).toEqual([1.23, 0, 2.47, 3.142, 0, 0]);
  });
});

describe('sampleGhost', () => {
  test('interpolates, and holds the ends', () => {
    const made = ghost({ time: 2 });
    expect(sampleGhost(made, 1.025).x).toBeCloseTo(1.025, 2);
    expect(sampleGhost(made, -1).x).toBe(0);
    expect(sampleGhost(made, 99).x).toBe(2);
  });

  test('knows the last gap is short', () => {
    const made = ghost({ time: 1 + 1 / 120 });
    expect(sampleGhost(made, 1 + 1 / 240).x).toBeCloseTo(1.004, 2);
    expect(sampleGhost(made, made.time).x).toBe(made.samples.at(-1)[0]);
  });

  test('turns the short way across the ±π seam', () => {
    const made = ghost({ time: 0.05 });
    made.samples[0][3] = 3.1;
    made.samples[1][3] = -3.1;
    const { heading } = sampleGhost(made, 0.025);
    expect(Math.abs(heading)).toBeCloseTo(Math.PI, 6);
    made.samples[0][3] = -3.1;
    made.samples[1][3] = 3.1;
    expect(Math.abs(sampleGhost(made, 0.01).heading)).toBeGreaterThan(3.1);
  });
});

describe('parseGhost', () => {
  const text = change => {
    const made = ghost();
    change?.(made);
    return JSON.stringify(made);
  };
  const rejects = input => {
    const result = parseGhost(input);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/\S/);
    expect(result.error).not.toContain('\u2014');
  };

  test('round-trips, penalty and all', () => {
    for (const made of [ghost(), ghost({ penalty: 6, time: 2 + 5 / 120 })]) {
      expect(parseGhost(JSON.stringify(made))).toEqual({ ok: true, ghost: made });
    }
  });

  test('returns a ghost for another stage, with its code', () => {
    expect(parseGhost(JSON.stringify(ghost({ code: 'long lake' }))).ghost.code).toBe('long lake');
  });

  test('copies only the fields it knows', () => {
    const json = text(g => { g.extra = 'x'; g.samples[0].extra = 1; });
    const { ghost: copy } = parseGhost(json.replace('{', '{"__proto__":{"polluted":true},'));
    expect(Object.keys(copy).sort()).toEqual(['code', 'name', 'penalty', 'samples', 'sectors', 'time', 'v']);
    expect(copy.polluted).toBeUndefined();
    expect({}.polluted).toBeUndefined();
  });

  test.each([
    ['not JSON', '{oops'],
    ['the literal NaN', '{"v":2,"time":NaN}'],
    ['null', 'null'],
    ['an array', '[]'],
    ['a number', '7'],
    ['over 5MB', `${text()}${' '.repeat(5 * 1024 * 1024)}`],
    ['over 5MB in bytes though not in characters', `"${'é'.repeat(3 * 1024 * 1024)}"`],
    ['not a string', undefined],
  ])('rejects %s', (_, input) => rejects(input));

  test.each([
    ['another version', g => { g.v = 3; }],
    ['no code', g => { delete g.code; }],
    ['a code no stage would have', g => { g.code = '  PINEWOOD '; }],
    ['a huge code', g => { g.code = 'a'.repeat(100000); }],
    ['a name over 24 characters', g => { g.name = 'a'.repeat(25); }],
    ['an empty name', g => { g.name = '   '; }],
    ['a name that is not text', g => { g.name = { toString: 'x' }; }],
    ['a time that is text', g => { g.time = '2'; }],
    ['a null time', g => { g.time = null; }],
    ['a negative time', g => { g.time = -2; }],
    ['an enormous time', g => { g.time = 1e12; }],
    ['a negative penalty', g => { g.penalty = -3; }],
    ['three sectors', g => { g.sectors.pop(); }],
    ['sectors out of order', g => { g.sectors[0] = 9; }],
    ['a last sector that is not the result', g => { g.sectors[3] = 1.5; }],
    ['NaN in a sample', g => { g.samples[3][1] = NaN; }],
    ['a short sample', g => { g.samples[3].pop(); }],
    ['a sample that is not an array', g => { g.samples[3] = { length: 6 }; }],
    ['a sample far off the map', g => { g.samples[3][0] = 1e9; }],
    ['a sample too few', g => { g.samples.pop(); }],
    ['a sample too many', g => { g.samples.push(g.samples[0]); }],
    ['samples that are not an array', g => { g.samples = 'x'.repeat(41); }],
  ])('rejects %s', (_, change) => rejects(text(change)));

  test('rejects infinity spelled as a huge number', () => {
    rejects(text().replace('"penalty":0', '"penalty":1e999'));
  });

  test('strips control characters from a name', () => {
    const result = parseGhost(JSON.stringify({ ...ghost(), name: 'Ann\r\nBo\t\u0007\u0085' }));
    expect(result.ghost.name).toBe('AnnBo');
  });

  test('rejects a name that is only control characters', () => {
    rejects(JSON.stringify({ ...ghost(), name: '\u0000\n\u009f' }));
  });

  test('takes a 24 character name of emoji', () => {
    expect(parseGhost(JSON.stringify(ghost({ name: '🚗'.repeat(24) }))).ok).toBe(true);
  });
});

describe('storage', () => {
  test('says whether anything can be saved, and leaves nothing behind by asking', () => {
    const working = fake();
    expect(createStorage(working).canSave).toBe(true);
    expect(working.items.size).toBe(0);
    expect(createStorage(fake({ fail: { set: true } })).canSave).toBe(false);
    expect(createStorage(null).canSave).toBe(false);
  });

  const slow = ghost({ time: 3 });
  const fast = ghost({ time: 2 });

  test('keeps the best, per stage', () => {
    const backend = fake();
    const storage = createStorage(backend);
    expect(storage.getBest('pinewood')).toBeNull();
    expect(storage.saveBest(slow)).toBe('saved');
    expect(storage.saveBest(fast)).toBe('saved');
    expect(storage.saveBest(slow)).toBe('slower');
    expect(createStorage(backend).getBest('pinewood')).toEqual(fast);
    expect(storage.getBest('long lake')).toBeNull();
  });

  test('ranks on time plus penalty', () => {
    const storage = createStorage(fake());
    storage.saveBest(ghost({ time: 3 }));
    expect(storage.saveBest(ghost({ time: 2, penalty: 3 }))).toBe('slower');
    expect(storage.getBest('pinewood').time).toBe(3);
    storage.saveBest(ghost({ time: 2.5 }));
    expect(storage.getBest('pinewood').time).toBe(2.5);
  });

  test('keeps an import apart from the best', () => {
    const storage = createStorage(fake());
    storage.saveBest(slow);
    const friend = ghost({ time: 1, name: 'Bo' });
    expect(storage.saveImport(friend)).toBe('saved');
    expect(storage.getBest('pinewood')).toEqual(slow);
    expect(storage.getImport('pinewood')).toEqual(friend);
    expect(storage.saveImport(slow)).toBe('saved'); // a newer import replaces, faster or not
    expect(storage.getImport('pinewood')).toEqual(slow);
  });

  test('gives the chosen rival', () => {
    const storage = createStorage(fake());
    storage.saveBest(slow);
    storage.saveImport(fast);
    expect(storage.getRival('pinewood')).toEqual(slow);
    storage.settings.rival = 'import';
    expect(storage.getRival('pinewood')).toEqual(fast);
    storage.settings.rival = 'none';
    expect(storage.getRival('pinewood')).toBeNull();
  });

  test('an imported rival gives way to your best where there is no import, and comes back where there is', () => {
    const storage = createStorage(fake());
    storage.saveImport(fast);
    storage.settings.rival = 'import';
    expect(storage.rivalKind('long lake')).toBe('best');
    expect(storage.getRival('long lake')).toBeNull();
    const own = { ...slow, code: 'long lake' };
    storage.saveBest(own);
    expect(storage.getRival('long lake')).toEqual(own);
    expect(storage.settings.rival).toBe('import');
    expect(storage.rivalKind('pinewood')).toBe('import');
    expect(storage.getRival('pinewood')).toEqual(fast);
    storage.settings.rival = 'none';
    expect(storage.rivalKind('long lake')).toBe('none');
  });

  test('says when it could not save, and still has the run until reload', () => {
    const storage = createStorage(fake({ fail: { set: true } }));
    expect(storage.saveBest(fast)).toBe('failed');
    expect(storage.saveImport(slow)).toBe('failed');
    expect(storage.getBest('pinewood')).toEqual(fast);
    expect(storage.getImport('pinewood')).toEqual(slow);
    storage.settings.muted = true;
    expect(storage.settings.muted).toBe(true);
  });

  test.each([
    ['missing', undefined],
    ['null', null],
    ['blocked', fake({ fail: { get: true, set: true } })],
  ])('survives storage that is %s', (_, backend) => {
    const storage = createStorage(backend);
    expect(storage.getBest('pinewood')).toBeNull();
    expect(() => storage.saveBest(fast)).not.toThrow();
    expect(storage.settings.name).toBe('Driver');
  });

  test('survives a localStorage that throws on being looked at', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('denied'); } });
    try {
      expect(createStorage().getBest('pinewood')).toBeNull();
    } finally {
      delete globalThis.localStorage;
    }
  });

  test('ignores corrupt stored data', () => {
    const backend = fake();
    createStorage(backend).saveBest(fast);
    const [key] = backend.items.keys();
    for (const junk of ['{', 'null', '{"v":2}', JSON.stringify({ ...fast, code: 'long lake' })]) {
      backend.items.set(key, junk);
      expect(createStorage(backend).getBest('pinewood')).toBeNull();
      expect(createStorage(backend).saveBest(slow)).toBe('saved');
    }
  });

  test('keeps control characters out of the driver name', () => {
    const { settings } = createStorage(fake());
    settings.name = 'Ann\nBo\u0007';
    expect(settings.name).toBe('AnnBo');
  });

  // The race adds up its time step by step, and the ghost rounds it.
  test('a run that ties the best is slower, whichever way the time rounds', () => {
    let time = 0;
    for (let step = 1; step <= 600; step++) {
      time += DT;
      if (step < 120) continue;
      for (const penalty of [0, 3]) {
        const storage = createStorage(fake());
        const run = () => ghost({ time, penalty });
        expect(storage.saveBest(run()), `${step} steps`).toBe('saved');
        expect(storage.saveBest(run()), `${step} steps again`).toBe('slower');
      }
    }
  });

  // Runs that finish() will make but parseGhost will not read.
  const unreadable = [
    ['an hour and more of driving', () => ghost({ time: 3601 })],
    ['over an hour of penalties', () => ghost({ penalty: 3603 })],
    ['a stage code piled with accents', () => ghost({ code: normaliseCode(`a${'\u0301'.repeat(600)}`) })],
  ];

  test.each(unreadable)('saveBest reports %s as failed and leaves the best alone', (_, make) => {
    const backend = fake();
    const storage = createStorage(backend);
    const run = make();
    expect(parseGhost(JSON.stringify(run)).ok).toBe(false);
    expect(storage.saveBest(run)).toBe('failed');
    expect(backend.items.size).toBe(0);
  });

  test.each(unreadable)('saveImport reports %s as failed and writes nothing', (_, make) => {
    const backend = fake();
    expect(createStorage(backend).saveImport(make())).toBe('failed');
    expect(backend.items.size).toBe(0);
  });

  test('has settings with safe defaults', () => {
    const defaults = { name: 'Driver', quality: 'medium', muted: false, rival: 'best', sunset: true };
    expect({ ...createStorage(fake()).settings }).toEqual(defaults);
    for (const junk of ['{', 'null', '[]', '"x"', '{"name":7,"quality":"ultra","muted":"yes","rival":"all","sunset":0}']) {
      const backend = fake();
      backend.items.set('snow-rally:settings', junk);
      expect({ ...createStorage(backend).settings }).toEqual(defaults);
    }
  });

  test('saves settings, and keeps the name between 1 and 24 characters', () => {
    const backend = fake();
    const { settings } = createStorage(backend);
    Object.assign(settings, { name: '  Ann  ', quality: 'high', muted: true, rival: 'none', sunset: false });
    expect({ ...createStorage(backend).settings })
      .toEqual({ name: 'Ann', quality: 'high', muted: true, rival: 'none', sunset: false });
    settings.name = '🚗'.repeat(30);
    expect(Array.from(settings.name)).toHaveLength(24);
    settings.name = '   ';
    expect(settings.name).toBe('Driver');
    settings.quality = 'ultra';
    expect(settings.quality).toBe('high');
  });

  describe('with no room left', () => {
    const on = (code, more) => ghost({ code, ...more });
    const size = (key, of) => `snow-rally:${key}`.length + JSON.stringify(of).length;
    const a = on('stage a'), b = on('stage b'), c = on('stage c'), d = on('stage d');
    const each = size('import:stage a', a);
    const keys = backend => [...backend.items.keys()].map(key => key.replace('snow-rally:', '')).sort();
    // A storage that already holds these, with `spare` characters free.
    function filled(spare, { bests = [], imports = [], settings = {} }) {
      const backend = fake();
      const first = createStorage(backend);
      Object.assign(first.settings, { name: 'Ann', ...settings });
      for (const g of bests) first.saveBest(g);
      for (const g of imports) first.saveImport(g);
      const used = [...backend.items].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
      const full = fake({ room: used + spare });
      for (const [key, value] of backend.items) full.items.set(key, value);
      return { backend: full, storage: createStorage(full) };
    }

    test('a new best takes the place of imports for other stages, and only as many as it needs', () => {
      const { backend, storage } = filled(0, { imports: [a, b, c] });
      expect(storage.saveBest(d)).toBe('cleared');
      expect(keys(backend)).toEqual(['best:stage d', 'import:stage b', 'import:stage c', 'settings']);
      expect(createStorage(backend).getBest('stage d')).toEqual(d);
      expect(storage.getImport('stage a')).toBeNull();
    });

    test('so does an import, and more than one goes if it must', () => {
      const { backend, storage } = filled(0, { imports: [a, b, c] });
      expect(storage.saveImport(on('stage d', { time: 3 }))).toBe('cleared');
      expect(keys(backend)).toEqual(['import:stage c', 'import:stage d', 'settings']);
    });

    test('nothing goes while there is room', () => {
      const { backend, storage } = filled(each, { imports: [a, b] });
      expect(storage.saveBest(d)).toBe('saved');
      expect(keys(backend)).toHaveLength(4);
    });

    test('best times and the import for the same stage stay, and it says that storage is full', () => {
      const own = on('stage d', { name: 'Bo' });
      const { backend, storage } = filled(0, { bests: [a, b], imports: [own] });
      const before = new Map(backend.items);
      expect(storage.saveBest(d)).toBe('full');
      expect(backend.items).toEqual(before);
      expect(storage.getBest('stage d')).toEqual(d); // until the page is closed
    });

    test('imports are not lost for a save that would not fit even so', () => {
      const { backend, storage } = filled(0, { bests: [a], imports: [b, c] });
      const before = new Map(backend.items);
      expect(storage.saveBest(on('stage d', { time: 60 }))).toBe('full');
      expect(backend.items).toEqual(before);
    });

    test('the import now picked as rival stays', () => {
      const racing = filled(0, { imports: [a, b], settings: { rival: 'import' } });
      expect(racing.storage.saveImport(d, ['stage a'])).toBe('cleared');
      expect(keys(racing.backend)).toEqual(['import:stage a', 'import:stage d', 'settings']);
      // but one that is not being raced against may go
      const idle = filled(0, { imports: [a, b], settings: { rival: 'best' } });
      expect(idle.storage.saveImport(d, ['stage a'])).toBe('cleared');
      expect(keys(idle.backend)).toEqual(['import:stage b', 'import:stage d', 'settings']);
    });

    test('what other pages keep on the same site is left alone', () => {
      const { backend, storage } = filled(0, { imports: [a] });
      backend.items.set('import:other', 'x');
      storage.saveBest(d);
      expect(backend.items.get('import:other')).toBe('x');
    });

    test('a browser that refuses for another reason loses no imports', () => {
      const fail = {}, backend = fake({ fail });
      const storage = createStorage(backend);
      storage.saveImport(a);
      fail.set = true;
      expect(storage.saveBest(d)).toBe('failed');
      expect(storage.getImport('stage a')).toEqual(a);
    });
  });

  test('two open pages keep each other\'s settings', () => {
    const backend = fake();
    const one = createStorage(backend).settings, two = createStorage(backend).settings;
    one.name = 'Ann';
    two.quality = 'high';
    one.muted = true;
    expect({ ...createStorage(backend).settings }).toEqual({ name: 'Ann', quality: 'high', muted: true, rival: 'best', sunset: true });
    expect(one.quality).toBe('medium'); // a page open already stays as it is
    backend.items.clear(); // as clearing the site's data does
    one.muted = false;
    expect(createStorage(backend).settings.name).toBe('Ann');
  });
});

test('a run is too long to keep once an hour is up, in driving or in penalties', () => {
  for (const [run, long] of [[{}, false], [{ time: 3600 }, false], [{ time: 3601 }, true], [{ penalty: 3600 }, false], [{ penalty: 3603 }, true]]) {
    const made = ghost(run);
    expect(tooLong(made)).toBe(long);
    expect(parseGhost(JSON.stringify(made)).ok).toBe(!long);
  }
});

test('a scripted run finishes, saves, reloads and replays within 5cm', () => {
  const stage = createStage('pinewood');
  const terrain = createTerrain(stage);
  const car = createCar(terrain, createColliders());
  car.reset(START_S);
  const race = createRace(stage, terrain);
  const recorder = createRecorder();
  const driver = createDriver(terrain);
  const path = [];
  for (let step = 0; race.phase !== 'finished' && step < 400 / DT; step++) {
    car.step(race.controls(driver(car.state), car.state.speed), DT);
    expect(race.update(car.state, DT)).toBeNull();
    recorder.push(race.time, car.state);
    if (race.phase !== 'countdown') path.push([race.time, car.state.x, car.state.y, car.state.z]);
  }
  expect(race.phase).toBe('finished');
  const { time, penalty, sectors } = race;
  const backend = fake();
  const made = recorder.finish({ code: stage.code, name: 'Test', time, penalty, sectors });
  expect(createStorage(backend).saveBest(made)).toBe('saved');

  const [stored] = backend.items.values();
  expect(stored.length).toBeLessThan(250 * 1024 * Math.max(1, time / 180));
  console.log(`ghost: ${stored.length} bytes for ${time.toFixed(2)}s`);
  const loaded = createStorage(backend).getBest(stage.code);
  expect(loaded).not.toBeNull();

  let worst = 0;
  for (const [t, x, y, z] of path) {
    const at = sampleGhost(loaded, t);
    worst = Math.max(worst, Math.hypot(at.x - x, at.y - y, at.z - z));
  }
  console.log(`replay: worst ${(worst * 100).toFixed(2)}cm over ${path.length} steps`);
  expect(worst).toBeLessThan(0.05);
});

describe('cleanName', () => {
  test.each([
    ['zero-width spaces', '\u200b\u200b'], ['joiners', '\u200d\u200c\u2060'], ['a byte order mark', '\ufeff'],
    ['soft hyphens', '\u00ad'], ['direction marks', '\u200f\u202e\u2066'], ['Hangul fillers', '\u3164\u115f\uffa0'],
    ['variation selectors', '\ufe0f'], ['tags', '\u{e0041}\u{e0042}'], ['a blank braille cell', '\u2800'],
    ['spaces between them', '\u200b \u00a0\u3000\u200b'], ['more of them than fit', `${'\u200b'.repeat(24)}Ann`],
  ])('is blank for a name of only %s', (_, name) => {
    expect(cleanName(name)).toBe('');
  });

  test.each(['👩‍🚀', '👨‍👩‍👧', '❤️', 'محمد', 'שרה', '\u200fשרה', 'می‌خواهم', 'Zoë', '한', '.'])('leaves %s as it is', name => {
    expect(cleanName(name)).toBe(name);
  });

  test('a ghost file without a visible name is refused, as one with a blank name is', () => {
    expect(parseGhost(JSON.stringify({ ...ghost(), name: '\u200b' })).ok).toBe(false);
  });
});
