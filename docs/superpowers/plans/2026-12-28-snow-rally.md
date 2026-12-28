# Snow Rally: design and implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A snowy rally stage in the browser that shows off a full set of real-time rendering effects and is good enough to replay with friends.

**Architecture:** Game logic (stage, physics, timing, ghosts) is plain JavaScript with no Three.js imports, so it runs in unit tests. Rendering reads that state each frame. Every visual effect registers with one effects registry, which drives the toggle keys and the quality presets.

**Tech stack:** JavaScript ES modules, Three.js 0.188.0 (`three/webgpu`, `three/tsl`), Vite, Vitest.

**Spec:** Part 1 of this file.

---

# Part 1: Design

## Intent

Caleb wants a graphics showcase that he'd also replay with friends. Two tests follow from that:

1. Each of the listed effects is visible in normal play and can be switched off to see what it contributed.
2. Someone who finishes a stage wants to run it again to beat a time.

**Decided by Caleb:** snowy rally; WebGPU; procedural instancing; PBR textures on structures; the effects list; showcase plus replay with friends.

**Proposed in conversation, not objected to:** solo stage against the clock with a ghost, pace notes, forgiving slidey handling, keyboard and gamepad, low golden sun, frozen lake, everything generated in code, seeded stages, ghost files to swap with friends, no live multiplayer.

## Goals

- 60fps at the Medium preset on a base M3 in a 1440x900 window, with resolution scaling allowed down to 0.6.
- A stage takes about 2 to 3 minutes. Restarting takes under a second, because the world is not rebuilt.
- The same stage code gives the same stage on every machine.

## Not doing

Live multiplayer, AI cars, car damage, an online leaderboard, mobile or touch controls, a WebGL fallback, photographed textures or skies.

## What would make it a failure

- An effect that is technically on but nobody can see.
- Beautiful but miserable to drive.
- Blur, bloom or fog thick enough to hide the next corner.

## Approaches considered

| Approach | Trade-off |
|---|---|
| Three.js on WebGL2 | Widest browser support, less dense particles. Recommended originally. |
| **Three.js on WebGPU (picked by Caleb)** | Compute shaders for snow, modern node materials. Needs a recent browser. |
| Godot | Physics and editor built in, but a heavy web export and fewer of these effects on the web. |

Three.js 0.188.0 ships nodes for AO, light shafts, motion blur, bloom, LUT grading, temporal anti-aliasing, planar reflection and subsurface scattering. The plan uses those and writes custom shaders only where nothing exists.

## The game

- **Stage:** point to point, 3.2km, 7m wide road. Forest start, a frozen lake crossing at 45 to 58% of the distance (a flat sheet of ice reaching about 90m either side of the road), a covered bridge at about 75%, a cabin hamlet before the finish.
- **Stages offered:** three named presets (Pinewood, Long Lake, Night Crow) plus a text field for any stage code of 1 to 24 characters.
- **Start:** 3-second countdown; throttle is ignored until it ends.
- **Timing:** four equal sectors. Crossing each one shows the split against your best.
- **Recovery:** R puts the car back on the road centre at its last progress, stopped, for a 3 second penalty. It triggers by itself after 3 seconds spent more than 25m from the road or upside down.
- **Ghost:** your best run drives alongside as a translucent car with no collision. Export it as a `.rally.json` file; import a friend's to race it. One rival drives at a time, picked in the menu: your best, the imported ghost, or none. Splits compare against that rival. An import is stored separately and never replaces your best.
- **Name:** a driver name field in the menu (1 to 24 characters, default "Driver"), saved and written into exported ghosts.
- **Penalties:** the official time is driving time plus penalties. Bests rank on it, and splits include penalties so far.
- **Pace notes:** an arrow and a number from 1 (hairpin) to 6 (flat out), shown about 3 seconds ahead.
- **Cameras:** chase (default) and bonnet, on C.
- **Sound:** engine, tyre slide and wind, synthesised with WebAudio. Off with M.

### Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Throttle / brake (reverses when stopped) | W S or arrows | RT / LT |
| Steer | A D or arrows | Left stick |
| Handbrake | Space | A |
| Recover / restart stage | R / Backspace | Y / Back |
| Camera / pause / mute | C / Esc / M | X / Start / none |
| Effect toggles | 1 to 9, 0, minus, equals | none |
| Hide interface | H | none |

## The look

Low golden sun at 9 degrees elevation, cold blue shadows, warm light on snow. Light haze, never thick enough to hide the next pace note's corner.

| # | Effect | Where you see it | How |
|---|---|---|---|
| 1 | Procedural noise | Terrain, drifts, clouds, every texture | Integer-hash value and gradient noise, fbm, ridged |
| 2 | Normal maps | Snow ripples, planks, stone, bark | Derived from generated height maps |
| 3 | Roughness maps | Icy ruts against dry powder, frosted timber | Generated with each material |
| 4 | Ambient occlusion | Under the car, eaves, tree bases | Texture AO plus half-resolution GTAO |
| 5 | HDRI sky | Lighting and reflections everywhere | Sky and clouds baked to a half-float equirectangular map, then PMREM (pre-blurred copies used for rough reflections) |
| 6 | Soft shadows | Tree shadows sharpening towards the trunk | Custom PCSS filter: the blur widens with distance from the caster |
| 7 | Planar reflection | Frozen lake | `reflector()` at half resolution, blurred and distorted by ice normals |
| 8 | Subsurface scattering | Backlit snowbanks and snow caps glow | `MeshSSSNodeMaterial` on banks and caps, with the scattering alone sampling shadow from a point 1.2m towards the sun, so a bank's own shadow doesn't cancel its glow while its direct light stays properly shadowed; cheap wrap term on open ground |
| 9 | Particles | Falling snow, wheel spray, exhaust | Compute shaders: 60,000 flakes and 12,000 spray on High |
| 0 | Volumetric lighting | Shafts between the pines | `godrays()` at half resolution |
| - | Motion blur | Road edges at speed, not the car | Velocity buffer, `motionBlur()`, 8 to 16 samples |
| = | Colour grade | Warm highlights, blue shadows | Generated 32-cube LUT, AgX tone mapping, light vignette |

Turning off effects 1, 2 and 3 swaps in flat values at the material level. For 1 that means smooth-coloured materials; the terrain shape stays, since the car is driving on it.

### Scenery

Pines (3 variants), dead trees, rocks (3 variants), grass tufts, marker poles and fence posts are placed by seeded noise and drawn as instances, grouped in 100m chunks. Each chunk is culled as a unit and has two detail levels: full within 120m, simplified beyond. Structures are cabins, a covered bridge, stone walls and start and finish gantries. Timber, stone, painted metal and roofing each get colour, normal, roughness and AO maps, with snow added on upward-facing surfaces.

### Technical decisions

- **One shadow map that follows the car**, 2048px over 140m. Light shafts read the light's own shadow matrix, so cascaded shadows would break them. Distant trees get a baked blob of darkness on the ground instead.
- **The car uses positions, not inputs, for ghosts**, so a small physics difference between machines can't send a ghost into a tree.
- **Frame order:** opaque pre-pass (depth, normal, velocity) > AO > scene colour, with AO applied to ambient light through `builtinAOContext` > light shafts > TRAA > motion blur > bloom > grade.
- **Physics** runs at a fixed 120Hz, rendering interpolates.

### Quality presets

| | Low | Medium | High |
|---|---|---|---|
| Max pixel ratio | 1 | 1.25 | 2 |
| Flakes / spray | 15k / 3k | 35k / 8k | 60k / 12k |
| AO samples | off | 8 | 16 |
| Shadow taps | 8 | 16 | 32 |
| Reflection scale | 0.25 | 0.5 | 0.75 |
| Light shafts | off | 32 steps | 60 steps |
| Motion blur samples | 8 | 8 | 16 |

Medium is the default. Resolution scale moves in steps of 0.1 between 0.6 and 1.0, at most once every 2 seconds.

## Left to the builder

