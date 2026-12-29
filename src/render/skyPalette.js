// The colours of the sky by the height of the sun: what sky.js paints with. They are
// radiances, in the units the sunlight is in. Night is far brighter beside the day than
// in life, as it is in films, or there would be nothing to drive by.

const degrees = Math.PI / 180;

// zenith, middle          overhead, and further down
// away, towards           just above the horizon, on the far side from the sun and under it
// glow                    round the sun
// disc                    the sun itself, at its middle
// snowfield               the ground, as seen by things above it
// bright, shade           clouds, on the side that faces the sun and the other
// nearBright, nearShade   the same close to the sun
// skylight                on snow in the air, from all round
// sunlight                the light, square on
const names = [
  'zenith', 'middle', 'away', 'towards', 'glow', 'disc', 'snowfield', 'bright', 'shade', 'nearBright', 'nearShade',
  'skylight', 'sunlight',
];
const key = (height, ...colours) => ({
  elevation: height, colours: Object.fromEntries(names.map((name, i) => [name, colours[i]])),
});

export const KEYS = [
  key(9, [0.045, 0.14, 0.42], [0.17, 0.34, 0.68], [0.5, 0.56, 0.76], [1.6, 0.98, 0.48], [1, 0.6, 0.24], [160, 128, 83],
    [0.52, 0.54, 0.62], [0.95, 0.78, 0.68], [0.33, 0.4, 0.56], [2.5, 1.62, 0.9], [0.72, 0.6, 0.56], [0.29, 0.335, 0.5],
    [14, 7.213, 2.439]),
  key(4, [0.036, 0.1, 0.32], [0.16, 0.24, 0.5], [0.46, 0.4, 0.58], [1.75, 0.78, 0.27], [1.1, 0.48, 0.13], [130, 72, 26],
    [0.36, 0.34, 0.43], [0.95, 0.54, 0.46], [0.23, 0.25, 0.4], [2.8, 1.15, 0.4], [0.58, 0.36, 0.37], [0.24, 0.24, 0.38],
    [13, 4.9, 1.15]),
  key(0, [0.022, 0.058, 0.2], [0.11, 0.12, 0.31], [0.28, 0.21, 0.36], [1.55, 0.46, 0.12], [0.85, 0.24, 0.05], [60, 17, 3.5],
    [0.2, 0.185, 0.27], [0.66, 0.25, 0.28], [0.12, 0.125, 0.23], [2.1, 0.52, 0.17], [0.32, 0.16, 0.2], [0.15, 0.14, 0.25],
    [9, 2.2, 0.35]),
  key(-4, [0.0115, 0.031, 0.115], [0.046, 0.062, 0.18], [0.095, 0.095, 0.2], [0.62, 0.19, 0.1], [0.2, 0.05, 0.02], [8, 1.6, 0.3],
    [0.09, 0.095, 0.165], [0.17, 0.1, 0.17], [0.046, 0.056, 0.112], [0.62, 0.16, 0.13], [0.105, 0.062, 0.1], [0.075, 0.08, 0.15],
    [4, 0.8, 0.12]),
  key(-8, [0.0046, 0.0135, 0.052], [0.0145, 0.028, 0.088], [0.03, 0.045, 0.105], [0.125, 0.066, 0.095], [0.02, 0.008, 0.01], [1, 0.2, 0.05],
    [0.039, 0.05, 0.097], [0.04, 0.045, 0.088], [0.0155, 0.0235, 0.053], [0.09, 0.052, 0.075], [0.024, 0.025, 0.049], [0.034, 0.043, 0.088],
    [1, 0.3, 0.1]),
  key(-14, [0.0017, 0.0055, 0.021], [0.0042, 0.0115, 0.036], [0.0105, 0.021, 0.049], [0.0145, 0.023, 0.049], [0.002, 0.002, 0.003], [0.1, 0.03, 0.01],
    [0.021, 0.032, 0.063], [0.014, 0.0215, 0.041], [0.0046, 0.0085, 0.0195], [0.015, 0.0215, 0.041], [0.005, 0.0085, 0.0195], [0.019, 0.028, 0.056],
    [0.5, 0.2, 0.1]),
];

// Which two keys the sun is between, and how far it is from the first to the second.
export function between(elevation) {
  const heights = KEYS.map(k => k.elevation * degrees);
  const last = KEYS.length - 1;
  if (!(elevation < heights[0])) return { from: 0, to: 1, share: 0 };
  if (elevation <= heights[last]) return { from: last - 1, to: last, share: 1 };
  const to = heights.findIndex(height => elevation >= height);
  return { from: to - 1, to, share: (heights[to - 1] - elevation) / (heights[to - 1] - heights[to]) };
}

// The colours for a height of the sun in radians. They change by equal ratios, as the
// eye would have it, and not by equal amounts.
export function paletteAt(elevation) {
  const { from, to, share } = between(elevation), a = KEYS[from].colours, b = KEYS[to].colours;
  if (share === 0) return a;
  if (share === 1) return b;
  return Object.fromEntries(names.map(name => [name, a[name].map((c, i) => c * (b[name][i] / c) ** share)]));
}
