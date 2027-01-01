import { home, site } from './files.js';
import * as ui from './ui.js';
import { h, button } from './ui.js';
import { KINDS, isWallCode } from './engine/items.js';
import { WIDTH, HEIGHT, LONGEST_TIME, MOST_MOVES, WIDEST_SIGHT, countDiamonds, cleanOptions } from './engine/level.js';
import { drawIcon, drawLevel, drawSmall } from './view/view.js';
import { openAny, download, map, showAccount } from './screens.js';
import { isLetter } from './input.js';
import * as share from './share.js';
import { levelCode } from './account.js';
import { t, tn } from './i18n.js';
import { itemName } from './names.js';

const PALETTE = ['', ...Object.values(KINDS).filter(k => k.code).map(k => k.name)];

const empty = () => {
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push(y === 0 || y === HEIGHT - 1 ? '5'.repeat(WIDTH) : '5' + ' '.repeat(WIDTH - 2) + '5');
  rows[1] = '5'.padEnd(15) + 'K'.padEnd(14) + '5';
  return { name: t('MYLEVEL'), hint: t('Good luck!'), message: t('Yay you completed the level!'), rows };
};

// Putting the same item on its place again turns it.
const TURNS = ['stickerlr stickertb', 'bouncerright bouncerdown bouncerleft bouncerup', 'sliderright sliderdown sliderleft sliderup',
  'rockyright rockydown rockyleft rockyup', 'clocker anticlocker', 'doorlr doorrl doorud doordu', 'timer3 timer4 timer5 timer6 timer7 timer8 timer9'].map(names => names.split(' '));
const turned = name => { const names = TURNS.find(names => names.includes(name)); return names && names[(names.indexOf(name) + 1) % names.length]; };

export class Editor {
  constructor(app) {
    this.app = app;
    this.level = null;
    this.saved = '';
    this.origin = null; // the saved level that was opened: { id } in the account, { name } in this browser
    this.item = 'kye';
    this.fit = null;
    this.cursor = null;
    this.erased = false; // at the cursor, where the chosen item is shown otherwise
    this.undone = [];
    this.done = [];
    this.origin = ''; // what the level was when it came into the editor
    this.first = null; // and as it was then, until a change was reported
  }

  open(level) {
    if (!this.level) {
      const { settings, mine } = this.app.store, draft = settings.draft && share.fromLink(String(settings.draft));
      this.set(draft || empty());
      if (draft && !mine.some(m => m.text === settings.draft) && settings.draft !== share.toLink(empty())) this.saved = '';
    }
    if (level) return this.leave(() => { this.set(level); this.came('built-in level'); this.show(); });
    this.came(this.untouched() ? 'empty level' : 'own draft');
    return this.show();
  }

  came(origin) {
    this.origin = origin;
    this.first = share.toLink(this.level);
  }

  // Whether there is only the empty level, whose texts are in the language in which it was made.
  untouched() {
    const plain = share.toLink(empty()), { draft } = this.app.store.settings;
    return (!this.level || share.toLink(this.level) === plain) && (!draft || draft === plain);
  }

  forget() {
    this.level = null;
    this.app.store.change(() => { delete this.app.store.settings.draft; });
  }

  set(level) {
    this.level = { ...level, rows: level.rows.slice() };
    this.saved = JSON.stringify(this.level);
    this.done = [];
    this.undone = [];
  }

  back() {
    this.app.left();
    ui.closeAll();
    ui.open(document.getElementById('menu'), { back: () => {} });
    this.show();
  }

  get shown() { return this.section && ui.current() && ui.current().element === this.section; }

