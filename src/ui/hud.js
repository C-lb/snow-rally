// What is on screen while driving.
//
//   const hud = createHud(game);   game is described in interface.js
//   hud.element
//   hud.update(dt)                 once a frame
//   hud.reset()                    at the start of a run
//
// It touches the page only where a value has changed.

import { formatSplit, formatTime } from '../game/format.js';
import { arrowPoints, createPaceReader } from '../game/paceNotes.js';
import { createRouteMap } from '../game/routeMap.js';
import { element, named, onChange, shownIf, svg, textOf } from './dom.js';

const MAP = { width: 240, height: 84, margin: 7 };
const GO = 0.9; // seconds
const FLASH = 2.5; // seconds that a penalty is announced for

const points = list => list.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');

// An arrow and its number, that show(note) sets, with null for none.
function createPaceSign(kind) {
  const casing = svg('path', { class: 'casing' }), line = svg('path', { class: 'line' });
  const arrow = svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' }, casing, line);
  const grade = element('span', { class: 'pace-grade' });
  const node = element('div', { class: `pace-sign ${kind}`, hidden: true }, arrow, grade);
  const show = onChange(note => {
    node.hidden = !note;
    if (!note) return;
    const { line: shaft, head } = arrowPoints(note.grade);
    for (const path of [casing, line]) path.setAttribute('d', `M${points(shaft)}M${points(head)}`);
    arrow.classList.toggle('left', note.dir === 'L');
    grade.textContent = note.grade;
  });
  return { node, show };
}

// The stage from above, with the car and the rival on it.
function createProgress({ stage, race, car, ghost }) {
  const map = createRouteMap(stage.points, MAP);
  const road = kind => svg('path', { class: kind, d: map.path });
  const dot = kind => {
    const node = svg('circle', { class: kind, r: 5 });
    const move = onChange(at => node.setAttribute('transform', `translate(${at})`));
    return { node, to: ({ x, z }) => move(map.at(x, z).map(v => (Math.round(v * 4) / 4).toFixed(2)).join(' ')) };
  };
  const you = dot('you'), rival = dot('rival');
  const left = element('div', { class: 'hud-small' });
  const setLeft = textOf(left);
  const showRival = onChange(shown => { rival.node.style.display = shown ? '' : 'none'; });
  const node = element('div', { class: 'hud-progress' },
    svg('svg', { viewBox: map.box, 'aria-hidden': 'true' },
      road('casing'), road('line'), svg('path', { class: 'ice', d: map.part(stage.features.lake) }), rival.node, you.node),
    left);
  return {
    node,
    update(hasRival) {
      you.to(car);
      showRival(hasRival);
      if (hasRival) rival.to(ghost);
      setLeft(`${((stage.length - race.progress) / 1000).toFixed(1)} km to go`);
    },
  };
}

export function createHud(game) {
  const { race, car, stage } = game;
  const time = element('div', { class: 'hud-time' });
  const penalties = element('div', { class: 'hud-small' });
  const delta = element('span', { class: 'hud-delta' });
  const against = element('span', { class: 'hud-small hud-against' });
  const split = element('div', { class: 'hud-split' }, delta, against);
  const speed = element('span', { class: 'hud-speed-number' });
  const first = createPaceSign('first'), second = createPaceSign('second');
  const count = element('div', { class: 'hud-count' });
  const message = element('div', { class: 'hud-message' });
  const progress = createProgress(game);
  const node = element('div', { class: 'hud' },
    element('div', { class: 'hud-clock' }, time, penalties, split),
    progress.node,
    element('div', { class: 'hud-middle' }, element('div', { class: 'pace' }, first.node, second.node), count, message),
    element('div', { class: 'hud-speed' }, speed, element('span', { class: 'hud-small' }, 'km/h')));

  const setTime = textOf(time), setPenalties = textOf(penalties), setSpeed = textOf(speed);
  const setCount = textOf(count), setMessage = textOf(message);
  const showCount = shownIf(count), showMessage = shownIf(message);
  const setSplit = onChange(sector => {
    const { rival } = game;
    if (!rival) {
      delta.textContent = sector ? formatTime(race.sectors[sector - 1]) : '';
      against.textContent = sector ? `Sector ${sector}` : '';
      delta.dataset.standing = '';
    } else if (!sector) {
      delta.textContent = '';
      against.replaceChildren(`Rival ${formatTime(rival.time + rival.penalty)}, `, named(rival.name)); // a long name is cut short
    } else {
      const { text, standing } = formatSplit(race.sectors[sector - 1], rival.sectors[sector - 1]);
      delta.textContent = text;
      delta.dataset.standing = standing;
      against.replaceChildren(`Sector ${sector}, `, named(rival.name));
    }
  });

  let reader;
  let penalty, gained, flash; // the penalties announced, the last of them, and for how much longer
  function reset() {
    reader = createPaceReader(stage.notes, stage.features.lake);
    penalty = gained = flash = 0;
    setSplit(null); // the rival may have changed, so write the next one whatever it is
  }
  reset();

  // What to say in the middle: [big, small].
  function announce() {
    const { phase, countdown } = race;
    if (countdown > 0) return [String(Math.ceil(countdown)), ''];
    if (phase === 'running' && race.time < GO) return ['Go', ''];
    if (phase === 'finished') return ['Finish', ''];
    if (race.missed) return ['', 'You skipped part of the stage. Press R to go back.'];
    return ['', flash > 0 ? `Back on the road, +${gained} s` : ''];
  }

  function update(dt) {
    setTime(formatTime(race.time + race.penalty, race.phase === 'finished' ? 2 : 1));
    setPenalties(race.penalty ? `Includes ${race.penalty} s of penalties` : '');
    setSplit(race.sectors.length);
    setSpeed(Math.round(car.speed * 3.6));

    const notes = race.phase === 'finished' ? [] : reader.read(race.progress, car.speed);
    first.show(notes[0] ?? null);
    second.show(notes[1] ?? null);

    flash -= dt;
    if (race.penalty !== penalty) {
      gained = race.penalty - penalty;
      penalty = race.penalty;
      flash = FLASH;
    }
    const [big, small] = announce();
    setCount(big);
    showCount(big !== '');
    setMessage(small);
    showMessage(small !== '');
    progress.update(game.rival !== null);
  }

  return { element: node, update, reset };
}