Exact noise parameters, prop shapes, texture detail, camera smoothing, sound design and interface layout, within the rules above.

---

# Part 2: Implementation plan

## Global Constraints

- `three` pinned to exactly `0.188.0`. Runtime dependencies: `three` only.
- Files in `src/game/` never import `three` or touch the DOM.
- Units are metres, seconds, radians. Y is up. Heading 0 points along +Z.
- Random numbers only through `makeRng(seed)`; no `Math.random()` in stage, scatter or texture code.
- Integer hashes use `Math.imul`, so results match across browsers.
- WebGPU only. If `navigator.gpu` or the adapter is missing, show a plain message naming browsers that work. No blank page.
- Every loading or error state has a way out (retry or back).
- Interface: load the `anti-vibecode` skill first. Flat buttons, inline SVG icons, no icon webfont, no em dashes, no teaser lines.
- `window.__rally` exposes `{ state, effects, renderer, teleport(progress) }` for testing.
- TSL and WebGPU APIs move quickly. Read the source in `node_modules/three` before using a node; don't write from memory.

## Review Focus

1. **Tab loses focus mid-run:** the game pauses and held keys clear; no time jump on return. (Task 5)
2. **Ghost file that is broken, huge or for another stage:** clear message, nothing crashes; another stage's ghost offers to load that stage. (Task 5)
3. **Odd stage codes** (emoji, spaces, 24 characters, case differences): trimmed, lowercased, always produce a drivable stage. (Task 2)
4. **localStorage blocked or full:** the run still finishes and shows its time. (Task 5)
5. **Window resized or moved between displays:** every render target follows, with no stretched or black frame. (Task 11)

## Files

```
index.html
src/main.js                 startup, frame loop, wiring
src/game/rng.js             seeded random numbers
src/game/noise.js           CPU noise
src/game/stage.js           road path, features, pace notes
src/game/terrain.js         height, surface type, road queries
src/game/car.js             vehicle physics
src/game/colliders.js       circle and box collision grid
src/game/race.js            countdown, clock, sectors, recovery
src/game/ghost.js           record, sample, serialise, validate
src/game/storage.js         best times, settings
src/render/renderer.js      WebGPU setup
src/render/tslNoise.js      GPU noise
src/render/textures.js      PBR map generation
src/render/materials.js     all materials
src/render/sky.js           HDR sky bake, sun
src/render/softShadow.js    PCSS filter
src/render/ground.js        terrain, road, banks meshes
src/render/scatter.js       instanced scenery
src/render/structures.js    cabins, bridge, walls, gantries
src/render/lake.js          ice and reflection
src/render/carModel.js      car and ghost meshes
src/render/particles.js     flakes, spray, exhaust, tyre tracks
src/render/post.js          post-processing chain
src/render/effects.js       toggles, presets, resolution scaling
src/render/camera.js        chase and bonnet cameras
src/input.js                keyboard and gamepad
src/audio.js                synthesised sound
src/ui/                     menu, HUD, pause, results, styles.css
tests/                      one file per src/game module, plus effects
```

---

### Task 1: Scaffold and WebGPU startup

**Files:** Create `package.json`, `vite.config.js`, `index.html`, `.gitignore`, `src/main.js`, `src/render/renderer.js`

**Interfaces:**
- Produces: `createRenderer(canvas): Promise<{ok: true, renderer} | {ok: false, reason: string}>`; `startLoop(update(dt), render(alpha))` with a fixed step of 1/120 and frame time clamped to 0.1s.

- [ ] `git init`, install `three@0.188.0`, dev-install `vite` and `vitest`. Scripts: `dev`, `build`, `test` (`vitest run`).
- [ ] Implement `createRenderer` with `WebGPURenderer({antialias: false})`, `await renderer.init()`, and `ok: false` when there is no adapter or the backend is not WebGPU.
- [ ] Render a lit cube. Handle device loss by showing a "Graphics reset" message with a Reload button.
- [ ] Verify: `npm run dev` shows the cube in Chrome with no console errors; `?nogpu` forces the unsupported message.
- [ ] Commit.

