import { site, home, events } from './files.js';
import * as ui from './ui.js';
import { h, button, fill } from './ui.js';
import { drawIcon, drawSmall } from './view/view.js';
import { parseLevel } from './engine/level.js';
import { DEFAULT_KEYS } from './input.js';
import { NAMES, machine } from './account.js';
import { PER_SKIP, CHEATS } from './store.js';
import * as share from './share.js';
import * as sound from './sound.js';
import * as replays from './replay.js';
import * as i18n from './i18n.js';
import { t, tn, say, parts } from './i18n.js';
import { THINGS } from './names.js';

// The small picture of a level in a list. It says nothing that the name beside it doesn't.
export const map = () => h('canvas', { class: 'map', width: 0, height: 0, 'aria-hidden': 'true' });

// ---- The list of levels -------------------------------------------------------------------------------------------

export function showLevels(app) {
  const { store, keys } = app, list = h('div', { class: 'inner' }), watched = new Set(replays.kept().map(r => r.key));
  const rows = keys.map((key, n) => {
    const text = app.levels[key], a = text.indexOf('\n'), title = text.slice(0, a), hint = text.slice(a + 1, text.indexOf('\n', a + 1));
    const open = store.unlocked(key), best = store.time(key), picture = map();
    const row = h('div', { class: 'level' + (open ? '' : ' locked') },
      h('button', { type: 'button', 'aria-disabled': open ? null : 'true', onclick: () => (store.unlocked(key) ? app.playKey(key) : ui.note(t('This level opens when you have finished the one before it.'))) },
        h('span', { class: 'n' }, String(n + 1)), picture,
        h('span', { class: 't' }, h('b', { dir: 'auto' }, title), h('span', { dir: 'auto' }, hint)),
        h('span', { class: 'time' }, best ? ui.time(best) : store.cheated.includes(key) ? t('Cheated') : store.skipped.includes(key) ? t('Skipped') : open ? '' : h('span', { role: 'img', 'aria-label': t('Locked') }, '🔒'))),
      watched.has(key) && button(t('Replays'), 'pink', () => showReplays(app, key), { 'aria-label': t('Replays of {name}', { name: title }) }),
      open && button(t('Edit'), 'yellow', () => app.edit(key), { 'aria-label': t('Edit {name}', { name: title }) }));
    return { row, find: `${n + 1} ${title} ${hint}`.toLowerCase(), key, picture };
  });
  list.append(...rows.map(r => r.row));
  const none = h('p', { hidden: true }, t('No level found.'));
  list.append(none);
  const search = h('input', { class: 'search', type: 'search', dir: 'auto', placeholder: t('Search'), 'aria-label': t('Search levels'), autocomplete: 'off', onkeydown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    s.querySelector('button').focus();
  }, oninput() {
    const pasted = /^\s*K64_\S+_K64\s*$/.test(search.value) && share.fromK64(search.value);
    if (pasted) { app.onAccount = null; app.play(pasted, 'text'); return; }
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let any = false;
    for (const r of rows) {
      const show = words.every(w => r.find.includes(w));
      r.row.hidden = !show;
      any = any || show;
    }
    none.hidden = any;
  } });
  const open = () => keys.filter(k => store.unlocked(k)).length, before = open();
  const s = ui.screen('levels', t('Levels'), { right: h('span', { class: 'counts' }, h('span', {}, t('Unlocked {n} / {all}', { n: before, all: keys.length })), store.skips > 0 && h('span', { id: 'skips' }, t('Skips: {n}', { n: store.skips }))) },
    h('div', { class: 'top' }, search, button(t('Replays'), 'pink', () => showReplays(app)), button(t('Open'), 'yellow', () => openAny(app), { 'aria-label': t('Open a level file or text'), class: 'b yellow' })),
    h('div', { class: 'scroll' }, list));
  const at = keys.indexOf(store.highest);
  // Another device may have opened more.
  app.onAccount = () => { if (ui.current() && ui.current().element === s && open() > before) { ui.close(); showLevels(app); } };
  ui.open(s, { back: () => { app.onAccount = null; ui.close(); }, first: rows[at].row.firstElementChild });
  rows[at].row.scrollIntoView({ block: 'center' });
  drawSmall(app.sheet, list.parentElement, rows.map(r => [r.row, r.picture, () => parseLevel(app.levels[r.key])]));
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function ending(k) {
  const date = i18n.date(k.at * 1000);
  if (k.cheated) return k.won ? t('Completed with cheats, {date}', { date }) : t('Lost with cheats, {date}', { date });
  return k.won ? t('Completed, {date}', { date }) : t('Lost, {date}', { date });
}

