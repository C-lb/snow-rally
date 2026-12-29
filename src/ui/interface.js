// The interface: menu, driving, pause and results, and what the keys do in each.
//
//   const ui = createInterface(root, game);
//   ui.open()       the menu, or straight into a run where the page was loaded for one
//   ui.begin()      a run on this stage, from the start
//   ui.update(dt)   once a frame
//   ui.inMenu       whether the menu is up, so that the picture behind it can suit it
//   ui.close()      for good, when the game has stopped and there is a message to read
//
// `game` is what main.js lets it see and do:
//
//   stage, race, storage, effects, audio, input
//   car, ghost     the states of the car and the rival, as drawn
//   rival, result  a ghost or null; and {ghost, saved, previous} for a finished run
//   throttle, surface    for the sound
//   restart(), recover(), cycleCamera()
//   importGhost(ghost, picked)   keeps it for its stage, and says how that went, as
//                  saveImport() in storage.js does. `picked` is the stage picked on the menu.
//   visit(code, start)   loads another stage, to race at once or to its menu
//   racing         whether the page was loaded by visit() to race at once

import { element } from './dom.js';
import { createHud } from './hud.js';
import { createMenu } from './menu.js';
import { createPause } from './pause.js';
import { createResults } from './results.js';
import './styles.css';

const TOAST = 1500; // ms
const ROLL_OUT = 1.5; // seconds from the finish line to the results
const SETTLE = 400; // ms in which the results ignore keys pressed for driving

export function createInterface(root, game) {
  const { race, input, audio, effects, storage } = game;
  let current = 'none'; // or 'menu', 'drive', 'pause', 'results'
  let hidden = false; // by the player, with H
  let insist = false; // show this screen even so, until H is pressed again
  let sinceFinish = 0, lastCount = 0;
  let readyAt = 0; // when buttons start to answer
  let closed = false;

  const hud = createHud(game);
  const toast = element('div', { class: 'toast', role: 'status' });
  const screens = {
    menu: createMenu(game, { go }),
    pause: createPause(game, { resume, restart: begin, quit, setMuted }),
    results: createResults(game, { restart: begin, quit }),
  };
  root.replaceChildren(hud.element, ...Object.values(screens).map(screen => screen.element), toast);

  const seen = () => !hidden || insist;

  // Puts on screen what belongs there, and the keyboard where it is of use.
  function arrange() {
    root.dataset.screen = current;
    hud.element.hidden = current !== 'drive' || !seen();
    toast.hidden = !seen();
    for (const [name, screen] of Object.entries(screens)) screen.element.hidden = name !== current || !seen();
    if (screens[current] && seen()) screens[current].main.focus({ preventScroll: true });
    else document.activeElement?.blur();
  }

  function open(name) {
    current = name;
    // A game that has stopped with nothing on screen would look broken.
    insist = name !== 'drive';
    input.setDriving(name === 'drive');
    screens[name]?.refresh();
    screens[name]?.element.firstElementChild.scrollTo(0, 0);
    arrange();
    listen();
  }

  // Sound is for driving, and stops when nobody is looking.
  function listen() {
    audio.setPlaying(!closed && current === 'drive' && !document.hidden);
  }

  function begin() {
    game.restart();
    hud.reset();
    sinceFinish = lastCount = 0;
    open('drive');
    if (document.hidden || !document.hasFocus()) lookAway(); // it was a long wait
  }

  function go(code) {
    if (code === game.stage.code) begin();
    else game.visit(code, true);
  }

  function pause() {
    race.pause();
    if (race.phase === 'paused') open('pause');
  }

  function resume() {
    race.resume();
    open('drive');
  }

  // The menu has the car waiting at the start behind it.
  function quit() {
    game.restart();
    race.pause();
    open('menu');
  }

  function lookAway() {
    if (current === 'drive') pause();
    input.clear();
  }

  let fading;
  function say(text) {
    toast.textContent = text;
    clearTimeout(fading);
    fading = setTimeout(() => { toast.textContent = ''; }, TOAST);
  }

  function setMuted(muted) {
    audio.setMuted(muted);
    storage.settings.muted = muted;
    if (current === 'pause') screens.pause.refresh();
  }

  // What the keys do. None of it once the game has stopped.
  const on = (name, act) => input.onAction(name, value => { if (!closed) act(value); });
  on('recover', () => { if (current === 'drive') game.recover(); });
  on('restart', () => { if (current !== 'menu' && current !== 'none') begin(); });
  on('camera', () => { if (current === 'drive') game.cycleCamera(); });
  on('pause', () => {
    if (current === 'drive') pause();
    else if (current === 'pause') resume();
  });
  on('mute', () => {
    setMuted(!audio.muted);
    say(`Sound ${audio.muted ? 'Off' : 'On'}`);
  });
  on('effect', key => {
    effects.toggle(key);
    const { label, enabled } = effects.list.find(effect => effect.key === key);
    say(`${label} ${enabled ? 'On' : 'Off'}`);
  });
  on('hideUi', () => {
    hidden = seen();
    insist = false;
    arrange();
  });
  on('confirm', () => {
    if (screens[current] && seen() && performance.now() >= readyAt) screens[current].main.click();
  });
  effects.onChange(() => { if (current === 'pause') screens.pause.refresh(); });

  // A key held since before a screen opened must not press its buttons, nor press one
  // again and again. So a button needs a press of its own.
  const pressed = new Set();
  const isText = target => target.matches?.('input[type=text]');
  root.addEventListener('keydown', event => {
    if (event.code !== 'Enter' && event.code !== 'NumpadEnter' && event.code !== 'Space') return;
    if (event.code === 'Space' && isText(event.target)) return;
    if (event.repeat || performance.now() < readyAt) event.preventDefault();
    else pressed.add(event.code);
  }, true);
  root.addEventListener('keyup', event => {
    if (event.code === 'Space' && !isText(event.target) && !pressed.has('Space')) event.preventDefault();
    pressed.delete(event.code);
  }, true);
  // Clicking beside the buttons would take the keyboard away from them.
  window.addEventListener('mousedown', event => {
    const useful = event.target.closest?.('button, input, label, summary');
    if (screens[current] && !useful && !isText(document.activeElement)) event.preventDefault();
  });
  for (const type of ['keydown', 'pointerup']) window.addEventListener(type, () => { if (!closed) audio.resume(); }, true);

  // Looking away pauses. Only the player resumes.
  window.addEventListener('blur', lookAway);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lookAway();
    listen();
  });

  function update(dt) {
    if (current !== 'drive') return;
    hud.update(dt);
    audio.update(game.car, { throttle: game.throttle, surface: game.surface, dt });

    const count = Math.ceil(race.countdown);
    if (count !== lastCount) audio.beep(count === 0);
    lastCount = count;

    if (race.phase !== 'finished') return;
    sinceFinish += dt;
    if (sinceFinish < ROLL_OUT) return;
    readyAt = performance.now() + SETTLE;
    open('results');
  }

  return {
    update,
    open: () => (game.racing ? begin() : quit()),
    begin,
    get inMenu() { return current === 'menu'; },
    close() {
      closed = true;
      root.hidden = true;
      listen();
    },
  };
}
