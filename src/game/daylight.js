// The hour of the day during a run. It is day until 30 seconds, the sun is down soon
// after 45, and from 70 seconds on it is night.

const radians = degrees => degrees * Math.PI / 180;

export const DAY_ELEVATION = radians(9);
export const NIGHT_ELEVATION = radians(-14);
export const SUNSET = { from: 30, to: 70 };

const between = (from, to, time) => Math.min(1, Math.max(0, (time - from) / (to - from)));
const smooth = u => u * u * (3 - 2 * u);
const rise = (from, to, time) => smooth(between(from, to, time));

// The sun's height in radians, and how much there is of each light from 0 to 1. One light
// serves as sun and then moon: between them it is out for long enough to be turned.
export function daylightAt(time, enabled = true) {
  const t = enabled && time > 0 ? time : 0;
  const u = between(SUNSET.from, SUNSET.to, t);
  const gone = (u + smooth(u)) / 2;
  return {
    sun: 1 - rise(35, 47, t),
    dusk: rise(32, 47, t) * (1 - rise(52, 70, t)),
    moon: rise(53, 70, t),
    stars: rise(47, 68, t),
    lamps: rise(38, 48, t),
    elevation: DAY_ELEVATION + (NIGHT_ELEVATION - DAY_ELEVATION) * gone,
  };
}
