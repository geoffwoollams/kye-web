// The golden key, the lock, the pressure plate and the gate: every rule, and some small levels made of them.
import assert from 'node:assert/strict';
import { World } from '../../src/engine/world.js';
import { BY_CODE } from '../../src/engine/items.js';
import { parseLevel, levelText } from '../../src/engine/level.js';
import { pack, unpack } from '../../src/auto/sim.js';
import { Memory, Pilot } from '../../src/auto/planner.js';
import * as replays from '../../src/replay.js';
import * as share from '../../src/share.js';

const WAYS = { U: [0, 1], D: [0, -1], L: [-1, 0], R: [1, 0] };
const NOTHING = { x: 0, y: 0, down: false };
const press = d => ({ x: WAYS[d][0], y: WAYS[d][1], down: true });

// Drawings in the middle of a board full of walls, and the way through: directions, and . for half a second.
export const LEVELS = [
  ['ONE KEY', 'Which lock comes first?', 'Two rooms, two keys, one order.', 'DDUURRRRRRDDRUULLLLLLLLLLLLLL', [
    '   5555555555   5',
    ' * X    K    X * ',
    '   5         5   ',
    '5555    k    5 k ',
  ]],
  ['HOLD IT OPEN', 'A gate only stays open while its plate is held down.', 'A good place for a block.', 'UULLDDDUURRRRRRRRRRRURDD', [
    '       555555 * ',
    '  b    G        ',
    '    K  555555 * ',
    '       555555555',
    '  P    555555555',
  ]],
  ['LET IT ROLL', 'It does not have to be Kye.', 'The slider did the work.', 'DDRRRRRRRRRRRRRR', [
    'K      e r    P ',
    '   5555555555555',
    '       G      * ',
    '   5555555555555',
  ]],
  ['MIND THE GAP', 'The gate waits for whoever stands in it.', 'Never two steps at once.', 'RRRRRRRRRRRRRRRRR', [
    '     5     5     5  ',
    '  K PG  * PG  * PG *',
    '     5     5     5  ',
  ]],
  ['ONE AFTER THE OTHER', 'The plate, the gate, the key, the lock.', 'All four of them.', 'ULURRRDDRRRRURRRDLLLLLDLLLLLLDDRRRRRRRRRRRRRRRR', [
    '  b  P 5     55555',
    '       5   k 55555',
    '  K    G     55555',
    '       5     55555',
    ' 5555555555555   5',
    '             X  * ',
    '555555555555555  5',
  ]],
].map(([name, hint, message, way, art]) => {
  const top = 20 - art.length >> 1, left = 30 - art[0].length >> 1;
  return { way, level: { name, hint, message, rows: Array.from({ length: 20 }, (_, y) => ('5'.repeat(left) + (art[y - top] || '')).padEnd(30, '5')) } };
});

// Kye and what is around: the drawing is at the top left, all else is free.
const board = (...lines) => ({ name: '', hint: '', message: '', rows: Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : ('5' + (lines[y - 1] || '')).padEnd(29) + '5')) });
const start = (...lines) => new World(board(...lines), replays.seeded(5));
// Each letter is a move, . half a second.
function go(w, way) {
  const events = [];
  for (const d of way) for (let n = 0; n < (d === '.' ? 30 : 4); n++) { w.step(n || d === '.' ? NOTHING : press(d)); events.push(...w.events.map(e => e[0])); }
  return events;
}
const place = w => [w.kye.x, 19 - w.kye.y];
const what = (w, x, y) => { const i = w.at(x, 19 - y); return i && i.kind.name; };
const shut = w => w.gates.filter(g => !w.active(g)).length;
const look = w => JSON.stringify([w.state, w.reason, w.now, w.diamonds, w.lives, w.keys, w.moves, w.random.state, w.kye.px, w.kye.py, w.grid.map(i => i && [i.kind.name, i.px, i.py, i.dx, i.dy, i.stuck, i.munches, i.pushable, i.fuse])]);