// The replays kept in this browser, of one level or all.
export function showReplays(app, key) {
  const list = h('div', { class: 'inner' });
  let stop = () => {};
  const more = k => {
    const r = replays.fromCode(k.code), act = (text, look, what) => button(text, look, () => { ui.close(); what(); });
    if (!r) return replays.drop(k.code), draw();
    ui.open(h('section', { class: 'screen center', role: 'dialog', 'aria-label': t('Replay') }, h('div', { class: 'box' }, h('h3', { dir: 'auto' }, k.name || t('No name')), h('div', { class: 'stack' },
      k.code.length < (app.account.replays ? 60000 : 30000) && act(t('Copy a link'), 'purple', () => ui.copy(app.account.saveReplay(k.code, r.level.name).then(id => home() + '#replay=' + (id || k.code)), t('The link was copied.'))),
      act(t('Delete'), 'orange', async () => {
        const id = replays.numberOf(k.code);
        if (!await ui.ask(t('Delete the replay?'), [k.name, id && t('Its link will stop working.')].filter(Boolean).join('\n'), [[t('Keep'), 'green', false], [t('Delete'), 'orange', true]])) return;
        const now = replays.numberOf(k.code); // it may have got one in the meantime
        replays.drop(k.code);
        if (now) app.account.unsaveReplay(now);
        draw();
      }),
      button(t('Cancel'), 'grey', ui.close)))), { over: true });
  };
  const draw = () => {
    const all = replays.kept().filter(k => !key || k.key === key);
    const pictures = all.map(map);
    fill(list, ...(all.length ? all.map((k, n) => h('div', { class: 'level' },
      h('button', { type: 'button', onclick: () => { const r = replays.fromCode(k.code); if (r) app.watch(r); else ui.note(t('This replay cannot be read.')); } },
        pictures[n], h('span', { class: 't' }, h('b', { dir: 'auto' }, k.name || t('No name')), h('span', { class: 'when' }, ending(k))),
        h('span', { class: 'time' }, ui.time(replays.milliseconds(k.steps)))),
      button(t('More'), 'yellow', () => more(k), { 'aria-label': t('More for {name}', { name: k.name }) })))
      : [h('p', {}, t('No replays yet. After a level, choose Save replay. A replay from somebody else can be opened under Levels, Open.'))]));
    stop();
    stop = drawSmall(app.sheet, list.parentElement, all.map((k, n) => [list.children[n], pictures[n], () => { const r = replays.fromCode(k.code); return r && r.level; }]));
    const b = s.querySelector('.level button') || s.querySelector('button');
    if (ui.current() && ui.current().element === s) b.focus();
  };
  const s = ui.screen('replays', t('Replays'), {}, h('div', { class: 'scroll' }, list));
  draw();
  ui.open(s, { first: s.querySelector('.level button') });
}

export function pickFile(accept) {
  return new Promise(resolve => {
    const f = h('input', { type: 'file', accept, onchange: () => resolve(f.files[0] || null) });
    f.click();
  });
}

// A .k64 or .kye file, K64 text or a replay from somewhere else. then: what happens with the level that was chosen. more: another button.
// A replay that only the site has.
export const notLoaded = () => (site ? t('This link only works at {address}.', { address: site }) : t('The replay could not be loaded. It may have been deleted.'));

