// The rally car and its ghost: an original boxy hatchback made from code.
//
// Built facing +Z with +X on its left and the origin on the ground between the
// wheels, to match the car state. Parts are merged into one mesh per material,
// named after the part: paint, accent, panel, glass, trim, lights, tail, and on each
// wheel tyre and rim. What comes in pairs is drawn on the left and mirrored.

import { Group, Mesh } from 'three/webgpu';
import { AXLE, TRACK_HALF, WHEEL_RADIUS } from '../game/car.js';
import { block, both, box, geometryOf, grid, plane, raised, rectangle, rounded, sheet, slab, turned } from './carShapes.js';

// Part name to entry in createMaterials().
const LOOK = {
  paint: 'carPaint',
  accent: 'carAccent',
  panel: 'rim', // the white of the wheels
  glass: 'glass',
  trim: 'trim',
  lights: 'lights',
  tail: 'tail',
  tyre: 'tyre',
  rim: 'rim',
};

const clamp01 = v => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => clamp01(t) ** 2 * (3 - 2 * clamp01(t));
const steps = (n, make) => Array.from({ length: n + 1 }, (_, i) => make(i / n));

// ---- The body's surfaces ----

const SILL = 0.27;
const HALF_WIDTH = 0.835;
const NOSE = 1.975, TAIL = -1.93;
const ARCH = { y: 0.37, radius: 0.42 };

// Half the width at the widest, drawn in towards both ends.
const half = z => HALF_WIDTH - 0.05 * Math.max(0, (z - 1.2) / 0.78) ** 2 - 0.035 * Math.max(0, (-z - 1.2) / 0.73) ** 2;
// Height of the edge between the sides and the top.
const shoulder = z => (z > 0.86 ? 0.9 - 0.145 * ((z - 0.86) / 1.1) ** 1.6 : 0.9 + 0.03 * clamp01((0.86 - z) / 2.7));
// The nose leans back, and the tail forwards.
const lean = ([x, y, z]) => [x, y,
  z - 0.15 * (y - 0.34) * smooth((z - 1.5) / 0.4) + 0.1 * (y - 0.36) * smooth((-1.5 - z) / 0.4)];

// The left side, by height and distance along.
const flank = (y, z, h = 0) => lean([
  half(z) - 0.03 * Math.max(0, (0.5 - y) / 0.23) ** 1.5 - 0.035 * Math.max(0, (y - 0.58) / 0.34) ** 1.5 + h, y, z]);

// The top, by distance along and across. The bonnet has a raised middle.
const deckHeight = (x, z) => {
  const across = x / (half(z) - 0.09);
  const dome = 0.022 * smooth((0.62 - Math.abs(across)) / 0.14) * smooth((1.8 - z) / 0.12) * smooth((z - 0.9) / 0.06);
  return shoulder(z) + 0.03 * (1 - across ** 2) + dome;
};
const deck = (z, x, h = 0) => lean([x, deckHeight(x, z) + h, z]);

const nose = plane(lean([0, 0.34, NOSE]), [1, 0, 0], [0, 0.989, -0.148]);
const tail = plane(lean([0, 0.36, TAIL]), [-1, 0, 0], [0, 0.995, 0.0995]);
const ground = plane([0, 0, 0], [0, 0, 1], [1, 0, 0]); // along, then across
const across = plane([0, 0, 0], [0, 1, 0], [0, 0, 1]); // up, then along, facing left

// The cabin: four flat sides leaning in from the belt to the roof.
const CABIN = {
  belt: { y: 0.89, half: 0.755, front: 0.86, back: -1.8 },
  roof: { y: 1.36, half: 0.615, front: 0.2, back: -1.45 },
};
const cabinAt = y => {
  const t = (y - CABIN.belt.y) / (CABIN.roof.y - CABIN.belt.y);
  return Object.fromEntries(['half', 'front', 'back'].map(k => [k, lerp(CABIN.belt[k], CABIN.roof[k], t)]));
};
const RISE = CABIN.roof.y - CABIN.belt.y;
const unit = (y, z) => [0, y / Math.hypot(y, z), z / Math.hypot(y, z)];
const windscreen = plane([0, CABIN.belt.y, CABIN.belt.front], [1, 0, 0], unit(RISE, CABIN.roof.front - CABIN.belt.front));
const hatch = plane([0, CABIN.belt.y, CABIN.belt.back], [-1, 0, 0], unit(RISE, CABIN.roof.back - CABIN.belt.back));
const cabinSide = (y, z, h = 0) => [cabinAt(y).half + h * 0.958, y + h * 0.285, z];