### Task 2: Seeded stage

**Files:** Create `src/game/rng.js`, `noise.js`, `stage.js`; test `tests/stage.test.js`

**Interfaces:**
- Produces:
  - `normaliseCode(text): string`, `makeRng(seed): () => number`
  - `noise2(x, z, seed): number` in [-1, 1], `fbm(x, z, seed, octaves): number`, `ridged(x, z, seed, octaves): number`
  - `createStage(code): {code, length, points: [{x, y, z, heading, curvature, s}], features: {lake: [s0, s1], bridge: [s0, s1], hamlet: [s0, s1]}, notes: [{s, dir: 'L'|'R', grade: 1..6}]}`, points every 2m
  - `PRESETS: [{name, code}]`

Heading is a sum of randomly placed curve segments, clamped to within 70 degrees of forward. That guarantees the road always advances along +Z and can't cross itself.

- [ ] Write failing tests:

```js
const codes = ['pinewood', 'long lake', 'night crow', '🏔️', 'a', 'x'.repeat(24)];
test.each(codes)('%s is drivable', code => {
  const s = createStage(code);
  expect(s.length).toBeCloseTo(3200, -1);
  for (const p of s.points) {
    expect(Math.abs(p.heading)).toBeLessThanOrEqual(70 * Math.PI / 180 + 1e-6);
    expect(Math.abs(p.curvature)).toBeLessThanOrEqual(1 / 18);
  }
  const onLake = s.points.filter(p => p.s > s.features.lake[0] && p.s < s.features.lake[1]);
  expect(Math.max(...onLake.map(p => Math.abs(p.curvature)))).toBeLessThanOrEqual(1 / 120);
  expect(new Set(onLake.map(p => p.y)).size).toBe(1);
});
test('same code, same stage', () => expect(createStage('abc')).toEqual(createStage('abc')));
test('case and spaces ignored', () => expect(normaliseCode('  Long Lake ')).toBe('long lake'));
test('different codes differ', () => expect(createStage('a').points[400]).not.toEqual(createStage('b').points[400]));
test('gradient stays under 12%', () => { /* max |dy/ds| over points <= 0.12 for each code */ });
test('notes are in order and every bend tighter than 60m radius has one', () => { /* both asserted */ });
```

- [ ] Run, see them fail, implement, see them pass, commit.

### Task 3: Terrain and ground meshes

**Files:** Create `src/game/terrain.js`, `src/render/ground.js`; test `tests/terrain.test.js`

**Interfaces:**
- Consumes: `createStage`, noise functions.
- Produces: `createTerrain(stage): {height(x, z), normal(x, z): [x, y, z], surface(x, z): 'snow'|'powder'|'ice'|'timber', nearest(x, z): {s, lateral, index}}`; `buildGround(stage, terrain): THREE.Group` with meshes named `terrain`, `road`, `bankL`, `bankR`.

Terrain blends into road height between 3.5m and 14m from the centre line. The lake overrides this: every point whose nearest road position is in the lake range and whose lateral distance is under a noisy shoreline (about 90m, tapering at both ends) sits at exactly the lake height, and `surface` is `ice` there, including on the road. Shores rise from that edge. Banks are 0.6m high, absent on the lake and bridge. `nearest` uses a 20m spatial grid.

- [ ] Write failing tests: height at every 50th road point is within 0.02m of the road; `surface` returns `ice` mid-lake at 0m and 40m lateral, and both have exactly equal height; `timber` on the bridge, `snow` at the centre line and `powder` 6m to the side; `nearest` matches a brute-force search for 200 seeded points; 10,000 `height` calls take under 50ms.
- [ ] Run, see them fail, implement, see them pass.
- [ ] Verify in Chrome with a fly camera along the stage: no gaps between chunks, road never buried. Commit.

### Task 4: Car physics, input and cameras

**Files:** Create `src/game/car.js`, `src/game/colliders.js`, `src/input.js`, `src/render/carModel.js`, `src/render/camera.js`; test `tests/car.test.js`

