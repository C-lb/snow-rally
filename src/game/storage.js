// Best runs, imported ghosts and settings, kept in localStorage.
//
// Storage may be missing, blocked, full or hold rubbish. Nothing here throws for
// any of that: a save that didn't stick returns 'full' where there was no room and
// 'failed' otherwise, and what it was given is still here until the page is closed. A
// ghost parseGhost wouldn't read back is 'failed' too, and is not kept at all.
//
// To make room, a save takes away imported ghosts of other stages, one by one, and then
// returns 'cleared'. If even that is not enough they all stay. A best is never taken.
//
//   const storage = createStorage();
//   storage.getBest(code)        a ghost or null
//   storage.saveBest(ghost)      'saved' as the new best, 'slower' (a tie is), 'cleared', 'full' or 'failed'
//   storage.getImport(code)      the imported ghost for a stage, or null
//   storage.saveImport(ghost, inUse)  'saved', 'cleared', 'full' or 'failed'; replaces any
//                                earlier import. Those for the stages in the list `inUse`
//                                are not taken away while the rival is an import.
//   storage.rivalKind(code)      settings.rival as it works out on a stage: 'import' is
//                                'best' where there is no import
//   storage.getRival(code)       that ghost, or null
//   storage.canSave             whether anything will be here after a reload
//   storage.settings             {name, quality, muted, rival, sunset}; assign to change

import { cleanName, parseGhost } from './ghost.js';

const PREFIX = 'snow-rally:';
const QUALITY = ['low', 'medium', 'high'];
const RIVALS = ['best', 'import', 'none'];

const isFull = error => error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED';

// Merely reading the property throws where storage is blocked.
function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function createStorage(backend = browserStorage()) {
  const kept = new Map(); // what could not be written

  function read(key) {
    if (kept.has(key)) return kept.get(key);
    try {
      return backend.getItem(PREFIX + key);
    } catch {
      return null;
    }
  }

  // Returns 'saved', 'full' or 'failed'.
  function write(key, value) {
    try {
      backend.setItem(PREFIX + key, value);
      kept.delete(key);
      return 'saved';
    } catch (error) {
      kept.set(key, value);
      return isFull(error) ? 'full' : 'failed';
    }
  }

  // The same, but takes away imports for stages not in `needed` until there is room.
  function writeWithRoom(key, value, needed) {
    let outcome = write(key, value);
    if (outcome !== 'full') return outcome;
    const spared = needed.map(code => `${PREFIX}import:${code}`), taken = [];
    try {
      const names = Array.from({ length: backend.length }, (_, i) => backend.key(i));
      for (const name of names) {
        if (!name.startsWith(`${PREFIX}import:`) || spared.includes(name)) continue;
        taken.push([name, backend.getItem(name)]);
        backend.removeItem(name);
        outcome = write(key, value);
        if (outcome === 'saved') return 'cleared';
      }
    } catch {
      // Then it is as full as it was.
    }
    for (const [name, text] of taken) {
      try {
        backend.setItem(name, text);
      } catch {
        // Another page took the room.
      }
    }
    return outcome;
  }

  // Tries it, as only that tells: a browser can refuse, or have no room left.
  function trySaving() {
    try {
      backend.setItem(`${PREFIX}test`, '1');
      backend.removeItem(`${PREFIX}test`);
      return true;
    } catch {
      return false;
    }
  }

  function load(key, code) {
    const result = parseGhost(read(key));
    return result.ok && result.ghost.code === code ? result.ghost : null;
  }

  const getBest = code => load(`best:${code}`, code);
  const getImport = code => load(`import:${code}`, code);
  const total = ghost => ghost.time + ghost.penalty;

  function save(key, ghost, inUse = []) {
    const text = JSON.stringify(ghost);
    if (!parseGhost(text).ok) return 'failed';
    return writeWithRoom(key, text, [ghost.code, ...(settings.rival === 'import' ? inUse : [])]);
  }

  function saveBest(ghost) {
    const best = getBest(ghost.code);
    if (best && total(best) <= total(ghost)) return 'slower';
    return save(`best:${ghost.code}`, ghost);
  }

  const saveImport = (ghost, inUse) => save(`import:${ghost.code}`, ghost, inUse);

  const values = { name: 'Driver', quality: 'medium', muted: false, rival: 'best', sunset: true };
  const yesOrNo = value => (typeof value === 'boolean' ? value : undefined);
  // What each setting becomes when given `value`, or undefined to leave it.
  const accept = {
    name: value => cleanName(value) || 'Driver',
    quality: value => (QUALITY.includes(value) ? value : undefined),
    muted: yesOrNo,
    rival: value => (RIVALS.includes(value) ? value : undefined),
    sunset: yesOrNo,
  };
  // The settings as stored, with `values` for any that are missing or make no sense.
  function readSettings() {
    let stored = null;
    try {
      stored = JSON.parse(read('settings'));
    } catch {
      // Corrupt: the values will do.
    }
    const pick = key => (stored?.[key] === undefined ? undefined : accept[key](stored[key])) ?? values[key];
    return Object.fromEntries(Object.keys(values).map(key => [key, pick(key)]));
  }
  Object.assign(values, readSettings());
  const settings = {};
  for (const key of Object.keys(values)) {
    Object.defineProperty(settings, key, {
      enumerable: true,
      get: () => values[key],
      set(value) {
        const next = accept[key](value);
        if (next === undefined) return;
        values[key] = next;
        // The game may be open twice, and the other page may have changed the rest.
        write('settings', JSON.stringify({ ...readSettings(), [key]: next }));
      },
    });
  }

  const rivalKind = code => (settings.rival === 'import' && !getImport(code) ? 'best' : settings.rival);

  function getRival(code) {
    const kind = rivalKind(code);
    if (kind === 'best') return getBest(code);
    return kind === 'import' ? getImport(code) : null;
  }

  return { getBest, saveBest, getImport, saveImport, rivalKind, getRival, settings, canSave: trySaving() };
}