// The roof's height by the distance in from its nearest edge.
const ROOF_STEPS = [[0.07, 1.41], [0.2, 1.424], [0.38, 1.435], [0.6, 1.44]];
const roof = (z, x, h = 0) => {
  const { half: side, front, back } = CABIN.roof;
  const inside = Math.min(side - Math.abs(x), front - z, z - back);
  const i = Math.max(1, ROOF_STEPS.findIndex(([d], k) => k > 0 && (inside <= d || k === ROOF_STEPS.length - 1)));
  const [[d0, y0], [d1, y1]] = [ROOF_STEPS[i - 1], ROOF_STEPS[i]];
  return [x, lerp(y0, y1, clamp01((inside - d0) / (d1 - d0))) + h, z];
};

// ---- Its parts ----

const TO_SHOULDER = [0, 0.14, 0.3, 0.45, 0.6, 0.74, 0.87, 1];
const TO_MIDDLE = [0.96, 0.8, 0.7, 0.62, 0.55, 0.48, 0.25, 0];

// Sides, bonnet and both ends, as cross sections from one end to the other. The lower
// edge goes up over the wheels.
function shell() {
  const arch = centre => [
    [centre - ARCH.radius, SILL],
    ...steps(16, t => [centre - ARCH.radius * Math.cos(t * Math.PI), ARCH.y + ARCH.radius * Math.sin(t * Math.PI)]),
    [centre + ARCH.radius, SILL],
  ];
  const lower = [
    [TAIL, 0.35], [TAIL + 0.015, 0.34], [TAIL + 0.045, 0.33], ...arch(-AXLE.rear),
    [-0.45, SILL], [0, SILL], [0.45, SILL], ...arch(AXLE.front),
    [1.8, 0.29], [NOSE - 0.045, 0.32], [NOSE - 0.015, 0.33], [NOSE, 0.34],
  ];
  const sections = lower.map(([z, low]) => {
    const end = Math.min(NOSE - z, z - TAIL), tuck = 0.05 * Math.max(0, 1 - end / 0.045) ** 1.5; // rounds the corners
    const top = shoulder(z), side = TO_SHOULDER.map(t => flank(lerp(low, top - 0.035, t), z, -tuck));
    const [x] = side.at(-1), edge = half(z) - 0.09;
    return [
      ...side, lean([x - 0.01, top - 0.012, z]), lean([x - 0.032, top + 0.001, z]),
      ...TO_MIDDLE.map(t => deck(z, Math.min(edge * t, x - 0.045))),
    ];
  });
  const end = section => section.map(p => [p, [0, p[1], p[2]]]);
  const left = [
    grid(sections.map(s => [...s])), grid(end(sections.at(-1)).map(([p, q]) => [q, p])), grid(end(sections[0])),
  ];
  return both(left.flat());
}

// A rounded lip round each wheel arch, standing out as far as the tyres.
const FLARE = [[0.078, -0.014], [0.066, 0.018], [0.045, 0.05], [0.018, 0.066], [0, 0.063], [-0.012, 0.045], [-0.012, -0.05]];
function flare(centre) {
  const ribs = steps(22, t => {
    const angle = lerp(-0.24, Math.PI + 0.24, t);
    return FLARE.map(([out, h]) => {
      const y = ARCH.y + (ARCH.radius + out) * Math.sin(angle), z = centre + (ARCH.radius + out) * Math.cos(angle);
      const base = lerp(HALF_WIDTH + 0.004, flank(y, z)[0], smooth((out - 0.045) / 0.03));
      return [base + h, y, z];
    });
  });
  const cap = (rib, back) => rib.slice(2).flatMap((p, i) => (back ? [rib[0], p, rib[i + 1]] : [rib[0], rib[i + 1], p]).flat());
  return [...grid(ribs), ...cap(ribs[0], false), ...cap(ribs.at(-1), true)];
}
// The inside of the arch, seen past the wheel.
const liner = centre => grid(steps(12, t => {
  const angle = Math.PI * (1 - t), y = ARCH.y + (ARCH.radius + 0.004) * Math.sin(angle), z = centre + (ARCH.radius + 0.004) * Math.cos(angle);
  return [[0.5, y, z], [0.83, y, z]];
}));