**Interfaces:**
- Consumes: terrain queries.
- Produces:
  - `createCar(terrain, colliders): {state, step(input, dt), reset(s)}`; `state = {x, y, z, heading, pitch, roll, vx, vz, yawRate, speed, slip, wheels: [{x, y, z, slip, contact, steer, spin}], rpm, gear}`
  - `input = {throttle, brake, steer, handbrake}`, each 0..1 except steer -1..1
  - `createColliders(): {addCircle(x, z, r), addBox(x, z, hw, hd, angle), query(x, z, r)}`
  - `createInput(): {read(): input, onAction(name, fn), clear()}`
  - `buildCar({ghost: boolean}): {group, sync(state)}`

Model: a bicycle model with slip angles. Lateral force per axle is `-mu * load * tanh(8 * slip)`. All-wheel drive, 9 m/s² peak drive force before grip limits. Grip `mu`: snow 0.62, powder 0.45, ice 0.28, timber 0.8. Powder adds drag. The handbrake cuts rear lateral grip to 0.35 of normal. Below 3 m/s it blends to simple kinematic steering. Collisions remove the inward velocity and keep 85% of the rest.

- [ ] Write failing tests: from rest on flat snow, full throttle passes 25 m/s within 8s and never passes 48 m/s; braking distance on ice is at least 1.8 times that on snow; handbrake plus steer at 20 m/s gives a slip above 0.5 rad and releasing it with counter-steer recovers below 0.15 rad within 2.5s; no input gives no movement for 10s on flat ground; 60s of seeded random input contains no NaN; hitting a circle at 30 m/s never ends inside it.
- [ ] Run, see them fail, implement, see them pass.
- [ ] Verify by driving a full stage in Chrome on keyboard. Commit.

### Task 5: Race, ghosts and storage

**Files:** Create `src/game/race.js`, `ghost.js`, `storage.js`; modify `src/main.js`; tests `tests/race.test.js`, `tests/ghost.test.js`

**Interfaces:**
- Consumes: car state, `nearest`.
- Produces:
  - `createRace(stage): {phase: 'countdown'|'running'|'paused'|'finished', time, penalty, sectors, progress, update(carState, dt), recover(), pause(), resume(), restart()}`
  - `createRecorder(): {push(time, state), finish(meta): Ghost}` at 20 samples per second
  - `Ghost = {v: 1, code, name, time, penalty, sectors: number[4], samples: number[][]}` (`time` is driving time without penalties; `sectors` are cumulative and include penalties), sample = `[x, y, z, heading, pitch, roll]`
  - `sampleGhost(ghost, time): state`, `parseGhost(text): {ok: true, ghost} | {ok: false, error}`
  - `storage.getBest(code)`, `storage.saveBest(ghost): boolean`, `storage.getImport(code)`, `storage.saveImport(ghost): boolean`, `storage.settings`

- [ ] Write failing tests: throttle has no effect in countdown; progress can't jump more than 60m in one update, so cutting across the map can't skip sectors; recovery adds 3s; recovery triggers after 3s at 26m from the road and not at 24m; pausing adds no time; ghost serialise and parse round-trips; `parseGhost` rejects invalid JSON, files over 5MB, wrong version, NaN, sample count not matching time, and names over 24 characters; `sampleGhost` interpolates heading across the ±π seam; `saveBest` returns false when `localStorage.setItem` throws; a slower run doesn't replace a best, comparing `time + penalty`; a ghost with a penalty round-trips through `parseGhost`; saving an import leaves the best untouched.
- [ ] Run, see them fail, implement, see them pass.
- [ ] In `main.js`, pause and call `input.clear()` on `blur` and `visibilitychange`. Verify by switching tabs mid-run. Commit.

### Task 6: PBR textures, materials and subsurface scattering

**Files:** Create `src/render/tslNoise.js`, `textures.js`, `materials.js`; modify `ground.js`, `carModel.js`

