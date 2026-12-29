// The first screen: which stage, who drives, against whom, and how it is drawn.
//
//   const menu = createMenu(game, {go});
//   menu.element, menu.refresh(), menu.main
//
// go(code) starts a run on that stage. refresh() is for each time the menu opens, and
// `main` is the button that carries on from here.

import { formatTime } from '../game/format.js';
import { NAME_MAX } from '../game/ghost.js';
import { readGhostFile } from '../game/ghostFile.js';
import { createRouteMap } from '../game/routeMap.js';
import { createStage, normaliseCode, PRESETS } from '../game/stage.js';
import { createControls } from './controls.js';
import { button, CLEARED, createNotice, element, named, newId, svg, toggle } from './dom.js';
import { exportGhost } from './exportGhost.js';

const MAP = { width: 150, height: 32, margin: 2 };
const TYPED = 'typed'; // the value of the row with the text field
const QUALITY = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];

const total = ghost => formatTime(ghost.time + ghost.penalty);
export const stageName = code => PRESETS.find(preset => preset.code === code)?.name ?? code;

export function createMenu(game, { go }) {
  const { storage, effects } = game;
  const { settings } = storage;
  const notice = createNotice(), codeNotice = createNotice();
  codeNotice.node.id = newId();

  // Stages: three with names, and one whose code is typed.
  const code = element('input', {
    type: 'text', class: 'field', 'aria-label': 'Stage code', placeholder: 'Stage code', autocomplete: 'off', spellcheck: 'false',
    'aria-describedby': codeNotice.node.id,
  });
  const rows = [...PRESETS.map(({ name, code }) => ({ value: code, label: name })), { value: TYPED, label: code }].map(({ value, label }) => {
    const radio = element('input', { type: 'radio', name: 'stage', value });
    const map = svg('svg', { class: 'route', viewBox: `0 0 ${MAP.width} ${MAP.height}`, 'aria-hidden': 'true' });
    const best = element('span', { class: 'row-end' });
    // The text field can't be inside the radio button's label, so it names the row instead.
    if (value === TYPED) radio.setAttribute('aria-label', 'Another stage, by its code');
    const node = element(value === TYPED ? 'div' : 'label', { class: 'row stage' }, radio, value === TYPED ? label : element('span', {}, label), map, best);
    return { value, radio, map, best, node };
  });
  const typed = rows.at(-1);

  // The stage picked, or null while its code is still to be typed.
  function picked() {
    const { value } = rows.find(({ radio }) => radio.checked);
    if (value !== TYPED) return value;
    return code.value.trim() ? normaliseCode(code.value) : null;
  }

  function showRow({ map, best }, stageCode) {
    const route = stageCode && createRouteMap(createStage(stageCode).points, MAP);
    map.replaceChildren(...(route ? [svg('path', { d: route.path })] : []));
    const ghost = stageCode && storage.getBest(stageCode);
    best.textContent = ghost ? total(ghost) : stageCode ? 'No time' : '';
  }

  const name = element('input', {
    type: 'text', class: 'field', id: newId(), maxlength: NAME_MAX * 2, autocomplete: 'off', spellcheck: 'false',
    oninput: () => { settings.name = name.value; },
    onchange: () => { name.value = settings.name; },
  });

  // Rivals on the stage picked.
  const rivals = ['best', 'import', 'none'].map(value => {
    const radio = element('input', { type: 'radio', name: 'rival', value, onchange: () => { settings.rival = value; } });
    const label = element('span', { class: 'clip' }), time = element('span', { class: 'row-end' });
    return { value, radio, label, time, node: element('label', { class: 'row' }, radio, label, time) };
  });
  let best = null;
  const exportBest = button('Export best', () => notice.say('good', `Exported as ${exportGhost(best)}`), { iconName: 'export', kind: 'small' });

  function showRivals() {
    const stageCode = picked();
    best = stageCode && storage.getBest(stageCode);
    const imported = stageCode && storage.getImport(stageCode);
    const [own, other, none] = rivals;
    own.label.textContent = 'Your best';
    own.time.textContent = best ? total(best) : 'No time';
    other.label.replaceChildren(...(imported ? [named(imported.name)] : ['Imported ghost']));
    other.time.textContent = imported ? total(imported) : 'None yet';
    other.radio.disabled = !imported;
    none.label.textContent = 'None';
    exportBest.disabled = !best;
    const wanted = storage.rivalKind(stageCode);
    for (const { value, radio } of rivals) radio.checked = value === wanted;
  }

  const file = element('input', {
    type: 'file', accept: '.json,application/json', hidden: true, tabindex: '-1',
    onchange: async () => {
      const [chosen] = file.files;
      file.value = ''; // so that choosing the same file again counts
      if (chosen) await take(chosen);
    },
  });

  // Imports a ghost file, or says what is wrong with it.
  async function take(chosen) {
    const result = await readGhostFile(chosen);
    if (!result.ok) return notice.say('bad', result.error);
    const { ghost } = result;
    const here = ghost.code === game.stage.code;
    const outcome = game.importGhost(ghost, picked());
    const saved = outcome === 'saved' || outcome === 'cleared';
    const cleared = outcome === 'cleared' ? ` ${CLEARED}` : '';
    const why = outcome === 'full' ? 'Storage is full' : 'Your browser would not save it';
    const stage = named(stageName(ghost.code));
    showRivals(); // the one shown may have made room
    if (!saved && !here) {
      // Loading the stage is a new page, and the ghost can't come along.
      notice.say('bad', 'This ghost is for ', stage, `. ${why}, so it will be gone once that stage loads. `
        + 'Load the stage first, then import the file again.',
      button('Load the stage', () => game.visit(ghost.code), { kind: 'small' }));
      return;
    }
    const race = () => {
      settings.rival = 'import';
      go(ghost.code);
    };
    if (ghost.code !== picked()) {
      notice.say('good', 'This ghost is for another stage, ', stage, '. ', named(ghost.name), ` drove it in ${total(ghost)}.${cleared}`,
        button('Race it there', race, { kind: 'small' }));
      return;
    }
    settings.rival = 'import';
    showRivals();
    const kept = saved ? cleared : ` ${why}, so it is here only until you close or reload this page.${outcome === 'full' ? ' Keep the file to import it again.' : ''}`;
    notice.say(saved ? 'good' : 'bad', 'You are racing ', named(ghost.name), `, ${total(ghost)}.${kept}`);
  }

  const quality = QUALITY.map(([value, label]) => {
    const radio = element('input', {
      type: 'radio', name: 'quality', value,
      onchange: () => {
        settings.quality = value;
        effects.setPreset(value);
      },
    });
    return { value, radio, node: element('label', { class: 'segment' }, radio, element('span', {}, label)) };
  });

  const sunset = toggle('Sunset during the run', () => {
    settings.sunset = !settings.sunset;
    sunset.show(settings.sunset);
  });

  const start = element('button', { type: 'submit', class: 'button primary' }, 'Start');
  const heading = element('h1', { id: newId() }, 'Snow Rally');
  const group = (legend, ...children) => element('fieldset', {}, element('legend', {}, legend), ...children);

  const node = element('form', {
    class: 'sheet', 'aria-labelledby': heading.id, novalidate: true,
    onsubmit: event => {
      event.preventDefault();
      const stageCode = picked();
      if (stageCode) return go(stageCode);
      codeNotice.say('bad', 'Type a stage code of 1 to 24 characters, or pick a named stage.');
      code.setAttribute('aria-invalid', 'true');
      code.focus();
      codeNotice.node.scrollIntoView({ block: 'nearest' });
    },
  },
  element('div', { class: 'sheet-body' },
    heading,
    group('Stage', ...rows.map(row => row.node), codeNotice.node),
    element('div', { class: 'line' }, element('label', { for: name.id }, 'Driver'), name),
    group('Rival', ...rivals.map(rival => rival.node),
      element('div', { class: 'actions' }, button('Import ghost', () => file.click(), { iconName: 'import', kind: 'small' }), exportBest, file)),
    notice.node,
    storage.canSave ? null : element('p', { class: 'fine' },
      'This browser is not saving anything for this page. Your name, times and ghosts will be gone once you close it, reload it or load another stage.'),
    group('Light', sunset.node),
    group('Quality', element('div', { class: 'segments' }, ...quality.map(({ node }) => node))),
    createControls()),
  element('div', { class: 'sheet-foot' }, start));

  // What follows from picking another stage.
  const clearNotices = () => {
    notice.clear();
    codeNotice.clear();
    code.removeAttribute('aria-invalid');
  };
  const pick = () => {
    clearNotices();
    showRivals();
  };
  for (const { radio } of rows) radio.addEventListener('change', pick);
  let wait;
  code.addEventListener('input', () => {
    typed.radio.checked = true;
    clearTimeout(wait);
    wait = setTimeout(() => {
      showRow(typed, code.value.trim() ? normaliseCode(code.value) : null);
      pick();
    }, 150);
  });
  code.addEventListener('click', () => { // but not on focus, or tabbing past would pick it
    if (typed.radio.checked) return;
    typed.radio.checked = true;
    pick();
  });
  code.addEventListener('change', () => { if (code.value.trim()) code.value = normaliseCode(code.value); });

  // A file dropped anywhere else would make the browser leave the page for it.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, event => event.preventDefault());
  window.addEventListener('drop', event => {
    if (node.isConnected && !node.hidden && event.dataTransfer?.files.length) take(event.dataTransfer.files[0]);
  });

  const current = rows.find(({ value }) => value === game.stage.code) ?? typed;
  if (current === typed) code.value = game.stage.code;
  current.radio.checked = true;

  return {
    element: node, main: start,
    refresh() {
      clearNotices();
      name.value = settings.name;
      sunset.show(settings.sunset);
      for (const { value, radio } of quality) radio.checked = value === effects.preset;
      for (const row of rows) showRow(row, row === typed ? code.value.trim() && normaliseCode(code.value) : row.value);
      showRivals();
    },
  };
}
