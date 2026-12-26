import { World, STEPS_PER_SECOND } from './engine/world.js';
import { Keys } from './engine/keys.js';
import { WIDTH, HEIGHT, parseLevel, canBeWon, optionTexts } from './engine/level.js';
import { View, drawIcon } from './view/view.js';
import { Clock, STEP } from './clock.js';
import { Input } from './input.js';
import * as sound from './sound.js';
import { Store, readUnitySave } from './store.js';
import { Account, machine } from './account.js';
import * as ui from './ui.js';
import { h, button, fill } from './ui.js';
import { fromLink, toLink, clean } from './share.js';
import * as replays from './replay.js';
import { showResult } from './result.js';
import { showLevels, showSettings, showHelp, showAccount, saveReplay } from './screens.js';
import { Editor } from './editor.js';

const $ = id => document.getElementById(id);
const touch = matchMedia('(pointer: coarse)');
const app = { store: null, account: null, levels: {}, keys: [] };
window.kye = app;

const canvas = $('board'), clock = new Clock(), keys = new Keys(), input = new Input();
let view = null, world = null, running = false, settle = 0, asked = 0;
// What is being played. key: a built-in level; from: 'editor' or 'link' for the others, which keep no best time. from: 'replay' with
// replay: nobody plays, it is only watched.
let game = { key: null, level: null, from: '' }, played = false;
let recorder = null, player = null, speed = 1;

// ---- Loading -------------------------------------------------------------------------------------------------------

const image = src => new Promise((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = no;
  i.src = src;
});

async function begin() {
  ui.attachKeys();
  ui.attachPointer();
  ui.open($('menu'), { back: () => {} });
  let ready = prepare(), broken = false;
  const trouble = () => { broken = true; ui.note('The game could not be loaded. Check the connection and try again.'); };
  $('menu').addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (!go) return;
    if (broken) location.reload();
    else ready.then(() => ACTIONS[go.dataset.go](), () => {});
  });
  try { await ready; } catch (e) { return trouble(); }
  openLink();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  app.account.changed = accountChanged;
  app.account.report('launch', { platform: 'Web', ...machine() });
  await app.account.load();
  return signedIn();
}

async function prepare() {
  const [sheet, text] = await Promise.all([
    image(FILES.sprites),
    fetch(FILES.levels).then(r => { if (!r.ok) throw new Error('levels'); return r.text(); }),
  ]);
  for (const part of text.split('\n=')) {
    const end = part.indexOf('\n'), key = part.slice(0, end).replace(/^=/, '');
    app.levels[key] = part.slice(end + 1);
    app.keys.push(key);
  }
  app.sheet = sheet;
  app.store = new Store(app.keys);
  app.account = new Account(app.store);
  view = new View(canvas, sheet);
  drawIcon($('diamonds').firstElementChild, sheet, 'diamond', 32);
  input.setKeys(app.store.settings.keys);
  input.attach(canvas);
  input.attachPad($('pad'));
  wire();
  if (!app.store.imported) await importOld();
  load(app.store.highest);
  applySettings();
}

// Once: what was saved here by the version of the game that was at this address before.
async function importOld() {
  const old = await readUnitySave(), store = app.store;
  if (old === undefined) return;
  store.change(() => {
    if (old) {
      if (store.merge(old.best)) ui.note('Your progress was taken over.');
      if (!store.last && store.known.has(old.last)) store.last = { key: old.last, at: 0 };
      if (old.pid) store.pid = old.pid;
    }
    store.imported = true;
  });
}

function openLink() {
  const m = /^#(level|replay)=([\w-]+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  if (m[1] === 'replay') {
    const replay = replays.fromCode(m[2]);
    return replay ? watch(replay) : ui.note('This link does not hold a replay.');
  }
  const level = fromLink(m[2]);
  if (level) play(level, 'link');
  else ui.note('This link does not hold a level.');
}

function signedIn() {
  const m = /^#signin=(\w+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  ui.note({
    ok: app.account.user ? 'Signed in. Your progress is saved to your account.' : 'Signed in.',
    cancelled: 'Sign-in was cancelled.',
    taken: 'That account already belongs to another player here.',
  }[m[1]] || 'Sign-in did not work. Please try again.');
}

function accountChanged() {
  const { account } = app, b = $('account-button');
  b.hidden = !account.reached || !(account.user || account.providers.length);
  b.textContent = account.user ? account.user.name : 'Sign in to save your progress';
  // Another device may have been further.
  if (!played && !game.from && app.store.highest !== game.key) load(app.store.highest);
  if (app.onAccount) app.onAccount();
}

// ---- Levels -------------------------------------------------------------------------------------------------------

const levelOf = key => parseLevel(app.levels[key]);