function cabin() {
  const ring = ({ half: side, front, back }, y, inside = 0) => {
    const r = Math.max(0.004, 0.07 - inside), x = side - inside, z0 = back + inside, z1 = front - inside;
    const corner = (a, b, from) => steps(4, t => {
      const angle = from + t * Math.PI / 2;
      return [a + r * Math.sin(angle), y, b + r * Math.cos(angle)];
    });
    const ringed = [
      ...corner(x - r, z1 - r, 0), ...corner(x - r, z0 + r, Math.PI / 2),
      ...corner(r - x, z0 + r, Math.PI), ...corner(r - x, z1 - r, -Math.PI / 2),
    ];
    return [...ringed, ringed[0]].reverse();
  };
  const top = CABIN.roof, [inmost, peak] = ROOF_STEPS.at(-1);
  const walls = grid([
    ring(CABIN.belt, CABIN.belt.y - 0.03), ring(CABIN.belt, CABIN.belt.y), ring(top, top.y),
    ring(top, 1.387, 0.012), ring(top, 1.402, 0.035), ...ROOF_STEPS.map(([inside, y]) => ring(top, y, inside)),
  ].map(r => r.reverse()));
  const ridge = ring(top, peak, inmost); // which leaves a slit down the middle
  const [xs, zs] = [0, 2].map(k => ridge.map(p => p[k]));
  return [...walls, ...sheet((z, x) => [x, peak, z],
    [[Math.min(...zs), Math.min(...xs)], [Math.max(...zs), Math.min(...xs)], [Math.max(...zs), Math.max(...xs)], [Math.min(...zs), Math.max(...xs)]], 0)];
}

const WINDOWS = [
  [windscreen, [[-0.655, 0.05], [0.655, 0.05], [0.535, 0.755], [-0.535, 0.755]], 0.05],
  [hatch, [[-0.63, 0.07], [0.63, 0.07], [0.53, 0.52], [-0.53, 0.52]], 0.06],
];
const SIDE_WINDOWS = [
  [cabinSide, [[0.93, -0.3], [1.325, -0.3], [1.325, 0.125], [0.93, 0.68]], 0.035],
  [cabinSide, [[0.93, -1.3], [1.325, -1.17], [1.325, -0.385], [0.93, -0.385]], 0.045],
];
const seal = ([surface, outline, radius]) =>
  raised(surface, rounded(outline, radius), [[-0.004, 0.001], [0, 0.009], [0.012, 0.009], [0.018, 0.002]], { open: true });
const pane = ([surface, outline, radius]) => raised(surface, rounded(outline, radius), [[0.014, 0.004]]);

// A band along the left side between two heights, stopping under the lip of each arch.
function band(low, high, height) {
  const reach = y => Math.sqrt((ARCH.radius + 0.035) ** 2 - (y - ARCH.y) ** 2);
  const spans = [
    [() => TAIL + 0.05, y => -AXLE.rear - reach(y)], [y => reach(y) - AXLE.rear, y => AXLE.front - reach(y)],
    [y => AXLE.front + reach(y), () => NOSE - 0.05],
  ];
  return spans.flatMap(([a, b]) => grid(steps(6, t => steps(4, s => {
    const y = lerp(low, high, s);
    return flank(y, lerp(a(y), b(y), t), height);
  }))));
}

// Letters and numbers from straight strokes, on a grid 2 wide and 4 high.
const GLYPHS = {
  1: [[0.4, 3.2, 1.2, 4], [1.2, 4, 1.2, 0]],
  7: [[0, 4, 2, 4], [2, 4, 0.8, 0]],
  S: [[2, 4, 0, 4], [0, 4, 0, 2], [0, 2, 2, 2], [2, 2, 2, 0], [2, 0, 0, 0]],
  R: [[0, 0, 0, 4], [0, 4, 2, 4], [2, 4, 2, 2], [2, 2, 0, 2], [0.8, 2, 2, 0]],
};
// `surface` takes how far right and up it is, and a height.
function lettering(surface, text, size, x, y, height) {
  const scale = size / 4, thick = size * 0.085, step = size * 0.78;
  const start = x - (text.length - 1) * step / 2 - scale;
  return [...text].flatMap((letter, i) => (GLYPHS[letter] ?? []).flatMap(([a, b, c, d]) => {
    const p = [start + i * step + a * scale, y + (b - 2) * scale], q = [start + i * step + c * scale, y + (d - 2) * scale];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]), u = (q[0] - p[0]) / length * thick, v = (q[1] - p[1]) / length * thick;
    return sheet(surface, [
      [p[0] - u + v, p[1] - v - u], [q[0] + u + v, q[1] + v - u], [q[0] + u - v, q[1] + v + u], [p[0] - u - v, p[1] - v + u],
    ], height, Math.ceil(length / 0.06), 1);
  }));
}
const DOOR_NUMBER = '17', PLATE = 'SR17';