export function openAny(app, then = (level, how) => app.play(level, how), more) {
  const text = h('input', { type: 'text', placeholder: 'K64_…_K64', dir: 'ltr', autocomplete: 'off', spellcheck: false });
  const go = (levels, how) => {
    if (!levels.length) return ui.note(t('No level was found in it.'));
    ui.close();
    if (levels.length === 1) return then(levels[0], how);
    const pictures = levels.map(map), list = h('div', { class: 'inner' }, levels.map((l, n) =>
      h('div', { class: 'level' }, h('button', { type: 'button', onclick: () => { ui.close(); then(l, how); } }, h('span', { class: 'n' }, String(n + 1)), pictures[n], h('span', { class: 't' }, h('b', { dir: 'auto' }, l.name || t('No name')), h('span', { dir: 'auto' }, l.hint))))));
    const s = ui.screen('file', tn(levels.length, '{n} level', '{n} levels'), {}, h('div', { class: 'scroll' }, list));
    ui.open(s);
    drawSmall(app.sheet, list.parentElement, levels.map((l, n) => [list.children[n], pictures[n], () => l]));
    return s;
  };
  // The editor takes the level of a replay.
  const play = replay => { ui.close(); if (more) then(replay.level, 'replay'); else app.watch(replay); };
  ui.open(h('section', { class: 'screen center', role: 'dialog', 'aria-label': t('Open a level or a replay') }, h('div', { class: 'box' },
    h('h3', {}, t('Open a level or a replay')),
    h('label', { class: 'field' }, t('Paste a level (K64) or a link'), text),
    h('div', { class: 'buttons' },
      button(t('Open'), 'green', async () => {
        const m = /#(level|replay)=([\w-]+)/.exec(text.value), short = m && m[1] === 'replay' && replays.isNumber(m[2]);
        const replay = m && m[1] === 'replay' ? await app.replayOf(m[2]) : replays.fromText(text.value);
        if (!text.isConnected) return; // closed in the meantime
        if (replay) return play(replay);
        if (short) return ui.note(notLoaded());
        const level = m ? share.fromLink(m[2]) : share.fromK64(text.value);
        go(level ? [level] : [], m ? 'link' : 'text');
      }),
      button(t('Choose a file'), 'yellow', async () => {
        const f = await pickFile('.k64,.kye,.kyereplay,text/plain,application/octet-stream');
        if (!f) return;
        const bytes = f.size > 5e6 ? [] : new Uint8Array(await f.arrayBuffer()), replay = replays.fromText(share.fromBytes(bytes));
        if (replay) play(replay);
        else go(share.fromFile(bytes), 'file');
      }, { 'data-first': true }), more,
      button(t('Cancel'), 'grey', ui.close)))), { over: true });
}

// ---- Settings -----------------------------------------------------------------------------------------------------

const actionNames = () => ({ up: t('Up'), down: t('Down'), left: t('Left'), right: t('Right'), restart: t('Restart'), next: t('Next level'), previous: t('Previous level'), pause: t('Menu') });

let install = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); install = e; });

export function showSettings(app) {
  let endKey = () => {}; // stops waiting for a key
  const make = () => { endKey(); return settingsScreen(app, end => { endKey = end; }); };
  ui.open(make(), { back: () => { endKey(); ui.close(); }, make });
}