function load(key) { start({ key, level: levelOf(key), from: '' }); }

function start(next) {
  game = next;
  const seed = game.replay ? game.replay.seed : replays.newSeed();
  world = new World(game.level, replays.seeded(seed));
  recorder = game.replay ? null : new replays.Recorder(seed);
  player = game.replay ? new replays.Player(game.replay) : null;
  $('speed').hidden = !player;
  setSpeed(1);
  cheat();
  view.start();
  input.release();
  clock.reset();
  $('level-name').textContent = game.level.name;
  $('level-hint').textContent = game.replay ? replayText(game.replay) : game.level.hint;
  $('board').setAttribute('aria-label', 'Level ' + game.level.name);
  bar(true);
  settle = 0;
  wake();
}

function cheat() {
  if (player) return; // a replay has its own
  const { cheats, lives, god } = app.store.settings;
  world.endless = !!(cheats && lives);
  world.god = !!(cheats && god);
}

// Only the built-in levels are counted. Names as Kye for Unity sends them.
function tell(event, level, more) {
  if (game.key) app.account.report(event, { level, ...more, ...(app.store.settings.cheats && { cheats: true }) });
}

function playKey(key) {
  played = true;
  app.store.played(key);
  app.account.later();
  ui.closeAll();
  load(key);
  tell('level_started', key);
  resume();
}

function play(level, from) {
  ui.closeAll();
  start({ key: null, level, from });
  resume();
  if (!canBeWon(level)) ui.note('This level has no diamonds. It can be played, but not completed.');
  else if (level.options) ui.note('In this level: ' + optionTexts(level.options).join(', ') + '.');
}

// ---- Replays ------------------------------------------------------------------------------------------------------

const replayText = r => `Replay: ${r.won ? 'completed in' : 'lost after'} ${ui.time(replays.milliseconds(r.steps))}${r.cheated ? ', with cheats' : ''}`;

function watch(replay) {
  ui.closeAll();
  start({ key: null, level: replay.level, from: 'replay', replay });
  resume();
  const own = app.keys.includes(replay.key) && app.levels[replay.key];
  if (replay.key && (!own || toLink(clean(parseLevel(own))) !== toLink(replay.level))) ui.note('This is not the level as it is in the game.');
}

function setSpeed(n) {
  speed = n;
  $('speed').textContent = n + '×';
}

function replayOver() {
  stop();
  const { replay } = game, same = (world.state === 'complete') === replay.won && world.state !== 'playing' && world.elapsed === replay.steps;
  ui.open(h('section', { id: 'replay-over', class: 'screen center', role: 'dialog', 'aria-label': 'End of the replay' }, h('div', { class: 'box' },
    h('h3', {}, 'End of the replay'), h('p', {}, replay.level.name), h('p', { class: 'soft' }, replayText(replay)),
    !same && h('p', { class: 'soft' }, 'It went differently from when it was played. It may come from another version of the game.'),
    h('div', { class: 'stack' },
      button('Watch again', 'green', restart, { 'data-first': true }),
      h('div', { class: 'pair' }, button('Keep it', 'yellow', () => ui.note(replays.keep(replay) ? 'Kept under Levels, Replays.' : NO_ROOM)), button('Save as a file', 'blue', () => saveReplay(replay))),
      h('div', { class: 'pair' }, button('Levels', 'blue', () => showLevels(app)), button('Main menu', 'grey', toMenu))))), { back: () => {} });
}

const NO_ROOM = 'There is no room for another replay. Delete some under Levels, Replays.';

function restart() {
  tell('level_restarted', game.level.name);
  ui.closeAll();
  start(game);
  resume();
}

function neighbour(step) {
  const n = app.keys.indexOf(game.key);
  return n < 0 ? null : app.keys[n + step] || null;
}

function go(step) {
  if (game.from === 'editor') { app.editor.back(); return; }
  if (!game.key) return;
  const key = neighbour(step);
  if (!key) return ui.note(step > 0 ? 'This is the last level.' : 'This is the first level.');
  if (!app.store.unlocked(key)) return ui.note('Finish this level to open the next one.');
  playKey(key);
}

const ACTIONS = {
  play: () => playKey(app.store.highest),
  random() { // from the pause menu
    const open = app.keys.filter(k => app.store.unlocked(k)), key = open[Math.floor(Math.random() * open.length)];
    app.account.report('random_level', { level: key });
    playKey(key);
  },
  levels: () => showLevels(app),
  editor: () => app.editor.open(),
  settings: () => showSettings(app),
  help: () => showHelp(app),
  account: () => showAccount(app),
};

Object.assign(app, { playKey, play, watch, levelOf, applySettings, input, edit: key => app.editor.open(levelOf(key)), toMenu, world: () => world, game: () => game });
app.editor = new Editor(app);

