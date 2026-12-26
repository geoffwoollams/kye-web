import * as ui from './ui.js';
import { h, button, fill } from './ui.js';
import { drawIcon } from './view/view.js';
import { DEFAULT_KEYS } from './input.js';
import { NAMES, machine } from './account.js';
import * as share from './share.js';
import * as sound from './sound.js';
import * as replays from './replay.js';

// ---- The list of levels -------------------------------------------------------------------------------------------

export function showLevels(app) {
  const { store, keys } = app, list = h('div', { class: 'inner' }), watched = new Set(replays.kept().map(r => r.key));
  const rows = keys.map((key, n) => {
    const text = app.levels[key], a = text.indexOf('\n'), title = text.slice(0, a), hint = text.slice(a + 1, text.indexOf('\n', a + 1));
    const open = store.unlocked(key), best = store.best[key];
    const row = h('div', { class: 'level' + (open ? '' : ' locked') },
      h('button', { type: 'button', 'aria-disabled': open ? null : 'true', onclick: () => (store.unlocked(key) ? app.playKey(key) : ui.note('Finish the level before this one to open it.')) },
        h('span', { class: 'n' }, String(n + 1)),
        h('span', { class: 't' }, h('b', {}, title), h('span', {}, hint)),
        h('span', { class: 'time' }, best ? ui.time(best) : open ? '' : h('span', { role: 'img', 'aria-label': 'Locked' }, '🔒'))),
      watched.has(key) && button('Replay', 'pink', () => showReplays(app, key), { 'aria-label': 'Replays of ' + title }),
      open && button('Edit', 'yellow', () => app.edit(key), { 'aria-label': 'Edit ' + title }));
    return { row, find: `${n + 1} ${title} ${hint}`.toLowerCase(), key };
  });
  list.append(...rows.map(r => r.row));
  const none = h('p', { hidden: true }, 'No level found.');
  list.append(none);
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search levels', autocomplete: 'off', onkeydown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    s.querySelector('button').focus();
  }, oninput() {
    const pasted = /^\s*K64_\S+_K64\s*$/.test(search.value) && share.fromK64(search.value);
    if (pasted) { app.onAccount = null; app.play(pasted, 'link'); return; }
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
  const s = ui.screen('levels', 'Levels', { right: h('span', {}, `Unlocked ${before} / ${keys.length}`) },
    h('div', { class: 'top' }, search, button('Replays', 'pink', () => showReplays(app)), button('Open', 'yellow', () => openAny(app), { 'aria-label': 'Open a level file or text', class: 'b yellow' })),
    h('div', { class: 'scroll' }, list));
  const at = keys.indexOf(store.highest);
  // Another device may have opened more.
  app.onAccount = () => { if (ui.current() && ui.current().element === s && open() > before) { ui.close(); showLevels(app); } };
  ui.open(s, { back: () => { app.onAccount = null; ui.close(); }, first: rows[at].row.firstElementChild });
  rows[at].row.scrollIntoView({ block: 'center' });
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export const saveReplay = r => download(`${share.fileName(r.level.name)} ${ui.time(replays.milliseconds(r.steps)).replace(/:/g, '-')}.kyereplay`, replays.toText(r) + '\n');

// The replays kept in this browser, of one level or all.
export function showReplays(app, key) {
  const list = h('div', { class: 'inner' });
  const more = k => {
    const r = replays.fromCode(k.code), act = (text, look, what) => button(text, look, () => { ui.close(); what(); });
    if (!r) return replays.drop(k.code), draw();
    ui.open(h('section', { class: 'screen center', role: 'dialog', 'aria-label': 'Replay' }, h('div', { class: 'box' }, h('h3', {}, k.name || 'No name'), h('div', { class: 'stack' },
      act('Save as a file', 'blue', () => saveReplay(r)),
      k.code.length < 30000 && act('Copy a link', 'purple', () => ui.copy(location.origin + location.pathname + '#replay=' + k.code, 'The link was copied.')),
      act('Delete', 'orange', async () => {
        if (!await ui.ask('Delete the replay?', k.name, [['Keep', 'green', false], ['Delete', 'orange', true]])) return;
        replays.drop(k.code);
        draw();
      }),
      button('Cancel', 'grey', ui.close)))), { over: true });
  };
  const draw = () => {
    const all = replays.kept().filter(k => !key || k.key === key);
    fill(list, ...(all.length ? all.map(k => h('div', { class: 'level' },
      h('button', { type: 'button', onclick: () => { const r = replays.fromCode(k.code); if (r) app.watch(r); else ui.note('This replay cannot be read.'); } },
        h('span', { class: 't' }, h('b', {}, k.name || 'No name'), h('span', {}, `${k.won ? 'Completed' : 'Lost'}${k.cheated ? ', with cheats' : ''}, ${new Date(k.at * 1000).toLocaleString()}`)),
        h('span', { class: 'time' }, ui.time(replays.milliseconds(k.steps)))),
      button('More', 'yellow', () => more(k), { 'aria-label': 'More for ' + k.name })))
      : [h('p', {}, 'No replays yet. After a level, choose Save replay. A replay from somebody else can be opened under Levels, Open.')]));
    const b = s.querySelector('.level button') || s.querySelector('button');
    if (ui.current() && ui.current().element === s) b.focus();
  };
  const s = ui.screen('replays', 'Replays', {}, h('div', { class: 'scroll' }, list));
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
export function openAny(app, then = level => app.play(level, 'link'), more) {
  const text = h('input', { type: 'text', placeholder: 'K64_…_K64', autocomplete: 'off', spellcheck: false });
  const go = levels => {
    if (!levels.length) return ui.note('No level was found in it.');
    ui.close();
    if (levels.length === 1) return then(levels[0]);
    const s = ui.screen('file', `${levels.length} levels`, {}, h('div', { class: 'scroll' }, h('div', { class: 'inner' }, levels.map((l, n) =>
      h('div', { class: 'level' }, h('button', { type: 'button', onclick: () => { ui.close(); then(l); } }, h('span', { class: 'n' }, String(n + 1)), h('span', { class: 't' }, h('b', {}, l.name || 'No name'), h('span', {}, l.hint))))))));
    return ui.open(s);
  };
  // The editor takes the level of a replay.
  const play = replay => { ui.close(); if (more) then(replay.level); else app.watch(replay); };
  ui.open(h('section', { class: 'screen center', role: 'dialog', 'aria-label': 'Open a level' }, h('div', { class: 'box' },
    h('h3', {}, 'Open a level or a replay'),
    h('label', { class: 'field' }, 'Paste a level (K64) or a link', text),
    h('div', { class: 'buttons' },
      button('Open', 'green', () => {
        const m = /#(level|replay)=([\w-]+)/.exec(text.value), replay = m && m[1] === 'replay' ? replays.fromCode(m[2]) : replays.fromText(text.value);
        if (replay) return play(replay);
        const level = m ? share.fromLink(m[2]) : share.fromK64(text.value);
        go(level ? [level] : []);
      }),
      button('Choose a file', 'yellow', async () => {
        const f = await pickFile('.k64,.kye,.kyereplay,text/plain,application/octet-stream');
        if (!f) return;
        const bytes = f.size > 5e6 ? [] : new Uint8Array(await f.arrayBuffer()), replay = replays.fromText(share.fromBytes(bytes));
        if (replay) play(replay);
        else go(share.fromFile(bytes));
      }, { 'data-first': true }), more,
      button('Cancel', 'grey', ui.close)))), { over: true });
}

// ---- Settings -----------------------------------------------------------------------------------------------------

const ACTION_NAMES = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', restart: 'Restart', next: 'Next level', previous: 'Previous level', pause: 'Menu' };
const keyName = code => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' }[code] || code.replace(/^Key|^Digit/, '').replace('Numpad', 'Num '));

let install = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); install = e; });