// waits: is told how to stop waiting for a key.
function settingsScreen(app, waits) {
  const s = app.store.settings;
  const set = (name, value) => {
    app.store.change(() => { if (value === undefined) delete s[name]; else s[name] = value; });
    app.applySettings();
  };
  const row = (title, small, control) => h('label', { class: 'row' }, h('span', {}, title, small && h('small', {}, small)), control);
  const choose = (name, now, options) => h('select', { onchange: e => set(name, e.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: v === now }, text)));

  const check = (name, title, small) => row(title, small, h('input', { type: 'checkbox', checked: !!s[name], onchange: e => {
    set(name, e.target.checked || undefined);
    cheats.hidden = !s.cheats;
    if (name === 'cheats' && !s.autoplay && !s.back && !CHEATS.some(c => s[c])) return; // the main switch alone changes nothing
    app.account.report(e.target.checked ? 'cheats_enabled' : 'cheats_disabled', { reason: { cheats: 'main switch', unlock: 'unlock all levels', lives: 'unlimited lives', god: 'god mode', back: 'go back', autoplay: 'autoplay' }[name] });
  } }));
  const cheats = h('div', { id: 'cheats', hidden: !s.cheats },
    check('unlock', t('Unlock all levels'), ''), check('lives', t('Unlimited lives'), t('Times are not kept.')), check('god', t('God mode'), t('Nothing kills Kye. Times are not kept.')),
    check('back', t('Go back 10 seconds'), t('Adds a button that takes the game back. A level in which it was used does not count as finished.')),
    check('autoplay', t('Autoplay (experimental)'), t('Adds a button that plays the level by itself. A level it has played in does not count as finished.')));

  let endKey = () => {};
  waits(() => endKey());
  const keyRows = h('div', { class: 'keys' });
  const codesOf = action => (s.keys && s.keys[action]) || DEFAULT_KEYS[action];
  const keysOf = action => codesOf(action).map(c => app.input.nameOf(c)).join('  ') || t('No key');
  let waiting = null; // the button that waits for a key
  const drawKeys = () => {
    waiting = null;
    const names = actionNames();
    fill(keyRows, ...Object.keys(DEFAULT_KEYS).map(action => {
      const codes = codesOf(action);
      const b = button(keysOf(action), 'grey', () => {
        endKey();
        waiting = b;
        b.textContent = t('Press a key');
        b.dir = 'auto';
        b.focus();
        const got = e => {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (e.repeat) return;
          endKey();
          if (e.code) {
            const all = {};
            for (const a in DEFAULT_KEYS) all[a] = ((s.keys && s.keys[a]) || DEFAULT_KEYS[a]).filter(c => c !== e.code);
            all[action] = [e.code];
            set('keys', all);
          }
          drawKeys();
          keyRows.querySelector(`[data-action=${action}]`).focus();
        };
        const away = e => { if (e.target !== b) { endKey(); drawKeys(); } };
        addEventListener('keydown', got, true);
        addEventListener('pointerdown', away, true);
        endKey = () => {
          removeEventListener('keydown', got, true);
          removeEventListener('pointerdown', away, true);
          endKey = () => {};
        };
      }, { 'data-action': action, dir: codes.length ? 'ltr' : 'auto' });
      return h('div', { class: 'row' }, h('span', {}, names[action]), b);
    }));
  };
  drawKeys();
  // The keyboard may be another one than at the start.
  app.input.askLayout().then(() => { for (const b of keyRows.querySelectorAll('button')) if (b !== waiting) b.textContent = keysOf(b.dataset.action); });

  const full = document.documentElement.requestFullscreen && button('', 'blue', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}));
  const fullText = () => { full.textContent = document.fullscreenElement ? t('Leave full screen') : t('Full screen'); };
  if (full) {
    fullText();
    document.onfullscreenchange = fullText;
  }
  // Every language by its own name, for whoever can't read the one that is shown.
  const language = h('select', { id: 'language', onchange: e => app.setLanguage(e.target.value) },
    h('option', { value: '', selected: !s.language }, t('The same as the browser')),
    i18n.LANGUAGES.filter(l => l.code === 'en' || app.languages[l.code]).map(l => h('option', { value: l.code, lang: l.code, selected: l.code === s.language }, l.name)));
  const body = h('div', { class: 'inner' },
    row(t('Language'), '', language),
    row(t('Sound'), '', h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round((s.volume === undefined ? 0.8 : s.volume) * 100), oninput: e => { set('volume', e.target.value / 100); sound.wake(); sound.play('diamond'); } })),
    row(t('Buttons on the screen'), t('Swiping always works too.'), choose('pad', s.pad || 'touch', [['touch', t('On touch screens')], ['always', t('Always')], ['never', t('Never')]])),
    row(t('Movement'), t('Less: fewer effects, and nothing spins or flips.'), choose('motion', s.motion === 'less' ? 'less' : 'full', [['full', t('Normal')], ['less', t('Less')]])),
    h('div', { class: 'buttons' },
      full,
      install && button(t('Install the game'), 'green', () => { install.prompt(); install = null; })),
    h('h3', {}, t('Keys')), keyRows,
    button(t('Use the standard keys'), 'grey', () => { set('keys', undefined); drawKeys(); }),
    h('h3', {}, t('Cheats')), check('cheats', t('Enable cheats'), ''), cheats,
    h('h3', {}, t('Progress')),
    h('p', { class: 'soft' }, app.account.user ? t('Best times are kept in this browser and in your account.') : t('Best times are kept in this browser.')),
    !app.account.user && button(t('Erase progress'), 'orange', async () => {
      if (await ui.ask(t('Erase progress?'), t('All best times and skips on this device will be erased, and the levels will be locked again.'), [[t('Keep'), 'green', false], [t('Erase'), 'orange', true]])) {
        app.account.report('reset_progress', { level: app.store.highest });
        app.store.clear();
        ui.note(t('Progress erased.'));
      }
    }),
    !site && h('h3', {}, t('Something wrong?')), !site && button(t('Report a bug'), 'yellow', () => showReport(app)));
  return ui.screen('settings', t('Settings'), {}, h('div', { class: 'scroll' }, body));
}