const LAMPS = [-0.43, -0.145, 0.145, 0.43];
const LAMP = { y: 0.785, z: 1.985 };
const lampFace = plane([0, LAMP.y, LAMP.z], [1, 0, 0], [0, 1, 0]);

function buildParts() {
  const { front, rear } = AXLE;
  const line = (surface, a, b, wide = 0.006, n = 8) => { // a shut line
    const u = b[0] - a[0], v = b[1] - a[1], length = Math.hypot(u, v), s = -v / length * wide, t = u / length * wide;
    return sheet(surface, [[a[0] + s, a[1] + t], [a[0] - s, a[1] - t], [b[0] - s, b[1] - t], [b[0] + s, b[1] + t]], 0.003, 1, n);
  };
  const bar = (surface, w, h, a, b, height, bevel = 0.006, low = 0) => slab(surface, rectangle(w, h, a, b), low, height, bevel);
  const spoiler = [[1.432, -1.86], [1.452, -1.865], [1.468, -1.8], [1.462, -1.68], [1.44, -1.585], [1.43, -1.59]]; // seen from the side
  const wingEnd = [[1.35, -1.87], [1.5, -1.88], [1.49, -1.68], [1.45, -1.56], [1.38, -1.58]];

  const paint = [
    shell(), cabin(),
    both([
      flare(front), flare(-rear),
      // Mirrors
      block([[0.74, 0.92, 0.62], [0.94, 0.935, 0.57], [0.94, 0.935, 0.52], [0.74, 0.92, 0.52],
        [0.76, 0.99, 0.6], [0.92, 1.035, 0.55], [0.92, 1.035, 0.52], [0.76, 1.0, 0.52]]),
      slab(plane([0.645, 0, 0], [0, 1, 0], [0, 0, 1]), wingEnd, 0, 0.022, 0.006),
    ].flat()),
    slab(plane([-0.65, 0, 0], [0, 1, 0], [0, 0, 1]), spoiler, 0, 1.3, 0.003),
    // Roof vent
    block([[-0.108, 1.43, 0.02], [0.108, 1.43, 0.02], [0.09, 1.43, -0.34], [-0.09, 1.43, -0.34],
      [-0.095, 1.505, -0.02], [0.095, 1.505, -0.02], [0.08, 1.45, -0.32], [-0.08, 1.45, -0.32]]),
    // Towing eye
    turned(plane([0.52, 0.33, 2.05], [1, 0, 0], [0, 1, 0]), [[0.022, 0], [0.036, 0], [0.036, 0.016], [0.022, 0.016], [0.022, 0]], 12),
  ];

  const stripe = (surface, a, b, from, to, n) => sheet(surface, [[from, a], [to, a], [to, b], [from, b]], 0.006, n, 2);
  const accent = [
    both(band(SILL + 0.005, 0.475, 0.004)),
    stripe(deck, 0.17, 0.4, 0.93, 1.92, 12), stripe(roof, 0.17, 0.4, -1.4, 0.13, 14),
  ];

  // White: the stripes' edges, the number panels and plates, and the reversing lamps
  const leftDoor = (right, up, h) => flank(up, 0.19 - right, h);
  const rightDoor = (right, up, h) => {
    const [x, y, z] = flank(up, 0.19 + right, h);
    return [-x, y, z];
  };
  const doorPanel = sheet(flank, [[0.515, -0.03], [0.515, 0.41], [0.845, 0.41], [0.845, -0.03]], 0.006, 7, 3);
  const panel = [
    both([...band(0.475, 0.497, 0.004), ...doorPanel]),
    stripe(deck, 0.115, 0.148, 0.93, 1.92, 12), stripe(roof, 0.115, 0.148, -1.4, 0.13, 14),
    bar(tail, 0.46, 0.105, 0, 0.285, 0.014), // plates
    slab(plane([0, 0.395, 2.075], [1, 0, 0], [0, 1, 0]), rectangle(0.42, 0.095), 0, 0.012, 0.004),
    both(bar(tail, 0.05, 0.2, 0.545, 0.345, 0.02)),
  ];

  const glass = [...WINDOWS.map(pane), both(SIDE_WINDOWS.flatMap(pane))];

  const lens = [[0.088, 0.1], [0.07, 0.112], [0.035, 0.12], [0, 0.122]];
  const cross = (x, turn) => {
    const c = Math.cos(turn) * 0.09, s = Math.sin(turn) * 0.09, w = 0.09;
    return sheet((a, b, h) => lampFace(a + x, b, 0.106 + 0.018 * (1 - (a * a + b * b) / 0.0081) + h),
      [[-c - s * w, -s + c * w], [-c + s * w, -s - c * w], [c + s * w, s - c * w], [c - s * w, s + c * w]], 0.003, 1, 6);
  };
  const bumper = (inner, corner, outer) => [[inner, 0.8], [corner, 0.795], [outer - Math.sign(outer) * 0.02, 0.66], [outer, 0.4],
    [outer, -0.4], [outer - Math.sign(outer) * 0.02, -0.66], [corner, -0.795], [inner, -0.8]];
  const trim = [
    ...WINDOWS.map(seal), both(SIDE_WINDOWS.flatMap(seal)),
    slab(ground, bumper(1.78, 1.97, 2.075), 0.315, 0.475, 0.022),
    slab(ground, bumper(-1.75, -1.93, -2.02), 0.335, 0.515, 0.022),
    slab(ground, [[1.7, 0.7], [2.05, 0.7], [2.1, 0.5], [2.1, -0.5], [2.05, -0.7], [1.7, -0.7]], 0.262, 0.286, 0.006), // splitter
    bar(nose, 1.46, 0.205, 0, 0.262, 0.006, 0.004), // behind the grille and headlights
    ...[0.19, 0.223, 0.256, 0.289, 0.322].map(up => bar(nose, 0.76, 0.012, 0, up, 0.022, 0.003)),
    bar(tail, 1.0, 0.012, 0, 0.215, 0.012, 0.003), bar(tail, 0.16, 0.028, 0, 0.4, 0.022), // tailgate shut line and handle
    // Underneath, and the floor out to the sills
    box(1.1, 0.5, 3.5, 0, 0.52, 0), box(1.58, 0.05, 1.64, 0, 0.3, 0), box(1.4, 0.05, 0.24, 0, 0.36, 1.8), box(1.4, 0.05, 0.22, 0, 0.36, -1.79),
    box(1.16, 0.03, 0.05, 0, 0.7, 2.0), // lamp bar
    ...LAMPS.flatMap(x => [
      turned(lampFace, [[0, -0.045], [0.04, -0.04], [0.082, -0.005], [0.103, 0.05], [0.106, 0.1], [0.1, 0.112], [0.088, 0.104]], 20, x),
      cross(x, Math.PI / 4), cross(x, -Math.PI / 4), box(0.03, 0.07, 0.03, x, 0.7, 1.99),
    ]),
    sheet((x, y, h) => [x, y, 0.004 + h], rectangle(0.16, 0.048, 0, 1.468), 0.004), // the mouth of the vent
    turned(plane([-0.5, 0.3, -1.9], [-1, 0, 0], [0, 1, 0]), [[0.038, 0], [0.038, 0.16], [0.03, 0.16], [0.028, 0.06], [0, 0.06]], 14), // exhaust
    // Wipers and an aerial
    bar(windscreen, 0.5, 0.014, 0.3, 0.075, 0.022, 0.004, 0.01), bar(windscreen, 0.5, 0.014, -0.28, 0.075, 0.022, 0.004, 0.01),
    bar(hatch, 0.4, 0.014, 0.06, 0.1, 0.022, 0.004, 0.01),
    block([[-0.4, 1.4, 0.02], [-0.39, 1.4, 0.02], [-0.39, 1.4, 0.01], [-0.4, 1.4, 0.01], [-0.4, 1.68, -0.13], [-0.396, 1.68, -0.13], [-0.396, 1.68, -0.134], [-0.4, 1.68, -0.134]]),
    line(deck, [0.95, -0.7], [0.95, 0.7]), line(roof, [0.12, -0.5], [0.12, 0.5], 0.004),
    lettering(tail, PLATE, 0.062, 0, 0.285, 0.0155),
    lettering((right, up, h) => [right, up, 2.088 + h], PLATE, 0.056, 0, 0.395, 0.001),
    ...[leftDoor, rightDoor].map(door => lettering(door, DOOR_NUMBER, 0.225, 0, 0.68, 0.009)),
    both([
      liner(front), liner(-rear),
      line(flank, [0.33, 0.73], [0.862, 0.73]), line(flank, [0.33, -0.36], [0.862, -0.36]), line(flank, [0.33, -0.36], [0.33, 0.73]), // the door
      line(cabinSide, [0.92, -0.343], [1.36, -0.343], 0.006, 1),
      line(deck, [0.95, 0.7], [1.93, 0.64]), // the bonnet
      slab(flank, rectangle(0.028, 0.15, 0.8, -0.24), 0, 0.022, 0.006), // door handle
      ...[0, 1, 2, 3].map(i => sheet(cabinSide, rectangle(0.022, 0.2, 1.02 + i * 0.05, -1.5 + i * 0.025), 0.004)), // vents behind the windows
      ...[0, 1, 2].map(i => sheet(deck, [[1.2 + i * 0.07, 0.5], [1.225 + i * 0.07, 0.5], [1.225 + i * 0.07, 0.62], [1.2 + i * 0.07, 0.62]], 0.004, 1, 2)), // and in the bonnet
      slab(across, [[0.245, -0.82], [0.33, -0.82], [0.33, 0.82], [0.245, 0.82]], 0.76, 0.835, 0.012), // sills
      block([[0.42, 1.39, -1.6], [0.45, 1.39, -1.6], [0.45, 1.24, -1.6], [0.42, 1.24, -1.6],
        [0.42, 1.44, -1.7], [0.45, 1.44, -1.7], [0.45, 1.44, -1.82], [0.42, 1.44, -1.82]]), // wing uprights
      sheet(plane([0.845, 0.982, 0.52], [-1, 0, 0], [0, 1, 0]), rectangle(0.13, 0.06), 0.002), // mirror glass
      ...[front, -rear].map(at => slab(plane([0, 0, at - 0.47], [1, 0, 0], [0, 1, 0]), [[0.66, 0.1], [0.89, 0.1], [0.89, 0.36], [0.66, 0.36]], 0, 0.012, 0.004)), // mudflaps
      raised(nose, rounded(rectangle(0.31, 0.175, 0.555, 0.262), 0.02), [[0, 0.004], [0.002, 0.026], [0.012, 0.03], [0.018, 0.014]], { open: true }),
      raised(tail, rounded(rectangle(0.31, 0.25, 0.575, 0.345), 0.02), [[0, 0], [0.002, 0.024], [0.01, 0.028]]),
    ].flat()),
  ];

  const lights = [
    ...LAMPS.map(x => turned(lampFace, lens, 20, x)),
    both([
      raised(nose, rounded(rectangle(0.2, 0.14, 0.61, 0.262), 0.012), [[0, 0.01], [0.004, 0.02], [0.03, 0.024]]),
      raised(nose, rounded(rectangle(0.068, 0.14, 0.467, 0.262), 0.012), [[0, 0.01], [0.004, 0.02], [0.02, 0.023]]),
    ].flat()),
  ];
  const tailLens = (w, a) => raised(tail, rounded(rectangle(w, 0.215, a, 0.345), 0.01), [[0, 0.024], [0.003, 0.034], [0.014, 0.038]]);
  const tails = [both([tailLens(0.135, 0.648), tailLens(0.075, 0.475)].flat())];

  return Object.fromEntries(Object.entries({ paint, accent, panel, glass, trim, lights, tail: tails })
    .map(([name, shapes]) => [name, geometryOf(shapes)]));
}

