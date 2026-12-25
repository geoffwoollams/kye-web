// Screens and the ways to move through them: mouse, touch, keyboard and controller.

export function h(tag, props, ...children) {
  const e = document.createElement(tag);
  for (const k in props) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list' && typeof v !== 'object') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

export function fill(element, ...children) {
  element.textContent = '';
  element.append(...children);
}

export const button = (text, look, onclick, more) => h('button', { type: 'button', class: 'b ' + look, onclick, ...more }, text);

const holder = () => document.getElementById('screens');
const menu = () => document.getElementById('menu');
let stack = [];

export const current = () => (stack.length ? stack[stack.length - 1] : null);

function visible() {
  const top = current();
  menu().hidden = !top || top.element !== menu();
  for (const s of holder().children) s.hidden = !top || (s !== top.element && !(top.over && s === stack[stack.length - 2]?.element));
}

// element: a section.screen; back: what Escape does; over: the screen below stays visible.
export function open(element, { back = close, over = false, first } = {}) {
  if (element !== menu()) holder().append(element);
  const from = document.activeElement;
  stack.push({ element, back, over, from });
  visible();
  const target = first || element.querySelector('[data-first]') || element.querySelector('button:not(:disabled)');
  if (target) target.focus({ preventScroll: true });
}

export function close() {
  const top = stack.pop();
  if (!top) return;
  if (top.element !== menu()) top.element.remove();
  visible();
  if (current() && top.from && top.from.isConnected) top.from.focus({ preventScroll: true });
}

export function closeAll() {
  while (stack.length) {
    const { element } = stack.pop();
    if (element !== menu()) element.remove();
  }
  visible();
}

export const back = () => { const top = current(); if (top) top.back(); };

export function screen(id, title, { full = true, right = [], onback } = {}, ...content) {
  return h('section', { id, class: 'screen' + (full ? ' full' : ''), role: 'dialog', 'aria-label': title },
    h('div', { class: 'top' }, button('Back', 'grey', onback || (() => back())), h('h2', {}, title), right), ...content);
}

let noteTimer = 0;
export function note(text) {
  const n = document.getElementById('note');
  n.textContent = text;
  n.classList.add('on');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => n.classList.remove('on'), 3200);
}

export function ask(title, text, choices) {
  return new Promise(resolve => {
    const done = v => { close(); resolve(v); };
    const box = h('div', { class: 'box' }, h('h3', {}, title), h('p', {}, text),
      h('div', { class: 'buttons' }, choices.map(([label, look, value], n) => button(label, look, () => done(value), { 'data-first': n === 0 }))));
    open(h('section', { class: 'screen center', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, box), { back: () => done(null), over: true });
  });
}

// Moves the focus to the nearest control in a direction.
export function steer(way) {
  const top = current();
  if (!top) return;
  const active = document.activeElement;
  if (way === 'back') { top.back(); return; }
  if (way === 'ok') { if (active && top.element.contains(active)) active.click(); return; }
  if (active && active.type === 'range' && (way === 'left' || way === 'right')) {
    active.value = +active.value + (way === 'left' ? -1 : 1) * (+active.step || 1);
    active.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (active && active.tagName === 'SELECT' && (way === 'left' || way === 'right')) {
    active.selectedIndex = Math.max(0, Math.min(active.length - 1, active.selectedIndex + (way === 'left' ? -1 : 1)));
    active.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const all = [...top.element.querySelectorAll('button:not(:disabled), input, select, a[href]')].filter(e => e.offsetParent !== null);
  if (!active || !all.includes(active)) { if (all[0]) all[0].focus(); return; }
  const a = active.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const across = way === 'left' || way === 'right', sign = way === 'left' || way === 'up' ? -1 : 1;
  let best = null, least = Infinity;
  for (const e of all) {
    if (e === active) continue;
    const r = e.getBoundingClientRect();
    // From edge to edge along the way, and how far it lies to the side.
    const along = across ? (sign > 0 ? r.left - a.right : a.left - r.right) : sign > 0 ? r.top - a.bottom : a.top - r.bottom;
    if (along < -2) continue;
    const side = across ? Math.max(0, Math.abs(r.top + r.height / 2 - ay) - (r.height + a.height) / 2) : Math.max(0, Math.max(r.left - a.right, a.left - r.right));
    const middle = Math.abs(across ? r.top + r.height / 2 - ay : r.left + r.width / 2 - ax);
    const far = along + side * 4 + middle * 0.1;
    if (far < least) { least = far; best = e; }
  }
  // Text without a button nearby is scrolled.
  const page = top.element.querySelector('.scroll');
  if (page && !across && (!best || least > page.clientHeight * 0.6 || !page.contains(best))) {
    const before = page.scrollTop;
    page.scrollTop += sign * page.clientHeight * 0.4;
    if (page.scrollTop !== before) return;
  }
  if (best) {
    best.focus();
    if (best.scrollIntoView) best.scrollIntoView({ block: 'nearest' });
  }
}

const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
export function attachKeys() {
  addEventListener('keydown', e => {
    if (!current() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target, writes = t.tagName === 'INPUT' && t.type !== 'checkbox' && t.type !== 'range';
    if (e.key === 'Escape') { e.preventDefault(); back(); return; }
    const way = ARROWS[e.key];
    if (!way || (writes && (way === 'left' || way === 'right')) || t.tagName === 'SELECT' || (t.type === 'range' && (way === 'left' || way === 'right'))) return;
    e.preventDefault();
    steer(way);
  });
}

export function time(ms) {
  const s = Math.floor(ms / 1000), two = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${two(Math.floor(s / 3600))}:${two(Math.floor(s % 3600 / 60))}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

export async function copy(text, said) {
  try {
    await navigator.clipboard.writeText(text);
    note(said);
  } catch (e) {
    const field = h('input', { value: text, readOnly: true, 'data-first': true, 'aria-label': 'Text to copy' });
    const box = h('div', { class: 'box' }, h('label', { class: 'field' }, 'Copy this text:', field), button('Done', 'green', close));
    open(h('section', { class: 'screen center' }, box), { over: true });
    field.select();
  }
}
