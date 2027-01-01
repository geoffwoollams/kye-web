// Checks of the parts that need no browser: the clock, the progress text and the ways to pass on a level.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Clock, STEP } from '../../src/clock.js';
import { pack, unpack } from '../../src/progress.js';
import * as share from '../../src/share.js';
import { parseLevel, levelText } from '../../src/engine/level.js';
import { optionTexts } from '../../src/names.js';
import { World } from '../../src/engine/world.js';
import * as replays from '../../src/replay.js';
import { Motion } from '../../src/view/motion.js';
import { Keys, RIGHT } from '../../src/engine/keys.js';
import { keyName, isLetter, Input } from '../../src/input.js';
import { pack as packGame, unpack as unpackGame } from '../../src/auto/sim.js';
import { enter, Guide, Pilot } from '../../src/auto/planner.js';
import { ALTERED, fingerprint } from '../../src/boards.js';
import { boardsFile } from '../../tools/boards.mjs';
import { Store } from '../../src/store.js';
import { items } from './items.mjs';

const text = fs.readFileSync(path.join(import.meta.dirname, '../../src/data/levels.txt'), 'utf8').replace(/^=/, '');
const levels = text.split('\n=').map(t => ({ key: t.slice(0, t.indexOf('\n')), level: parseLevel(t.slice(t.indexOf('\n') + 1)) }));
const keys = levels.map(l => l.key);
let done = 0;
const only = process.argv[2] || ''; // a part of the names to run
const test = (name, run) => { if (!name.includes(only)) return; run(); done++; console.log('ok', name); };

test('the same number of steps in a minute on every screen', () => {
  for (const rate of [24, 30, 48, 50, 59.94, 60, 60.3, 72, 75, 90, 100, 120, 144, 165, 240, 360]) {
    for (const shake of [0, 0.3]) {
      const c = new Clock();
      let steps = 0, most = 0, none = 0, now = 0;
      c.frame(0);
      for (let n = 1; n <= rate * 60; n++) {
        now = (n + (Math.random() - 0.5) * shake) * 1000 / rate;
        const f = c.frame(now);
        steps += f.steps;
        most = Math.max(most, f.steps);
        if (!f.steps) none++;
      }
      assert(Math.abs(steps - now / 1000 * 60) <= 1.6, `${rate} Hz: ${steps} steps`);
      assert(most <= Math.ceil(60 / rate) + 1, `${rate} Hz: ${most} steps in one frame`);
      if (rate === 60 && !shake) assert.equal(none, 0);
    }
  }
});

test('a stall does not make the game jump', () => {
  const c = new Clock();
  c.frame(0);
  c.frame(16);
  const f = c.frame(60000);
  assert(f.steps <= 7 && f.dt <= 0.1);
  assert(c.frame(60016).steps <= 1);
  assert.equal(c.frame(1000).steps, 0); // a clock that goes back
});

test('a held key takes Kye equally far on every screen', () => {
  const rows = Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : '5' + ' '.repeat(28) + '5'));
  rows[10] = '5K' + ' '.repeat(27) + '5';
  rows[5] = '5' + ' '.repeat(27) + '*5';
  const where = rate => {
    const c = new Clock(), k = new Keys(), w = new World({ name: '', hint: '', message: '', rows });
    let first = true;
    c.frame(0);
    for (let n = 1; n <= rate * 1.2; n++) {
      for (let s = c.frame(n * 1000 / rate).steps; s > 0; s--) {
        k.frame(1 << RIGHT, first ? 1 << RIGHT : 0);
        first = false;
        w.step({ x: k.x, y: k.y, down: k.down });
      }
    }
    return w.kye.x;
  };
  const x = where(60);
  assert(x > 12, 'moved to ' + x);
  for (const rate of [30, 75, 120, 144, 240]) assert(Math.abs(where(rate) - x) <= 1, `${rate} Hz: ${where(rate)}, 60 Hz: ${x}`);
});

test('progress survives the cookie, and all levels fit in one', () => {
  for (let run = 0; run < 300; run++) {
    const best = {};
    for (const k of keys) if (Math.random() < run / 300) best[k] = 10 * Math.ceil(Math.random() ** 3 * 9e6);
    const last = Math.random() < 0.2 ? null : keys[Math.floor(Math.random() * keys.length)];
    const skipped = keys.filter(k => !best[k] && Math.random() < 0.1);
    assert.deepEqual(unpack(pack(best, last, keys, skipped), keys), { best, skipped, boards: {}, cheated: [], last });
    const boards = Object.fromEntries(keys.filter(() => Math.random() < 0.02).map(k => [`${k}@${fingerprint({ rows: [k] })}`, 10 * Math.ceil(Math.random() * 9e6)]));
    assert.deepEqual(unpack(pack(best, last, keys, skipped, boards), keys), { best, skipped, boards, cheated: [], last });
    const cheated = keys.filter(k => !best[k] && Math.random() < 0.1);
    assert.deepEqual(unpack(pack(best, last, keys, skipped, {}, cheated), keys), { best, skipped, boards: {}, cheated, last });
    assert.deepEqual(unpack(pack(best, last, keys, skipped, boards, cheated), keys), { best, skipped, boards, cheated, last });
  }
  const all = pack(Object.fromEntries(keys.map(k => [k, 3.6e6])), keys[511], keys); // an hour each
  assert(all.length < 3800, all.length + ' characters');
  assert.deepEqual(Object.keys(unpack(pack({ [keys[0]]: 1, nonsense: 5, [keys[1]]: -1, [keys[2]]: NaN }, 'nonsense', keys), keys).best), [keys[0]]);
});

