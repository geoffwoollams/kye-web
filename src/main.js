import { World, STEPS_PER_SECOND } from './engine/world.js';
import { Keys } from './engine/keys.js';
import { WIDTH, HEIGHT, parseLevel, canBeWon, countDiamonds } from './engine/level.js';
import { View, drawIcon } from './view/view.js';
import { Clock, STEP } from './clock.js';
import { Input, calm, still } from './input.js';
import * as sound from './sound.js';
import { Store, readUnitySave, chosenLanguage, PER_SKIP } from './store.js';
import { Account, NAMES, machine } from './account.js';
import { site, get } from './files.js';
import * as ui from './ui.js';
import { h, button, fill } from './ui.js';
import { fromLink, clean } from './share.js';
import { ALTERED, fingerprint } from './boards.js';
import * as replays from './replay.js';
import { showResult } from './result.js';
import { showLevels, showSettings, showHelp, showAccount, signInButtons, notLoaded } from './screens.js';
import { Editor } from './editor.js';
import * as i18n from './i18n.js';
import { t, tn } from './i18n.js';
import { optionTexts } from './names.js';
import { Update, goesOn } from './update.js';
import { Autoplay } from './auto/autoplay.js';

const $ = id => document.getElementById(id);
const touch = matchMedia('(pointer: coarse)');
const app = { store: null, account: null, levels: {}, keys: [], languages: FILES.languages };
window.kye = app;

const canvas = $('board'), clock = new Clock(), keys = new Keys(), input = new Input();
let view = null, world = null, running = false, settle = 0, asked = 0;
// What is being played. key: a built-in level; from: 'editor', 'link', 'file' or 'text' for the others, which keep no best time. from: 'replay' with
// replay: nobody plays, it is only watched.
let game = { key: null, level: null, from: '' }, played = false;
let begun = false; // whether a level was started and is neither finished nor lost
let recorder = null, player = null, speed = 1, halted = false; // halted: a replay that a tap has stopped
const auto = new Autoplay();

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
  const words = firstLanguage(), ready = prepare(words);
  let broken = false;
  const trouble = async () => { broken = true; await words; ui.note(t('The game could not be loaded. Check the connection and try again.')); };
  $('menu').addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (!go) return;
    if (broken) location.reload();
    else ready.then(() => ACTIONS[go.dataset.go](), () => {});
  });
  try { await ready; } catch (e) { return trouble(); }
  const next = goesOn();
  // With the languages that the browser asks for and the game doesn't have, so that it is known which ones are missed.
  const missed = i18n.missing(navigator.languages, app.languages).join(', ');
  if (next === null) app.account.report('launch', { platform: 'Web', ...machine(), reason: i18n.current(), ...(missed && { languages: missed }) });
  if (next && app.store.unlocked(next)) playKey(next);
  openLink();
  if (!site) app.update = new Update(renew);
  if (!site && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  app.account.changed = accountChanged;
  await app.account.load();
  return signedIn();
}

// The language is known before anything is written. English stands in for one that can't be had.
async function firstLanguage() {
  try { await i18n.load(i18n.pick(chosenLanguage(), navigator.languages, app.languages), app.languages); } catch (e) { /* no connection */ }
  i18n.label(document);
  document.documentElement.classList.remove('wait');
  ui.fitAgain();
}

// Everything on the page is made again in the new language, and a game that is paused stays as it is.
app.setLanguage = async chosen => {
  const { store } = app, untouched = app.editor.untouched(), before = i18n.current();
  let done = false;
  try {
    done = await i18n.load(i18n.pick(chosen, navigator.languages, app.languages), app.languages);
  } catch (e) {
    ui.note(t('The language could not be loaded. Check the connection and try again.'));
    ui.remake();
  }
  if (!done) return;
  if (i18n.current() !== before) app.account.report('language_changed', { reason: `${before} to ${i18n.current()}` });
  if (untouched) app.editor.forget();
  store.change(() => { if (chosen) store.settings.language = chosen; else delete store.settings.language; });
  i18n.label(document);
  labels();
  showLanguage();
  ui.remake();
};

