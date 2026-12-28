import {
  BoxGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  Scene,
} from 'three/webgpu';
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

function startScene(renderer) {
  const scene = new Scene();
  scene.background = new Color(0x1b2430);
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(2.5, 2, 3.5);
  camera.lookAt(0, 0, 0);

  const cube = new Mesh(new BoxGeometry(1.5, 1.5, 1.5), new MeshStandardNodeMaterial({ color: 0xdfe8f2, roughness: 0.6 }));
  const sun = new DirectionalLight(0xfff1dc, 2.5);
  sun.position.set(3, 5, 2);
  scene.add(cube, sun, new HemisphereLight(0xbcd4ff, 0x30281f, 0.8));

  const resize = () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const spin = 0.6; // rad/s
  let previous = 0;
  let angle = 0;
  return startLoop(
    dt => {
      previous = angle;
      angle += spin * dt;
    },
    alpha => {
      cube.rotation.y = previous + (angle - previous) * alpha;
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