test('a broken cookie is no problem', () => {
  const good = pack(Object.fromEntries(keys.slice(0, 40).map((k, n) => [k, 1000 * n + 10])), keys[3], keys);
  assert.equal(unpack('', keys), null);
  assert.equal(unpack('%%%', keys), null);
  for (let run = 0; run < 3000; run++) {
    const cut = good.slice(0, Math.floor(Math.random() * good.length)) + (run % 2 ? Math.random().toString(36).slice(2) : '');
    const r = unpack(cut, keys);
    if (r) for (const k in r.best) assert(keys.includes(k) && r.best[k] > 0);
  }
});

test('every level survives a link, K64 and a file', () => {
  let longest = 0;
  const tidy = levels.map(l => share.clean(l.level));
  for (const l of tidy) {
    const link = share.toLink(l);
    longest = Math.max(longest, link.length);
    assert.deepEqual(share.fromLink(link), l);
    assert.deepEqual(share.fromK64('some text ' + share.toK64(l) + ' more'), l);
  }
  assert(longest < 2000, longest + ' characters');
  assert.deepEqual(share.fromFile(share.toBytes(share.toFile(tidy))), tidy);
  assert.deepEqual(share.fromFile(share.toBytes('1\n' + levelText(tidy[0]))), [tidy[0]]);
});

test('the options of a level survive, except in a .kye file', () => {
  const plain = share.clean(levels[0].level);
  for (const options of [{ time: 90 }, { time: 5999, survive: true, lives: 1 }, { lives: 0 }, { moves: 40, sight: 3 }]) {
    const l = { ...plain, options };
    assert.deepEqual(share.fromLink(share.toLink(l)), l);
    assert.deepEqual(share.fromK64(share.toK64(l)), l);
    assert.deepEqual(share.fromFile(share.toBytes(share.toK64(l) + '\n' + share.toK64(plain))), [l, plain]);
    assert.deepEqual(share.fromFile(share.toBytes(share.toFile([l, plain]))), [plain, plain]);
    assert.equal(levelText(l).split('\n').slice(0, 23).join('\n') + '\n', levelText(plain));
  }
  for (const options of [{}, [], 5, 'x', { time: 0 }, { time: -5 }, { time: 1e9 }, { time: '60' }, { time: NaN }, { lives: 3 }, { lives: 7 }, { survive: true }, { other: 1 }, { moves: 0 }, { moves: 10000 }, { sight: '3' }, { sight: 16 }]) {
    assert.deepEqual(share.clean({ ...plain, options }), plain);
    assert.deepEqual(share.fromK64(share.toK64({ ...plain, options })), plain);
  }
});

test('time limits', () => {
  const rows = Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : '5' + (y === 9 ? 'K*' : '  ') + ' '.repeat(26) + '5'));
  const run = (options, held) => {
    const w = new World({ name: '', hint: '', message: '', rows, options });
    while (w.state === 'playing' && w.elapsed < 1000) w.step({ x: held, y: 0, down: w.elapsed === 0 });
    return [w.state, w.elapsed, w.lives];
  };
  assert.deepEqual(run({ time: 2 }, 0), ['failed', 120, 0]);
  assert.deepEqual(run({ time: 2, survive: true, lives: 1 }, 0), ['complete', 120, 1]);
  assert.deepEqual(run({ time: 2 }, 1), ['complete', 1, 3]);
  assert.deepEqual(run(undefined, 0), ['playing', 1000, 3]);
});

test('a move limit', () => {
  const rows = Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : '5' + (y === 9 ? 'K  *' : '    ') + ' '.repeat(24) + '5'));
  const run = (options, x) => {
    const w = new World({ name: '', hint: '', message: '', rows, options });
    while (w.state === 'playing' && w.elapsed < 1000) w.step({ x, y: 0, down: true });
    return [w.state, w.reason, w.moves, w.kye.x];
  };
  assert.deepEqual(run({ moves: 2 }, 1), ['failed', 'No moves left!', 2, 3]);
  assert.deepEqual(run({ moves: 3 }, 1), ['complete', '', 3, 4], 'the last one counts');
  assert.deepEqual(run({ moves: 2, time: 3, survive: true }, 1), ['complete', 'You survived!', 2, 3]);
  assert.deepEqual(run({ moves: 2 }, -1), ['playing', '', 0, 1], 'walking into a wall is no move');
  assert.deepEqual(optionTexts({ time: 9, survive: true, moves: 1, lives: 0, sight: 3 }), ['survive for 0:09', '1 move', 'unlimited lives', 'darkness']);
});

