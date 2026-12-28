// The stage seen from above, fitted to a box, with its start on the left.
//
// Stages always advance along +Z, so that runs to the right. +X is on the driver's
// left (see stage.js), so it runs up, and left bends turn left on the map as well.

const EVERY = 5; // points of the road to each one drawn

// Returns {path, part([from, to]), at(x, z), box}. path is SVG path data for the road, and
// part() the same for the stretch between two distances. at() turns a place into [x, y].
// box is as much of the picture as the road takes up, margin included, as a viewBox.
export function createRouteMap(points, { width, height, margin = 3 }) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const { x, z } of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  const scale = Math.min((width - 2 * margin) / (z1 - z0), (height - 2 * margin) / (x1 - x0));
  const at = (x, z) => [width / 2 + (z - (z0 + z1) / 2) * scale, height / 2 - (x - (x0 + x1) / 2) * scale];
  const draw = some => some
    .filter((_, i) => i % EVERY === 0 || i === some.length - 1)
    .map(({ x, z }, i) => `${i ? 'L' : 'M'}${at(x, z).map(v => v.toFixed(1)).join(' ')}`)
    .join('');
  const wide = (z1 - z0) * scale + 2 * margin, high = (x1 - x0) * scale + 2 * margin;
  const box = [(width - wide) / 2, (height - high) / 2, wide, high].map(v => v.toFixed(1)).join(' ');
  return { at, box, path: draw(points), part: ([from, to]) => draw(points.filter(({ s }) => s >= from && s <= to)) };
}