async function prepare(words) {
  const [sheet, text] = await Promise.all([
    image(FILES.sprites),
    get(FILES.levels).then(r => { if (!r.ok) throw new Error('levels'); return r.text(); }),
  ]);
  for (const part of text.split('\n=')) {
    const end = part.indexOf('\n'), key = part.slice(0, end).replace(/^=/, '');
    app.levels[key] = part.slice(end + 1);
    app.keys.push(key);
  }
  await words;
  app.sheet = sheet;
  app.store = new Store(app.keys, Object.fromEntries(Object.keys(ALTERED).map(key => [key, boardOf(key)])));
  app.account = new Account(app.store);
  view = new View(canvas, sheet);
  drawIcon($('diamonds').firstElementChild, sheet, 'diamond', 32);
  drawIcon($('keys').firstElementChild, sheet, 'key', 32);
  input.setKeys(app.store.settings.keys);
  if (app.store.settings.typed) Object.assign(input.typed, app.store.settings.typed);
  input.onTyped = () => app.store.change(() => { app.store.settings.typed = { ...input.typed }; });
  input.askLayout();
  input.attach(canvas);
  still();
  calm($('game'), 'touchend'); // around the board, where a quick tap can land as well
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
      if (store.merge(old.best)) ui.note(t('Your progress from the earlier version of the game was copied.'));
      if (!store.last && store.known.has(old.last)) store.last = { key: old.last, at: 0 };
      if (old.pid) store.pid = old.pid;
    }
    store.imported = true;
  });
}

// The replay of a link, or null: either it is in the link itself or it is kept on the site under a short number.
async function replayOf(code) {
  return replays.fromCode(replays.isNumber(code) ? await app.account.savedReplay(code) || '' : code);
}

async function openLink() {
  const m = /^#(level|replay)=([\w-]+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  const replay = m[1] === 'replay' && await replayOf(m[2]), level = m[1] === 'level' && fromLink(m[2]);
  app.account.report('link_opened', { reason: replay || level ? m[1] : m[1] + ', not readable' });
  if (m[1] === 'replay') {
    return replay ? watch(replay) : ui.note(replays.isNumber(m[2]) ? notLoaded() : t('This link does not hold a replay.'));
  }
  if (level) play(level, 'link');
  else ui.note(t('This link does not hold a level.'));
}

function signedIn() {
  const m = /^#signin=(\w+)(?:&by=(\w+))?(?:&(new|link)=1)?$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  const by = NAMES[m[2]];
  if (m[1] !== 'ok') app.account.report('signin_failed', { reason: [{ cancelled: 'cancelled', taken: 'taken' }[m[1]] || 'failed', by].filter(Boolean).join(', ') });
  else if (app.account.user && m[3] !== 'link') app.account.report(m[3] === 'new' ? 'user_registered' : 'user_signedin', by && { reason: by });
  ui.note({
    ok: app.account.user ? t('Signed in. Your progress is saved to your account.') : t('Signed in.'),
    cancelled: t('Sign-in was cancelled.'),
    taken: t('That account already belongs to another player here.'),
  }[m[1]] || t('Sign-in did not work. Please try again.'));
}

// The languages by their own names, on the main menu.
function drawLanguages() {
  const s = $('language-menu');
  fill(s, ...i18n.LANGUAGES.filter(l => l.code === 'en' || app.languages[l.code]).map(l => h('option', { value: l.code, lang: l.code }, l.name)));
  s.addEventListener('change', async () => {
    await app.setLanguage(s.value);
    showLanguage();
  });
  showLanguage();
  s.parentElement.hidden = false;
}

function showLanguage() { $('language-menu').value = i18n.current(); }

function accountLabel() {
  const { account } = app, b = $('account-button');
  b.hidden = !account.reached || !(account.user || account.providers.length);
  b.textContent = account.user ? account.called : t('What is saved?');
  b.className = account.user ? 'plain' : 'about';
  $('sign-in').hidden = b.hidden || !!account.user;
  $('menu').classList.toggle('asks', !$('sign-in').hidden);
  if (!$('sign-in').hidden) fill($('sign-in').lastElementChild, ...signInButtons(account));
}