test('a replay makes the same game again', () => {
  globalThis.VERSION = '2026.12.27';
  const state = w => JSON.stringify([w.state, w.reason, w.lives, w.diamonds, w.elapsed, w.moves, w.cheated, w.items.map(i => [i.kind.name, i.px, i.py, i.rot, i.munches])]);
  const ends = {};
  let longest = 0;
  for (let run = 0; run < 700; run++) {
    const { key, level: raw } = levels[run * 7 % levels.length], level = share.clean({ ...raw, options: run % 5 ? null : { time: 20, lives: 1, moves: 60 } });
    const seed = replays.newSeed(), w = new World(level, replays.seeded(seed)), rec = new replays.Recorder(seed), k = new Keys();
    let held = 0;
    while (w.state === 'playing' && w.elapsed < 1500) {
      const was = held;
      if (Math.random() < 0.08) held = 1 << Math.floor(Math.random() * 5) & 15;
      k.frame(held, held & ~was);
      if (run % 9 === 0 && Math.random() < 0.01) w.god = !w.god;
      if (run % 6 === 0 && Math.random() < 0.01) w.endless = !w.endless;
      const input = { x: k.x, y: k.y, down: k.down, pointer: { x: Math.floor(Math.random() * 36 - 3), y: Math.floor(Math.random() * 26 - 3), click: Math.random() < 0.03, toggle: Math.random() < 0.002 } };
      rec.add(input, w);
      w.step(input);
    }
    ends[w.state] = (ends[w.state] || 0) + 1;
    const r = rec.done(w, key), used = { god: false, endless: false }, code = replays.toCode(r), back = replays.fromCode(code);
    longest = Math.max(longest, code.length);
    assert.deepEqual({ ...back }, { ...r, level }, 'survives being text');
    assert.deepEqual(replays.fromText(`\nKYR_${replays.toCode(r)}_KYR\r\n`), back);
    assert.equal(back.version, '2026.12.27');
    assert.deepEqual(replays.fromCode(replays.toCode({ ...r, version: '3.1.0016' })), { ...back, version: '3.1.0016' }); // one from before the versions were dates
    const again = new World(back.level, replays.seeded(back.seed)), p = new replays.Player(back);
    for (let i; (i = p.next());) { used.god ||= i.god; used.endless ||= i.endless; again.god = i.god; again.endless = i.endless; again.step(i); }
    assert.equal(state(again), state(w), key);
    assert.deepEqual(replays.cheats(back), used);
    assert.equal(used.god || used.endless, back.cheated);
    // With Autoplay it always counts as cheated, also for whoever knows only that.
    const auto = replays.toCode({ ...r, cheated: false, auto: true });
    assert.deepEqual([replays.fromCode(auto).auto, replays.fromCode(auto).cheated, Buffer.from(auto, 'base64url')[1] & 6], [true, true, 6]);
  }
  assert(ends.failed > 50 && ends.playing > 50, JSON.stringify(ends));
  assert(longest < 60000, longest + ' characters');
});

test('replays of earlier versions end as they did', () => {
  for (const old of JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'replays.json'), 'utf8'))) {
    const r = replays.fromCode(old.code), w = new World(r.level, replays.seeded(r.seed)), p = new replays.Player(r);
    for (let i; (i = p.next());) { w.god = i.god; w.endless = i.endless; w.step(i); }
    const { state, reason, steps, lives, diamonds, moves, kye } = old;
    assert.deepEqual([w.state, w.reason, w.elapsed, w.lives === Infinity ? null : w.lives, w.diamonds, w.moves, [w.kye.px, w.kye.py]], [state, reason, steps, lives, diamonds, moves, kye], old.key);
    assert.deepEqual([r.key, r.steps, r.won, r.auto], [old.key, steps, state === 'complete', false]);
    assert.equal(replays.toCode(r), old.code);
  }
});

test('the server knows the board of every level, and those it had before', () => {
  assert.equal(fs.readFileSync(path.join(import.meta.dirname, '../../server/api/lib/boards.php'), 'utf8'), boardsFile(), 'run the build');
  const level = share.clean(levels[0].level), board = fingerprint(level);
  assert.equal(fingerprint({ ...level, name: 'Another', hint: '', message: '' }), board, 'only what is played counts');
  assert.notEqual(fingerprint({ ...level, options: { time: 90 } }), board);
  const old = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'replays.json'), 'utf8')).filter(r => r.key === 'first').map(r => fingerprint(replays.fromCode(r.code).level));
  assert.deepEqual([...new Set(old)], [ALTERED.first[0]], 'the replays from before the first level was altered');
});

