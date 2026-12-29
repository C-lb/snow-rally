// Best runs, imported ghosts and settings, kept in localStorage.
//
// Storage may be missing, blocked, full or hold rubbish. Nothing here throws for
// any of that: a save that didn't stick returns 'failed', and what it was given
// is still here until the page is closed. A ghost parseGhost wouldn't read back
// is 'failed' too, and is not kept at all.
//
//   const storage = createStorage();
//   storage.getBest(code)        a ghost or null
//   storage.saveBest(ghost)      'saved' as the new best, 'slower' (a tie is), or 'failed'
//   storage.getImport(code)      the imported ghost for a stage, or null
//   storage.saveImport(ghost)    'saved' or 'failed'; replaces any earlier import
//   storage.rivalKind(code)      settings.rival as it works out on a stage: 'import' is
//                                'best' where there is no import
//   storage.getRival(code)       that ghost, or null
//   storage.canSave             whether anything will be here after a reload
//   storage.settings             {name, quality, muted, rival, sunset}; assign to change

import { cleanName, parseGhost } from './ghost.js';

const PREFIX = 'snow-rally:';
const QUALITY = ['low', 'medium', 'high'];
const RIVALS = ['best', 'import', 'none'];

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

  function write(key, value) {
    try {
      backend.setItem(PREFIX + key, value);
      kept.delete(key);
      return true;
    } catch {
      kept.set(key, value);
      return false;
    }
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

  function save(key, ghost) {
    const text = JSON.stringify(ghost);
    return parseGhost(text).ok && write(key, text) ? 'saved' : 'failed';
  }

  function saveBest(ghost) {
    const best = getBest(ghost.code);
    if (best && total(best) <= total(ghost)) return 'slower';
    return save(`best:${ghost.code}`, ghost);
  }

  const saveImport = ghost => save(`import:${ghost.code}`, ghost);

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
  let stored = null;
  try {
    stored = JSON.parse(read('settings'));
  } catch {
    // Corrupt: the defaults will do.
  }
  const settings = {};
  for (const key of Object.keys(values)) {
    values[key] = accept[key](stored?.[key]) ?? values[key];
    Object.defineProperty(settings, key, {
      enumerable: true,
      get: () => values[key],
      set(value) {
        const next = accept[key](value);
        if (next === undefined) return;
        values[key] = next;
        write('settings', JSON.stringify(values));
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