export function showSettings(app) {
  const s = app.store.settings;
  const set = (name, value) => {
    app.store.change(() => { if (value === undefined) delete s[name]; else s[name] = value; });
    app.applySettings();
  };
  const row = (title, small, control) => h('label', { class: 'row' }, h('span', {}, title, small && h('small', {}, small)), control);
  const choose = (name, now, options) => h('select', { onchange: e => set(name, e.target.value) }, options.map(([v, t]) => h('option', { value: v, selected: v === now }, t)));

  const check = (name, title, small) => row(title, small, h('input', { type: 'checkbox', checked: !!s[name], onchange: e => { set(name, e.target.checked || undefined); cheats.hidden = !s.cheats; } }));
  const cheats = h('div', { id: 'cheats', hidden: !s.cheats },
    check('unlock', 'Unlock all levels', ''), check('lives', 'Unlimited lives', 'Times are not kept.'), check('god', 'God mode', 'Nothing kills Kye. Times are not kept.'));

  let endKey = () => {}; // stops waiting for a key
  const keyRows = h('div', {});
  const drawKeys = () => {
    fill(keyRows, ...Object.keys(DEFAULT_KEYS).map(action => {
      const codes = (s.keys && s.keys[action]) || DEFAULT_KEYS[action];
      const b = button(codes.map(keyName).join('  ') || 'None', 'grey', () => {
        endKey();
        b.textContent = 'Press a key';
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
      }, { 'data-action': action });
      return h('div', { class: 'row' }, h('span', {}, ACTION_NAMES[action]), b);
    }));
  };
  drawKeys();

  const full = document.documentElement.requestFullscreen && button('', 'blue', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}));
  const fullText = () => { full.textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; };
  if (full) {
    fullText();
    document.onfullscreenchange = fullText;
  }
  const body = h('div', { class: 'inner' },
    row('Sound', '', h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round((s.volume === undefined ? 0.8 : s.volume) * 100), oninput: e => { set('volume', e.target.value / 100); sound.wake(); sound.play('diamond'); } })),
    row('Buttons on the screen', 'Swiping always works too.', choose('pad', s.pad || 'touch', [['touch', 'On touch screens'], ['always', 'Always'], ['never', 'Never']])),
    row('Movement', 'Fewer effects and nothing that spins or flips.', choose('motion', s.motion === 'less' ? 'less' : 'full', [['full', 'All'], ['less', 'Less']])),
    h('div', { class: 'buttons' },
      full,
      install && button('Install the game', 'green', () => { install.prompt(); install = null; })),
    h('h3', {}, 'Keys'), keyRows,
    button('Standard keys', 'grey', () => { set('keys', undefined); drawKeys(); }),
    h('h3', {}, 'Cheats'), check('cheats', 'Enable cheats', ''), cheats,
    h('h3', {}, 'Progress'),
    h('p', { class: 'soft' }, 'Best times are kept in this browser' + (app.account.user ? ' and in your account.' : '.')),
    !app.account.user && button('Erase progress', 'orange', async () => {
      if (await ui.ask('Erase progress?', 'All best times on this device are erased and the levels are locked again.', [['Keep', 'green', false], ['Erase', 'orange', true]])) {
        app.store.clear();
        ui.note('Progress erased.');
      }
    }),
    h('h3', {}, 'Something wrong?'), button('Report a bug', 'yellow', () => showReport(app)));
  ui.open(ui.screen('settings', 'Settings', {}, h('div', { class: 'scroll' }, body)), { back: () => { endKey(); ui.close(); } });
}