test('the best time of an altered level is the one on its present board', () => {
  const [level, other] = keys, board = 'e'.repeat(16), name = `${level}@${board}`;
  let cookie = '';
  const items = new Map(), was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.assign(globalThis, { location: { pathname: '/', protocol: 'https:' }, addEventListener() {}, localStorage: { getItem: k => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, v), removeItem: k => items.delete(k) },
    document: { get cookie() { return cookie; }, set cookie(v) { cookie = v.split(';')[0]; } } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  const open = (now = { [level]: board }) => new Store(keys, now);
  // An earlier version of the game only knows the times without a board, and writes what it knows.
  const earlier = (ms, k = level) => {
    const s = JSON.parse(items.get('kye'));
    s.best = Object.fromEntries(Object.entries(s.best).filter(([k]) => keys.includes(k)));
    s.best[k] = Math.min(ms, s.best[k] || Infinity);
    items.set('kye', JSON.stringify(s));
    cookie = 'kye_p=' + pack(s.best, level, keys);
  };
  let s = open({});
  s.finish(level, 1000);
  s = open();
  assert.deepEqual([s.finished, s.timeNow(level), s.time(level), s.unlocked(other)], [1, undefined, 1000, true], 'it stays finished');
  assert.equal(s.finish(level, 5000), true, 'the first one counts, also when it is slower');
  assert.deepEqual([s.finished, s.time(level)], [1, 5000]);
  assert.deepEqual([s.finish(level, 6000), s.time(level), s.finish(level, 4000), s.time(level)], [false, 5000, true, 4000]);
  earlier(500);
  assert.equal(open().time(level), 4000, 'after an earlier version in another tab');
  s.refresh();
  assert.equal(s.time(level), 4000);
  // What an account sends back, of an earlier version too.
  assert.equal(s.merge({ [level]: 300, ['nonsense@' + board]: 5, [level + '@x']: 5 }), true);
  assert.deepEqual([s.time(level), Object.keys(s.boards)], [4000, [name]]);
  s.merge({ [name]: 3000 });
  s.write();
  assert.equal(s.time(level), 3000);
  // Either copy alone is enough.
  const kept = new Map(items);
  items.clear();
  s = open();
  assert.deepEqual([s.time(level), s.best[level]], [3000, 300], 'back from the cookie');
  for (const [k, v] of kept) items.set(k, v);
  cookie = '';
  assert.equal(open().time(level), 3000, 'back from local storage');
  // Altered once more: the times until then are old.
  s = open({ [level]: 'f'.repeat(16) });
  assert.deepEqual([s.timeNow(level), s.time(level), s.finished], [undefined, 300, 1]);
  // Passed with cheats: opens the next level and counts for nothing else, until there is a time.
  const third = keys[keys.indexOf(other) + 1];
  s.finishCheated(level);
  assert.deepEqual(s.cheated, [], 'not one that is finished already');
  s.finishCheated(other);
  const finished = s.finished;
  for (const copy of ['both', 'the cookie', 'local storage']) {
    const [all, baked] = [new Map(items), cookie];
    if (copy === 'the cookie') items.clear();
    if (copy === 'local storage') cookie = '';
    s = open();
    assert.deepEqual([s.cheated, s.time(other), s.finished, s.unlocked(third), s.highest, s.canSkip(other)], [[other], undefined, finished, true, third, false], copy);
    for (const [k, v] of all) items.set(k, v);
    cookie = baked;
  }
  earlier(500);
  assert.deepEqual(open().cheated, [other], 'after an earlier version in another tab');
  s = open();
  s.finish(other, 9000);
  assert.deepEqual([s.cheated, open().cheated, s.time(other), items.has('kye_cheated')], [[], [], 9000, false]);
  assert.equal(s.merge(null, null, [other]), false, 'an account that does not know it yet');
  s.finishCheated(third);
  // A new player is finished for earlier versions too.
  s.clear();
  assert.deepEqual([open().time(level), open().finished, open().cheated, items.has('kye_boards')], [undefined, 0, [], false]);
  s = open();
  s.finish(level, 7000);
  assert.deepEqual([JSON.parse(items.get('kye')).best, s.time(level)], [{ [level]: 7000 }, 7000]);
  // Erased by an earlier version: nothing comes back.
  items.set('kye', JSON.stringify({ ...JSON.parse(items.get('kye')), best: {}, age: 'other' }));
  cookie = '';
  assert.deepEqual([open().time(level), s.refresh(), s.time(level)], [undefined, undefined, undefined]);
  for (const k of ['location', 'addEventListener', 'localStorage', 'document']) delete globalThis[k];
  Object.defineProperty(globalThis, 'navigator', was);
});

// A slider that lies still counts its time only when it is needed again.
const open = ['b3', 'b12', 'roller', 'jumping jacks', 'toffee']; // their edge isn't all wall
test('a game played ahead goes as the real one', () => {
  const look = w => JSON.stringify([w.state, w.now, w.diamonds, w.moves, w.nextMove, w.random.state, w.kye.px, w.kye.py, w.grid.map(i => i && [i.kind.name, i.px, i.py, i.x, i.y, i.dx, i.dy, i.rot, i.stuck, i.kind.forward ? 0 : i.last, i.munches, i.pushable, i.fuse, i.moves, i.touching, i.spawnDelay, i.spawnTries])]);
  const directions = [[0, 1], [0, -1], [-1, 0], [1, 0]], any = r => { const [x, y] = directions[r.int(0, 4)]; return { x, y, down: true }; };
  levels.forEach(({ key, level }, n) => {
    if (n % 3 && !open.includes(key)) return;
    const r = replays.seeded(n + 1), w = new World(level, replays.seeded(n + 7));
    let s = unpackGame(structuredClone(packGame(w)));
    s.spare = 9; // it may die as the player does
    for (let k = 0; k < 500; k++) {
      const i = r.int(0, 3) ? { x: 0, y: 0, down: false } : any(r);
      w.step(i);
      if (w.state !== 'playing') break;
      if (k % 9 === 0) { // the other copy goes its own way
        const other = s;
        s = s.copy();
        for (let m = 0; m < 4; m++) other.step(any(r));
      }
      s.step(i);
      if (s.state === 'dead') return; // no place to come back to: the level starts again
      if (k % 10 === 0) assert.equal(look(s), look(w), `${key}, step ${k}`);
      if (k === 300) { s = unpackGame(structuredClone(packGame(w))); s.spare = 9; }
    }
  });
});

// Autoplay on a level, with the inputs of a player.
// The clock goes by how often it is looked at, so that it is the same on every computer.
const ticking = () => { let now = 0; return () => (now += 4); };
const autoplay = (level, seed, god, goals = null, clock = ticking()) => {
  const w = new World(level, replays.seeded(seed)), rec = new replays.Recorder(seed), k = new Keys();
  w.god = !!god;
  const steps = new Pilot(unpackGame(structuredClone(packGame(w))), seed, goals, clock).plan();
  for (const way of steps || []) {
    const bits = way < 0 ? 0 : 1 << way;
    assert.equal(w.state, 'playing');
    k.frame(bits, bits);
    const input = { x: k.x, y: k.y, down: k.down };
    rec.auto = w.cheated = true;
    rec.add(input, w);
    w.step(input);
  }
  // It plays only what it knows to the end.
  assert.equal(w.state, steps ? 'complete' : 'playing');
  return { w, rec, steps, won: !!steps };
};
const rows = (...lines) => Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : ('5' + (lines[y - 1] || '')).padEnd(29) + '5'));
const walled = (...lines) => Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : ('5' + (lines[y - 1] || '')).padEnd(29, '5') + '5'));
const small = (rows, more) => ({ name: '', hint: '', message: '', rows, ...more });