// ---- Help ---------------------------------------------------------------------------------------------------------

// The attribution stays as it is in every language.
export function showHelp(app) {
  const link = (text, href) => h('a', { href, dir: text === href ? 'ltr' : '', target: '_blank', rel: 'noopener' }, text);
  const legal = (text, name) => (site ? h('a', { href: '#', onclick: e => { e.preventDefault(); ui.open(ui.screen('legal', text, {}, h('div', { class: 'scroll', tabindex: 0 }, h('p', { class: 'inner lines', dir: 'ltr', lang: 'en' }, FILES.legal[name])))); } }, text) : link(text, `legal/${name}.txt`));
  const body = h('div', { class: 'inner' },
    h('p', {}, t('Collect every diamond. Monsters catch Kye when they are next to it, and there are three lives, unless the level says otherwise. A finished level opens the next one.')),
    h('p', {}, t('For every {n} levels you finish, you earn a skip. When you are stuck, use it in the menu or after losing: the next level opens, and you can come back to the skipped one any time.', { n: PER_SKIP })),
    h('h3', {}, t('Controls')),
    h('p', {}, t('Keyboard: arrow keys, WASD or the number pad. R restarts, N and P go to the next and the previous level, Esc opens the menu.')),
    h('p', {}, t('Mouse: a click is one step that way. The right button makes Kye follow the pointer, or stop.')),
    h('p', {}, t('Touch: swipe and hold to keep moving, change direction without lifting the finger, tap for one step, or use the buttons on the screen.')),
    h('p', {}, t('Controller: the stick or the direction pad. Start opens the menu, Y restarts.')),
    h('p', {}, t('Editor: P plays the level, K copies it as text, Esc opens the level options: its texts, a time limit, which Kye has to beat or to survive, the number of lives, a move limit, and darkness, in which only what is near Kye can be seen. Page Up, Page Down, Tab, the mouse wheel or the shoulder buttons change the item. The right button removes an item, and putting the same item again turns it.')),
    h('p', {}, t('Replays: Save replay is offered after every level. Replays are under Levels, where they can be watched, saved as a file, passed on as a link or deleted. The button in the bar makes a replay run faster.')),
    h('h3', {}, t('Things')),
    THINGS.map(([name, title, text]) => {
      const c = h('canvas', { 'aria-hidden': 'true' });
      drawIcon(c, app.sheet, name, 48);
      return h('div', { class: 'thing' }, c, h('div', {}, h('b', {}, say(title)), say(text)));
    }),
    !site && h('h3', {}, t('Something wrong?')), !site && button(t('Report a bug'), 'yellow', () => showReport(app)),
    h('h3', {}, t('About')),
    h('p', {}, t('Kye was created by Colin Garbutt in 1992, who also drew its pictures. Many thanks to him. The levels are by Colin Garbutt and the players who have made and shared them since; their names are in the levels.')),
    site && h('p', {}, parts(t('This is the game as a single file. Your progress is kept in this browser only, not in an account, and it can get lost. The newest version is at {address}.'), { address: link(site, site) })),
    site && events && h('p', {}, parts(t('When there is a connection, it tells {address} the same as the game there does, and that it is the single file:'), { address: link(site, site) })),
    app.account.events && h('p', {}, t('The game tells this site when it is started and when a level is started, restarted, finished (with the time) or lost (with the reason), whether it was chosen at random, and which cheats are on, together with a random number for this browser, the game\'s version and the kind of browser and system.')),
    app.account.events && h('p', {}, t('It also tells when you leave or skip a level, erase your progress, switch a cheat on or off, change the language, open the editor, pass a level on, open a link, watch a replay or install the game, and when you make an account, sign in or out, or delete the account. With that it sends the language of the game and whether you are signed in. If you are, everything it tells also has the number of your account, until you delete the account.')),
    app.account.events && h('p', {}, t('It tells, too, when you change, play or keep a level in the editor and when you play a level that is not part of the game: where it came from, how the game ended and how long it took. Of a level in the editor it also says how many diamonds it has and whether it has level options, but the level itself is not sent.')),
    !site && h('p', {}, ownLevels()), !site && h('p', {}, community()),
    app.account.replays && h('p', {}, t('When you finish a level for the first time or beat your best time, without cheats other than Unlock all levels, the replay is sent to this site: the level, when it was played, and every move. The ten fastest of each level are kept, without a name but with a code made from the random number of this browser, and may be used for level completion videos on our YouTube channel. They are not part of an account and stay when it is deleted.')),
    app.account.replays && h('p', {}, t('When you save a replay or copy a link to it, this site keeps a copy: the level, when it was played, and every move, with the same kind of code. Whoever has the link can watch it. Delete the replay under Levels, Replays, and the copy goes too, unless somebody else has saved the same one. The site also counts how often the replays it keeps are watched, with such a code for each player.')),
    h('p', {}, t('Kye for the web, version {version}.', { version: VERSION }), ' ', h('bdi', { dir: 'ltr', lang: 'en' }, 'Copyright (C) 2026 Geoff Woollams.'), ' ',
      parts(t('This program comes with absolutely no warranty. It is free software under the GNU General Public License, version 3 or later, and you are welcome to share it under its conditions: {licence}, {notice}, {others}.'),
        { licence: legal(t('licence'), 'LICENSE'), notice: legal(t('notice'), 'NOTICE'), others: legal(t('parts by others'), 'THIRD-PARTY') })),
    h('p', {}, parts(t('Source code of this web version: {address}'), { address: link('https://github.com/geoffwoollams/kye-web', 'https://github.com/geoffwoollams/kye-web') })),
    h('p', { dir: 'ltr', lang: 'en' }, 'Based on Kye by Geoff Woollams, ', link('https://github.com/geoffwoollams/Kye', 'https://github.com/geoffwoollams/Kye'), ' (the Unity version)'));
  ui.open(ui.screen('help', t('Help'), {}, h('div', { class: 'scroll', tabindex: 0 }, body)));
}

