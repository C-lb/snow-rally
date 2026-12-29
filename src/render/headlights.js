// The lamps that come on at dusk: the car's own, and those at the gantries.
//
// They are not lights of three's, which would each cost a pass over every material, by
// day too. A snowy surface or a flake asks for the light where it is and gets it worked
// out, from a few numbers that update() sets once a frame. They throw no shadows.

import { Vector3 } from 'three/webgpu';
import { exp, normalize, renderGroup, smoothstep, uniform, vec3 } from 'three/tsl';
import { GANTRY } from '../game/scenery.js';

// Along the car from its middle, and above the ground.
const BAR = { ahead: 2, up: 1 };
const TAIL = { behind: 2.15, up: 0.72 };
// The outer pair spread, and the middle pair reach. Widths are in slopes off the middle.
const WHITE = vec3(1, 0.86, 0.66);
const SPREAD = { power: 4.6, side: 0.6, down: 0.07, tall: 0.15, half: 20 };
const REACH = { power: 6, side: 0.18, down: 0.016, tall: 0.07, half: 80 };
// Light that skims the snow shows every ripple as black and white, and from a metre up it
// would hardly show on the road at all beyond 30m. So it falls as if from higher.
const RAISED = 0.75;
// What comes back off the snow and the timber round the front, or a covered bridge would be black.
const SPILL = { power: 0.18, half: 9 };
// And what of that finds its way behind the front, between walls.
const INDOORS = { power: 0.14, half: 8 };
// Weak, and it fades fast: the car's shadow has little other light in it, and would fill with red.
const RED = vec3(1, 0.05, 0.02).mul(0.24);
const WARM = vec3(1, 0.72, 0.4).mul(9);

const bell = x => exp(x.mul(x).negate());

// Returns
//
//   power        a uniform, 0 to 1: how far the lamps are on
//   white(p)     the car's own light at a world position node, square on, as a colour
//   whiteFrom(p) a unit vector from there to where that seems to come from
//   indoors(p)   what the walls of a covered bridge throw at one another, from all round
//   red(p)       from the tail lights, from all round
//   warm(p)      from the lamps at the nearest gantry, and warmFrom(p) the way to them
//   update(car, lamps, gantries)  once a frame: the car as drawn, `lamps` from daylightAt(),
//                and the gantries of planStructures()
export function createHeadlights() {
  const shared = value => uniform(value).setGroup(renderGroup);
  const power = shared(0), bar = shared(new Vector3()), tail = shared(new Vector3()), gantry = shared(new Vector3(0, -1e3, 0));
  const ahead = shared(new Vector3(0, 0, 1)), across = shared(new Vector3(1, 0, 0)), up = shared(new Vector3(0, 1, 0));

  const white = p => {
    const off = p.sub(bar).toVar(), far = off.dot(ahead).toVar(), reach = far.max(0.5).toVar();
    const side = off.dot(across).div(reach).toVar(), rise = off.dot(up).div(reach).toVar();
    const lamp = ({ power, side: wide, down, tall, half }) =>
      bell(side.div(wide)).mul(bell(rise.add(down).div(tall))).mul(power).div(reach.div(half).pow(2).add(1));
    const spill = off.dot(off).div(SPILL.half ** 2).add(1).reciprocal().mul(SPILL.power).mul(smoothstep(-2, 3, far));
    return WHITE.mul(lamp(SPREAD).add(lamp(REACH)).mul(smoothstep(0.1, 2.5, far)).add(spill)).mul(power);
  };
  return {
    power, white,
    whiteFrom: p => normalize(normalize(bar.sub(p)).add(vec3(0, RAISED, 0))),
    indoors(p) {
      const off = p.sub(bar).toVar();
      return WHITE.mul(INDOORS.power).div(off.dot(off).div(INDOORS.half ** 2).add(1)).mul(power);
    },
    red(p) {
      const off = p.sub(tail).toVar();
      return RED.mul(smoothstep(0.5, -0.4, off.dot(ahead))).div(off.dot(off).mul(0.8).add(1)).mul(power);
    },
    warm(p) {
      const off = p.sub(gantry).toVar();
      return WARM.div(off.dot(off).div(9).add(1)).mul(power);
    },
    warmFrom: p => normalize(gantry.sub(p)),
    update(car, lamps, gantries) {
      power.value = lamps;
      if (!lamps) return;
      const { x, y, z, heading, pitch } = car, sin = Math.sin(heading), cos = Math.cos(heading), level = Math.cos(pitch);
      ahead.value.set(sin * level, Math.sin(pitch), cos * level);
      across.value.set(cos, 0, -sin);
      up.value.crossVectors(ahead.value, across.value);
      bar.value.set(x, y, z).addScaledVector(ahead.value, BAR.ahead).addScaledVector(up.value, BAR.up);
      tail.value.set(x, y, z).addScaledVector(ahead.value, -TAIL.behind).addScaledVector(up.value, TAIL.up);
      let nearest = Infinity;
      for (const g of gantries) {
        const d = Math.hypot(g.x - x, g.z - z);
        if (d >= nearest) continue;
        nearest = d;
        const [, height, before] = GANTRY_LAMP;
        gantry.value.set(g.x + Math.sin(g.heading) * before, g.y + height, g.z + Math.cos(g.heading) * before);
      }
    },
  };
}

// Where the lamps hang on a gantry, in its own space: how far to either side, how high,
// and on the side that one drives up to.
export const GANTRY_LAMP = [2.4, GANTRY.clear + 0.02, -1.15];