test('Autoplay finishes levels, and its replays play back exactly', () => {
  for (const key of ['first', 'gallery', 'barriers', 'square', 'remote', 'medium2', 'unfinished', 'kye kye']) {
    const { level } = levels.find(l => l.key === key);
    const { w, rec } = autoplay(share.clean(level), 1);
    assert.equal(w.state, 'complete', key);
    const r = rec.done(w, key), back = replays.fromCode(replays.toCode(r)), again = new World(back.level, replays.seeded(back.seed)), p = new replays.Player(back);
    assert.deepEqual([back.won, back.cheated, back.auto], [true, true, true]);
    for (let i; (i = p.next());) again.step(i);
    assert.deepEqual([again.state, again.elapsed, again.moves], ['complete', w.elapsed, w.moves], key);
    assert.deepEqual(replays.cheats(back), { god: false, endless: false });
  }
});

test('Autoplay keeps to the options of a level, and gives up where there is no way', () => {
  const run = (options, ...lines) => autoplay(small(rows(...lines), options && { options }), 3);
  assert(run({ time: 5 }, 'K    *').won);
  assert(run({ time: 3, survive: true }, 'K    E').won);
  assert(run({ moves: 5 }, 'K    *').won);
  assert(!run({ moves: 4 }, 'K    *').won);
  // Nothing can leave the board, also where there is no wall at its edge.
  const bare = ['b'.repeat(30), 'KbB*'.padEnd(30), ...Array(16).fill(' '.repeat(30)), 'b'.repeat(28) + '**', 'b'.repeat(30)].map((r, y) => (y === 1 ? ' ' + r.slice(0, 29) : r));
  assert(autoplay(small(bare), 1).won);
  assert(!run(null, 'K5*', '55').won);
  // It says so at once if there are walls all around, whatever goes on outside of them, and soon if all has been tried.
  for (const lines of [['K 5  a', ' 55 *', '55'], ['K b5*', '5555']]) {
    const clock = ticking();
    assert(!autoplay(small(rows(...lines)), 1, false, null, clock).won);
    assert(clock() < 20000);
  }
});

test('going back gives the game as it was, and its replay is the game without the rest', () => {
  const state = w => JSON.stringify([w.elapsed, w.state, w.kye.x, w.kye.y, w.diamonds, w.lives, w.random.state, w.grid.map(i => i && [i.char, i.x, i.y])]);
  let backs = 0;
  for (let n = 0; n < 60; n++) {
    const { key, level } = levels[n * 7 % levels.length], seed = n + 1, dice = replays.seeded(n + 100), rec = new replays.Recorder(seed), k = new Keys(), was = [];
    let w = new World(level, replays.seeded(seed)), held = 0, last = 0, pointer = { x: 0, y: 0 };
    for (let s = 0; s < 3000; s++) {
      if (s % 12 === 0) { last = held; held = dice.int(0, 3) ? 1 << dice.int(0, 4) : 0; }
      pointer = { x: dice.int(0, 30), y: dice.int(0, 20), click: dice.int(0, 90) === 0, toggle: dice.int(0, 200) === 0 };
      w.god = s % 700 > 500;
      k.frame(held, held & ~last);
      last = held;
      const now = { x: k.x, y: k.y, down: k.down, pointer };
      was[w.elapsed] = state(w);
      rec.add(now, w);
      w.step(now);
      if (w.state !== 'playing' || s % 800 === 799) {
        const at = Math.max(0, w.elapsed - 600);
        w = rec.goBack(600, w);
        assert.equal(w.elapsed, at);
        assert.equal(state(w), was[at], key);
        backs++;
      }
    }
    const r = rec.done(w, key), back = replays.fromCode(replays.toCode(r)), again = new World(back.level, replays.seeded(back.seed)), p = new replays.Player(back);
    assert.deepEqual([back.back, back.cheated, back.auto], [true, true, false]);
    assert.equal(Buffer.from(replays.toCode(r), 'base64url')[1] & 14, 10);
    for (let now = p.next(); now; now = p.next()) { again.god = now.god; again.endless = now.endless; again.step(now); }
    assert.equal(state(again), state(w), key);
  }
  assert(backs > 100);
});

test('Autoplay gives a life only where that is the way', () => {
  // The sliders take the start as soon as the earth is gone. Then Kye comes back somewhere else, also behind the wall.
  const behind = autoplay(small(walled('Kelllllll', '5 H', '555       ', '555       ', '555      *')), 1), beside = autoplay(small(walled('Kelllllll', '5 H', '5         ', '5         ', '5        *')), 1);
  assert(behind.won && behind.w.lives < 3);
  assert(beside.won && beside.w.lives === 3);
});