function accountChanged() {
  accountLabel();
  // Another device may have been further.
  if (!played && !game.from && app.store.highest !== game.key) load(app.store.highest);
  if (app.onAccount) app.onAccount();
}

// ---- Levels -------------------------------------------------------------------------------------------------------

const levelOf = key => parseLevel(app.levels[key]);
const boardOf = key => fingerprint(clean(levelOf(key)));

function load(key) { start({ key, level: levelOf(key), from: '' }); }

function start(next) {
  if (next !== game) left();
  auto.forget();
  game = next;
  const seed = game.replay ? game.replay.seed : replays.newSeed();
  world = new World(game.level, replays.seeded(seed));
  recorder = game.replay ? null : new replays.Recorder(seed);
  player = game.replay ? new replays.Player(game.replay) : null;
  $('stage').classList.toggle('replay', !!player);
  setSpeed(1);
  setStill(false);
  cheat();
  view.start();
  input.release();
  clock.reset();
  labels();
  settle = 0;
  wake();
}

// What the bar says about the level.
function labels() {
  $('level-name').textContent = game.level.name;
  $('level-hint').textContent = game.replay ? replayText(game.replay) : game.level.hint;
  $('board').setAttribute('aria-label', t('Level {name}', { name: game.level.name }));
  accountLabel();
  bar(true);
  autoLabel();
}

function cheat() {
  if (player) return; // a replay has its own
  const { cheats } = app.store;
  world.endless = cheats.includes('lives');
  world.god = cheats.includes('god');
}

// Only the built-in levels are counted. Names as Kye for Unity sends them.
function tell(event, level, more) {
  if (game.key) app.account.report(event, { level, ...more, ...helped() });
}

// Of the others only that they are played, from where, and how it ends: never the level or its name.
function tellOwn(what, more) {
  if (!game.key && !game.replay) app.account.report((game.from === 'editor' ? 'editor_' : 'custom_') + what, { ...more, ...helped() });
}

function helped() {
  const byAuto = !!recorder && recorder.auto, on = [...app.store.cheats, ...(byAuto ? ['autoplay'] : []), ...(recorder && recorder.back ? ['back'] : [])];
  // One that was on earlier in this level and is off by now.
  if (world.cheated && !on.some(c => c !== 'unlock')) on.push('earlier');
  return { ...(on.length && { cheats: true, which: on.join(', ') }), ...(byAuto && { autoplay: true }) };
}

// The level that was played is given up for something else.
function left() {
  if (!begun) return;
  begun = false;
  tell('level_quit', game.level.name, soFar());
  tellOwn('result', { reason: 'left', ...soFar() });
}

function soFar() {
  const time = Math.round(world.elapsed * STEP * 1000);
  return time > 0 && { time };
}

// Whether the page can be loaded again without losing anything but the level that is being played.
const spare = () => !app.editor.level || app.editor.untouched();

// On the main menu a newer version is loaded at once; in a game it waits for the next level.
function renew() {
  const top = ui.current();
  if (!running && top && top.element === $('menu') && spare()) app.update.load();
}

function playKey(key) {
  auto.stop();
  played = true;
  app.store.played(key);
  if (app.update && spare() && app.update.load(key)) return;
  app.account.later();
  ui.closeAll();
  load(key);
  tell('level_started', key);
  begun = true;
  resume();
}

function play(level, from) {
  auto.stop();
  ui.closeAll();
  start({ key: null, level, from });
  startOwn();
  resume();
  if (!canBeWon(level)) ui.note(t('This level has no diamonds. It can be played, but not completed.'));
  else if (level.options) ui.note(t('In this level: {rules}.', { rules: i18n.list(optionTexts(level.options)) }));
}

// A level that isn't built in was started. Trying it again before it is over is the same game.
function startOwn() {
  const { level, from } = game, diamonds = countDiamonds(level);
  begun = true;
  tellOwn(from === 'editor' ? 'play' : 'started', { reason: from === 'editor' ? [`${diamonds} diamond${diamonds === 1 ? '' : 's'}`, level.options && 'level options'].filter(Boolean).join(', ') : from });
  app.account.playedLevel(level);
}