// ---- The bar ------------------------------------------------------------------------------------------------------

let shown = {};
function bar(force) {
  if (force || shown.diamonds !== world.diamonds) $('diamond-count').textContent = shown.diamonds = world.diamonds;
  if (force) {
    const all = world.allLives;
    fill($('lives'), ...Array.from({ length: all === Infinity ? 1 : all }, () => h('i', {})), ...(all === Infinity ? [h('b', {}, '∞')] : []));
    $('time').classList.toggle('up', !world.limit);
    $('time').setAttribute('aria-label', world.limit ? 'Time left' : 'Time');
    $('moves').hidden = !world.maxMoves;
  }
  if (force || shown.lives !== world.lives) {
    shown.lives = world.lives;
    [...$('lives').querySelectorAll('i')].forEach((e, n) => e.classList.toggle('lost', n >= world.lives));
    $('lives').setAttribute('aria-label', world.lives === Infinity ? 'Unlimited lives' : world.lives + (world.lives === 1 ? ' life' : ' lives'));
  }
  // What is left of a limit, or else how long it has been.
  const seconds = world.limit ? world.left : Math.floor(world.elapsed / STEPS_PER_SECOND);
  if (force || shown.seconds !== seconds) {
    shown.seconds = seconds;
    $('time').textContent = ui.time(seconds * 1000);
    $('time').classList.toggle('low', !!world.limit && seconds <= 10);
  }
  if (world.maxMoves && (force || shown.moves !== world.moves)) {
    shown.moves = world.moves;
    const left = Math.max(0, world.maxMoves - world.moves);
    $('moves').textContent = left + (left === 1 ? ' move' : ' moves');
    $('moves').classList.toggle('low', left <= 5);
  }
}

// ---- Playing ------------------------------------------------------------------------------------------------------

function resume() {
  if (world.state !== 'playing') return;
  ui.closeAll();
  running = true;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  input.release();
  clock.reset();
  sound.wake();
  wake();
}

function pause() {
  if (!running) return;
  stop();
  const s = h('section', { id: 'pause', class: 'screen center', role: 'dialog', 'aria-label': 'Paused' },
    h('h2', {}, game.level.name || 'Paused'), h('p', {}, game.level.hint),
    h('div', { class: 'stack' },
      button('Resume', 'green', resume, { 'data-first': true }),
      button(player ? 'Watch from the start' : 'Restart', 'orange', restart),
      game.key && h('div', { class: 'pair' }, button('Previous', 'blue', () => go(-1), { disabled: !neighbour(-1) }), button('Next', 'blue', () => go(1), { disabled: !neighbour(1) || !app.store.unlocked(neighbour(1)) })),
      game.key && button('Random', 'purple', ACTIONS.random),
      game.from === 'editor' ? button('Back to the editor', 'yellow', () => app.editor.back()) : button('Levels', 'blue', () => showLevels(app)),
      button('Settings', 'pink', () => showSettings(app)),
      button('Main menu', 'grey', toMenu)));
  ui.open(s, { back: resume });
}

function stop() {
  running = false;
  settle = 0.6; // lets the pictures arrive
  input.release();
  wake();
}

function toMenu() {
  ui.closeAll();
  load(app.store.highest);
  ui.open($('menu'), { back: () => {} });
}

function ended() {
  if (player) return replayOver();
  stop();
  const won = world.state === 'complete', replay = recorder.done(world, game.key), next = won && neighbour(1), name = game.level.name;
  let line = won ? game.level.message || world.reason : world.reason, time = '', note = '', record = false, more = { reason: world.reason };
  if (won) {
    sound.play('complete');
    const ms = Math.max(1, Math.round(world.elapsed * STEP * 1000));
    more = { time: ms };
    time = ui.time(ms);
    if (world.cheated) note = 'Not kept because of the cheats';
    else if (game.key) {
      const before = app.store.best[game.key], better = app.store.finish(game.key, ms);
      app.account.later();
      record = better && !!before;
      if (better && replay) app.account.sendReplay(replays.toCode(replay));
      if (!better) note = `Best ${ui.time(before)}`;
    }
  }
  tell(won ? 'level_complete' : 'level_failed', name, more);
  const editor = game.from === 'editor', menu = button('Main menu', 'grey', toMenu);
  const save = replay && button('Save replay', 'yellow', () => {
    if (!replays.keep(replay)) return ui.note(NO_ROOM);
    save.textContent = 'Replay saved';
    ui.note('Saved. It is under Levels, Replays.');
  });
  const s = showResult({
    won, line, time, note, record, sheet: app.sheet, calm: view.calm,
    last: won && game.key && !next,
    progress: won && game.key && [Object.keys(app.store.best).length, app.keys.length],
  }, h('div', { class: 'stack' },
    editor && button('Back to the editor', 'yellow', () => app.editor.back(), { 'data-first': true }),
    next && button('Next level', 'green', () => playKey(next), { 'data-first': true }),
    h('div', { class: 'pair' },
      button(won ? 'Play again' : 'Try again', won ? 'orange' : 'green', restart, { 'data-first': !next && !editor }),
      editor ? menu : button('Levels', 'blue', () => showLevels(app))),
    editor || !save ? save || !editor && menu : h('div', { class: 'pair' }, save, menu)));
  // Only its buttons leave it: a key meant for the game must not skip it.
  ui.open(s, { back: () => {} });
}