**Interfaces:**
- Produces: `await generateTextures(renderer): {snow, packedSnow, ice, timber, bark, stone, roofing, paintedMetal}`, each `{color, normal, orm}` (`orm`: occlusion, roughness, metalness in r, g, b) at 1024px, tiling, with mipmaps; `createMaterials(textures, sun): {ground, road, bank, snowCap, ice, timber, bark, foliage, stone, roofing, paintedMetal, carPaint, glass, ghost}`; `materialFlags: {noise, normal, roughness, ao, sss}` uniforms, 0 or 1.

- [ ] Generate each set by rendering a height function to a texture, then deriving normals from it. Colour maps are sRGB; the others are linear.
- [ ] Banks and snow caps use `MeshSSSNodeMaterial` with a pale blue-white thickness colour. The scattering and wrap terms use shadow sampled 1.2m towards the sun; direct diffuse and specular use the ordinary shadow. Ground uses a wrap term. Add sparse snow sparkle that depends on the view angle.
- [ ] Structure materials blend in snow where the world normal's y is above 0.6, with a noisy edge.
- [ ] Verify with `?lab`, a page showing a sphere and plane per material: no visible seams at 4x tiling, each flag visibly changes the result, backlit bank glows. Commit.

### Task 7: HDR sky, sun and soft shadows

**Files:** Create `src/render/sky.js`, `softShadow.js`; modify `main.js`

**Interfaces:**
- Produces: `await createSky(renderer, scene): {environment, background, sunDirection, sun: DirectionalLight}`; `applySoftShadow(sun, {taps})`; `followShadow(sun, target)`.

- [ ] Bake atmosphere, fbm clouds and a sun disc brighter than 50 into a 2048x1024 half-float equirectangular target; run it through `PMREMGenerator.fromEquirectangular`. Exclude the disc from the PMREM input, since the directional light already supplies it.
- [ ] PCSS through the light's shadow filter node: search for blockers, estimate the penumbra, then filter on a rotated Vogel disk. Snap the shadow camera to whole texels so shadows don't crawl.
- [ ] Verify: a pole's shadow is sharp at its base and soft at its tip; shadows are steady while driving; metal reflects the sky; banks with the sun behind them still glow with shadows on, and don't glow in full tree shade. Commit.

### Task 8: Instanced scenery and structures

**Files:** Create `src/render/scatter.js`, `structures.js`; modify `src/game/colliders.js` use in `main.js`; test `tests/scatter.test.js`

**Interfaces:**
- Produces: `placeScenery(stage, terrain): {[kind]: [{x, y, z, rot, scale, variant}]}` in `src/game/scenery.js` (pure); `buildScatter(placements, materials): {group, update(cameraPos)}`; `buildStructures(stage, terrain, materials, colliders): Group`.

- [ ] Write failing tests: same code gives the same placements; nothing solid within 5m of the centre line or on the lake; at least 6,000 pines on every preset; every pine and rock within 20m of the road has a collider.
- [ ] Run, see them fail, implement, see them pass.
- [ ] One `InstancedMesh` per kind, variant and 100m chunk (tree chunks beyond 240m merge into 200m chunks; rocks, grass, poles and posts stop drawing at 80m; nothing draws beyond 600m), with two detail levels that cross-fade by dithering. Wind sway in the vertex shader, included in the velocity output.
- [ ] Verify: under 400 draw calls in the main colour pass and under 1,200 across all passes in a frame, at any point on the stage; the covered bridge is drivable; no popping at 120m. Commit.

### Task 9: Frozen lake

**Files:** Create `src/render/lake.js`

**Interfaces:**
- Produces: `buildLake(stage, terrain, materials): {mesh, setReflection(enabled, scale), update(cameraPos)}`.

- [ ] `reflector({resolutionScale, bounces: false})`, distorted by ice normals, mixed by Fresnel and by roughness. Snow patches from noise hide the reflection in places. Add cracks and trapped bubbles with a parallax offset.
- [ ] Skip the reflection render when the lake is out of view. Hide particles and grass from it.
- [ ] Verify: tree line and car reflect correctly and line up at their base; the reflection pass is absent from `renderer.info` in the forest. Commit.

### Task 10: Particles and tyre tracks

