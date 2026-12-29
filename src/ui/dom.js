// Small helpers for building the interface. Text always goes in as text, never as HTML,
// since names and stage codes come from other people's files.

// element('button', {class: 'button', type: 'button', onclick: fn}, 'Start', icon) and so
// on. Children are nodes or strings, and empty ones are left out.
export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (typeof value === 'boolean') node.toggleAttribute(name, value);
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== null && child !== ''));
  return node;
}

export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// A function that puts a value somewhere, but only when it is a new one.
export function onChange(put) {
  let last;
  return value => {
    if (value === last) return;
    last = value;
    put(value);
  };
}
export const textOf = node => onChange(text => { node.textContent = text; });
export const shownIf = node => onChange(shown => { node.hidden = !shown; });

let ids = 0;
export const newId = () => `ui-${++ids}`;

// From the Feather set, drawn with 2 pixel lines on a 24 pixel square.
const ICONS = {
  import: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  export: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  alert: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01',
  check: 'M20 6 9 17l-5-5',
};
export const icon = name => svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));

export const button = (label, onclick, { kind = '', iconName = null, ...attributes } = {}) => element(
  'button', { type: 'button', class: `button ${kind}`.trim(), onclick, ...attributes }, iconName ? icon(iconName) : null, label);

// A row that is on or off, with the key that does the same if there is one. Returns
// {node, show(on)}.
export function toggle(label, flip, key = null) {
  const state = element('span', { class: 'row-end' });
  const node = element('button', { type: 'button', class: 'toggle', onclick: flip }, key && element('kbd', {}, key), label, state);
  return {
    node,
    show(on) {
      node.setAttribute('aria-pressed', String(on));
      state.textContent = on ? 'On' : 'Off';
    },
  };
}

// Text for a name from outside, kept from reordering what stands next to it.
export const named = text => element('bdi', {}, text);

// For when saving a ghost took the place of others. See storage.js.
export const CLEARED = 'Friends\' ghosts from other stages were removed to make room.';

const TONES = { good: 'check', bad: 'alert' };

// A line that says how something went, and is read out when it changes:
// say(tone, ...children), where tone is 'good', 'bad' or '' for neither, and clear().
export function createNotice() {
  const node = element('div', { class: 'notice', role: 'status' });
  return {
    node,
    say(tone, ...children) {
      node.dataset.tone = tone;
      node.replaceChildren(...(tone ? [icon(TONES[tone])] : []), element('div', { class: 'notice-text' }, ...children));
    },
    clear() { node.replaceChildren(); },
  };
}