const SOUNDS = { diamond: 'diamond', pop: 'pop', death: 'death', blackhole: 'blackhole', boom: 'boom', kill: 'kill' };

function events(list) {
  for (const [what, x, y] of list) {
    if (SOUNDS[what]) sound.play(SOUNDS[what]);
    else if (what === 'effect') view.spark(x, y);
    else if (what === 'ghost') view.ghost(x, y);
  }
}

// Asks for one more frame. Nothing runs while nothing moves.
function wake() { if (!asked && world) asked = requestAnimationFrame(frame); }

function frame(now) {
  asked = 0;
  const { dt, steps } = clock.frame(now);
  if (running) {
    input.poll(now);
    for (let n = 0; n < steps * speed && running; n++) {
      const { held, pressed, pointer } = input.take();
      let now;
      if (player) {
        now = player.next();
        if (!now) { replayOver(); break; }
        world.god = now.god;
        world.endless = now.endless;
      } else {
        keys.frame(held, pressed);
        now = { x: keys.x, y: keys.y, down: keys.down, pointer };
        recorder.add(now, world);
      }
      world.step(now);
      view.motion.step(world);
      if (world.events.length) events(world.events);
      if (world.state !== 'playing') { ended(); break; }
    }
    bar(false);
  }
  const moving = running || settle > 0;
  if (!running) settle -= dt;
  if (running) view.motion.play(clock.owed / STEP * speed);
  else if (moving) view.motion.settle(dt / STEP);
  view.draw(world, moving ? dt * speed : 0);
  if (moving) wake();
}

// ---- Size ---------------------------------------------------------------------------------------------------------

function resize() {
  if (!view) return;
  const wide = innerWidth > innerHeight, pad = $('pad'), want = app.store.settings.pad || 'touch';
  pad.hidden = !(want === 'always' || (want === 'touch' && touch.matches));
  document.body.classList.toggle('wide', wide);
  const r = $('stage').getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
  const cell = Math.max(6, Math.floor(Math.min(r.width * ratio / WIDTH, r.height * ratio / HEIGHT)));
  view.resize(Math.min(cell, 128), ratio);
  wake();
}

input.toCell = (x, y) => {
  const r = canvas.getBoundingClientRect();
  return { x: Math.floor((x - r.left) / r.width * WIDTH), y: HEIGHT - 1 - Math.floor((y - r.top) / r.height * HEIGHT) };
};

function applySettings() {
  const s = app.store.settings;
  sound.setVolume(s.volume === undefined ? 0.8 : s.volume);
  view.calm = s.motion === 'less';
  document.body.classList.toggle('calm', view.calm);
  view.all = true;
  cheat();
  input.setKeys(s.keys);
  resize();
}

function wire() {
  input.playing = () => running;
  document.addEventListener('keydown', e => { if (e.key === 'Meta') input.release(true); });
  input.onButton = b => ({ pause, restart, next: () => go(1), previous: () => go(-1) }[b]());
  input.onMenu = way => { if (!app.editor.steer(way)) ui.steer(way); };
  // Controllers send no events, so menus ask now and then, and only if there is one.
  let timer = 0;
  input.onPads = () => {
    clearInterval(timer);
    if (input.pads) timer = setInterval(() => { if (!running && !document.hidden) input.poll(performance.now()); }, 33);
  };
  $('speed').addEventListener('click', () => { setSpeed(speed === 4 ? 1 : speed * 2); $('speed').blur(); });
  $('menu-button').addEventListener('click', () => (running ? pause() : 0));
  addEventListener('pointerdown', () => { sound.wake(); }, true);
  addEventListener('keydown', () => sound.wake(), true);
  addEventListener('resize', resize);
  // Some browsers tell of a turned phone before the page has its new size.
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(resize)).observe($('stage'));
  touch.addEventListener && touch.addEventListener('change', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pause(); sound.rest(); } else { clock.reset(); wake(); }
  });
  addEventListener('hashchange', openLink);
  addEventListener('online', () => app.account.load());
}

begin();