  show() {
    const c = this.canvas = h('canvas', { tabindex: 0, 'data-first': true, 'aria-label': t('The level. Arrow keys move, Space puts the chosen item.') });
    const gem = h('canvas', { 'aria-hidden': 'true' });
    drawIcon(gem, this.app.sheet, 'diamond', 32);
    this.number = h('span', {});
    this.count = h('span', { class: 'count' }, gem, this.number);
    this.title = h('h2', { dir: 'auto' });
    this.now = h('span', { class: 'now' });
    this.buttons = {};
    const items = h('div', { id: 'items', role: 'toolbar', 'aria-label': t('Items') }, PALETTE.map(name => {
      const icon = h('canvas', {});
      if (name) drawIcon(icon, this.app.sheet, name, 32);
      const label = itemName(name);
      return this.buttons[name] = h('button', { type: 'button', title: label, 'aria-label': label, onclick: () => this.pick(name) }, icon);
    }));
    this.section = h('section', { id: 'editor', class: 'screen full', role: 'dialog', 'aria-label': t('Editor') },
      h('div', { class: 'top' }, button(t('Back'), 'grey', () => this.close()), this.title, this.now, this.count,
        h('div', { class: 'tools' }, button(t('New'), 'orange', () => this.fresh()), button(t('Open'), 'yellow', () => this.load()), button(t('Save'), 'blue', () => this.save()),
          button(t('Undo'), 'grey', () => this.undo()), button(t('Level options'), 'purple', () => this.menu()), button(t('Play'), 'green', () => this.play()))),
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
    for (const type of ['pointerup', 'pointercancel']) c.addEventListener(type, () => { if (drag) { drag = false; this.keep(); } });
    c.addEventListener('pointerleave', () => { if (!drag) this.point(null); });
    this.section.addEventListener('wheel', e => { if (e.target === c) this.turn(e.deltaY > 0 ? 1 : -1); }, { passive: true });
    this.section.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && isLetter(e, 'Z')) { e.preventDefault(); this.undo(e.shiftKey); return; }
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
    this.title.textContent = this.level.name || t('New level');
    const n = countDiamonds(this.level);
    this.number.textContent = tn(n, '{n} diamond', '{n} diamonds');
  }

  pick(name) {
    this.item = name;
    for (const n in this.buttons) this.buttons[n].setAttribute('aria-pressed', String(n === name));
    this.buttons[name].scrollIntoView({ block: 'nearest' });
    this.now.textContent = itemName(name);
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
    if (this.first === null || draft === this.first) return;
    this.first = null; // once is enough
    this.app.account.report('editor_changed', { reason: this.origin });
  }

  shared(how) { this.app.account.report('level_shared', { reason: how }); }

  copy() {
    this.shared('text');
    ui.copy(share.toK64(this.level), t('The level was copied.'));
  }

  play() {
    this.keep();
    removeEventListener('resize', this.fit);
    this.app.play({ ...this.level, rows: this.level.rows.slice() }, 'editor');
  }

  async leave(then) {
    if (this.level && JSON.stringify(this.level) !== this.saved && !await ui.ask(t('Unsaved changes'), t('The level in the editor has changes that are not saved.'), [[t('Keep it'), 'green', false], [t('Replace it'), 'orange', true]])) return;
    then();
  }

  replace(level, origin) {
    this.origin = null;
    this.set(level);
    this.came(origin);
    this.resize();
    this.info();
    this.keep();
  }

  fresh() { this.leave(() => this.replace(empty(), 'empty level')); }

  load() {
    const mine = button(t('My levels'), 'blue', () => { ui.close(); this.mine(); });
    this.leave(() => openAny(this.app, (level, how) => this.replace(level, how), mine));
  }