// ---- Replays ------------------------------------------------------------------------------------------------------

function replayText(r) {
  const time = ui.time(replays.milliseconds(r.steps));
  if (r.cheated) {
    const { god, endless } = replays.cheats(r), names = [god && t('God mode'), endless && t('Unlimited lives'), r.auto && t('Autoplay'), r.back && t('Go back 10 seconds')].filter(Boolean);
    return (r.won ? t('Replay: completed in {time}, with cheats', { time }) : t('Replay: lost after {time}, with cheats', { time })) + (names.length ? ` (${i18n.list(names)})` : '');
  }
  return r.won ? t('Replay: completed in {time}', { time }) : t('Replay: lost after {time}', { time });
}

function watch(replay) {
  auto.stop();
  app.account.report('replay_watched', { level: app.keys.includes(replay.key) ? replay.key : undefined });
  app.account.watched(replays.toCode(replay), replay.key);
  ui.closeAll();
  start({ key: null, level: replay.level, from: 'replay', replay });
  resume();
  const own = app.keys.includes(replay.key), changed = own && boardOf(replay.key) !== fingerprint(replay.level);
  // On a phone the bar has no room for the cheats.
  const notes = [replay.cheated && replayText(replay), changed && t('This level has changed since this replay was made.'), replay.key && !own && t('This is not the level as it is in the game.')].filter(Boolean);
  if (notes.length) ui.note(notes.join('\n'));
}

function setSpeed(n) {
  speed = n;
  $('speed').textContent = n + '×';
}

// A tap on the board stops a replay, and the next one lets it go on.
function setStill(on) {
  halted = on;
  $('still').hidden = !on;
  if (on) settle = 0.6;
  clock.reset();
  wake();
}

function replayOver() {
  stop();
  const { replay } = game, same = (world.state === 'complete') === replay.won && world.state !== 'playing' && world.elapsed === replay.steps;
  ui.open(h('section', { id: 'replay-over', class: 'screen center', role: 'dialog', 'aria-label': t('End of the replay') }, h('div', { class: 'box' },
    h('h3', {}, t('End of the replay')), h('p', { dir: 'auto' }, replay.level.name), h('p', { class: 'soft' }, replayText(replay)),
    !same && h('p', { class: 'soft' }, t('It went differently from when it was played. It may come from another version of the game.')),
    h('div', { class: 'stack' },
      button(t('Watch again'), 'green', restart, { 'data-first': true }),
      button(t('Save replay'), 'yellow', () => keepReplay(replay)),
      h('div', { class: 'pair' }, button(t('Levels'), 'blue', () => showLevels(app)), button(t('Main menu'), 'grey', toMenu))))), { back: () => {} });
}

function keepReplay(replay) {
  const kept = replays.keep(replay);
  if (kept) app.account.saveReplay(replays.toCode(replay), replay.level.name);
  ui.note(kept ? t('Saved. It is under Levels, Replays.') : t('There is no room for another replay. Delete some under Levels, Replays.'));
  return kept;
}

function restart() {
  auto.stop();
  again();
}

function again() {
  tell('level_restarted', game.level.name);
  const over = !begun;
  ui.closeAll();
  start(game);
  if (game.key) begun = true;
  else if (over && !game.replay) startOwn();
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
  if (!key) return ui.note(step > 0 ? t('This is the last level.') : t('This is the first level.'));
  if (!app.store.unlocked(key)) return ui.note(app.store.canSkip(game.key) ? t('Finish this level to open the next one, or use a skip in the menu.') : t('Finish this level to open the next one.'));
  playKey(key);
}