export function items(test) {
  globalThis.VERSION = '2026.12.27';
  test('keys and locks', () => {
    // Without a key a lock is a wall. Each key opens one, for good, and Kye goes on into its place.
    const w = start('KX kk X X X     *');
    assert.deepEqual([w.keys, w.locked, w.diamonds], [0, true, 1]);
    assert.deepEqual(go(w, 'RR'), []);
    assert.deepEqual([place(w), w.moves], [[1, 1], 0]);
    const keys = start('Kkk X X X     *');
    assert.deepEqual(go(keys, 'RR'), ['key', 'key']);
    assert.equal(keys.keys, 2);
    assert.deepEqual(go(keys, 'RR'), ['unlock']);
    assert.deepEqual([place(keys), keys.keys, what(keys, 5, 1)], [[5, 1], 1, 'kye']);
    assert.deepEqual(go(keys, 'RRRR'), ['unlock']);
    assert.deepEqual([place(keys), keys.keys, what(keys, 9, 1)], [[8, 1], 0, 'lock']);
    assert.equal(start('K  *').locked, false);
    // To everything else both are in the way: a slider, a block that is pushed, a monster.
    const others = start('r  k', 'r  X', 'Kb k', ' K', 'B');
    go(others, 'R.');
    assert.deepEqual([what(others, 3, 1), what(others, 3, 2), what(others, 4, 1), what(others, 4, 2)], ['sliderright', 'sliderright', 'key', 'lock']);
    const push = start('Kbk', '', '*');
    go(push, 'RR');
    assert.deepEqual([place(push), what(push, 2, 1), push.keys], [[1, 1], 'blocksquare', 0]);
    // Keys are not pulled by a sticker, as diamonds are not.
    const sticker = start('K', ' S k S *');
    go(sticker, '..');
    assert.equal(what(sticker, 4, 2), 'key');
    // The pointer goes there too.
    const click = start('KkX', '', '*');
    for (let n = 0; n < 2; n++) { click.step({ ...NOTHING, pointer: { x: 9, y: 18, click: true } }); for (let k = 0; k < 9; k++) click.step(NOTHING); }
    assert.deepEqual([place(click), click.keys], [[3, 1], 0]);
  });

  test('a sploder takes a key but no lock, plate or gate, and the level goes on', () => {
    const w = start('kXG', 'P!P', 'bbb', '', '    K      *');
    const sploder = w.at(2, 17);
    w.splode(sploder);
    for (let n = 0; n < 9; n++) w.step(NOTHING);
    assert.deepEqual([what(w, 1, 1), what(w, 2, 1), what(w, 3, 1), what(w, 1, 3)], [null, 'lock', 'gate', null]);
    assert.deepEqual([w.plates.length, w.state], [2, 'playing']);
  });

  test('losing a life keeps the keys and leaves the locks open', () => {
    const w = start('Kkk X   ', '', '', '*');
    go(w, 'RRRR');
    assert.equal(w.keys, 1);
    w.kill();
    go(w, '.');
    assert.deepEqual([w.lives, place(w), w.keys, what(w, 5, 1)], [2, [1, 1], 1, null]);
  });

  test('plates and gates', () => {
    // Every gate is open while something is on any plate.
    const w = start('KP   G', '  P  G', '', '*');
    assert.equal(shut(w), 2);
    assert.deepEqual(go(w, 'R'), ['gate']);
    assert.deepEqual([shut(w), what(w, 6, 1), what(w, 2, 1)], [0, null, 'kye']);
    assert.deepEqual(go(w, 'R'), ['gate']);
    assert.equal(shut(w), 2);
    // From plate to plate they stay open.
    const next = start('KPP G', '', '*');
    go(next, 'R');
    assert.deepEqual([go(next, 'R'), shut(next)], [[], 0]);
    // It opens in the step in which the plate is pressed, and shuts in the one in which it is left.
    const now = start('KP G', '', '*');
    now.step(press('R'));
    assert.equal(shut(now), 0);
    // Without a plate it never opens; without a gate a plate does nothing.
    const alone = start('KG', '', '*');
    go(alone, 'R.');
    assert.deepEqual([shut(alone), place(alone)], [1, [1, 1]]);
  });

  test('anything presses a plate, and it stays below', () => {
    for (const [code, kind] of Object.entries(BY_CODE)) {
      if (kind.kye || kind.wall || kind.plate || kind.contact || kind.door || kind.blackhole) continue;
      const w = start('P    G', '', '', '', '', '', '', '', '                K*');
      const item = w.add(kind, 1, 18);
      item.stuck = true;
      w.tickGates();
      assert.equal(shut(w), 0, code);
      w.destroy(item, false);
      w.clear();
      w.tickGates();
      assert.deepEqual([shut(w), w.plates.length], [1, 1], code);
    }
    // One that slides over it, one that is pushed off it.
    const slide = start('r  P  5 G', '', 'K', '*');
    const events = [];
    for (let n = 0; n < 60; n++) { slide.step(NOTHING); events.push(...slide.events.map(e => e[0])); }
    assert.deepEqual([events, shut(slide)], [['gate', 'gate'], 1]);
    const push = start('KbP  G', '', '*');
    go(push, 'R');
    assert.deepEqual([what(push, 3, 1), shut(push)], ['blocksquare', 0]);
    go(push, 'R');
    assert.deepEqual([place(push), shut(push)], [[3, 1], 0], 'now it is Kye');
    go(push, 'L');
    assert.equal(shut(push), 1);
  });

  test('a shut gate is a wall, an open one is not there', () => {
    // A slider waits before it and goes on, a block can't be pushed into it.
    const w = start('r  G', '', 'KP', '*');
    go(w, '..');
    assert.equal(what(w, 3, 1), 'sliderright');
    go(w, 'R......');
    assert.equal(what(w, 28, 1), 'sliderright');
    const push = start('KbG', '', '*');
    go(push, 'R');
    assert.deepEqual(place(push), [1, 1]);
    // No monster gets through, and a tracker finds no way.
    const den = start('#G   K', '55', '', '*');
    go(den, '......');
    assert.equal(what(den, 1, 1), 'tracker');
    // On the edge of the board it becomes a wall, like everything else.
    const edge = board('K*');
    edge.rows[0] = 'G' + 'P'.repeat(29);
    const w2 = new World(edge, replays.seeded(1));
    assert.deepEqual([w2.gates.length, w2.plates.length, w2.grid[19].kind.name], [0, 0, 'wall5']);
  });

  test('a gate waits until it is free', () => {
    // Kye leaves the plate straight into it: it shuts behind him, and the other one at once.
    const w = start('KPG', '  G', '', '*');
    go(w, 'RR');
    assert.deepEqual([place(w), shut(w), what(w, 3, 2)], [[3, 1], 1, 'gate']);
    go(w, '..');
    assert.equal(shut(w), 1);
    go(w, 'R');
    assert.deepEqual([place(w), shut(w), what(w, 3, 1)], [[4, 1], 2, 'gate']);
    // A block that is left in it keeps it open for itself only.
    const held = start('KP  G', '   bG', '', '*');
    held.shove(held.at(4, 17), 1, 0, true, false);
    assert.equal(what(held, 4, 2), 'blocksquare', 'shut');
    go(held, 'R');
    held.shove(held.at(4, 17), 1, 0, true, false);
    go(held, 'L');
    assert.deepEqual([what(held, 5, 1), what(held, 5, 2)], ['gate', 'blocksquare']);
    go(held, '..');
    assert.equal(shut(held), 1);
  });

  test('a level without Kye that has a gate or a plate where he appears', () => {
    const at = code => { const l = board('*'); l.rows[16] = '5  ' + code + ' G'.padEnd(25) + '5'; return new World(l, replays.seeded(1)); };
    assert.deepEqual([at('G').gates.length, shut(at('G'))], [1, 1]);
    assert.deepEqual([at('P').gates.length, shut(at('P'))], [1, 0]);
  });

  test('the new items survive every way to pass on a level', () => {
    for (const { level } of LEVELS) {
      const same = share.clean(level);
      assert.deepEqual(same.rows, level.rows);
      assert.deepEqual(share.fromLink(share.toLink(level)), same);
      assert.deepEqual(share.fromK64(share.toK64(level)), same);
      assert.deepEqual(share.fromFile(new TextEncoder().encode(share.toFile([level]))), [same]);
      assert.deepEqual(share.clean(parseLevel(levelText(level))), same);
    }
  });

  test('levels of keys, locks, plates and gates can be finished, and their replays play back', () => {
    for (const { level, way } of LEVELS) {
      const w = new World(level, replays.seeded(9)), rec = new replays.Recorder(9), used = new Set();
      for (const d of way) for (let n = 0; n < (d === '.' ? 30 : 4) && w.state === 'playing'; n++) {
        const input = n || d === '.' ? NOTHING : press(d);
        rec.add(input, w);
        w.step(input);
      }
      assert.equal(w.state, 'complete', level.name);
      const back = replays.fromCode(replays.toCode(rec.done(w, ''))), again = new World(back.level, replays.seeded(back.seed)), p = new replays.Player(back);
      for (let i; (i = p.next());) again.step(i);
      assert.equal(look(again), look(w), level.name);
    }
  });

  // Boards full of everything, most of all of the new items.
  const codes = Object.keys(BY_CODE).filter(c => c !== 'K' && c !== '*'), fresh = 'kXPG';
  const wild = seed => {
    const r = replays.seeded(seed * 7919 + 1), some = [...fresh, ...Array.from({ length: r.int(2, 9) }, () => codes[r.int(0, codes.length)])], fill = r.int(10, 60);
    const l = board(...Array.from({ length: 18 }, () => Array.from({ length: 28 }, () => (r.int(0, 100) < fill ? some[r.int(0, some.length)] : ' ')).join('')));
    l.rows[9] = l.rows[9].slice(0, 14) + 'K' + l.rows[9].slice(15);
    l.rows[1] = '5*' + l.rows[1].slice(2);
    return l;
  };
  // Kye goes some way before he turns.
  const player = r => { let d = 0, left = 0; return () => { if (!left--) { d = r.int(0, 5); left = r.int(1, 9); } return d < 4 && r.int(0, 3) === 0 ? press('UDLR'[d]) : NOTHING; }; };

  test('with the new items a game goes the same way again, also after going back', () => {
    let gates = 0, unlocked = 0;
    for (let n = 0; n < 150; n++) {
      const level = wild(n), rec = new replays.Recorder(n + 1), next = player(replays.seeded(n + 500));
      let w = new World(level, replays.seeded(n + 1)), was = '';
      for (let s = 0; s < 1600; s++) {
        w.endless = n % 4 > 0;
        const input = next();
        if (s === 301) was = look(w); // 600 steps before it goes back
        rec.add(input, w);
        w.step(input);
        for (const [e] of w.events) { if (e === 'gate') gates++; if (e === 'unlock') unlocked++; }
        const open = w.plates.some(p => w.active(p));
        for (const g of w.gates) { const there = w.at(g.px, g.py); assert(open ? there !== g : there !== null, 'gates as the plates say'); }
        if (w.state !== 'playing') break;
        if (s === 900) {
          w = rec.goBack(600, w);
          assert.equal(look(w), was);
        }
      }
      const back = replays.fromCode(replays.toCode(rec.done(w, ''))), again = new World(back.level, replays.seeded(back.seed)), p = new replays.Player(back);
      for (let i; (i = p.next());) { again.endless = i.endless; again.step(i); }
      assert.equal(look(again), look(w), 'board ' + n);
    }
    assert(gates > 1000 && unlocked > 100, `${gates} times a gate, ${unlocked} locks`);
  });

  test('with the new items a game played ahead goes as the real one', () => {
    for (let n = 0; n < 200; n++) {
      const w = new World(wild(n), replays.seeded(n + 1)), next = player(replays.seeded(n + 900)), astray = player(replays.seeded(n + 1900));
      let s = unpack(structuredClone(pack(w)));
      s.spare = 9;
      for (let k = 0; k < 900; k++) {
        const input = next();
        w.step(input);
        if (w.state !== 'playing') break;
        if (k % 9 === 0) { // the other copy goes its own way
          const other = s;
          s = s.copy();
          for (let m = 0; m < 6; m++) other.step(astray());
        }
        s.step(input);
        if (s.state === 'dead') break;
        if (k % 7 === 0) assert.equal(look(s), look(w), `board ${n}, step ${k}`);
        if (k % 200 === 150) { s = unpack(structuredClone(pack(w))); s.spare = 9; }
      }
    }
  });

  test('Autoplay copes with levels that have the new items', () => {
    const levels = [...LEVELS.map(l => l.level), wild(1), wild(2), board('K  k  X  P  G  *')];
    levels.forEach((level, n) => {
      let now = 0;
      const w = new World(level, replays.seeded(3)), pilot = new Pilot(unpack(structuredClone(pack(w))), 3, new Memory(), () => (now += 4));
      for (let k = 0; k < 6 && !pilot.over; k++) for (const d of pilot.next() || []) w.step(d < 0 ? NOTHING : press('UDLR'[d]));
      assert(['playing', 'complete'].includes(w.state), `level ${n}: ${w.state}`);
    });
  });
}