**Files:** Create `src/render/particles.js`

**Interfaces:**
- Consumes: car `wheels` state.
- Produces: `createParticles(renderer, {flakes, spray}): {group, update(dt, camera, carState), setCounts(flakes, spray)}`; `createTracks(terrain): {mesh, push(wheels), clear()}`.

- [ ] Flakes live in a 60m box that wraps around the camera, moved by a curl-noise wind. Spray emits from slipping wheels in proportion to slip and speed, bounces on the ground, and takes its colour from sunlight and shadow. Exhaust is a small share of the spray pool.
- [ ] Tracks are ribbons per wheel in a 4,000-segment ring buffer that darken and smooth the snow, drawn with a polygon offset. None on timber; faint on ice.
- [ ] Verify: a slide throws a visible backlit plume; flakes don't pop at box edges; compute stays under 1.5ms on High. Commit.

### Task 11: Post-processing, toggles and quality

**Files:** Create `src/render/post.js`, `effects.js`; test `tests/effects.test.js`

**Interfaces:**
- Produces: `createPost(renderer, scene, camera, sun): {render(), rebuild(settings), resize()}`; `createEffects(): {list: [{id, key, label, enabled}], toggle(id), setPreset('low'|'medium'|'high'), onChange(fn)}`; `createResolutionScaler(): {sample(frameMs, now): number}`.

- [ ] Write failing tests for the pure parts: 12 effects with unique keys matching the table; presets match the table exactly; the scaler drops one step after sustained 20ms frames, never goes outside 0.6 to 1.0, changes at most once per 2s, and doesn't oscillate at a steady 16.5ms.
- [ ] Run, see them fail, implement, see them pass.
- [ ] Build the chain in the order given in the design. AO goes in through `scenePass.contextNode = builtinAOContext(...)`, so it affects ambient light only. The pre-pass always runs, because motion blur and TRAA need its velocity. A toggle that removes a pass rebuilds the chain, so it stops costing time. Particles don't write velocity.
- [ ] Verify: screenshot every effect on and off from the same `teleport` position and confirm each pair visibly differs; the car stays sharp at speed while road edges blur; resizing and dragging between displays leaves no stretched frame. Commit.

### Task 12: Interface, pace notes and sound

**Files:** Create `src/ui/menu.js`, `hud.js`, `pause.js`, `results.js`, `styles.css`, `src/audio.js`; modify `main.js`

**Interfaces:**
- Consumes: `race`, `effects`, `storage`, `parseGhost`, `PRESETS`.
- Produces: `createHud({race, car, effects}): {update(), setVisible(bool)}`; `createAudio(): {resume(), update(carState), setMuted(bool)}`.

- [ ] Load `anti-vibecode` and `plain-prose` before writing any interface.
- [ ] Menu: stage picker with best times, code field, driver name, rival picker, quality, ghost import, Start. HUD: speed, time, split, pace note, progress. Toggle keys show the effect's name and state for 1.5s. Pause: resume, restart, effects list, quit. Results: time, splits, best, Retry (focused, so Enter restarts), Export ghost.
- [ ] Render names from ghost files with `textContent`, never as HTML.
- [ ] Audio starts only after the first key or click.
- [ ] Verify the whole loop by keyboard alone: menu, run, finish, retry, export, import that file, race it. Commit.

### Task 13: Tuning, performance and release build

**Files:** Modify as needed; create `README.md`

- [ ] Drive all three presets start to finish. Tune until a clean run takes 2 to 3 minutes and hairpins work with a handbrake turn.
- [ ] Record frame times on Medium at 1440x900 for a full stage, including the lake. Target: median at or under 16.7ms, 95th percentile at or under 22ms. If missed, cut in this order: shaft steps, AO resolution, shadow taps. Report the actual numbers.
- [ ] Restart takes under 1 second; ten restarts don't grow `renderer.info.memory`.
- [ ] `npm run build`, then check the built version with `vite preview`. README covers running, controls and stage codes.
- [ ] Commit. Public hosting and pushing to GitHub wait for Caleb's go-ahead.