  // The levels in the player's account and those kept in this browser.
  mine() {
    const { store, account } = this.app, { mine } = store, list = h('div', { class: 'inner' });
    let stop = () => {}, online = [], state = account.user ? t('Loading…') : '';
    const row = (name, text, where, remove, origin) => {
      const picture = map();
      return [h('div', { class: 'level' },
        h('button', { type: 'button', onclick: () => { const l = share.fromLink(text); if (l) { ui.close(); this.replace(l, 'own level'); this.origin = origin; } } }, picture, h('span', { class: 't' }, h('b', { dir: 'auto' }, name), where && h('span', { class: 'when' }, where))),
        button(t('Delete'), 'orange', async () => {
          if (!await ui.ask(t('Delete the level?'), name, [[t('Keep'), 'green', false], [t('Delete'), 'orange', true]])) return;
          await remove();
          draw();
          const b = s.querySelector('button');
          if (b && ui.current() && ui.current().element === s) b.focus();
        })), picture, () => share.fromLink(text)];
    };
    const draw = () => {
      const rows = [
        ...online.map(o => [o, share.fromLink(o.text)]).filter(([, l]) => l).map(([o, l]) => row(l.name, o.text, t('In your account'), async () => {
          try { online = await account.levels({ delete: o.id }); } catch (e) { ui.note(t('That did not work. Please try again.')); }
        }, { id: o.id })),
        ...mine.map(m => row(m.name, m.text, account.user && t('In this browser'), () => store.change(() => { const n = mine.findIndex(x => x.name === m.name); if (n >= 0) mine.splice(n, 1); }), { name: m.name })),
      ];
      list.textContent = '';
      list.append(...(state ? [h('p', { role: 'status' }, state)] : []), ...rows.map(r => r[0]), ...(rows.length || state ? [] : [h('p', {}, t('Nothing saved yet.'))]));
      stop();
      stop = drawSmall(this.app.sheet, list.parentElement, rows);
    };
    const s = ui.screen('mine', t('My levels'), {}, h('div', { class: 'scroll' }, list));
    draw();
    ui.open(s, { back: () => { ui.close(); this.resize(); } });
    if (account.user) account.levels().then(l => { online = l; state = ''; }, () => { state = t('The levels in your account could not be loaded.'); }).then(() => { if (s.isConnected) draw(); });
  }

  // A level with other content is saved already, under this name or as the one that was opened. True: it gives way,
  // 'new': both stay, and this one gets a name that taken() doesn't know yet.
  async over(name, taken) {
    const how = await ui.ask(t('Replace the level?'), t('There is already a level called {name}.', { name }), [[t('Keep it'), 'green', false], [t('Save as new'), 'blue', 'new'], [t('Replace it'), 'orange', true]]);
    if (how !== 'new') return how;
    if (taken(this.level.name)) {
      // "MAZE" becomes "MAZE 2", and "MAZE 2" becomes "MAZE 3". A name that has no room for the number gets shorter.
      let base = this.level.name.replace(/ \d+$/, ''), next;
      const named = n => share.clean({ ...this.level, name: `${base} ${n}` }).name;
      while (base && !named(2).endsWith(' 2')) base = base.slice(0, -1).trim();
      for (let n = 2; taken(next = named(n)); n++);
      this.level.name = next;
      this.info();
      this.keep();
    }
    return how;
  }

  // The one in the account that has the name of this level.
  async same() {
    const name = this.level.name.toLowerCase();
    return (await this.app.account.levels()).find(o => { const l = share.fromLink(o.text); return l && l.name.toLowerCase() === name; });
  }

