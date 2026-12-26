import * as ui from './ui.js';
import { h, button } from './ui.js';
import { KINDS, isWallCode } from './engine/items.js';
import { WIDTH, HEIGHT, LONGEST_TIME, MOST_MOVES, WIDEST_SIGHT, countDiamonds, cleanOptions, optionTexts } from './engine/level.js';
import { drawIcon, drawLevel } from './view/view.js';
import { openAny, download } from './screens.js';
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
    const gem = h('canvas', { 'aria-hidden': 'true' });
    drawIcon(gem, this.app.sheet, 'diamond', 32);
    this.number = h('span', {});
    this.count = h('span', { class: 'count' }, gem, this.number);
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
      h('div', { class: 'top' }, button('Back', 'grey', () => this.close()), this.title, this.now, this.count,
        h('div', { class: 'tools' }, button('New', 'orange', () => this.fresh()), button('Open', 'yellow', () => this.load()), button('Save', 'blue', () => this.save()),
          button('Undo', 'grey', () => this.undo()), button('Level options', 'purple', () => this.menu()), button('Play', 'green', () => this.play()))),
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
    const n = countDiamonds(this.level);
    this.number.textContent = n + (n === 1 ? ' diamond' : ' diamonds');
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

  copy() { ui.copy(share.toK64(this.level), 'The level was copied.'); }

  play() {
    this.keep();
    removeEventListener('resize', this.fit);
    this.app.play({ ...this.level, rows: this.level.rows.slice() }, 'editor');
  }

  async leave(then) {
    if (this.level && JSON.stringify(this.level) !== this.saved && !await ui.ask('Unsaved changes', 'The level in the editor has changes that are not saved.', [['Keep it', 'green', false], ['Replace it', 'orange', true]])) return;
    then();
  }

  replace(level) {
    this.set(level);
    this.resize();
    this.info();
    this.keep();
  }

  fresh() { this.leave(() => this.replace(empty())); }

  load() {
    const mine = button('My levels', 'blue', () => { ui.close(); this.mine(); });
    this.leave(() => openAny(this.app, level => this.replace(level), mine));
  }

  // The levels kept in this browser.
  mine() {
    const { store } = this.app, { mine } = store, list = h('div', { class: 'inner' });
    const draw = () => {
      list.textContent = '';
      list.append(...(mine.length ? mine.map(m => h('div', { class: 'level' },
        h('button', { type: 'button', onclick: () => { const l = share.fromLink(m.text); if (l) { ui.close(); this.replace(l); } } }, h('span', { class: 't' }, h('b', {}, m.name))),
        button('Delete', 'orange', async () => {
          if (!await ui.ask('Delete it?', m.name, [['Keep', 'green', false], ['Delete', 'orange', true]])) return;
          store.change(() => { const n = mine.findIndex(x => x.name === m.name); if (n >= 0) mine.splice(n, 1); });
          draw();
          const b = s.querySelector('button');
          if (b) b.focus();
        }))) : [h('p', {}, 'Nothing saved yet.')]));
    };
    draw();
    const s = ui.screen('mine', 'My levels', {}, h('div', { class: 'scroll' }, list));
    ui.open(s, { back: () => { ui.close(); this.resize(); } });
  }

  async keepHere() {
    const { store } = this.app, { mine } = store, entry = { name: this.level.name, text: share.toLink(this.level) };
    if (!entry.name) { ui.note('Give the level a name first.'); return; }
    const same = () => mine.findIndex(m => m.name.toLowerCase() === entry.name.toLowerCase());
    if (same() >= 0 && mine[same()].text !== entry.text && !await ui.ask('Replace it?', `There is already a level called ${entry.name}.`, [['Keep it', 'green', false], ['Replace', 'orange', true]])) return;
    if (!store.change(() => { if (same() >= 0) mine[same()] = entry; else mine.push(entry); })) { ui.note('This browser does not keep it. Save it as a file instead.'); return; }
    this.saved = JSON.stringify(this.level);
    ui.close();
    ui.note('Saved in this browser, under Open, My levels.');
  }

  save() {
    const { level } = this;
    const file = (type, text) => {
      download(share.fileName(level.name) + type, text);
      if (type === '.k64' || !level.options) this.saved = JSON.stringify(level);
      ui.close();
    };
    const old = async () => {
      if (!level.options) return file('.kye', share.toFile([level]));
      ui.close();
      const go = await ui.ask('Save without the level options?', `A .kye file cannot hold them. Left out will be: ${optionTexts(level.options).join(', ')}.${countDiamonds(level) ? '' : ' Without them the level cannot be completed.'}`,
        [['Save as .k64', 'green', 'k64'], ['Save as .kye', 'orange', 'kye'], ['Cancel', 'grey', '']]);
      if (go) download(share.fileName(level.name) + '.' + go, go === 'k64' ? share.toK64(level) + '\n' : share.toFile([level]));
      if (go === 'k64') this.saved = JSON.stringify(level);
    };
    ui.open(h('section', { id: 'save', class: 'screen center', role: 'dialog', 'aria-label': 'Save the level' }, h('div', { class: 'box' },
      h('h3', {}, 'Save the level'),
      h('div', { class: 'stack' },
        button('Save as .k64', 'green', () => file('.k64', share.toK64(level) + '\n'), { 'data-first': true }),
        button('Keep in this browser', 'blue', () => this.keepHere()),
        button('Save as .kye (legacy)', 'yellow', old),
        button('Cancel', 'grey', ui.close)))), { over: true });
  }

  // The level's texts and rules.
  menu() {
    const field = (name, label) => h('label', { class: 'field' }, label, h('input', { type: 'text', maxLength: 300, value: this.level[name], autocomplete: 'off', oninput: e => { this.level[name] = share.clean({ ...this.level, [name]: e.target.value })[name]; this.info(); } }));
    const options = this.level.options || {};
    const choice = (value, list) => h('select', { onchange: () => rules() }, list.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
    const time = h('input', { type: 'number', min: 0, max: LONGEST_TIME, placeholder: 'None', value: options.time || '', oninput: () => rules() });
    const end = choice(options.survive ? 'win' : 'lose', [['lose', 'Kye loses'], ['win', 'Kye wins']]);
    const lives = choice(String(options.lives === undefined ? 3 : options.lives), [['1', '1'], ['3', '3'], ['0', 'Unlimited']]);
    const count = (name, most, none) => h('input', { type: 'number', min: 0, max: most, placeholder: none, value: options[name] || '', oninput: () => rules() });
    const moves = count('moves', MOST_MOVES, 'None'), sight = count('sight', WIDEST_SIGHT, 'All');
    const about = h('p', { class: 'soft' });
    const rules = () => {
      const now = cleanOptions({ time: Math.min(LONGEST_TIME, +time.value), survive: end.value === 'win', lives: +lives.value, moves: Math.min(MOST_MOVES, +moves.value), sight: Math.min(WIDEST_SIGHT, +sight.value) });
      if (now) this.level.options = now; else delete this.level.options;
      end.disabled = !(now && now.time);
      const wins = now && now.survive, none = !countDiamonds(this.level);
      about.textContent = wins ? (none ? 'Kye has to survive until the time is over.' : 'Kye has to survive until the time is over, or collect every diamond.') + (now.moves ? ' Without moves left Kye stands still.' : '') : none ? 'There are no diamonds: the level can be played, but not completed.' : '';
    };
    rules();
    const close = () => { this.keep(); ui.close(); this.resize(); };
    ui.open(h('section', { id: 'level-menu', class: 'screen center', role: 'dialog', 'aria-label': 'Level options' }, h('div', { class: 'box' },
      h('h3', {}, 'Level options'),
      h('div', { class: 'texts' }, field('name', 'Name'), field('hint', 'Hint'), field('message', 'Text at the end')),
      h('div', { class: 'rules' }, h('label', { class: 'field' }, 'Time limit (seconds)', time), h('label', { class: 'field' }, 'When it is over', end), h('label', { class: 'field' }, 'Lives', lives),
        h('label', { class: 'field' }, 'Move limit', moves), h('label', { class: 'field' }, 'Visible squares', sight)),
      about,
      h('div', { class: 'buttons' },
        button('Done', 'green', close, { 'data-first': true }),
        button('Copy a link', 'purple', () => ui.copy(location.origin + location.pathname + '#level=' + share.toLink(this.level), 'The link was copied.')),
        button('Copy as K64', 'purple', () => this.copy())))), { back: close, over: true });
  }
}