// ---- A bug report ------------------------------------------------------------------------------------------------------

let unsent = ''; // what was written and not sent yet

// The details are for whoever reads the report, so they stay in English.
export function showReport(app) {
  const world = app.world(), game = app.game(), { os, browser } = machine();
  const cheats = [...app.store.cheats, ...(app.store.goBack ? ['back'] : []), ...(app.store.autoplay ? ['autoplay'] : [])].join(', ') || 'off';
  const details = [`Version: ${VERSION}`, `Level: ${game.level.name}${game.key ? '' : ' (not built in)'}${game.level.options ? ' ' + JSON.stringify(game.level.options) : ''}`, `State: ${world.state}, ${world.lives} lives, ${world.diamonds} diamonds, Kye at ${world.kye.x}, ${world.kye.y}, step ${world.elapsed}`,
    `Cheats: ${cheats}`, `Browser: ${browser}, ${os}`, `Language: ${i18n.current()}`, `Window: ${innerWidth} x ${innerHeight}, ratio ${Math.round(devicePixelRatio * 100) / 100}${input(app)}`].join('\n');
  const text = h('textarea', { dir: 'auto', maxLength: 4000, rows: 6, value: unsent, oninput: () => { unsent = text.value; } });
  const contact = h('input', { type: 'text', dir: 'auto', maxLength: 200, autocomplete: 'email', value: (app.account.user && app.account.user.contact) || '' });
  const send = button(t('Send'), 'green', async () => {
    if (!text.value.trim()) { ui.note(t('Write what went wrong first.')); text.focus(); return; }
    send.disabled = true;
    try {
      await app.account.complain({ message: text.value, contact: contact.value, details });
      unsent = '';
      if (ui.current() && ui.current().element === s) ui.close();
      ui.note(t('Thank you. The report was sent.'));
    } catch (e) {
      ui.note(e.message === 'rate-limit' ? t('Too many reports from here. Please try again later.') : t('The report could not be sent. Please try again later.'));
      send.disabled = false;
    }
  });
  const s = ui.screen('report', t('Report a bug'), {}, h('div', { class: 'scroll' }, h('div', { class: 'inner' },
    h('label', { class: 'field' }, t('What went wrong, and what did you do before?'), text),
    h('label', { class: 'field' }, t('How to reach you, if you would like an answer'), contact),
    h('p', { class: 'soft' }, t('These details are sent with it:')), h('p', { class: 'soft lines', dir: 'ltr', lang: 'en' }, details),
    h('div', { class: 'buttons' }, send))));
  ui.open(s, { first: text });
}

