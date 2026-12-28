// Where cars run on the road, for its ruts: wide into a bend, in to the apex, wide
// out again.

const APEX = 14, APPROACH = 60; // metres either side to average the bend over
export const LINE_MAX = 1.5; // metres from the centre line

// Takes evenly spaced points with a heading. Returns the line's offset from the
// centre line at each, positive to the left.
export function drivingLine(path) {
  const step = path[1].s - path[0].s;
  // Mean curvature over a stretch is the change in heading across it.
  const bend = (i, reach) => {
    const n = Math.round(reach / step);
    const a = Math.max(0, i - n), b = Math.min(path.length - 1, i + n);
    return (path[b].heading - path[a].heading) / ((b - a) * step);
  };
  return path.map((_, i) => {
    const inward = bend(i, APEX) - 0.7 * bend(i, APPROACH);
    return LINE_MAX * Math.tanh(inward * 60);
  });
}