// Opens the next level without finishing this one.
async function skip() {
  const { key } = game;
  if (!await ui.ask(t('Skip this level?'), t('The next level opens. You can come back to this one any time.'), [[t('Skip'), 'green', true], [t('Cancel'), 'grey', false]])) return;
  if (!app.store.skip(key)) return ui.note(t('There is no skip left.'));
  tell('level_skipped', game.level.name, { reason: world.state === 'failed' ? 'after losing' : 'from the menu', ...soFar() });
  begun = false; // that says it all
  app.account.later();
  playKey(neighbour(1));
  ui.note(t('Level skipped. Skips: {n}', { n: app.store.skips }));
}

const skipButton = () => game.key && app.store.canSkip(game.key) && button(t('Use a skip ({n})', { n: app.store.skips }), 'purple', skip);

const ACTIONS = {
  play: () => playKey(app.store.highest),
  random() { // from the pause menu
    left();
    const open = app.keys.filter(k => app.store.unlocked(k)), key = open[Math.floor(Math.random() * open.length)];
    app.account.report('random_level', { level: key });
    playKey(key);
  },
  levels: () => showLevels(app),
  editor() {
    app.account.report('editor_opened');
    app.editor.open();
  },
  settings: () => showSettings(app),
  help: () => showHelp(app),
  account: () => showAccount(app),
};

Object.assign(app, { playKey, play, left, watch, replayOf, levelOf, applySettings, input, edit(key) { app.account.report('editor_opened', { level: key }); app.editor.open(levelOf(key)); }, toMenu, world: () => world, game: () => game });
app.editor = new Editor(app);

// ---- The bar ------------------------------------------------------------------------------------------------------

