// Which pace notes to show, and the arrow for each.

const AHEAD = 3; // seconds of warning at the speed now
const SLOWEST = 12; // m/s that the warning is worked out for at the least
const CLOSE = 80; // metres after one bend starts that the next still belongs with it
const LINGER = 10; // metres into a bend that its note stays, unless the next is close

// For bends that take longer than that to slow down for. The braking is gentler than
// the car can do, for a driver who is less than perfect.
const CORNER_SPEEDS = [10, 11.5, 13.5, 16.5, 20, Infinity]; // m/s, for grades 1 to 6
const REACTION = 1; // seconds
const BRAKING = 5.5, BRAKING_ON_ICE = 2.5; // m/s²

// Reads out the notes of a stage, in the order they come:
//
//   const reader = createPaceReader(stage.notes, stage.features.lake);
//   reader.read(s, speed)   [], [note] or [note, the one after it]
//
// s is the distance down the road, and the second argument the stretch of it that is
// ice. A note that has been shown stays until the car reaches its bend, however much it
// brakes for it. The list is the same object until something in it changes.
export function createPaceReader(notes, [iceFrom, iceTo] = [0, 0]) {
  let next = 0; // the first note not driven past
  let shown = -1; // the last one shown
  let last = -Infinity;
  let list = [];

  // Whether a car at s is too fast to be down to a bend's speed when it gets there.
  function tooFast(note, s, speed) {
    const from = s + speed * REACTION, to = note.s;
    const room = Math.max(0, to - from);
    const ice = Math.max(0, Math.min(to, iceTo) - Math.max(from, iceFrom));
    return speed ** 2 > CORNER_SPEEDS[note.grade - 1] ** 2 + 2 * (BRAKING * (room - ice) + BRAKING_ON_ICE * ice);
  }

  // Whether the car must hear of a note by now to slow down in time. With another bend
  // before it, that is only so if slowing for that one won't be enough either.
  function needed(i, s, speed) {
    if (!tooFast(notes[i], s, speed)) return false;
    const before = notes[i - 1];
    return !(before?.s > s) || tooFast(notes[i], before.s, Math.min(speed, CORNER_SPEEDS[before.grade - 1]));
  }

  function read(s, speed) {
    if (s < last) {
      next = 0;
      shown = -1;
    }
    last = s;
    const sight = s + Math.max(speed, SLOWEST) * AHEAD;
    const near = i => i < notes.length && notes[i].s <= sight;
    while (next < notes.length && notes[next].s <= s && (near(next + 1) || notes[next].s + LINGER < s)) next++;

    // The last note that is due, of the two there is room for. If that is the second, the
    // first is due with it, so that a bend is never passed over.
    let due = shown;
    for (let i = next; i < Math.min(next + 2, notes.length); i++) if (near(i) || needed(i, s, speed)) due = Math.max(due, i);
    const now = [];
    if (due >= next) {
      now.push(notes[next]);
      const after = notes[next + 1];
      if (after && (due > next || after.s - notes[next].s <= CLOSE)) now.push(after);
      shown = Math.max(shown, next + now.length - 1);
    }
    if (now.length !== list.length || now.some((note, i) => note !== list[i])) list = now;
    return list;
  }

  return { read };
}

const TURNS = [165, 115, 88, 62, 42, 24]; // degrees the arrow bends, for grades 1 to 6
const RADII = [10, 13, 16, 22, 30, 44];
const LENGTH = 62; // of the line, before it is fitted to the box
const BOX = 64, MARGIN = 9, HEAD = 13;
const DEG = Math.PI / 180;

// A right-hand arrow for a grade, in a 64 by 64 box with y down: {turn, line, head},
// as degrees and two lists of points. Tighter bends turn further.
export function arrowPoints(grade) {
  const turn = TURNS[grade - 1], radius = RADII[grade - 1], arc = turn * DEG * radius;
  const line = [];
  let x = 0, y = 0, angle = 0; // angle from straight up, to the right
  const step = 1;
  const lead = Math.max(12, (LENGTH - arc) * 0.6), total = Math.max(LENGTH, lead + arc + 8);
  line.push([0, 0]);
  for (let d = 0; d < total; d += step) {
    if (d >= lead && angle < turn * DEG) angle = Math.min(turn * DEG, angle + step / radius);
    x += Math.sin(angle) * step;
    y -= Math.cos(angle) * step;
    line.push([x, y]);
  }
  const barb = side => {
    const a = angle + side * 140 * DEG;
    return [x + Math.sin(a) * HEAD, y - Math.cos(a) * HEAD];
  };
  const head = [barb(-1), [x, y], barb(1)];

  // Centre it in the box, shrunk to fit if need be.
  const all = [...line, ...head], xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(1, (BOX - 2 * MARGIN) / Math.max(x1 - x0, y1 - y0));
  const fit = ([px, py]) => [BOX / 2 + (px - (x0 + x1) / 2) * scale, BOX / 2 + (py - (y0 + y1) / 2) * scale];
  return { turn, line: line.map(fit), head: head.map(fit) };
}
