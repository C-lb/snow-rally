import { Scene, Vector3 } from 'three/webgpu';
import { copyState, createCar, createState, interpolateState } from './game/car.js';
import { createColliders } from './game/colliders.js';
import { createRecorder, parseGhost } from './game/ghost.js';
import { createRace, START_S } from './game/race.js';
import { addSceneryColliders, bridgeRoom, placeScenery } from './game/scenery.js';
import { createStage } from './game/stage.js';
import { createStorage } from './game/storage.js';
import { createTerrain } from './game/terrain.js';
import { createInput } from './input.js';
import { createReadout } from './readout.js';
import { createCamera } from './render/camera.js';
import { buildCar } from './render/carModel.js';
import { createDrawnGround } from './render/drawnGround.js';
import { createEffects, createResolutionScaler } from './render/effects.js';
import { createGhostCar } from './render/ghostCar.js';
import { buildGround } from './render/ground.js';
import { buildLake, reflect } from './render/lake.js';
import { createMaterials, materialFlags } from './render/materials.js';
import { createParticles } from './render/particles.js';
import { createPost } from './render/post.js';
import { createRenderer } from './render/renderer.js';
import { buildScatter, settle, treeOutlines } from './render/scatter.js';
import { createSky } from './render/sky.js';
import { applySoftShadow, followShadow } from './render/softShadow.js';
import { buildStructures } from './render/structures.js';
import { chooseBearing } from './render/sunPath.js';
import { generateTextures } from './render/textures.js';
import { createTracks } from './render/tracks.js';
import { MAX_FRAME, startLoop, STEP } from './loop.js';

const BROWSERS = 'This game needs WebGPU. It works in current Chrome or Edge on Windows, macOS, '
  + 'ChromeOS and Android, in Safari 26 or later, and in Firefox 141 or later on Windows.';

const canvas = document.querySelector('#view');
const panel = document.querySelector('#panel');
const hud = document.querySelector('#hud');

function showMessage(title, text, button) {
  const heading = document.createElement('h1');
  heading.textContent = title;
  const body = document.createElement('p');
  body.textContent = text;
  const action = document.createElement('button');
  action.type = 'button';
  action.textContent = button;
  action.addEventListener('click', () => location.reload());
  panel.replaceChildren(heading, body, action);
  panel.hidden = false;
}

const FLY_SPEED = 30; // m/s
const SHADOW_LEAD = 50; // metres

// Returns a function that puts the canvas and camera at the window's size. `ratio` is
// how many pixels to draw for each of the page's. Call it just before drawing: a new
// canvas is black until something is drawn on it. It returns whether anything changed,
// and going by the last call's values means a move to another display counts too.
function createFit(renderer, camera) {
  let last = '';
  return ratio => {
    const { innerWidth: width, innerHeight: height } = window, now = [width, height, ratio].join();
    if (now === last || !width || !height) return false;
    last = now;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    return true;
  };
}

const stopped = () => showMessage('The game stopped', 'Something went wrong. Reload to carry on.', 'Reload');

// The ?lab page, for judging materials on their own.
async function startLab(renderer, textures) {
  const { createLab } = await import('./render/lab.js');
  const lab = await createLab(renderer, textures);
  hud.hidden = true;
  const fit = createFit(renderer, lab.camera);
  window.__rally.lab = lab;
  return startLoop(() => {}, () => {
    fit(Math.min(window.devicePixelRatio, 2));
    lab.update();
    renderer.render(lab.scene, lab.camera);
  }, stopped);
}

// Lets the page draw and answer between long pieces of work.
const breathe = () => new Promise(resolve => setTimeout(resolve));

// The ground and all that stands on it. How long each part took, in milliseconds, is
// left in window.__rally.loadTimes.
async function buildWorld(stage, terrain, materials, scene, sky) {
  const times = window.__rally.loadTimes = {};
  const timed = async (name, work) => {
    const start = performance.now();
    const result = work();
    times[name] = Math.round(performance.now() - start);
    await breathe();
    return result;
  };
  const colliders = createColliders();
  const ground = await timed('ground', () => buildGround(stage, terrain, materials));
  const placements = await timed('placement', () => placeScenery(stage, terrain));
  await timed('settling', () => {
    addSceneryColliders(placements, colliders);
    settle(placements, ground);
  });
  const structures = await timed('structures', () => buildStructures(stage, terrain, materials, colliders));
  await timed('tree shade', () => materials.groundLight.bake(treeOutlines(placements), structures.userData.lamps));
  const lake = await timed('lake', () => buildLake(stage, terrain, materials, ground, sky));
  const scatter = await timed('scatter', () => buildScatter(placements, materials, lake.mirrors));
  const groundAt = await timed('drawn ground', () => createDrawnGround(ground, terrain));
  reflect(ground);
  scene.add(ground, structures, scatter.group, lake.mesh);
  return { placements, scatter, structures, lake, colliders, groundAt };
}