// A wheel round the X axis, its face towards +X.
function buildWheel() {
  const R = WHEEL_RADIUS, face = plane([0, 0, 0], [0, 1, 0], [0, 0, 1]);
  const around = (n, make) => Array.from({ length: n }, (_, i) => {
    const turn = i * 2 * Math.PI / n, c = Math.cos(turn), s = Math.sin(turn);
    return make((a, b, h) => face(a * c - b * s, a * s + b * c, h)); // a runs out from the hub
  });
  const tread = side => around(28, at => block([
    at(R - 0.03, -0.02, side * 0.045), at(R - 0.03, 0.02, side * 0.045), at(R - 0.045, 0.02, side * 0.106), at(R - 0.045, -0.02, side * 0.106),
    at(R + 0.004, -0.016, side * 0.045), at(R + 0.004, 0.016, side * 0.045), at(R - 0.014, 0.016, side * 0.103), at(R - 0.014, -0.016, side * 0.103),
  ]));
  const spokes = around(8, at => block([
    at(0.04, -0.03, 0.03), at(0.04, 0.03, 0.03), at(0.21, 0.024, 0.045), at(0.21, -0.024, 0.045),
    at(0.04, -0.016, 0.078), at(0.04, 0.016, 0.078), at(0.21, 0.011, 0.09), at(0.21, -0.011, 0.09),
  ]));
  return {
    tyre: geometryOf([
      turned(face, [[0.2, -0.1], [0.27, -0.106], [0.3, -0.1], [R - 0.012, -0.085], [R - 0.004, -0.06], [R - 0.004, 0.06],
        [R - 0.012, 0.085], [0.3, 0.1], [0.27, 0.106], [0.224, 0.099], [0.215, 0.08]], 28),
      turned(face, [[0, -0.09], [0.21, -0.09]], 14), turned(face, [[0.215, 0.028], [0, 0.028]], 14), // closed behind, and behind the spokes
      ...tread(1), ...tread(-1),
    ]),
    rim: geometryOf([
      turned(face, [[0.219, 0.085], [0.227, 0.104], [0.217, 0.108], [0.204, 0.098], [0.198, 0.03]], 28),
      turned(face, [[0.06, 0.03], [0.058, 0.085], [0.048, 0.094], [0, 0.096]], 16), ...spokes,
      ...around(4, at => turned((a, b, h) => at(a + 0.037, b, h), [[0.008, 0.09], [0.008, 0.103], [0, 0.103]], 6)), // wheel nuts
    ]),
  };
}

