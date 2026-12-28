// Tyre tracks: a ribbon behind each wheel, pressed into the snow.
//
// All four share one ring of segments. A segment is a strip of road from one cross
// section to the next and holds both, so it needs nothing from its neighbours: ribbons
// can break anywhere, and nothing shows where the ring comes round. The last segment
// of each ribbon grows until it is long enough, then the next begins.

import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh } from 'three/webgpu';

export const SEGMENTS = 4000;
const STEP = 0.4; // metres
const SHORTEST = 0.02;
const JUMP = 6; // metres in one frame: the car was moved, not driven
const TURN_BACK = -0.2; // cosine of the turn past which a ribbon can't bend

// Across a section, from -1 to 1. Between the inner pair the tyre has pressed the snow
// flat, and outside them it is pushed up.
const ACROSS = [-1, -0.72, -0.5, 0.5, 0.72, 1];
const ROW = ACROSS.length, PER = ROW * 2; // vertices to a section and to a segment
const TYRE = { rolling: 0.21, sideways: 0.42 }; // metres that it presses flat

const DEPTH = { snow: 1, powder: 1.25, ice: 0.3, timber: 0 };
const RAMP = 0.34; // most that the depth changes from one section to the next

// The ring without its mesh. `groundAt(x, z, out)` is from createDrawnGround(), and
// `surfaceAt(x, z)` is terrain.surface. Every vertex gets
//
//   position, normal
//   uv     metres across and metres along
//   mark   across from -1 to 1, depth, how far sideways it slid 0 to 1, 1 on ice
//   born   which section it is, counting from the first ever laid
export function createRibbons({ segments = SEGMENTS, groundAt, surfaceAt, touched = () => {} }) {
  const sizes = { position: 3, normal: 3, uv: 2, mark: 4, born: 1 };
  const data = Object.fromEntries(Object.entries(sizes).map(([name, size]) => [name, new Float32Array(segments * PER * size)]));
  const spot = {};
  let laid = 0; // segments ever started
  const wheels = Array.from({ length: 4 }, () => ({ x: 0, z: 0, seen: false, ribbon: null }));

  function write(slot, end, section) {
    const { x, z, dx, dz, half, depth, slide, ice, along, born } = section;
    for (let k = 0; k < ROW; k++) {
      const v = slot * PER + end * ROW + k, out = ACROSS[k] * half;
      // Left of the way the ribbon runs, as everywhere in the game.
      const px = x + dz * out, pz = z - dx * out;
      groundAt(px, pz, spot);
      data.position.set([px, spot.y, pz], v * 3);
      data.normal.set([spot.nx, spot.ny, spot.nz], v * 3);
      data.uv.set([out, along], v * 2);
      data.mark.set([ACROSS[k], depth, slide, ice], v * 4);
      data.born[v] = born;
    }
  }

  // Puts the ribbon's newest segment between its last section and a new one, starting
  // a segment if it has none.
  function lay(ribbon, section) {
    if (ribbon.slot < 0) {
      section.born = laid;
      ribbon.slot = laid++ % segments;
      if (ribbon.first) Object.assign(ribbon.last, { dx: section.dx, dz: section.dz, half: section.half, born: section.born });
      ribbon.first = false;
      write(ribbon.slot, 0, ribbon.last);
    } else section.born = ribbon.end.born;
    write(ribbon.slot, 1, section);
    ribbon.end = section;
    touched(ribbon.slot);
  }

  // Ends a ribbon where it is, run out to nothing.
  function finish(wheel) {
    const { ribbon } = wheel;
    wheel.ribbon = null;
    if (!ribbon) return;
    if (ribbon.slot < 0) {
      // Its last whole segment was finished a moment ago, and is what has to run out.
      if (ribbon.before === undefined) return;
      ribbon.slot = ribbon.before;
      ribbon.end = ribbon.last;
    }
    // By now another may have the place.
    if (laid - 1 - ribbon.end.born >= segments) return;
    write(ribbon.slot, 1, { ...ribbon.end, depth: 0 });
    touched(ribbon.slot);
  }

  function pushOne(wheel, { x, y, z, slip, contact, steer }, heading) {
    const far = wheel.seen && Math.hypot(x - wheel.x, z - wheel.z) > JUMP;
    const surface = contact && !far ? surfaceAt(x, z) : null;
    wheel.x = x;
    wheel.z = z;
    wheel.seen = true;
    const target = DEPTH[surface] ?? 0;
    if (!target) return finish(wheel);

    const start = () => {
      wheel.ribbon = {
        slot: -1, first: true, end: null,
        last: { x, z, dx: 0, dz: 1, half: 0.2, depth: 0, slide: 0, ice: surface === 'ice' ? 1 : 0, along: 0, born: 0 },
      };
    };
    if (!wheel.ribbon) return start();

    const fx = Math.sin(heading + steer), fz = Math.cos(heading + steer);
    for (;;) {
      const { ribbon } = wheel, { last } = ribbon;
      const gx = x - last.x, gz = z - last.z, away = Math.hypot(gx, gz);
      if (away < SHORTEST) return;
      const dx = gx / away, dz = gz / away;
      if (!ribbon.first && dx * last.dx + dz * last.dz < TURN_BACK) {
        finish(wheel);
        return start();
      }
      const reach = Math.min(away, STEP);
      const sideways = Math.abs(dx * fz - dz * fx); // the sine of the tyre's angle to its path
      const slide = Math.min(1, Math.max(sideways * 1.3, slip / 14));
      const depth = last.depth + Math.max(-RAMP, Math.min(RAMP, target - last.depth)) * reach / STEP;
      const flat = TYRE.rolling + (TYRE.sideways - TYRE.rolling) * Math.max(sideways, slide * 0.6);
      const section = {
        x: last.x + dx * reach, z: last.z + dz * reach, dx, dz,
        half: flat, // the flat part is half of the whole width
        depth, slide, ice: surface === 'ice' ? 1 : 0, along: last.along + reach,
      };
      lay(ribbon, section);
      if (reach < STEP) return;
      ribbon.before = ribbon.slot;
      ribbon.last = section;
      ribbon.slot = -1;
    }
  }

  return {
    data, sizes,
    get laid() { return laid; },
    // The four wheels of a car state, once a frame. A wheel in the air ends its ribbon,
    // and so does a jump of more than 6m.
    push(state) { state.wheels.forEach((wheel, i) => pushOne(wheels[i], wheel, state.heading)); },
    // Ends the ribbons where they are. For when the car is about to be put elsewhere.
    lift() {
      for (const wheel of wheels) {
        finish(wheel);
        wheel.seen = false;
      }
    },
    clear() {
      for (const wheel of wheels) Object.assign(wheel, { ribbon: null, seen: false });
      for (const array of Object.values(data)) array.fill(0);
      laid = 0;
    },
  };
}

