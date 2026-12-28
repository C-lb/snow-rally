// Reads a ghost from a file the player chose or dropped.

import { MAX_BYTES, parseGhost } from './ghost.js';

// Resolves to what parseGhost returns. The size is checked first, so that a huge file
// is never loaded.
export async function readGhostFile(file) {
  if (!file) return { ok: false, error: 'That was not a file.' };
  if (file.size > MAX_BYTES) return { ok: false, error: 'This file is too large to be a ghost. The limit is 5 MB.' };
  try {
    return parseGhost(await file.text());
  } catch {
    return { ok: false, error: 'This file could not be read.' }; // a folder, or a file since moved
  }
}