const input = app => (app.input.pads ? ', controller' : '') + (matchMedia('(pointer: coarse)').matches ? ', touch' : '');

// ---- Account ------------------------------------------------------------------------------------------------------

// Each with its logo. first: the focus begins there.
export const signInButtons = (account, first) => account.providers.map((p, n) =>
  h('button', { type: 'button', class: 'brand ' + p, onclick: () => account.signIn(p), 'data-first': first && n === 0 }, h('i', { 'aria-hidden': 'true' }), h('span', {}, t('Sign in with {name}', { name: NAMES[p] }))));

const ownLevels = () => t('Levels that you make in the editor can be saved in the account too. They stay on this site until you delete them or the account, and whoever runs the site can see them. The site also counts how often they are played, with a code made from the random number of each browser.');
const community = () => t('If you tick the box for it when you save a level, the level is sent to this site, also without an account, and may later be shown to everybody on a Community Levels page, with its name and texts. Without an account it is kept with a code made from the random number of this browser. To take that back, save it in your account again without the tick, or write to us with Report a bug if you have none.');

export function showAccount(app) {
  const { account, store } = app, body = h('div', { class: 'inner' });
  const tried = async (work, good) => {
    try {
      const r = await work();
      ui.note(r === false ? t('The server could not be reached. Nothing was changed.') : good);
    } catch (e) { ui.note(t('That did not work. Please try again.')); }
  };
  const draw = () => {
    const { user, providers } = account, had = document.activeElement && body.contains(document.activeElement);
    const parts = [];
    if (!user) {
      parts.push(h('p', {}, t('Sign in to keep your progress in an account and continue on another device. What you have finished here is added to it.')),
        h('div', { class: 'stack' }, signInButtons(account, true)),
        h('p', { class: 'soft' }, t('The account keeps the name, the ID number and the email address you have there, your best times, the levels you skipped or passed with cheats, and the level you played last. The email address is only used to fill in how to reach you in a bug report.')),
        h('p', { class: 'soft' }, ownLevels()), h('p', { class: 'soft' }, community()));
    } else {
      parts.push(h('p', {}, t('Signed in as {name}.', { name: account.called })), h('p', {}, t('{n} of {all} levels finished', { n: store.finished, all: store.keys.length })),
        h('div', { class: 'buttons' }, button(t('Save now'), 'green', () => tried(() => account.sync(), t('Everything is saved.'))), button(t('Sign out'), 'grey', () => tried(() => account.signOut(false), t('Signed out. Your progress is in your account.'))),
          button(t('Sign out everywhere'), 'grey', () => tried(() => account.signOut(true), t('Signed out on every device.')))),
        h('h3', {}, t('Ways to sign in')));
      for (const p of Object.keys(NAMES)) {
        const has = user.providers.includes(p);
        if (!has && !providers.includes(p)) continue;
        parts.push(h('div', { class: 'row' }, h('span', {}, NAMES[p]), has
          ? button(t('Remove'), 'grey', () => tried(() => account.unlink(p), t('{name} was removed.', { name: NAMES[p] })), { disabled: user.providers.length < 2 })
          : button(t('Add'), 'blue', () => account.signIn(p, true))));
      }
      parts.push(h('h3', {}, t('Your data')), h('div', { class: 'buttons' },
        h('a', { class: 'b blue', href: 'api/export.php', download: 'kye.json' }, t('Download')),
        button(t('Delete the account'), 'orange', async () => {
          if (await ui.ask(t('Delete the account?'), t('The account, with the progress and the levels saved in it, will be deleted at once. What is on this device stays.'), [[t('Keep'), 'green', false], [t('Delete'), 'orange', true]])) tried(() => account.remove(), t('The account was deleted.'));
        })));
    }
    fill(body, ...parts);
    if (had) { const b = body.querySelector('button'); if (b) b.focus(); }
  };
  draw();
  app.onAccount = draw;
  ui.open(ui.screen('account', t('Account'), {}, h('div', { class: 'scroll' }, body)), { back: () => { app.onAccount = null; ui.close(); }, first: body.querySelector('button') });
}