// ---- Help ---------------------------------------------------------------------------------------------------------

const HELP = [
  ['kye', 'Kye', 'You are Kye. Move around the level to collect diamonds. You can push some objects to find a way.'],
  ['diamond', 'Diamond', 'Collect all diamonds to complete the level.'],
  ['earth', 'Earth', 'A basic block which disappears when Kye steps on it.'],
  ['blocksquare', 'Square block', 'A basic block which can be moved.'],
  ['blockrocky', 'Round block', 'A round block which can be moved and lets some other objects slide past.'],
  ['sliderup', 'Slider', 'Moves forward into empty space.'],
  ['stickerlr', 'Sticker', 'Can be moved. Pulls other items toward it and holds them in place.'],
  ['bouncerup', 'Bouncer', 'Moves forward and turns around when it hits another object.'],
  ['rockyup', 'Rocky', 'Moves forward and can slide past round objects.'],
  ['clocker', 'Clocker', 'Clockers and anti-clockers turn the objects which hit them.'],
  ['autoslider', 'Auto slider', 'Makes sliders.'],
  ['autorocky', 'Auto rocky', 'Makes rockies.'],
  ['blackhole', 'Black hole', 'Eats objects which move into it.'],
  ['timer9', 'Timer', 'Counts down to zero, then disappears.'],
  ['doorlr', 'Door', 'Can only be passed in one direction. Careful!'],
  ['twister', 'Twister', 'A monster which slowly moves toward Kye, with random steps in between.'],
  ['gnasher', 'Gnasher', 'A monster which slowly moves toward Kye, with random steps in between.'],
  ['blob', 'Blob', 'A monster which slowly moves toward Kye, with random steps in between.'],
  ['virus', 'Virus', 'A monster which slowly moves toward Kye, with random steps in between.'],
  ['spike', 'Spike', 'A monster which slowly moves toward Kye, with random steps in between.'],
  ['tracker', 'Tracker', 'A smart monster which hunts Kye.'],
  ['guard', 'Guard', 'A monster which moves along walls.'],
  ['wall5', 'Wall', 'A wall. Some objects slide past its round corners.'],
  ['sploder', 'Sploder', 'Can be touched 5 times before it explodes and destroys what is near.'],
];