async function startScene(renderer, textures) {
  const params = new URLSearchParams(location.search);
  const stage = createStage(params.get('stage') ?? '');
  const terrain = createTerrain(stage);

  const scene = new Scene();
  const sky = await createSky(renderer, scene, { bearing: chooseBearing(terrain, stage.length) });
  const { sun } = sky;
  renderer.shadowMap.enabled = true;
  applySoftShadow(sun, { taps: 16 });
  const materials = createMaterials(textures, sky.uniforms);
  const { placements, scatter, structures, lake, colliders, groundAt } = await buildWorld(stage, terrain, materials, scene, sky);
  const view = createCamera(terrain, bridgeRoom(structures.userData.plan));
  const { camera } = view;

  const car = createCar(terrain, colliders);
  const model = buildCar(materials);
  scene.add(model.group);
  const before = createState(); // the car one step ago
  const shown = createState();
  const ghostCar = createGhostCar(materials);
  scene.add(ghostCar.group);
  reflect(model.group);
  reflect(ghostCar.group);
  const storage = createStorage();
  const effects = createEffects(storage.settings.quality);
  const { flakes, spray } = effects.settings;
  const tracks = createTracks(terrain, { groundAt, materials });
  const spot = {};
  const particles = createParticles(renderer, {
    flakes, spray, sky, surfaceAt: terrain.surface, bridge: structures.userData.plan.bridge,
    heightAt: (x, z) => groundAt(x, z, spot).y,
  });
  scene.add(tracks.mesh, particles.group);
  const post = createPost(renderer, scene, camera, sun);
  particles.setDepth(post.depth);
  const race = createRace(stage, terrain);
  const readout = createReadout(hud);
  let recorder, rival;
  let result = null; // what became of a finished run
  let after = 0; // seconds since the finish, while the ghost drives in

  // Moves the car without smearing it across the frame.
  const putCar = at => {
    car.reset(at);
    copyState(car.state, before);
    view.snap();
    tracks.lift();
    post.cut();
  };

  // Puts the run back to the countdown. The world stays as it is.
  const restart = () => {
    race.restart();
    recorder = createRecorder();
    rival = storage.getRival(stage.code);
    result = null;
    after = 0;
    ghostCar.snap();
    putCar(START_S);
    tracks.clear();
    particles.clear();
  };
  restart();

  const finishRun = () => {
    const { time, penalty, sectors } = race;
    const name = storage.settings.name;
    const ghost = recorder.finish({ code: stage.code, name, time, penalty, sectors });
    const note = {
      saved: 'New best', failed: 'New best, but it could not be saved.', slower: '',
    }[storage.saveBest(ghost)];
    result = { ghost, note };
  };

  const input = createInput();
  let scripted = null; // stands in for the player, for test scripts
  input.onAction('recover', () => {
    const at = race.recover();
    if (at !== null) putCar(at);
  });
  input.onAction('restart', () => {
    input.clear();
    restart();
  });
  input.onAction('pause', () => {
    if (race.phase === 'paused') return race.resume();
    race.pause();
    input.clear();
  });
  input.onAction('camera', () => {
    view.cycle();
    post.cut();
  });
  input.onAction('effect', key => effects.toggle(key));

  // Looking away pauses. Only the pause button resumes.
  const lookAway = () => {
    race.pause();
    input.clear();
  };
  window.addEventListener('blur', lookAway);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lookAway();
  });

  // Behind and above the road at s, looking forward.
  const place = s => {
    const from = terrain.at(s - 9), to = terrain.at(s + 20);
    camera.position.set(from.x, Math.max(from.y + 3.5, terrain.height(from.x, from.z) + 1.5), from.z);
    camera.lookAt(to.x, to.y + 0.8, to.z);
  };

  // Shadows are drawn round a point ahead of the camera, on the ground there.
  const aim = new Vector3();
  const aimShadow = () => {
    camera.getWorldDirection(aim).setY(0).normalize().multiplyScalar(SHADOW_LEAD).add(camera.position);
    aim.y = terrain.height(aim.x, aim.z);
    followShadow(sun, aim);
  };

  const fly = params.has('fly');
  hud.hidden = fly;
  let s = 0;
  let previous = 0;
  window.__rally.state = {
    stage, terrain, car: car.state, race,
    get rival() { return rival; },
    get result() { return result; },
  };
  window.__rally.sky = sky;
  window.__rally.softShadow = options => applySoftShadow(sun, options);
  window.__rally.storage = storage;
  window.__rally.ghostCar = ghostCar;
  // Imports a ghost, as text or an object, and restarts against it. saved is false
  // if it will be gone after a reload.
  window.__rally.loadGhost = file => {
    const parsed = parseGhost(typeof file === 'string' ? file : JSON.stringify(file));
    if (!parsed.ok) return parsed;
    const { code } = parsed.ghost;
    if (code !== stage.code) return { ok: false, code, error: `This ghost is for the stage "${code}".` };
    const saved = storage.saveImport(parsed.ghost) === 'saved';
    storage.settings.rival = 'import';
    restart();
    return { ok: true, code, saved };
  };
  let windTime = null; // seconds, or null to follow the clock
  window.__rally.holdWind = seconds => { windTime = seconds; };
  Object.assign(window.__rally, { scene, camera, materials, scatter, structures, lake, particles, tracks, effects, post });
  window.__rally.teleport = fraction => {
    const at = Math.max(0, Math.min(1, fraction)) * stage.length;
    if (!fly) return putCar(at);
    s = previous = at;
    post.cut();
  };
  // {throttle, brake, steer, handbrake}, any left out being 0, or null for the player.
  window.__rally.setInput = next => {
    scripted = next && { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...next };
  };

  // Puts the effects as they are set.
  const scaler = window.__rally.scaler = createResolutionScaler();
  const apply = settings => {
    materialFlags.noise.value = settings.noise ? 1 : 0;
    materialFlags.normal.value = settings.normals ? 1 : 0;
    materialFlags.roughness.value = settings.roughness ? 1 : 0;
    materialFlags.ao.value = settings.ao ? 1 : 0;
    materialFlags.sss.value = settings.scattering ? 1 : 0;
    sky.setPanorama(settings.sky);
    applySoftShadow(sun, { taps: settings.shadowTaps, soft: settings.softShadows });
    lake.setReflection(settings.reflection, settings.reflectionScale);
    particles.show(settings.particles);
    particles.setCounts(settings.flakes, settings.spray);
    post.rebuild(settings);
    scaler.reset();
  };
  apply(effects.settings);
  effects.onChange(apply);

  // Draws what the camera sees. `dt` is the seconds since the frame before, and
  // `flow` the seconds that snow has moved in, which is none while paused.
  const fit = createFit(renderer, camera);
  const draw = (dt, flow, seconds) => {
    if (fit(Math.min(window.devicePixelRatio, effects.settings.maxPixelRatio) * scaler.scale)) post.resize();
    aimShadow();
    lake.update(camera);
    scatter.update(camera, { sun, seconds, reflecting: lake.reflecting });
    structures.update(camera.position);
    particles.update(flow, camera, shown);
    post.render(dt);
  };

  // Shaders are made when something first shows, which would stop the game for a moment at
  // the lake, the hamlet or the first fence. So look at one of everything now, behind the
  // loading screen, with the car in the picture, since the ice mirrors it.
  const stops = Object.values(stage.features).flatMap(([from, to]) => [from - 40, (from + to) / 2]);
  for (const [first] of Object.values(placements)) if (first) stops.push(terrain.nearest(first.x, first.z).s - 20);
  const { position } = model.group, home = position.clone();
  for (const at of stops) {
    place(Math.max(9, at));
    position.copy(terrain.at(Math.max(9, at)));
    renderer.updateFrame();
    draw(STEP, 0, 0);
    await breathe();
  }
  position.copy(home);
  particles.clear();
  view.snap();
  post.cut();

  let lastFrame = performance.now();

  return startLoop(
    dt => {
      if (fly) {
        previous = s;
        s += FLY_SPEED * dt;
        if (s > stage.length) {
          s = previous = 0;
          post.cut();
        }
        return;
      }
      const player = input.read(); // paused or not: it notices gamepad buttons
      copyState(car.state, before);
      if (race.phase === 'paused') return;
      car.step(race.controls(scripted ?? player, car.state.speed), dt);
      const recoverTo = race.update(car.state, dt);
      if (recoverTo !== null) putCar(recoverTo);
      if (result) {
        after += dt;
        return;
      }
      recorder.push(race.time, car.state);
      if (race.phase === 'finished') finishRun();
    },
    alpha => {
      const now = performance.now();
      const frameTime = Math.min((now - lastFrame) / 1000, MAX_FRAME);
      scaler.sample(now - lastFrame, now);
      lastFrame = now;
      interpolateState(before, car.state, alpha, shown);
      model.sync(shown);
      if (fly) place(previous + (s - previous) * alpha);
      else {
        view.update(shown, frameTime);
        const lag = race.phase === 'running' ? (1 - alpha) * STEP : 0;
        ghostCar.update(rival, race.time + after - lag, shown, camera);
        readout(race, rival, result?.note);
        tracks.push(shown);
      }
      draw(frameTime, race.phase === 'paused' ? 0 : frameTime, windTime ?? now / 1000);
    },
    stopped,
  );
}

async function start() {
  const result = await createRenderer(canvas);
  if (!result.ok) {
    showMessage('Cannot start the game', `${BROWSERS} ${result.reason}`, 'Retry');
    return;
  }

  const { renderer } = result;
  window.__rally = { renderer };

  let stop = () => {};
  let lost = false;
  const logLoss = renderer.onDeviceLost;
  renderer.onDeviceLost = info => {
    logLoss.call(renderer, info);
    lost = true;
    stop();
    showMessage('Graphics reset', 'The graphics device was reset. Reload to carry on.', 'Reload');
  };

  try {
    const textures = await generateTextures(renderer);
    if (lost) return; // the message is already up
    stop = new URLSearchParams(location.search).has('lab')
      ? await startLab(renderer, textures)
      : await startScene(renderer, textures);
  } catch (error) {
    if (!lost) throw error;
    console.error(error); // it comes of the loss, which has its own message
  }
  if (lost) stop();
  else panel.hidden = true;
}

start().catch(error => {
  console.error(error);
  showMessage('Cannot start the game', 'Something went wrong while starting.', 'Retry');
});