let shared; // every car uses the same geometry

// Takes the result of createMaterials().
export function buildCar(materials, { ghost = false } = {}) {
  shared ??= { body: buildParts(), wheel: buildWheel() };

  const { haze, shade, depth } = materials.ghost;
  const part = (name, geometry) => {
    const look = ghost ? (['glass', 'trim', 'tyre'].includes(name) ? shade : haze) : materials[LOOK[name]];
    const mesh = new Mesh(geometry, look);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = !ghost;
    if (ghost) {
      const first = new Mesh(geometry, depth);
      first.renderOrder = 1;
      mesh.renderOrder = 2;
      mesh.add(first);
    }
    return mesh;
  };

  const group = new Group();
  group.name = ghost ? 'ghost' : 'car';
  group.rotation.order = 'YXZ';
  for (const [name, geometry] of Object.entries(shared.body)) group.add(part(name, geometry));

  // Order as in the car state: front left, front right, rear left, rear right.
  const mounts = [[1, AXLE.front], [-1, AXLE.front], [1, -AXLE.rear], [-1, -AXLE.rear]].map(([side, along]) => {
    const steering = new Group(), rolling = new Group(), face = new Group();
    steering.name = 'wheel';
    steering.position.set(side * TRACK_HALF, WHEEL_RADIUS, along);
    if (side < 0) face.rotation.y = Math.PI; // outer face outwards
    face.add(part('tyre', shared.wheel.tyre), part('rim', shared.wheel.rim));
    rolling.add(face);
    steering.add(rolling);
    group.add(steering);
    return { steering, rolling, side: side * TRACK_HALF, along };
  });

  // Poses the car from a car state.
  function sync(state) {
    group.position.set(state.x, state.y, state.z);
    group.rotation.set(-state.pitch, state.heading, state.roll);
    const pitch = Math.sin(state.pitch), roll = Math.sin(state.roll);
    mounts.forEach(({ steering, rolling, side, along }, i) => {
      const wheel = state.wheels[i];
      steering.position.y = wheel.y - (state.y + along * pitch + side * roll);
      steering.rotation.y = wheel.steer;
      rolling.rotation.x = wheel.spin;
    });
  }

  return { group, sync };
}