export function showHelp(app) {
  const link = (text, href) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  const body = h('div', { class: 'inner' },
    h('p', {}, 'Collect every diamond. Monsters catch Kye when they are next to it, and there are three lives, unless the level says otherwise. A finished level opens the next one.'),
    h('h3', {}, 'Controls'),
    h('p', {}, 'Keyboard: arrow keys, WASD or the number pad. R restarts, N and P go to the next and the previous level, Esc opens the menu.'),
    h('p', {}, 'Mouse: a click is one step that way. The right button makes Kye follow the pointer, or stop.'),
    h('p', {}, 'Touch: swipe and hold to keep moving, change direction without lifting the finger, tap for one step, or use the buttons on the screen.'),
    h('p', {}, 'Controller: the stick or the direction pad. Start opens the menu, Y restarts.'),
    h('p', {}, 'Editor: P plays the level, K copies it as text, Esc opens the level options: its texts, a time limit, which Kye has to beat or to survive, the number of lives, a move limit, and darkness, in which only what is near Kye can be seen. Page Up, Page Down, Tab, the mouse wheel or the shoulder buttons change the item. The right button removes an item, and putting the same item again turns it.'),
    h('p', {}, 'Replays: Save replay is offered after every level. Replays are under Levels, where they can be watched, saved as a file, passed on as a link or deleted. The button in the bar makes one run faster.'),
    h('h3', {}, 'Things'),
    HELP.map(([name, title, text]) => {
      const c = h('canvas', { 'aria-hidden': 'true' });
      drawIcon(c, app.sheet, name, 48);
      return h('div', { class: 'thing' }, c, h('div', {}, h('b', {}, title), text));
    }),
    h('h3', {}, 'Something wrong?'), button('Report a bug', 'yellow', () => showReport(app)),
    h('h3', {}, 'About'),
    h('p', {}, 'Kye was created by Colin Garbutt in 1992, who also drew its pictures. Many thanks to him. The levels are by Colin Garbutt and the players who have made and shared them since; their names are in the levels.'),
    app.account.events && h('p', {}, 'The game tells this site when it is started and when a level is started, restarted, finished (with the time) or lost (with the reason), whether it was chosen at random, and whether cheats are on, together with a random number for this browser and the kind of browser and system.'),
    app.account.replays && h('p', {}, 'When you finish a level for the first time or beat your best time, without cheats, the replay is sent to this site: the level, when it was played, and every move. The ten fastest of each level are kept, without a name but with a code made from the random number of this browser, and may be used for level completion videos on our YouTube channel. They are not part of an account and stay when it is deleted.'),
    h('p', {}, `Kye for the web ${VERSION}. Copyright (C) 2026 Geoff Woollams. This program comes with absolutely no warranty. It is free software under the GNU General Public License, version 3 or later, and you are welcome to share it under its conditions: `, link('licence', 'legal/LICENSE.txt'), ', ', link('notice', 'legal/NOTICE.txt'), ', ', link('parts by others', 'legal/THIRD-PARTY.txt'), '.'),
    h('p', {}, 'Source code of this web version: ', link('https://github.com/geoffwoollams/kye-web', 'https://github.com/geoffwoollams/kye-web')),
    h('p', {}, 'Based on Kye by Geoff Woollams, ', link('https://github.com/geoffwoollams/Kye', 'https://github.com/geoffwoollams/Kye'), ' (the Unity version)'));
  ui.open(ui.screen('help', 'Help', {}, h('div', { class: 'scroll', tabindex: 0 }, body)));
}

// ---- A bug report ------------------------------------------------------------------------------------------------------

let unsent = ''; // what was written and not sent yet