test('Autoplay gives a life for the last diamond', () => {
  // The monster can't get away from beside it. Whoever takes the diamond loses a life, and has won.
  const last = autoplay(small(walled('K   *T')), 1);
  assert(last.won && last.w.lives === 2);
});

test('Autoplay knows what each thing is good for', () => {
  const boards = {
    'push out of the way': ['     5555555', '   bb     *', 'K    5555555'],
    'fetch a sticker, pull up, put aside': ['K       s  ', '           ', '           ', '55555 55555', '55555 55555', '55555v55555', '55555 *5555', '5555555555'],
    'twice': ['K       s  ', '           ', '           ', '55555 55555', '55555 55555', '55555v55555', '55555v55555', '55555 *5555', '5555555555'],
    'pull out of a corridor': ['        5555555', 'K S      bb   *', '        5555555', '        5555555'],
    'into a black hole': ['55*55555', 'K bH5555', '55555555'],
    'pull a black hole aside': ['K   55555555', '    55555555', '  S  H    *5', '    55555555', '    55555555'],
    'wait for a timer': ['K  }  *', '5555555'],
    'the door last': ['*   55555', '    55555', 'K  *f   *', '    55555', '55555555'],
    'turn a slider': ['5555   5555', 'K   l     a', '5555   5555', '55555*55555'],
    'earth holds rockies': ['5555v55555', '5555v55555', '5555e55555', 'K        *', '5555 55555', '5555 55555', '5555 55555'],
    'past a monster': ['K                 *', '                   ', '         T         ', '                   ', '                   '],
  };
  for (const [name, lines] of Object.entries(boards)) assert(autoplay(small(walled(...lines)), 2).won, name);
});

test('Autoplay plays so that one can follow it', () => {
  const { steps, w } = autoplay(small(rows('K    b', '     *', '     *')), 1), at = steps.flatMap((d, n) => (d < 0 ? [] : [n]));
  assert.equal(at.length, w.moves);
  for (let n = 1; n < at.length; n++) assert(at[n] - at[n - 1] >= 14);
  // Time that is short comes first.
  assert(autoplay(small(rows('K' + ' '.repeat(26) + '*'), { options: { time: 3 } }), 1).won);
});

test('Autoplay follows the goals of a level, and does without where they do not fit', () => {
  const lines = ['K  b    *', '', '*'], at = (x, y) => x * 20 + y, level = small(rows(...lines)), w = new World(level, replays.seeded(1));
  const goals = [{ kind: 'diamond', from: [at(9, 18)], to: -1 }, { kind: 'blocksquare', from: [at(4, 18)], to: at(4, 12) }, { kind: 'diamond', from: [at(1, 16)], to: -1 }], guide = new Guide(goals);
  assert.equal(guide.look(w, 0), 0);
  w.put(9, 18, null);
  assert.equal(guide.look(w, 0), 1);
  assert(autoplay(level, 1, false, goals).won);
  // In the middle of a game it goes on where that fits, with what was left out at the end.
  const sim = unpackGame(structuredClone(packGame(w))), names = () => enter(goals, sim)[0].map(g => g.kind);
  assert.equal(enter(goals, sim).length, 1);
  sim.moves = 9;
  assert.deepEqual(names(), ['blocksquare', 'diamond']);
  sim.put(4, 12, sim.at(4, 18));
  sim.put(4, 18, null);
  assert.deepEqual(names(), ['diamond']);
  sim.put(9, 18, sim.at(1, 16));
  assert.deepEqual(names(), ['diamond', 'diamond']);
  assert(autoplay(level, 1, false, [{ kind: 'twister', from: [at(3, 3)], to: at(4, 4) }]).won);
  // A diamond before its turn, a slider that only comes past, and a life to give.
  assert.equal(guide.early(w, 1), 0);
  w.put(1, 16, null);
  assert.equal(guide.early(w, 1), 1);
  const slides = unpackGame(structuredClone(packGame(new World(small(rows('Kr      5', '555555555')), replays.seeded(1))))), there = new Guide([{ kind: 'sliderright', from: [at(2, 18)], to: at(5, 18) }]), stop = new Guide([{ kind: 'sliderright', from: [at(2, 18)], to: at(8, 18) }]);
  for (let n = 0; n < 200; n++) { slides.step({ x: 0, y: 0, down: false }); assert.equal(there.look(slides, 0), 0); }
  assert.equal(stop.look(slides, 0), 1);
  const rooms = new World(small(rows('K   5   *', '555555555')), replays.seeded(1)), life = to => new Guide([{ kind: 'life', from: [at(2, 18)], to }]).look(rooms, 0);
  assert.deepEqual([life(at(4, 18)), life(at(7, 18))], [1, 0]);
});

