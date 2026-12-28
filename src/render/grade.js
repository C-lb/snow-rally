// The colour grade, as a function of one colour. post.js keeps it in a table.
//
// It works on the picture as it goes to the screen: after tone mapping, encoded, 0 to 1.
// AgX keeps detail in the brightest light by washing colour out of it. This puts back
// what a cold clear evening has: deep reds, warm light and blue shade.

const clamp = x => Math.min(1, Math.max(0, x));
const smooth = (from, to, x) => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

const CONTRAST = 0.55; // 0 for none, 1 for a full S curve
const SATURATION = 1.22;
const WARM = [0.026, 0.006, -0.03], COLD = [-0.024, -0.002, 0.034];

export function grade([r, g, b]) {
  // An S curve on brightness alone, so that contrast doesn't change hues. Its middle is
  // below grey: snow in shade is dark enough already.
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const curved = mix(light, light < 0.42 ? 0.42 * smoothCurve(light / 0.42) : 1 - 0.58 * smoothCurve((1 - light) / 0.58), CONTRAST);
  const gain = curved / Math.max(light, 1e-4);

  // Red is what the washing out costs most: paint turns to salmon. It gets more colour
  // than the rest, and gives up some of its light for it.
  const most = Math.max(r, g, b), red = most > 0 ? clamp((r - Math.max(g, b)) / most * 1.6) * smooth(-0.02, 0.05, r - g) : 0;
  const warmth = most > 0 ? clamp((g - b) / most * 3) : 0; // sunlit snow and straw are not paint
  const paint = red * (1 - warmth * 0.75);
  const colourful = SATURATION + paint * 0.75;
  const level = curved * (1 - paint * 0.2);

  const bright = smooth(0.45, 0.95, curved), dark = 1 - smooth(0.05, 0.6, curved);
  const tone = smooth(0, 0.12, curved); // black stays black
  return [r, g, b].map((c, i) =>
    clamp(level + (c * gain - curved) * colourful + (WARM[i] * bright * (1 - smooth(0.93, 1, curved)) + COLD[i] * dark) * tone));
}

// Bends 0 to 1 down below the straight line, with a slope of 0.4 at 0.
function smoothCurve(t) {
  return t * (0.4 + t * (1.2 - 0.6 * t));
}

// The grade as the bytes of a cube, red fastest and blue slowest.
export function gradeCube(size) {
  const data = new Uint8Array(size ** 3 * 4);
  for (let b = 0, at = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, at += 4) {
    const out = grade([r, g, b].map(v => v / (size - 1)));
    data.set([...out.map(v => Math.round(v * 255)), 255], at);
  }
  return data;
}