// The mesh. `groundAt` is from createDrawnGround(). Returns
//
//   mesh           add it to the scene
//   push(state)    once a frame, with the car as drawn
//   lift()         ends the ribbons, before the car is put somewhere else
//   clear()        takes all tracks away
//   dispose()
export function createTracks(terrain, { groundAt, materials }) {
  const geometry = new BufferGeometry();
  const ribbons = createRibbons({
    groundAt, surfaceAt: terrain.surface,
    touched(slot) {
      for (const [name, size] of Object.entries(ribbons.sizes)) {
        const attribute = geometry.getAttribute(name);
        attribute.addUpdateRange(slot * PER * size, PER * size);
        attribute.needsUpdate = true;
      }
    },
  });
  for (const [name, size] of Object.entries(ribbons.sizes)) {
    geometry.setAttribute(name, new BufferAttribute(ribbons.data[name], size).setUsage(DynamicDrawUsage));
  }
  const index = new Uint32Array(SEGMENTS * (ROW - 1) * 6);
  for (let s = 0, n = 0; s < SEGMENTS; s++) for (let k = 0; k + 1 < ROW; k++) {
    const a = s * PER + k, b = a + ROW;
    for (const v of [a, b, a + 1, a + 1, b, b + 1]) index[n++] = v;
  }
  geometry.setIndex(new BufferAttribute(index, 1));

  const mesh = new Mesh(geometry, materials.track);
  mesh.name = 'tracks';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // it moves about, and is cheap
  mesh.renderOrder = 2; // after the snow on the lake

  const { newest } = materials.track;
  const drawn = () => {
    newest.value = ribbons.laid;
    mesh.visible = ribbons.laid > 0;
    geometry.setDrawRange(0, Math.min(ribbons.laid, SEGMENTS) * (ROW - 1) * 6);
  };
  drawn();
  return {
    mesh,
    push(state) { ribbons.push(state); drawn(); },
    lift() { ribbons.lift(); },
    clear() {
      ribbons.clear();
      for (const name of Object.keys(ribbons.sizes)) {
        const attribute = geometry.getAttribute(name);
        attribute.clearUpdateRanges();
        attribute.needsUpdate = true;
      }
      drawn();
    },
    dispose() { geometry.dispose(); },
  };
}