  // Under the name of the level, like those in the browser. tick: the box for sharing it, known: when that shows what was chosen before.
  async keepOnline(tick, known) {
    const { account } = this.app, { level } = this, box = ui.current().element;
    if (!level.name) { ui.note(t('Give the level a name first.')); return; }
    if (this.busy) return;
    this.busy = true;
    try {
      await known;
      const list = (await account.levels()).map(o => ({ ...o, level: share.fromLink(o.text) })).filter(o => o.level);
      const named = name => list.find(o => o.level.name.toLowerCase() === name.toLowerCase());
      // The one of this name, else the one that was opened and has got another name since.
      let had = named(level.name) || (this.origin && list.find(o => o.id === this.origin.id));
      if (!box.isConnected) return; // closed in the meantime
      if (had && had.text !== levelCode(level)) {
        const how = await this.over(had.level.name, named);
        if (!how || this.level !== level) return;
        if (how === 'new') had = null;
      }
      const now = await account.levels({ save: levelCode(level), share: tick.checked, ...(had && { id: had.id }) });
      if (this.level === level) {
        this.saved = JSON.stringify(level);
        const one = now.find(o => o.text === levelCode(level));
        this.origin = one ? { id: one.id } : null;
      }
      account.report('editor_saved', { reason: 'account' });
      if (ui.current() && ui.current().element === box) ui.close();
      ui.note(t('Saved in your account, under Open, My levels.'));
    } catch (e) {
      ui.note(e.message === 'full' ? t('Your account has no room for another level. Delete one under Open, My levels.') : t('The level could not be saved in your account. Please try again.'));
    } finally { this.busy = false; }
  }

  // The level is kept somewhere else. If the box is ticked it goes to the site as well: into the account, or without one on its own.
  async passOn(tick, known) {
    if (!tick.checked) return ui.close();
    if (this.app.account.user) return this.keepOnline(tick, known);
    ui.close();
    try {
      await this.app.account.shareLevel(this.level);
      ui.note(t('Saved, and sent for the Community Levels page.'));
    } catch (e) { ui.note(t('Saved, but it could not be sent for the Community Levels page. Please try again.')); }
  }

  async keepHere(tick, known) {
    const { store } = this.app, { mine } = store, entry = { name: this.level.name, text: share.toLink(this.level) };
    if (!entry.name) { ui.note(t('Give the level a name first.')); return; }
    if (!await ui.ask(t('Keep it only in this browser?'), t('It can get lost, for example when the browser\'s data is cleared, and your other devices don\'t have it.'), [[t('Cancel'), 'grey', false], [t('Keep in this browser'), 'orange', true]])) return;
    const named = name => mine.findIndex(m => m.name.toLowerCase() === name.toLowerCase());
    // The one of this name, else the one that was opened and has got another name since.
    let had = () => (named(entry.name) >= 0 ? named(entry.name) : this.origin && this.origin.name ? named(this.origin.name) : -1);
    if (had() >= 0 && mine[had()].text !== entry.text) {
      const how = await this.over(mine[had()].name, name => named(name) >= 0);
      if (!how) return;
      Object.assign(entry, { name: this.level.name, text: share.toLink(this.level) });
      if (how === 'new') had = () => -1;
    }
    if (!store.change(() => { if (had() >= 0) mine[had()] = entry; else mine.push(entry); })) { ui.note(t('This browser could not keep the level. Save it as a file instead.')); return; }
    this.saved = JSON.stringify(this.level);
    this.origin = { name: entry.name };
    this.app.account.report('editor_saved', { reason: 'browser' });
    ui.note(t('Saved in this browser, under Open, My levels.'));
    await this.passOn(tick, known);
  }

  // The account comes first, wherever there is one.
  save() {
    const { level } = this, { account } = this.app, signIn = !account.user && account.providers.length > 0, online = account.user || signIn;
    const tick = h('input', { type: 'checkbox', onchange: () => { touched = true; } });
    let touched = false;
    // The box says what was chosen for the level before.
    const known = account.user && level.name ? this.same().then(had => { if (had && !touched) tick.checked = !!had.share; }, () => {}) : null;
    const file = () => {
      if (tick.checked && !level.name) { ui.note(t('Give the level a name first.')); return; }
      download(share.fileName(level.name) + '.k64', share.toK64(level) + '\n');
      this.shared('.k64 file');
      this.saved = JSON.stringify(level);
      this.passOn(tick, known);
    };
    ui.open(h('section', { id: 'save', class: 'screen center', role: 'dialog', 'aria-label': t('Save the level') }, h('div', { class: 'box' },
      h('h3', {}, t('Save the level')),
      account.reached && !site && h('label', { class: 'tick' }, tick, h('span', {}, t('Allow this level to be shared in an upcoming Community Levels page'))),
      h('div', { class: 'stack' },
        online && (account.user ? button(t('Save in your account'), 'green', () => this.keepOnline(tick, known), { 'data-first': true })
          : button(t('Sign in to save in your account'), 'green', () => { this.keep(); ui.close(); showAccount(this.app); }, { 'data-first': true })),
        button(t('Save as file'), online ? 'blue' : 'green', file, { 'data-first': !online }),
        button(t('Keep in this browser'), 'yellow', () => this.keepHere(tick, known)),
        button(t('Cancel'), 'grey', ui.close)))), { over: true });
  }

