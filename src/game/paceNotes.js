// Which pace notes to show, and the arrow for each.

const AHEAD = 3; // seconds of warning at the speed now
const SLOWEST = 12; // m/s that the warning is worked out for at the least
const CLOSE = 80; // metres after one bend starts that the next still belongs with it
const LINGER = 10; // metres into a bend that its note stays, unless the next is due

// Reads out the notes of a stage, in the order they come:
//
//   const reader = createPaceReader(stage.notes);
//   reader.read(s, speed)   [], [note] or [note, the one after it]
//
// s is the distance down the road. A note that has been shown stays until the car
// reaches its bend, however much it brakes for it. The list is the same object until
// something in it changes.
export function createPaceReader(notes) {
  let next = 0; // the first note not driven past
  let shown = -1; // the last one shown
  let last = -Infinity;
  let list = [];

  function read(s, speed) {
    if (s < last) {
      next = 0;
      shown = -1;
    }
    last = s;
    const sight = s + Math.max(speed, SLOWEST) * AHEAD;
    const due = i => i < notes.length && (i <= shown || notes[i].s <= sight);
    while (next < notes.length && notes[next].s <= s && (due(next + 1) || notes[next].s + LINGER < s)) next++;

    const now = [];
    if (due(next)) {
      now.push(notes[next]);
      const after = notes[next + 1];
      if (after && (due(next + 1) || after.s - notes[next].s <= CLOSE)) now.push(after);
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
