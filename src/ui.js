// Screens and the ways to move through them: mouse, touch, keyboard and controller.
import { t, rtl } from './i18n.js';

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
  // The one on top, and those below as far as each lies over the next.
  let n = stack.length - 1;
  while (n > 0 && stack[n].over) n--;
  const shown = stack.slice(Math.max(0, n)).map(s => s.element);
  for (const s of holder().children) s.hidden = !shown.includes(s);
}

// element: a section.screen; back: what Escape does; over: the screen below stays visible; make: makes it again when the
// language changes.
export function open(element, { back = close, over = false, first, make } = {}) {
  if (element !== menu()) holder().append(element);
  const from = document.activeElement;
  stack.push({ element, back, over, from, make });
  visible();
  fit(element);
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

// Writes the open screens in the language that is used now. What was chosen and how far it was scrolled stays.
export function remake() {
  const controls = e => [...e.querySelectorAll('button, input, select, textarea, a[href]')];
  let focus = document.activeElement;
  stack.forEach((s, n) => {
    if (s.element === menu()) fit(s.element);
    if (!s.make) return;
    const old = s.element, page = old.querySelector('.scroll'), at = page && page.scrollTop, before = controls(old);
    s.element = s.make();
    const after = controls(s.element), same = e => (before.includes(e) ? after[before.indexOf(e)] : e), above = stack[n + 1];
    focus = same(focus);
    if (above) above.from = same(above.from);
    old.replaceWith(s.element);
    visible();
    fit(s.element);
    if (page) s.element.querySelector('.scroll').scrollTop = at;
  });
  if (focus && focus.isConnected) focus.focus({ preventScroll: true });
}

// Makes the letters smaller where a word is wider than its button or heading.
export function fit(root) {
  for (const e of root.querySelectorAll('.tiles button, .stack .b, .brand, .tools .b, .rules .field, .box h3, section:not(#editor) > .top h2, section:not(#editor) > .top > span, .center > h2, .result h2')) {
    e.style.fontSize = e.style.overflowWrap = '';
    if (!e.clientWidth) continue;
    let size = parseFloat(getComputedStyle(e).fontSize);
    while (e.scrollWidth > e.clientWidth && size > 11) e.style.fontSize = (size -= 1) + 'px';
    if (e.scrollWidth > e.clientWidth) e.style.overflowWrap = 'anywhere';
  }
  // A list shows one line only: it gets two columns if its longest choice doesn't fit in one.
  for (const e of root.querySelectorAll('.rules select')) {
    const { style, parentElement: label } = e;
    label.classList.remove('wide');
    if (!label.clientWidth) continue;
    style.width = 'max-content';
    const need = e.offsetWidth;
    style.width = '';
    label.classList.toggle('wide', need > label.clientWidth);
  }
}
const fitAll = () => { for (const s of stack) fit(s.element); };
addEventListener('resize', fitAll);
export function fitAgain() { fitAll(); if (document.fonts) document.fonts.ready.then(fitAll); }

export const back = () => { const top = current(); if (top) top.back(); };

export function screen(id, title, { full = true, right = [], onback } = {}, ...content) {
  return h('section', { id, class: 'screen' + (full ? ' full' : ''), role: 'dialog', 'aria-label': title },
    h('div', { class: 'top' }, button(t('Back'), 'grey', onback || (() => back())), h('h2', { dir: 'auto' }, title), right), ...content);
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
    const box = h('div', { class: 'box' }, h('h3', {}, title), h('p', { class: 'lines', dir: 'auto' }, text),
      h('div', { class: 'buttons' }, choices.map(([label, look, value], n) => button(label, look, () => done(value), { 'data-first': n === 0 }))));
    open(h('section', { class: 'screen center', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, box), { back: () => done(null), over: true });
  });
}

// Moves the focus to the nearest control in a direction.
export function steer(way) {
  const top = current();
  if (!top) return;
  const active = document.activeElement;
  if (way === 'back' || way === 'menu') { top.back(); return; }
  if (way === 'ok') { if (active && top.element.contains(active)) active.click(); return; }
  if (!['up', 'down', 'left', 'right'].includes(way)) return;
  if (active && active.type === 'range' && (way === 'left' || way === 'right')) {
    active.value = +active.value + ((way === 'left') !== rtl() ? -1 : 1) * (+active.step || 1);
    active.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (active && active.tagName === 'SELECT' && (way === 'left' || way === 'right')) {
    active.selectedIndex = Math.max(0, Math.min(active.length - 1, active.selectedIndex + (way === 'left' ? -1 : 1)));
    active.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const all = [...top.element.querySelectorAll('button:not(:disabled):not([aria-disabled=true]), input, select:not(#language-menu), textarea, a[href]')].filter(e => e.offsetParent !== null);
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
    if (far < least - 0.5) { least = far; best = e; } // of two that are equally near, the first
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
  let began = ''; // the key that was pressed while a screen was open
  addEventListener('keydown', e => {
    if (!e.repeat) began = current() ? e.code : '';
    if (!current() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target, writes = t.tagName === 'INPUT' && t.type !== 'checkbox' && t.type !== 'range';
    if (e.key === 'Escape') { e.preventDefault(); back(); return; }
    const way = ARROWS[e.key];
    if (!way || (writes && (way === 'left' || way === 'right')) || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || (t.type === 'range' && (way === 'left' || way === 'right'))) return;
    e.preventDefault();
    if (!e.repeat || began === e.code) steer(way); // not a key still held from the game
  });
}

// There is always one control that is chosen. The mouse chooses what it moves over, and a click beside the controls
// leaves the choice as it is.
export function attachPointer() {
  const writes = e => e && (e.tagName === 'TEXTAREA' || e.tagName === 'INPUT') && e.type !== 'checkbox' && e.type !== 'range';
  let x = -1, y = -1;
  addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen' || (e.clientX === x && e.clientY === y)) return; // what moved was the page
    x = e.clientX;
    y = e.clientY;
    if (e.buttons || !current() || writes(document.activeElement)) return;
    const over = e.target.closest && e.target.closest('button:not(:disabled):not([aria-disabled=true]), a[href], select:not(#language-menu), input[type=range]');
    if (over && over !== document.activeElement && current().element.contains(over) && !over.closest('#editor')) over.focus({ preventScroll: true });
  });
  addEventListener('focusout', e => {
    const old = e.target;
    if (e.relatedTarget || writes(old)) return;
    setTimeout(() => {
      const a = document.activeElement;
      if ((!a || a === document.body) && current() && current().element.contains(old)) old.focus({ preventScroll: true });
    });
  });
}

export function time(ms) {
  const s = Math.floor(ms / 1000), two = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${two(Math.floor(s / 3600))}:${two(Math.floor(s % 3600 / 60))}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

// text: a string, or a promise of one that never fails.
export async function copy(text, said) {
  try {
    // Safari lets a page copy only right after a tap, so it is given the promise and not what comes of it.
    if (typeof text !== 'string' && window.ClipboardItem && navigator.clipboard.write) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(s => new Blob([s], { type: 'text/plain' })) })]);
    else await navigator.clipboard.writeText(await text);
    note(said);
  } catch (e) {
    text = await text;
    const field = h('input', { value: text, readOnly: true, dir: 'ltr', 'data-first': true, 'aria-label': t('Text to copy') });
    const box = h('div', { class: 'box' }, h('label', { class: 'field' }, t('Copy this text:'), field), button(t('Done'), 'green', close));
    open(h('section', { class: 'screen center' }, box), { over: true });
    field.select();
  }
}