let shown = {};
function bar(force) {
  if (force || shown.diamonds !== world.diamonds) $('diamond-count').textContent = shown.diamonds = world.diamonds;
  if (force || shown.keys !== world.keys) $('key-count').textContent = shown.keys = world.keys;
  if (force) {
    const all = world.allLives;
    fill($('lives'), ...Array.from({ length: all === Infinity ? 1 : all }, () => h('i', {})), ...(all === Infinity ? [h('b', {}, '∞')] : []));
    $('time').classList.toggle('up', !world.limit);
    $('time').setAttribute('aria-label', world.limit ? t('Time left') : t('Time'));
    $('moves').hidden = !world.maxMoves;
    $('keys').hidden = !world.locked;
  }
  if (force || shown.lives !== world.lives) {
    shown.lives = world.lives;
    [...$('lives').querySelectorAll('i')].forEach((e, n) => e.classList.toggle('lost', n >= world.lives));
    $('lives').setAttribute('aria-label', world.lives === Infinity ? t('Unlimited lives') : tn(world.lives, '{n} life', '{n} lives'));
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
    $('moves').textContent = tn(left, '{n} move', '{n} moves').replace('\u00a0', ' ');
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
  setStill(false);
  autoLabel();
  sound.wake();
  wake();
}

// ---- Going back ----------------------------------------------------------------------------------------------------

// One of the cheats: a level that was taken back counts as cheated. Its replay shows the game without what was taken back.
const BACK = 10; // seconds
const backAllowed = () => app.store.goBack && !player && world.elapsed > 0;

function backLabel() { $('back').hidden = !(app.store.goBack && !player); }

function goBack() {
  const before = backAllowed() && recorder.goBack(BACK * STEPS_PER_SECOND, world);
  if (!before) return;
  auto.stop();
  world = before;
  cheat();
  view.start();
  begun = true;
  resume();
  bar(true);
}

// ---- Autoplay -----------------------------------------------------------------------------------------------------

// One of the cheats: a level it has played in counts as cheated, whoever finishes it.
let thinks = 0; // since when
const autoAllowed = () => app.store.autoplay && !player;

function autoLabel() {
  backLabel();
  if (auto.on && !autoAllowed()) auto.stop();
  const b = $('autoplay'), on = auto.on;
  b.hidden = !autoAllowed();
  $('bar').classList.toggle('tight', world.locked && !b.hidden);
  b.setAttribute('aria-pressed', on);
  $('speed').hidden = !player && !on;
  $('bar').classList.toggle('auto', on);
  if (!player && !on && speed > 1) setSpeed(1);
  // Most of the time it is quick enough that nobody has to be told.
  if (!auto.thinking) thinks = 0; else thinks ||= performance.now();
  const slow = thinks > 0 && performance.now() - thinks > 500;
  b.classList.toggle('thinking', slow);
  const said = slow ? t('Autoplay is thinking') : '';
  if ($('thinking').textContent !== said) $('thinking').textContent = said;
}

function autoSwitch() {
  if (!running) return;
  if (auto.on) auto.stop(); else auto.start();
  autoLabel();
}

function autoEnd(text) {
  auto.stop();
  autoLabel();
  ui.note(text);
}

auto.onBroken = () => autoEnd(t('Autoplay does not work in this browser.'));

// Its next step, or nothing while it is thinking. Kye may still be following the pointer: that ends first.
function autoStep(pointer) {
  if (world.follow) return { held: 0, pressed: 0, pointer: { ...pointer, toggle: true } };
  const way = auto.take(world, game.key);
  if (way) recorder.auto = world.cheated = true;
  return way && { ...way, pointer };
}

// It has found no way: the level is the player's again, just as it stands.
async function autoStuck() {
  auto.stop();
  autoLabel();
  stop();
  tell('autoplay_stuck', game.level.name, soFar());
  const now = world;
  await ui.ask(t('Autoplay couldn\'t find a solution this time.'), t('You can go on from here, or try the level again.'), [[t('Keep playing'), 'green', true]]);
  if (world === now) resume();
}

function pause() {
  if (!running) return;
  stop();
  ui.open(pauseScreen(), { back: resume, make: pauseScreen });
}

function pauseScreen() {
  return h('section', { id: 'pause', class: 'screen center', role: 'dialog', 'aria-label': t('Paused') },
    h('div', { class: 'plate' }, h('h2', { dir: 'auto' }, game.level.name || t('Paused')), game.level.hint && h('p', { dir: 'auto' }, game.level.hint)),
    h('div', { class: 'stack' },
      button(t('Resume'), 'green', resume, { 'data-first': true }),
      button(player ? t('Watch from the start') : t('Restart'), 'orange', restart),
      game.key && h('div', { class: 'pair' }, button(t('Previous'), 'blue', () => go(-1), { disabled: !neighbour(-1) }), button(t('Next'), 'blue', () => go(1), { disabled: !neighbour(1) || !app.store.unlocked(neighbour(1)) })),
      skipButton(),
      game.key && button(t('Random'), 'purple', ACTIONS.random),
      game.from === 'editor' ? button(t('Back to the editor'), 'yellow', () => app.editor.back()) : button(t('Levels'), 'blue', () => showLevels(app)),
      button(t('Settings'), 'pink', () => showSettings(app)),
      button(t('Main menu'), 'grey', toMenu)));
}

function stop() {
  running = false;
  settle = 0.6; // lets the pictures arrive
  input.release();
  wake();
}

function toMenu() {
  auto.stop();
  ui.closeAll();
  load(app.store.highest);
  ui.open($('menu'), { back: () => {} });
  if (app.update) renew();
}

function ended() {
  if (player) return replayOver();
  auto.stop();
  autoLabel();
  stop();
  const won = world.state === 'complete', replay = recorder.done(world, game.key), name = game.level.name;
  const next = won && neighbour(1);
  let line = won ? game.level.message || i18n.say(world.reason) : i18n.say(world.reason), time = '', note = '', record = false, earned = false, more = { reason: world.reason };
  if (won) {
    sound.play('complete');
    const ms = Math.max(1, Math.round(world.elapsed * STEP * 1000));
    more = { time: ms };
    time = ui.time(ms);
    if (world.cheated) {
      note = t('Time not kept, because cheats were used');
      if (game.key) {
        app.store.finishCheated(game.key); // the next level opens all the same
        app.account.later();
      }
    } else if (game.key) {
      const before = app.store.timeNow(game.key), finished = app.store.finished, better = app.store.finish(game.key, ms);
      app.account.later();
      record = better && !!before;
      earned = app.store.finished > finished && app.store.finished % PER_SKIP === 0;
      if (better && replay) app.account.sendReplay(replays.toCode(replay));
      if (!better) note = t('Best time: {time}', { time: ui.time(before) });
    }
  }
  begun = false;
  tell(won ? 'level_complete' : 'level_failed', name, more);
  tellOwn('result', won ? { reason: 'won', ...more } : { ...soFar(), reason: 'lost: ' + world.reason });
  const editor = game.from === 'editor', menu = button(t('Main menu'), 'grey', toMenu);
  const save = replay && button(t('Save replay'), 'yellow', () => { if (keepReplay(replay)) save.textContent = t('Replay saved'); });
  const s = showResult({
    won, reason: world.reason, line, time, note, record, sheet: app.sheet, calm: view.calm,
    last: won && game.key && !next,
    progress: won && game.key && [app.store.finished, app.keys.length],
    skip: won && game.key && { earned, left: app.store.skips, towards: app.store.finished % PER_SKIP, per: PER_SKIP },
  }, h('div', { class: 'stack' },
    editor && button(t('Back to the editor'), 'yellow', () => app.editor.back(), { 'data-first': true }),
    next && button(t('Next level'), 'green', () => playKey(next), { 'data-first': true }),
    h('div', { class: 'pair' },
      button(won ? t('Play again') : t('Try again'), won ? 'orange' : 'green', restart, { 'data-first': !next && !editor }),
      editor ? menu : button(t('Levels'), 'blue', () => showLevels(app))),
    !won && backAllowed() && button(t('Go back 10 seconds'), 'purple', goBack),
    !won && skipButton(),
    editor || !save ? save || !editor && menu : h('div', { class: 'pair' }, save, menu)));
  // Only its buttons leave it: a key meant for the game must not skip it.
  ui.open(s, { back: () => {} });
}

const SOUNDS = { diamond: 'diamond', pop: 'pop', death: 'death', blackhole: 'blackhole', boom: 'boom', kill: 'kill', key: 'diamond', unlock: 'pop', gate: 'pop' };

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
  if (running && !halted) {
    input.poll(now);
    for (let n = 0; n < steps * speed && running; n++) {
      let { held, pressed, pointer } = input.take(), now;
      if (player) {
        now = player.next();
        if (!now) { replayOver(); break; }
        world.god = now.god;
        world.endless = now.endless;
      } else {
        if (auto.on && (pressed || pointer.click || pointer.toggle)) { // the player takes over
          auto.stop();
          autoLabel();
        }
        if (auto.on) {
          const step = autoStep(pointer);
          autoLabel();
          if (!step) {
            if (auto.hopeless) autoStuck();
            break;
          }
          ({ held, pressed, pointer } = step);
        }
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
  const plays = running && !halted, moving = plays || settle > 0;
  if (!plays) settle -= dt;
  if (plays) view.motion.play(clock.owed / STEP * speed);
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
  autoLabel();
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
    if (input.pads) timer = setInterval(() => { if ((!running || halted) && !document.hidden) input.poll(performance.now()); }, 33);
  };
  $('speed').addEventListener('click', () => { setSpeed(speed === 4 ? 1 : speed * 2); $('speed').blur(); });
  let tap = null;
  $('stage').addEventListener('pointerdown', e => { if (player && running && e.isPrimary && e.button === 0) tap = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
  addEventListener('pointerup', e => {
    if (!tap || tap.id !== e.pointerId) return;
    if (player && running && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 14) setStill(!halted);
    tap = null;
  });
  addEventListener('pointercancel', () => { tap = null; });
  $('back').addEventListener('click', () => { if (running) goBack(); $('back').blur(); });
  $('autoplay').addEventListener('click', () => { autoSwitch(); $('autoplay').blur(); });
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
  addEventListener('appinstalled', () => app.account.report('game_installed'));
  // Closing the page gives the level up too. A browser may bring the page back as it was.
  let closed = false;
  addEventListener('pagehide', () => { closed = begun; left(); });
  addEventListener('pageshow', e => { if (e.persisted && closed) begun = true; });
  drawLanguages();
  addEventListener('online', () => app.account.load());
}

begin();