test('the check of collected replays tells the real ones from the others', () => {
  const won = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'replays.json'), 'utf8')).find(r => r.state === 'complete').code, bytes = Buffer.from(won, 'base64url');
  const r = replays.fromCode(won), shorter = replays.toCode({ ...r, steps: r.steps - 1 }), god = replays.toCode({ ...r, input: [r.input[0] | 64, ...r.input.slice(1)] });
  const lost = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'replays.json'), 'utf8')).find(r => r.state !== 'complete').code;
  const claimed = Buffer.from(lost, 'base64url'); claimed[1] = 1;
  const input = [won, shorter, god, claimed.toString('base64url'), bytes.subarray(0, 40).toString('base64url'), 'x'].map((code, n) => `${n + 1}\t${code}\n`).join('') + 'nonsense\n';
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '../../tools/replays.mjs')], { input, encoding: 'utf8' }).split('\n');
  assert.equal(out[0], '-- 1 real, 5 not');
  assert.deepEqual(out.filter(l => l.includes('verified = 1 WHERE')).map(l => l.match(/id = (\d+)/)[1]), ['1']);
  assert.deepEqual(out.filter(l => l.includes('hidden = 1')).map(l => l.match(/id = (\d+)/)[1]), ['2', '3', '4', '5', '6']);
  assert(out.includes(`UPDATE replays SET verified = 1 WHERE id = 1 AND verified = 0 AND SHA2(replay, 256) = '${createHash('sha256').update(won).digest('hex')}';`));
});

test('hostile replays become harmless', () => {
  const w = new World(share.clean(levels[0].level), replays.seeded(5)), rec = new replays.Recorder(5);
  for (let n = 0; n < 60; n++) { const i = { x: n % 3 - 1, y: 0, down: true, pointer: { x: 3, y: 3, click: n % 2 === 0, toggle: false } }; rec.add(i, w); w.step(i); if (w.state !== 'playing') break; }
  const good = replays.toCode(rec.done(w, 'first'));
  for (let run = 0; run < 4000; run++) {
    const at = Math.floor(Math.random() * good.length), r = replays.fromCode(good.slice(0, at) + (run % 3 ? 'Az_9-'[run % 5] + good.slice(at + 1) : ''));
    if (!r) continue;
    const again = new World(r.level, replays.seeded(r.seed)), p = new replays.Player(r);
    for (let n = 0, i; n < 200 && (i = p.next()); n++) again.step(i);
  }
  const before = Date.now();
  assert.equal(replays.fromText('\n'.repeat(4e6) + 'x'), null);
  assert(Date.now() - before < 1000, 'line breaks take no time');
  for (const bad of ['', 'AQ', '%%%', 'A'.repeat(500000), '_'.repeat(300)]) assert.equal(replays.fromCode(bad), null);
});

test('pictures go round walls and arrive in time', () => {
  let slides = 0, rolls = 0;
  for (const [n, { key, level }] of levels.entries()) {
    const w = new World(level, replays.seeded(n + 1)), m = new Motion(), c = new Clock(), rate = [30, 60, 60, 75, 144][n % 5];
    w.god = true;
    const moved = new Map(); // by itself, or by something else
    let now = 0, input = { x: 0, y: 0, down: false };
    c.frame(0);
    for (const i of w.items) m.place(i);
    for (let f = 0; f < rate * 2 && w.state === 'playing'; f++) {
      const { steps } = c.frame(now += 1000 / rate);
      for (let s = 0; s < steps && w.state === 'playing'; s++) {
        const hit = Math.random() < 0.1;
        if (hit) input = { x: Math.floor(Math.random() * 3) - 1, y: Math.floor(Math.random() * 3) - 1, down: true };
        const before = w.items.filter(i => i.kind.forward).map(i => [i, i.px, i.py, i.motion && i.motion.path]);
        w.step(input);
        input = { ...input, down: false };
        for (const [i, x, y, way] of before) {
          if (!i.alive || (i.px === x && i.py === y)) continue;
          const own = i.last === w.now, before = moved.get(i);
          moved.set(i, own);
          if (!own) continue;
          slides++;
          if (i.px !== x && i.py !== y) rolls++;
          assert(!way || way.at(-1)[0] <= m.ticks + (before ? 1e-6 : 3), `${key}: ${i.kind.name} goes on before it has arrived`);
        }
        m.step(w);
      }
      m.play(c.owed / STEP);
      for (const i of w.items) {
        if (!i.motion || !i.motion.path) continue; // it stands in its cell
        const [x, y] = m.place(i);
        const isWall = (cx, cy) => { const on = w.at(cx, cy); return !!on && on.kind.wall; };
        const [x1, x2, y1, y2] = [Math.floor(x + 1e-6), Math.ceil(x - 1e-6), Math.floor(y + 1e-6), Math.ceil(y - 1e-6)];
        const walls = [[x1, y1], [x1, y2], [x2, y1], [x2, y2]].filter(c => isWall(...c)).length;
        // Between two walls that touch at their corners there is no other way.
        const between = x1 !== x2 && y1 !== y2 && walls === 2 && isWall(x1, y1) === isWall(x2, y2);
        assert(!walls || (between && !i.kind.forward), `${key}: ${i.kind.name} in a wall at ${x}, ${y}`);
      }
    }
  }
  assert(slides > 10000 && rolls > 100, `${slides} moves, ${rolls} round something`);
});

test('hostile levels become harmless', () => {
  const evil = { name: '<img src=x onerror=alert(1)>\u0000\n2', hint: 'x'.repeat(9999), message: '', rows: ['K'.repeat(99), '\u0007<>&"', ...Array(50).fill('*'.repeat(40))] };
  const l = share.clean(evil);
  assert.equal(l.rows.length, 20);
  assert(l.rows.every(r => r.length === 30) && l.hint.length === 300 && !/[\n\0]/.test(l.name));
  assert(l.rows[0] === '5'.repeat(30));
  const good = share.toLink(share.clean(levels[0].level));
  for (let run = 0; run < 3000; run++) {
    const at = Math.floor(Math.random() * good.length), cut = good.slice(0, at) + (run % 3 ? 'Az_9-'[run % 5] + good.slice(at + 1) : '');
    const r = share.fromLink(cut);
    if (r) for (let n = 0, w = new World(r); n < 5; n++) w.step({ x: 1, y: 0, down: true });
  }
  for (const bad of ['', '1', 'A'.repeat(9000), '1\n2\n3', 'K64__K64', 'K64_AAAA_K64']) { share.fromLink(bad); share.fromK64(bad); share.fromFile(share.toBytes(bad)); }
  assert.deepEqual(share.fromFile(share.toBytes('99999999\n' + levelText(l))).length, 1);
});

