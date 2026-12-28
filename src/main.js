import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Scene,
} from 'three/webgpu';
import { copyState, createCar, createState, interpolateState } from './game/car.js';
import { createColliders } from './game/colliders.js';
import { createStage } from './game/stage.js';
import { createTerrain } from './game/terrain.js';
import { createInput } from './input.js';
import { createCamera } from './render/camera.js';
import { buildCar } from './render/carModel.js';
import { buildGround } from './render/ground.js';
import { createRenderer } from './render/renderer.js';
import { MAX_FRAME, startLoop } from './loop.js';

const BROWSERS = 'This game needs WebGPU. It works in current Chrome or Edge on Windows, macOS, '
  + 'ChromeOS and Android, in Safari 26 or later, and in Firefox 141 or later on Windows.';

const canvas = document.querySelector('#view');
const panel = document.querySelector('#panel');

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
const ON_COURSE = 10; // metres from the centre line that still count as progress

function startScene(renderer) {
  const params = new URLSearchParams(location.search);
  const stage = createStage(params.get('stage') ?? '');
  const terrain = createTerrain(stage);

  const scene = new Scene();
  scene.background = new Color(0x8fa6c0);
  const view = createCamera(terrain);
  const { camera } = view;
  const sun = new DirectionalLight(0xffd9a8, 2.4);
  sun.position.set(-0.8, 0.35, 0.5); // low and golden
  scene.add(buildGround(stage, terrain), sun, new HemisphereLight(0xbcd4ff, 0x4a5568, 1.1));

  const car = createCar(terrain, createColliders());
  const model = buildCar();
  scene.add(model.group);
  const before = createState(); // the car one step ago
  const shown = createState();
  let progress = 0; // how far down the stage the car last was

  // Moves the car without smearing it across the frame.
  const putCar = at => {
    car.reset(at);
    copyState(car.state, before);
    progress = at;
    view.snap();
  };
  putCar(0);

  const input = createInput();
  let scripted = null; // stands in for the player, for test scripts
  input.onAction('recover', () => putCar(progress));
  input.onAction('restart', () => putCar(0));
  input.onAction('camera', () => view.cycle());

  // Behind and above the road at s, looking forward.
  const place = s => {
    const from = terrain.at(s - 9), to = terrain.at(s + 20);
    camera.position.set(from.x, Math.max(from.y + 3.5, terrain.height(from.x, from.z) + 1.5), from.z);
    camera.lookAt(to.x, to.y + 0.8, to.z);
  };

  const fly = params.has('fly');
  let s = 0;
  let previous = 0;
  window.__rally.state = { stage, terrain, car: car.state };
  window.__rally.teleport = fraction => {
    const at = Math.max(0, Math.min(1, fraction)) * stage.length;
    if (fly) s = previous = at;
    else putCar(at);
  };
  // {throttle, brake, steer, handbrake}, any left out being 0, or null for the player.
  window.__rally.setInput = next => {
    scripted = next && { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...next };
  };

  const resize = () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  let lastFrame = performance.now();

  return startLoop(
    dt => {
      if (fly) {
        previous = s;
        s += FLY_SPEED * dt;
        if (s > stage.length) s = previous = 0;
        return;
      }
      const player = input.read();
      copyState(car.state, before);
      car.step(scripted ?? player, dt);
      const road = terrain.nearest(car.state.x, car.state.z);
      if (Math.abs(road.lateral) < ON_COURSE) progress = Math.max(0, Math.min(stage.length, road.s));
    },
    alpha => {
      const now = performance.now();
      const frameTime = Math.min((now - lastFrame) / 1000, MAX_FRAME);
      lastFrame = now;
      interpolateState(before, car.state, alpha, shown);
      model.sync(shown);
      if (fly) place(previous + (s - previous) * alpha);
      else view.update(shown, frameTime);
      renderer.render(scene, camera);
    },
    () => showMessage('The game stopped', 'Something went wrong. Reload to carry on.', 'Reload'),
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
  const logLoss = renderer.onDeviceLost;
  renderer.onDeviceLost = info => {
    logLoss.call(renderer, info);
    stop();
    showMessage('Graphics reset', 'The graphics device was reset. Reload to carry on.', 'Reload');
  };

  stop = startScene(renderer);
  panel.hidden = true;
}

start().catch(error => {
  console.error(error);
  showMessage('Cannot start the game', 'Something went wrong while starting.', 'Retry');
});
