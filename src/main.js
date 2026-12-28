import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
} from 'three/webgpu';
import { createStage } from './game/stage.js';
import { createTerrain } from './game/terrain.js';
import { buildGround } from './render/ground.js';
import { createRenderer } from './render/renderer.js';
import { startLoop } from './loop.js';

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

function startScene(renderer) {
  const params = new URLSearchParams(location.search);
  const stage = createStage(params.get('stage') ?? '');
  const terrain = createTerrain(stage);

  const scene = new Scene();
  scene.background = new Color(0x8fa6c0);
  const camera = new PerspectiveCamera(60, 1, 0.5, 2000);
  const sun = new DirectionalLight(0xffd9a8, 2.4);
  sun.position.set(-0.8, 0.35, 0.5); // low and golden
  scene.add(buildGround(stage, terrain), sun, new HemisphereLight(0xbcd4ff, 0x4a5568, 1.1));

  // The point on the centre line at distance s, run-off included.
  const along = s => {
    const { path } = terrain;
    const f = Math.max(0, Math.min(path.length - 1.001, (s - path[0].s) / 2));
    const a = path[Math.floor(f)], b = path[Math.floor(f) + 1], t = f % 1;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
  };
  // Behind and above the road at s, looking forward.
  const place = s => {
    const from = along(s - 9), to = along(s + 20);
    camera.position.set(from.x, Math.max(from.y + 3.5, terrain.height(from.x, from.z) + 1.5), from.z);
    camera.lookAt(to.x, to.y + 0.8, to.z);
  };

  const fly = params.has('fly');
  let s = 0;
  let previous = 0;
  window.__rally.state = { stage, terrain };
  window.__rally.teleport = progress => {
    s = previous = Math.max(0, Math.min(1, progress)) * stage.length;
  };

  const resize = () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  return startLoop(
    dt => {
      previous = s;
      if (!fly) return;
      s += FLY_SPEED * dt;
      if (s > stage.length) s = previous = 0;
    },
    alpha => {
      place(previous + (s - previous) * alpha);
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