  // The level's texts and rules.
  menu() {
    const field = (name, label) => h('label', { class: 'field' }, label, h('input', { type: 'text', dir: 'auto', maxLength: 300, value: this.level[name], autocomplete: 'off', oninput: e => { this.level[name] = share.clean({ ...this.level, [name]: e.target.value })[name]; this.info(); } }));
    const options = this.level.options || {};
    const choice = (value, list) => h('select', { onchange: () => rules() }, list.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
    const time = h('input', { type: 'number', min: 0, max: LONGEST_TIME, placeholder: t('None'), value: options.time || '', oninput: () => rules() });
    const end = choice(options.survive ? 'win' : 'lose', [['lose', t('Kye loses')], ['win', t('Kye wins')]]);
    const lives = choice(String(options.lives === undefined ? 3 : options.lives), [['1', '1'], ['3', '3'], ['0', t('Unlimited')]]);
    const count = (name, most, none) => h('input', { type: 'number', min: 0, max: most, placeholder: none, value: options[name] || '', oninput: () => rules() });
    const moves = count('moves', MOST_MOVES, t('None')), sight = count('sight', WIDEST_SIGHT, t('All'));
    const about = h('p', { class: 'soft' });
    const rules = () => {
      const now = cleanOptions({ time: Math.min(LONGEST_TIME, +time.value), survive: end.value === 'win', lives: +lives.value, moves: Math.min(MOST_MOVES, +moves.value), sight: Math.min(WIDEST_SIGHT, +sight.value) });
      if (now) this.level.options = now; else delete this.level.options;
      end.disabled = !(now && now.time);
      const wins = now && now.survive, none = !countDiamonds(this.level);
      about.textContent = !wins ? (none ? t('There are no diamonds: the level can be played, but not completed.') : '')
        : [none ? t('Kye has to survive until the time is over.') : t('Kye has to survive until the time is over, or collect every diamond.'), now.moves ? t('When no moves are left, Kye stands still.') : ''].join(' ').trim();
    };
    rules();
    const close = () => { this.keep(); ui.close(); this.resize(); };
    ui.open(h('section', { id: 'level-menu', class: 'screen center', role: 'dialog', 'aria-label': t('Level options') }, h('div', { class: 'box' },
      h('h3', {}, t('Level options')),
      h('div', { class: 'texts' }, field('name', t('Name')), field('hint', t('Hint')), field('message', t('Text at the end'))),
      h('div', { class: 'rules' }, h('label', { class: 'field' }, t('Time limit (seconds)'), time), h('label', { class: 'field' }, t('When the time is over'), end), h('label', { class: 'field' }, t('Lives'), lives),
        h('label', { class: 'field' }, t('Move limit'), moves), h('label', { class: 'field' }, t('Visible squares'), sight)),
      about,
      h('div', { class: 'buttons' },
        button(t('Done'), 'green', close, { 'data-first': true }),
        button(t('Copy a link'), 'purple', () => { this.shared('link'); ui.copy(home() + '#level=' + share.toLink(this.level), t('The link was copied.')); }),
        button(t('Copy as K64'), 'purple', () => this.copy())))), { back: close, over: true });
  }
}
