import { expect, test, vi } from 'vitest';
import { MAX_BYTES } from '../src/game/ghost.js';
import { readGhostFile } from '../src/game/ghostFile.js';

const GHOST = {
  v: 1, code: 'pinewood', name: 'Ann', time: 0.05, penalty: 0, sectors: [0, 0, 0, 0.05],
  samples: [[0, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0]],
};
const file = (text, more) => ({ size: text.length, text: async () => text, ...more });

test('reads a ghost', async () => {
  expect(await readGhostFile(file(JSON.stringify(GHOST)))).toEqual({ ok: true, ghost: GHOST });
});

test('turns away a file that is too large without reading it', async () => {
  const text = vi.fn();
  const result = await readGhostFile({ size: MAX_BYTES + 1, text });
  expect(result).toEqual({ ok: false, error: 'This file is too large to be a ghost. The limit is 5 MB.' });
  expect(text).not.toHaveBeenCalled();
});

test('says so when a file cannot be read, or is no ghost', async () => {
  const folder = file('', { text: async () => { throw new Error('no'); } });
  expect(await readGhostFile(folder)).toEqual({ ok: false, error: 'This file could not be read.' });
  expect((await readGhostFile(file('{'))).ok).toBe(false);
  expect((await readGhostFile(undefined)).ok).toBe(false);
});
