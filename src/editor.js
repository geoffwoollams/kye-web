import * as ui from './ui.js';
import { h, button } from './ui.js';
import { KINDS, isWallCode } from './engine/items.js';
import { WIDTH, HEIGHT, countDiamonds } from './engine/level.js';
import { drawIcon, drawLevel } from './view/view.js';
import { openAny } from './screens.js';
import * as share from './share.js';

const PALETTE = ['', ...Object.values(KINDS).filter(k => k.code).map(k => k.name)];

const empty = () => {
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push(y === 0 || y === HEIGHT - 1 ? '5'.repeat(WIDTH) : '5' + ' '.repeat(WIDTH - 2) + '5');
  rows[1] = '5'.padEnd(15) + 'K'.padEnd(14) + '5';
  return { name: 'MYLEVEL', hint: 'Good luck!', message: 'Yay you completed the level!', rows };
};

// Putting the same item on its place again turns it.
const TURNS = ['stickerlr stickertb', 'bouncerright bouncerdown bouncerleft bouncerup', 'sliderright sliderdown sliderleft sliderup',
  'rockyright rockydown rockyleft rockyup', 'clocker anticlocker', 'doorlr doorrl doorud doordu', 'timer3 timer4 timer5 timer6 timer7 timer8 timer9'].map(t => t.split(' '));
const turned = name => { const t = TURNS.find(names => names.includes(name)); return t && t[(t.indexOf(name) + 1) % t.length]; };

export class Editor {
  constructor(app) {
    this.app = app;
    this.level = null;
    this.saved = '';
    this.item = 'kye';
    this.fit = null;
    this.cursor = null;
    this.erased = false; // at the cursor, where the chosen item is shown otherwise
    this.undone = [];
    this.done = [];
  }

  open(level) {
    if (!this.level) {
      const { settings, mine } = this.app.store, draft = settings.draft && share.fromLink(String(settings.draft));
      this.set(draft || empty());
      if (draft && !mine.some(m => m.text === settings.draft) && settings.draft !== share.toLink(empty())) this.saved = '';
    }
    if (level) return this.leave(() => { this.set(level); this.show(); });
    return this.show();
  }

  set(level) {
    this.level = { ...level, rows: level.rows.slice() };
    this.saved = JSON.stringify(this.level);
    this.done = [];
    this.undone = [];
  }

  back() {
    ui.closeAll();
    ui.open(document.getElementById('menu'), { back: () => {} });
    this.show();
  }

  get shown() { return this.section && ui.current() && ui.current().element === this.section; }

