// Checks of the parts that need no browser: the clock, the progress text and the ways to pass on a level.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Clock, STEP } from '../../src/clock.js';
import { pack, unpack } from '../../src/progress.js';
import * as share from '../../src/share.js';
import { parseLevel, levelText } from '../../src/engine/level.js';
import { World } from '../../src/engine/world.js';
import { Keys, RIGHT } from '../../src/engine/keys.js';

const text = fs.readFileSync(path.join(import.meta.dirname, '../../src/data/levels.txt'), 'utf8').replace(/^=/, '');
const levels = text.split('\n=').map(t => ({ key: t.slice(0, t.indexOf('\n')), level: parseLevel(t.slice(t.indexOf('\n') + 1)) }));
const keys = levels.map(l => l.key);
let done = 0;
const test = (name, run) => { run(); done++; console.log('ok', name); };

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
    assert.deepEqual(unpack(pack(best, last, keys), keys), { best, last });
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
  for (const options of [{ time: 90 }, { time: 5999, survive: true, lives: 1 }, { lives: 0 }]) {
    const l = { ...plain, options };
    assert.deepEqual(share.fromLink(share.toLink(l)), l);
    assert.deepEqual(share.fromK64(share.toK64(l)), l);
    assert.deepEqual(share.fromFile(share.toBytes(share.toK64(l) + '\n' + share.toK64(plain))), [l, plain]);
    assert.deepEqual(share.fromFile(share.toBytes(share.toFile([l, plain]))), [plain, plain]);
    assert.equal(levelText(l).split('\n').slice(0, 23).join('\n') + '\n', levelText(plain));
  }
  for (const options of [{}, [], 5, 'x', { time: 0 }, { time: -5 }, { time: 1e9 }, { time: '60' }, { time: NaN }, { lives: 3 }, { lives: 7 }, { survive: true }, { other: 1 }]) {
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

console.log(`PASS ${done}`);