export function showReport(app) {
  const world = app.world(), game = app.game(), { os, browser } = machine(), { settings } = app.store;
  const cheats = settings.cheats ? ['unlock', 'lives', 'god'].filter(c => settings[c]).join(', ') || 'none of them' : 'off';
  const details = [`Version: ${VERSION}`, `Level: ${game.level.name}${game.key ? '' : ' (not built in)'}${game.level.options ? ' ' + JSON.stringify(game.level.options) : ''}`, `State: ${world.state}, ${world.lives} lives, ${world.diamonds} diamonds, Kye at ${world.kye.x}, ${world.kye.y}, step ${world.elapsed}`,
    `Cheats: ${cheats}`, `Browser: ${browser}, ${os}`, `Window: ${innerWidth} x ${innerHeight}, ratio ${Math.round(devicePixelRatio * 100) / 100}${input(app)}`].join('\n');
  const text = h('textarea', { maxLength: 4000, rows: 6, value: unsent, oninput: () => { unsent = text.value; } });
  const contact = h('input', { type: 'text', maxLength: 200, autocomplete: 'email', value: (app.account.user && app.account.user.contact) || '' });
  const send = button('Send', 'green', async () => {
    if (!text.value.trim()) { ui.note('Write what went wrong first.'); text.focus(); return; }
    send.disabled = true;
    try {
      await app.account.complain({ message: text.value, contact: contact.value, details });
      unsent = '';
      if (ui.current() && ui.current().element === s) ui.close();
      ui.note('Thank you. The report was sent.');
    } catch (e) {
      ui.note(e.message === 'rate-limit' ? 'Too many reports from here. Please try again later.' : 'The report could not be sent. Please try again later.');
      send.disabled = false;
    }
  });
  const s = ui.screen('report', 'Report a bug', {}, h('div', { class: 'scroll' }, h('div', { class: 'inner' },
    h('label', { class: 'field' }, 'What went wrong, and what did you do before?', text),
    h('label', { class: 'field' }, 'How to reach you, if you like an answer', contact),
    h('p', { class: 'soft' }, 'These details are sent with it:'), h('p', { class: 'soft lines' }, details),
    h('div', { class: 'buttons' }, send))));
  ui.open(s, { first: text });
}

const input = app => (app.input.pads ? ', controller' : '') + (matchMedia('(pointer: coarse)').matches ? ', touch' : '');

// ---- Account ------------------------------------------------------------------------------------------------------

export function showAccount(app) {
  const { account, store } = app, body = h('div', { class: 'inner' });
  const tried = async (work, good) => {
    try {
      const r = await work();
      ui.note(r === false ? 'The server could not be reached. Nothing was changed.' : good);
    } catch (e) { ui.note('That did not work. Please try again.'); }
  };
  const draw = () => {
    const { user, providers } = account, had = document.activeElement && body.contains(document.activeElement);
    const parts = [];
    if (!user) {
      parts.push(h('p', {}, 'Sign in to keep your progress in an account and continue on another device. What you have finished here is added to it.'),
        h('div', { class: 'stack' }, providers.map((p, n) => button('Sign in with ' + NAMES[p], ['blue', 'yellow', 'purple'][n], () => account.signIn(p), { 'data-first': n === 0 }))),
        h('p', { class: 'soft' }, 'Kept are your name, number and email address there, your best times and the last level. The email address is only used to fill in how to reach you in a bug report.'));
    } else {
      parts.push(h('p', {}, `Signed in as ${user.name}. ${Object.keys(store.best).length} of ${store.keys.length} levels finished.`),
        h('div', { class: 'buttons' }, button('Save now', 'green', () => tried(() => account.sync(), 'Everything is saved.')), button('Sign out', 'grey', () => tried(() => account.signOut(false), 'Signed out. Your progress is in your account.')),
          button('Sign out everywhere', 'grey', () => tried(() => account.signOut(true), 'Signed out on every device.'))),
        h('h3', {}, 'Ways to sign in'));
      for (const p of Object.keys(NAMES)) {
        const has = user.providers.includes(p);
        if (!has && !providers.includes(p)) continue;
        parts.push(h('div', { class: 'row' }, h('span', {}, NAMES[p]), has
          ? button('Remove', 'grey', () => tried(() => account.unlink(p), NAMES[p] + ' was removed.'), { disabled: user.providers.length < 2 })
          : button('Add', 'blue', () => account.signIn(p, true))));
      }
      parts.push(h('h3', {}, 'Your data'), h('div', { class: 'buttons' },
        h('a', { class: 'b blue', href: 'api/export.php', download: 'kye.json' }, 'Download'),
        button('Delete the account', 'orange', async () => {
          if (await ui.ask('Delete the account?', 'The account and the progress saved in it are deleted at once. The progress on this device stays.', [['Keep', 'green', false], ['Delete', 'orange', true]])) tried(() => account.remove(), 'The account was deleted.');
        })));
    }
    fill(body, ...parts);
    if (had) { const b = body.querySelector('button'); if (b) b.focus(); }
  };
  draw();
  app.onAccount = draw;
  ui.open(ui.screen('account', 'Account', {}, h('div', { class: 'scroll' }, body)), { back: () => { app.onAccount = null; ui.close(); }, first: body.querySelector('button') });
}