  show() {
    const c = this.canvas = h('canvas', { tabindex: 0, 'data-first': true, 'aria-label': 'The level. Arrow keys move, Space puts the chosen item.' });
    this.count = h('span', {});
    this.title = h('h2', {});
    this.now = h('span', { class: 'now' });
    this.buttons = {};
    const items = h('div', { id: 'items', role: 'toolbar', 'aria-label': 'Items' }, PALETTE.map(name => {
      const icon = h('canvas', {});
      if (name) drawIcon(icon, this.app.sheet, name, 32);
      const label = name ? KINDS[name].nice : 'Eraser';
      return this.buttons[name] = h('button', { type: 'button', title: label, 'aria-label': label, onclick: () => this.pick(name) }, icon);
    }));
    this.section = h('section', { id: 'editor', class: 'screen full', role: 'dialog', 'aria-label': 'Editor' },
      h('div', { class: 'top' }, button('Back', 'grey', () => this.close()), this.title, this.count, this.now, h('span', {}, '\u00a0'), button('Undo', 'grey', () => this.undo()), h('span', {}, '\u00a0'), button('Level', 'yellow', () => this.menu()), h('span', {}, '\u00a0'), button('Play', 'green', () => this.play())),
      h('div', { class: 'area' }, c), items);
    let drag = false;
    const at = e => {
      const r = c.getBoundingClientRect();
      return { x: Math.floor((e.clientX - r.left) / r.width * WIDTH), y: Math.floor((e.clientY - r.top) / r.height * HEIGHT) };
    };
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      e.preventDefault();
      c.focus({ preventScroll: true });
      c.setPointerCapture(e.pointerId);
      this.remember();
      drag = e.button === 2 ? 'clear' : 'put';
      this.point(e.pointerType === 'mouse' ? at(e) : null);
      this.put(at(e), drag, true);
    });
    c.addEventListener('pointermove', e => {
      const p = at(e);
      this.point(e.pointerType === 'mouse' ? p : null);
      if (drag) this.put(p, drag);
    });
    for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, () => { if (drag) { drag = false; this.keep(); } });
    c.addEventListener('pointerleave', () => { if (!drag) this.point(null); });
    this.section.addEventListener('wheel', e => { if (e.target === c) this.turn(e.deltaY > 0 ? 1 : -1); }, { passive: true });
    this.section.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); this.undo(e.shiftKey); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const way = { KeyW: 'up', KeyA: 'left', KeyS: 'down', KeyD: 'right' }[e.code];
      if (e.code === 'KeyP') this.play();
      else if (e.code === 'KeyK') this.copy();
      else if (e.key === 'PageDown' || e.key === 'PageUp') this.turn(e.key === 'PageDown' ? 1 : -1);
      else if (e.target !== c) return;
      else if (e.key === 'Tab') this.turn(e.shiftKey ? -1 : 1);
      else if (way) this.steer(way);
      else if (e.key.startsWith('Arrow')) this.steer(e.key.slice(5).toLowerCase());
      else if (e.key === ' ' || e.key === 'Enter') this.stamp('put');
      else if (e.key === 'Delete' || e.key === 'Backspace') this.stamp('clear');
      else return;
      e.preventDefault();
    });
    removeEventListener('resize', this.fit);
    this.fit = () => this.resize();
    addEventListener('resize', this.fit);
    ui.open(this.section, { first: c, back: () => this.menu() });
    this.pick(this.item);
    this.resize();
    this.info();
  }

  close() {
    removeEventListener('resize', this.fit);
    this.keep();
    ui.close();
  }

  resize() {
    const area = this.canvas.parentElement.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    if (!area.width) return; // another screen is in front
    const s = this.size = Math.max(6, Math.floor(Math.min((area.width - 4) * ratio / WIDTH, (area.height - 4) * ratio / HEIGHT)));
    this.canvas.width = s * WIDTH;
    this.canvas.height = s * HEIGHT;
    this.canvas.style.width = s * WIDTH / ratio + 'px';
    this.canvas.style.height = s * HEIGHT / ratio + 'px';
    this.draw();
  }

  draw(only) {
    const ctx = this.canvas.getContext('2d'), s = this.size;
    const c = this.cursor, here = c && (!only || (only.x === c.x && only.y === c.y));
    drawLevel(ctx, this.app.sheet, this.level, s, only);
    if (here && !this.erased && this.allowed(c)) drawLevel(ctx, this.app.sheet, { rows: { [c.y]: { [c.x]: this.item ? KINDS[this.item].code : ' ' } } }, s, c);
    ctx.strokeStyle = 'rgba(0, 0, 0, .13)';
    ctx.lineWidth = 1;
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (!only || (only.x === x && only.y === y)) ctx.strokeRect(x * s + 0.5, y * s + 0.5, s - 1, s - 1);
    if (here) {
      const w = Math.max(2, Math.round(s / 8));
      ctx.strokeStyle = '#1c7c00';
      ctx.lineWidth = w;
      ctx.strokeRect(c.x * s + w / 2, c.y * s + w / 2, s - w, s - w);
    }
  }

  point(p) {
    const old = this.cursor;
    if (p && (p.x < 0 || p.y < 0 || p.x >= WIDTH || p.y >= HEIGHT)) p = null;
    if ((old && old.x) === (p && p.x) && (old && old.y) === (p && p.y)) return;
    this.cursor = p;
    this.erased = false;
    if (old) this.draw(old);
    if (p) this.draw(p);
  }

  info() {
    this.title.textContent = this.level.name || 'New level';
    this.count.textContent = '◆ ' + countDiamonds(this.level);
  }

  pick(name) {
    this.item = name;
    for (const n in this.buttons) this.buttons[n].setAttribute('aria-pressed', String(n === name));
    this.buttons[name].scrollIntoView({ block: 'nearest' });
    this.now.textContent = name ? KINDS[name].nice : 'Eraser';
    this.erased = false;
    if (this.cursor && this.size) this.draw(this.cursor);
  }

  turn(way) { this.pick(PALETTE[(PALETTE.indexOf(this.item) + way + PALETTE.length) % PALETTE.length]); }

  // For arrow keys and controllers. Returns whether the editor used it.
  steer(way) {
    if (!this.shown) return false;
    if (way === 'before' || way === 'after') this.turn(way === 'after' ? 1 : -1);
    else if (way === 'menu') this.menu();
    else if (document.activeElement !== this.canvas) return false;
    else if (way === 'ok' || way === 'put') this.stamp('put');
    else if (way === 'back' || way === 'erase') this.stamp('clear');
    else {
      const c = this.cursor || { x: 15, y: 1 }, dx = { left: -1, right: 1 }[way] || 0, dy = { up: -1, down: 1 }[way] || 0;
      if (c.y === 0 && dy < 0 && this.cursor) { ui.steer('up'); return true; }
      this.point({ x: Math.min(WIDTH - 1, Math.max(0, c.x + dx)), y: Math.min(HEIGHT - 1, Math.max(0, c.y + dy)) });
    }
    return true;
  }

  stamp(how) {
    if (!this.cursor) return;
    this.remember();
    this.put(this.cursor, how, true);
    this.keep();
  }

  // On the border only walls can be put, or taken away.
  allowed({ x, y }) {
    const border = x === 0 || y === 0 || x === WIDTH - 1 || y === HEIGHT - 1;
    return !border || (this.item !== '' && isWallCode(KINDS[this.item].code));
  }

  // again: the same item once more turns it.
  put({ x, y }, how, again) {
    if (!(x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT)) return;
    if (!this.allowed({ x, y })) return;
    let code = how === 'clear' || !this.item ? ' ' : KINDS[this.item].code;
    if (this.level.rows[y][x] === code) {
      const next = again && how === 'put' && turned(this.item);
      if (!next) return;
      this.pick(next);
      code = KINDS[next].code;
    }
    this.erased = how === 'clear';
    const write = (cx, cy, c) => {
      const r = this.level.rows[cy];
      this.level.rows[cy] = r.slice(0, cx) + c + r.slice(cx + 1);
      this.draw({ x: cx, y: cy });
    };
    if (code === 'K') this.level.rows.forEach((r, cy) => { const cx = r.indexOf('K'); if (cx >= 0) write(cx, cy, ' '); });
    write(x, y, code);
    this.info();
  }

  remember() {
    this.done.push(this.level.rows.slice());
    if (this.done.length > 200) this.done.shift();
    this.undone = [];
  }

  undo(redo) {
    const from = redo === true ? this.undone : this.done, to = redo === true ? this.done : this.undone;
    const now = this.level.rows.join('');
    let rows = from.pop();
    while (rows && rows.join('') === now) rows = from.pop();
    if (!rows) return;
    to.push(this.level.rows);
    this.level.rows = rows;
    this.draw();
    this.info();
    this.keep();
  }

  // The level that is being made survives closing the page.
  keep() {
    const draft = share.toLink(this.level);
    this.app.store.change(() => { this.app.store.settings.draft = draft; });
  }

  copy() { if (this.ready()) ui.copy(share.toK64(this.level), 'The level was copied.'); }

  ready() {
    if (countDiamonds(this.level)) return true;
    ui.note('The level needs at least one diamond.');
    return false;
  }

  play() {
    if (!this.ready()) return;
    this.keep();
    removeEventListener('resize', this.fit);
    this.app.play({ ...this.level, rows: this.level.rows.slice() }, 'editor');
  }

  async leave(then) {
    if (this.level && JSON.stringify(this.level) !== this.saved && !await ui.ask('Unsaved changes', 'The level in the editor has changes that are not saved.', [['Keep it', 'green', false], ['Replace it', 'orange', true]])) return;
    then();
  }

  menu() {
    const { app } = this, field = (name, label) => h('label', { class: 'field' }, label, h('input', { type: 'text', maxLength: 300, value: this.level[name], autocomplete: 'off', oninput: e => { this.level[name] = share.clean({ ...this.level, [name]: e.target.value })[name]; this.info(); } }));
    const close = () => { this.keep(); ui.close(); this.resize(); };
    const replace = level => { this.set(level); this.draw(); this.info(); this.keep(); };
    const mine = app.store.mine;
    const saveHere = async () => {
      if (!this.level.name) return ui.note('Give the level a name first.');
      const old = mine.findIndex(m => m.name.toLowerCase() === this.level.name.toLowerCase());
      if (old >= 0 && mine[old].text !== share.toLink(this.level) && !await ui.ask('Replace it?', `There is already a level called ${this.level.name}.`, [['Keep it', 'green', false], ['Replace', 'orange', true]])) return undefined;
      const entry = { name: this.level.name, text: share.toLink(this.level) };
      const kept = app.store.change(() => {
        const now = mine.findIndex(m => m.name.toLowerCase() === entry.name.toLowerCase());
        if (now >= 0) mine[now] = entry; else mine.push(entry);
      });
      if (!kept) return ui.note('This browser does not keep it. Use "Save as .kye" instead.');
      this.saved = JSON.stringify(this.level);
      close();
      return ui.note('Saved in this browser.');
    };
    const list = () => {
      const s = ui.screen('mine', 'My levels', {}, h('div', { class: 'scroll' }, h('div', { class: 'inner' }, mine.length ? mine.map(m => {
        const row = h('div', { class: 'level' },
          h('button', { type: 'button', onclick: () => this.leave(() => { const l = share.fromLink(m.text); if (l) { ui.close(); close(); replace(l); } }) }, h('span', { class: 't' }, h('b', {}, m.name))),
          button('Delete', 'orange', async () => { if (await ui.ask('Delete it?', m.name, [['Keep', 'green', false], ['Delete', 'orange', true]])) { app.store.change(() => { const n = mine.findIndex(x => x.name === m.name); if (n >= 0) mine.splice(n, 1); }); row.remove(); } }));
        return row;
      }) : h('p', {}, 'Nothing saved yet.'))));
      ui.open(s, { back: () => { ui.close(); this.resize(); } });
    };
    const download = levels => {
      const url = URL.createObjectURL(new Blob([share.toFile(levels)], { type: 'text/plain' }));
      h('a', { href: url, download: (this.level.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'level') + '.kye' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      this.saved = JSON.stringify(this.level);
    };
    ui.open(h('section', { id: 'level-menu', class: 'screen center', role: 'dialog', 'aria-label': 'Level' }, h('div', { class: 'box' },
      field('name', 'Name'), field('hint', 'Hint'), field('message', 'Text at the end'),
      h('div', { class: 'buttons' },
        button('Save', 'green', saveHere), button('My levels', 'blue', list),
        button('Copy a link', 'purple', () => this.ready() && ui.copy(location.origin + location.pathname + '#level=' + share.toLink(this.level), 'The link was copied.')),
        button('Copy as K64', 'purple', () => this.copy()),
        button('Save as .kye', 'yellow', () => this.ready() && download([this.level])),
        button('Open', 'yellow', () => this.leave(() => openAny(app, level => { close(); replace(level); }))),
        button('New', 'orange', () => this.leave(() => { close(); replace(empty()); })),
        button('Main menu', 'grey', () => { ui.close(); this.close(); }),
        button('Done', 'grey', close, { 'data-first': true })))), { back: close, over: true });
  }
}