test('names in every script survive every way to pass on a level', () => {
  const long = 'ด่านของฉัน '.repeat(40), pairs = 'a' + '😀'.repeat(200);
  for (const name of ['МОЙ УРОВЕНЬ', 'マイステージ', 'ด่านของฉัน', 'मेरा स्तर क्ष', 'مرحلتي ١', '내 레벨', '我的關卡', 'MÀN CỦA TÔI', 'MIŃ PÓŁ ŻÓŁĆ', 'Seviyem İıĞş', 'TŌKU TAUMATA', 'Ça & là: œ', '😀 x', long, pairs]) {
    const l = share.clean({ ...levels[0].level, name, hint: name + ' 2', message: '3 ' + name }), options = { time: 90 };
    if (name.length < 200) assert.deepEqual([l.name, l.hint, l.message], [name, name + ' 2', '3 ' + name]);
    assert(!/[\ud800-\udbff]$/.test(l.name) && !/\ufffd/.test(share.fromBytes(share.toBytes(l.name))), 'no half characters');
    assert.deepEqual(share.fromLink(share.toLink({ ...l, options })), { ...l, options });
    assert.deepEqual(share.fromK64(share.toK64({ ...l, options })), { ...l, options });
    assert.deepEqual(share.fromFile(share.toBytes(share.toK64(l) + '\n')), [l]);
    assert.deepEqual(share.fromFile(share.toBytes(share.toFile([l, l]))), [l, l]);
    const w = new World(l, replays.seeded(5)), rec = new replays.Recorder(5), i = { x: 1, y: 0, down: true };
    rec.add(i, w);
    w.step(i);
    assert.deepEqual(replays.fromText(`KYR_${replays.toCode(rec.done(w, ''))}_KYR`).level, l);
    assert(share.toBytes(share.fileName(l.name)).length <= 180);
  }
  assert.deepEqual(['ด่านของฉัน', 'मेरा स्तर', 'МОЙ УРОВЕНЬ', 'a/b\\c:*?"<>|.', '../..', ''].map(share.fileName), ['ด่านของฉัน', 'मेरा स्तर', 'МОЙ УРОВЕНЬ', 'abc', 'level', 'level']);
});

test('keys are called what is printed on them', () => {
  assert.deepEqual(['KeyW', 'ArrowUp', 'Escape', 'Numpad8', 'Digit1', 'Comma'].map(c => keyName(c)), ['W', '↑', 'Esc', 'Num 8', '1', 'Comma']);
  const french = { KeyW: 'z', KeyA: 'q', Digit1: '&', Numpad8: '8', Semicolon: 'm', Escape: 'x' };
  assert.deepEqual(['KeyW', 'KeyA', 'KeyS', 'Digit1', 'Numpad8', 'Semicolon', 'Escape'].map(c => keyName(c, french)), ['Z', 'Q', 'S', '1', 'Num 8', 'M', 'Esc']);
  assert.deepEqual([keyName('KeyW', { KeyW: 'ц' }), keyName('Semicolon', { Semicolon: 'ж' }), keyName('Minus', { Minus: 'ß' }), keyName('KeyE', { KeyE: 'Dead' }), keyName('constructor')], ['W', 'Ж', 'ß', 'E', 'constructor']);
  const input = new Input();
  let told = 0;
  input.onTyped = () => told++;
  input.learn({ code: 'KeyD', key: 'd' });
  input.learn({ code: 'KeyW', key: 'z' });
  input.learn({ code: 'KeyW', key: 'Z', shiftKey: true });
  input.learn({ code: 'KeyA', key: 'q', ctrlKey: true });
  input.learn({ code: 'Comma', key: '?', shiftKey: true });
  assert.deepEqual([input.typed, told, input.nameOf('KeyW'), input.nameOf('KeyA')], [{ KeyW: 'Z' }, 1, 'Z', 'A']);
  input.layout = { KeyW: 'w' };
  assert.equal(input.nameOf('KeyW'), 'W', 'the browser knows better');
  input.learn({ code: 'KeyW', key: 'w' });
  assert.deepEqual([input.typed, told], [{}, 2]);
});

test('Ctrl and a letter on every keyboard', () => {
  const is = (code, key) => isLetter({ code, key }, 'Z');
  assert.deepEqual([is('KeyZ', 'z'), is('KeyZ', 'Z'), is('KeyW', 'z'), is('KeyY', 'z'), is('KeyZ', 'я'), is('KeyZ', 'ئ'), is('KeyZ', 'ㅋ')], Array(7).fill(true));
  assert.deepEqual([is('KeyZ', 'w'), is('KeyZ', 'y'), is('KeyZ', ';'), is('KeyW', 'ц'), is('KeyZ', 'Dead'), is('KeyZ', 'Process')], Array(6).fill(false));
});

items(test);
await import('./texts.mjs');
console.log(`PASS ${done}`);
