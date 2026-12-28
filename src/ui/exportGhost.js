import { ghostFileName } from '../game/format.js';

// Downloads a ghost as a file, and returns the name it asked for.
export function exportGhost(ghost) {
  const link = document.createElement('a');
  link.download = ghostFileName(ghost);
  link.href = URL.createObjectURL(new Blob([JSON.stringify(ghost)], { type: 'application/json' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000); // once the browser has surely taken it
  return link.download;
}
