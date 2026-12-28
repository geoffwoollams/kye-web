// Plays levels with recorded input and writes a check number of the whole state after every step, for the comparison
// with Kye for Unity (run.sh). The built-in levels come first, then made-up boards full of random items.
//   run.mjs make OUT_FOLDER CLOCK RUNS_PER_LEVEL BOARDS STEPS SEED
//   run.mjs check OUT_FOLDER
//   run.mjs show OUT_FOLDER CLOCK RUN
import fs from 'node:fs';
import { World } from '../../src/engine/world.js';
import { Keys } from '../../src/engine/keys.js';
import { KINDS, BY_CODE } from '../../src/engine/items.js';
import { parseLevel, levelText } from '../../src/engine/level.js';

const root = new URL('../../', import.meta.url);
const builtIn = fs.readFileSync(new URL('src/data/levels.txt', root), 'utf8').split(/^=.*\n/m).slice(1).map(parseLevel);
// In Kye for Unity the diamond of the first level is still beside Kye.
const { rows } = builtIn[0];
rows[18] = rows[18].replace('*', ' ');
rows[1] = rows[1].replace('K ', 'K*');
const [, , command, out, clockName, ...rest] = process.argv;
const f = Math.fround;

// ---- Numbers -------------------------------------------------------------------------------------------------------

function numbers(seed) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>>= 0); };
  return {
    int: (min, max) => (max <= min ? min : min + next() % (max - min)),
    float: (min, max) => f(f(min) + f(f((next() >>> 8) / 16777216) * f(f(max) - f(min)))),
    get state() { return s; },
  };
}

const floats = new Float32Array(1), bits = new Int32Array(floats.buffer);
let hash = 0, print = null;
const raw = v => { for (let i = 0; i < 32; i += 8) hash = Math.imul(hash ^ (v >> i & 255), 16777619); };
const put = v => { v = Number(v) | 0; raw(v); if (print) print.push(v); };
const putFloat = v => { floats[0] = v; raw(bits[0]); if (print) print.push(floats[0]); };
const kindIds = new Map();
for (const n in KINDS) {
  hash = 2166136261 | 0;
  for (const c of n) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  kindIds.set(KINDS[n], hash | 0);
}
const EVENTS = { effect: 1, ghost: 2, diamond: 3, complete: 4, boom: 5, death: 6, pop: 7, blackhole: 8, kill: 9 };

function state(w) {
  hash = 2166136261 | 0;
  put({ playing: 0, complete: 1, failed: 2 }[w.state]); put(w.lives); put(w.diamonds); put(w.running);
  put(w.kye.x); put(w.kye.y); putFloat(w.nextMove); put(w.follow); putFloat(w.lastAuto); put(w.firstDelay); put(w.rawX); put(w.rawY);
  put(w.ghost ? w.ghost.x * 100 + w.ghost.y : -1);
  put(w.random.state);
  print?.push('\n grid');
  w.grid.forEach((i, c) => { if (i !== null) { put(c); put(kindIds.get(i.kind)); } });
  const zero = w.thinkers.filter(i => i.thinker === 0), others = w.thinkers.filter(i => i.thinker !== 0);
  for (const i of [...zero, ...w.replaced, ...others]) {
    const k = i.kind;
    if (!i.alive) continue;
    print?.push('\n ' + k.name);
    put(kindIds.get(k)); put(i.px); put(i.py); put(i.x); put(i.y); put(i.thinker); put(i.dx); put(i.dy); put((i.rot % 360 + 360) % 360);
    put(i.stuck); put(i.pushable);
    if (k.forward) putFloat(i.last);
    if (k.enemy) { putFloat(i.last); put(i.wandering); put(i.touching); }
    if (k.auto) { putFloat(i.last); put(i.spawnDelay); put(i.spawnTries); }
    if (k.blackhole) { putFloat(i.last); put(i.munches); put(i.sprite); }
    if (k.timer) putFloat(i.last);
    if (k.sploder) { put(i.moves); putFloat(i.fuse); put(i.sploded); }
  }
  print?.push('\n events');
  // Unity makes an object for the mark that follows the pointer when it first appears.
  if (w.ghost && !w.hadGhost) { put(EVENTS.ghost); put(w.ghost.x); put(w.ghost.y); }
  w.hadGhost = !!w.ghost;
  for (const [type, x = 0, y = 0] of w.events) { put(EVENTS[type]); put(x); put(y); }
  w.events.length = 0;
  return hash >>> 0;
}

// ---- Clocks --------------------------------------------------------------------------------------------------------

// seconds: a steady 60 frames a second. uneven: frames of 4 to 40 ms. steps: what the game itself uses.
const scale = clockName === 'steps' ? 60 : 1;
function clockOf(start) {
  let now = start;
  const c = { round: f, delay: s => f(Math.round(s * scale * 1e6) / 1e6), ticks: 1000, next: () => f(now += c.ticks / 60000 * scale) };
  return c;
}

// ---- Boards and players ----------------------------------------------------------------------------------------------

function board(n) {
  const r = numbers(n * 7919 + 13);
  const codes = Object.keys(BY_CODE).filter(c => !'KkXPG'.includes(c)); // Kye for Unity doesn't have the last four
  // Some boards use few kinds, so that these meet each other often.
  const some = n % 3 ? Array.from({ length: r.int(2, 9) }, () => codes[r.int(0, codes.length)]) : codes;
  const fill = r.int(5, n % 5 ? 45 : 95);
  const rows = [];
  for (let y = 0; y < 20; y++) {
    let row = '';
    for (let x = 0; x < 30; x++) row += x % 29 === 0 || y % 19 === 0 ? (r.int(0, 40) ? '5' : codes[r.int(0, codes.length)]) : r.int(0, 100) < fill ? some[r.int(0, some.length)] : ' ';
    rows.push(row);
  }
  const place = (x, y, c) => { rows[y] = rows[y].slice(0, x) + c + rows[y].slice(x + 1); };
  if (n % 11) place(r.int(1, 29), r.int(1, 19), 'K');
  if (n % 7 === 0) place(r.int(1, 29), r.int(1, 19), 'K');
  if (n % 13) for (let i = r.int(1, 12); i > 0; i--) place(r.int(1, 29), r.int(1, 19), '*');
  return { name: 'board ' + n, hint: '', message: '', rows };
}

// Walks toward a diamond, now and then somewhere else, sometimes with the mouse.
class Player {
  constructor(seed) { this.r = numbers(seed); this.held = 0; this.wait = 0; this.wild = this.r.int(0, 4) === 0; this.mouse = this.r.int(0, 3) === 0; this.fast = this.r.int(0, 2); }

  toDiamond(w) {
    const from = new Map(), start = w.kye.x * 20 + w.kye.y, q = [start];
    from.set(start, -1);
    for (let h = 0; h < q.length; h++) {
      const c = q[h], x = c / 20 | 0, y = c % 20;
      const here = w.at(x, y);
      if (here && here.kind.diamond) {
        let step = c;
        while (from.get(step) !== start) step = from.get(step);
        return step - start === 1 ? 0 : step - start === -1 ? 1 : step < start ? 2 : 3;
      }
      for (const [k, dx, dy] of [[0, 0, 1], [1, 0, -1], [2, -1, 0], [3, 1, 0]]) {
        const n = (x + dx) * 20 + y + dy, i = w.at(x + dx, y + dy);
        if (from.has(n) || !(w.empty(x + dx, y + dy) || (i && (i.kind.contact || (i.kind.door && i.dx === dx && i.dy === dy) || (this.push && w.canBePushed(i, dx, dy)))))) continue;
        from.set(n, c);
        q.push(n);
      }
    }
    return -1;
  }

  input(w) {
    const r = this.r;
    let pressed = 0, flags = 0, px = 0, py = 0;
    if (this.wait-- <= 0) {
      this.push = r.int(0, 2) === 1;
      const k = this.wild || r.int(0, 5) === 0 ? r.int(0, 4) : this.toDiamond(w);
      this.held = 0;
      if (k >= 0) { this.held = pressed = 1 << k; if (r.int(0, 12) === 0) pressed = this.held |= 1 << r.int(0, 4); }
      this.wait = this.fast ? r.int(1, 6) : r.int(1, 60);
      if (r.int(0, 30) === 0) this.wait += 200;
    } else if (r.int(0, 25) === 0) { const k = 1 << r.int(0, 4); this.held ^= k; pressed = this.held & k; }
    if (r.int(0, 60) === 0) pressed |= 1 << r.int(0, 4); // a tap that is over within the step
    if (this.mouse) {
      px = w.kye.x + r.int(-6, 7);
      py = w.kye.y + r.int(-6, 7);
      if (r.int(0, 20) === 0) flags |= 1;
      if (r.int(0, 150) === 0) flags |= 2;
    }
    return { held: this.held, pressed, flags, px, py };
  }
}

function play(level, seed, start, frames, each) {
  const clock = clockOf(start), random = numbers(seed);
  const w = new World(level, random, clock, f(start)), keys = new Keys();
  // Some play with cheats. Kye for Unity stops working when a sploder takes a Kye that cannot die, so such a run ends there.
  w.god = seed % 5 === 1;
  w.endless = seed % 5 === 2 || seed % 10 === 1;
  const boom = w.boom;
  w.boom = (x, y) => { const i = w.at(x, y); if (w.god && i !== null && i.kind.kye) w.blown = true; boom.call(w, x, y); };
  each(w, null);
  for (let n = 0; ; n++) {
    const i = frames(w, n);
    if (!i) break;
    clock.ticks = i.ticks;
    keys.frame(i.held, i.pressed);
    // The Unity version goes on reading input after the end; nothing of it is compared here.
    w.step({ x: keys.x, y: keys.y, down: keys.down, pointer: { x: i.px, y: i.py, click: !!(i.flags & 1), toggle: !!(i.flags & 2) } });
    each(w, i);
  }
}

if (command === 'make') {
  const [perLevel, boards, steps, seed] = rest.map(Number);
  const levels = [...builtIn, ...Array.from({ length: boards }, (_, n) => board(n + seed * 100000))];
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + '/extra.txt', levels.slice(builtIn.length).map(l => '=' + l.name + '\n' + levelText(l)).join(''));
  const inputs = fs.openSync(out + '/inputs.bin', 'w'), hashes = fs.openSync(out + '/js.bin', 'w');
  const runs = levels.length * perLevel;
  const head = Buffer.alloc(4);
  head.writeInt32LE(runs);
  fs.writeSync(inputs, head);
  const r = numbers(seed * 31 + 7), seen = { complete: 0, failed: 0, playing: 0 };
  let total = 0;
  for (let run = 0; run < runs; run++) {
    const l = run % levels.length, runSeed = r.int(1, 2000000000), start = 1 + r.int(0, 4000);
    const player = new Player(runSeed ^ 0x5bd1e995), frameNumbers = numbers(runSeed + 1);
    const recorded = Buffer.alloc(20 + steps * 6), checks = Buffer.alloc((steps + 1) * 4);
    let n = 0, c = 0, last;
    play(levels[l], runSeed, start, (w, step) => {
      last = w.state;
      if (step >= steps || w.state !== 'playing' || w.blown) return null;
      return { ...player.input(w), ticks: clockName === 'uneven' ? frameNumbers.int(240, 2400) : 1000 };
    }, (w, i) => {
      if (w.blown) return;
      if (i) {
        const o = 20 + n++ * 6;
        recorded.writeUInt16LE(i.ticks, o);
        recorded[o + 2] = i.held | i.pressed << 4;
        recorded[o + 3] = i.flags;
        recorded.writeInt8(i.px, o + 4);
        recorded.writeInt8(i.py, o + 5);
      }
      checks.writeUInt32LE(state(w), 4 * c++);
    });
    recorded.writeInt32LE(l, 0);
    recorded.writeInt32LE(n, 4);
    recorded.writeUInt32LE(runSeed, 8);
    recorded.writeDoubleLE(start, 12);
    fs.writeSync(inputs, recorded, 0, 20 + n * 6);
    fs.writeSync(hashes, checks, 0, c * 4);
    seen[last]++;
    total += n;
  }
  console.log(`${clockName}: ${levels.length} levels, ${runs} runs, ${total} steps; ends: ${JSON.stringify(seen)}`);
} else {
  const inputs = fs.readFileSync(out + '/inputs.bin');
  const runs = [];
  for (let o = 4, r = 0, h = 0; r < inputs.readInt32LE(0); r++) {
    const n = inputs.readInt32LE(o + 4);
    runs.push({ level: inputs.readInt32LE(o), n, seed: inputs.readUInt32LE(o + 8), start: inputs.readDoubleLE(o + 12), at: o + 20, hash: h });
    o += 20 + n * 6;
    h += n + 1;
  }
  if (command === 'check') {
    const a = fs.readFileSync(out + '/js.bin'), b = fs.readFileSync(out + '/unity.bin');
    if (a.length !== b.length) { console.log(`FAIL different lengths: ${a.length} ${b.length}`); process.exit(1); }
    let bad = 0;
    runs.forEach((run, r) => {
      for (let n = 0; n <= run.n; n++) {
        const o = (run.hash + n) * 4;
        if (a.readUInt32LE(o) !== b.readUInt32LE(o)) {
          if (bad++ < 10) console.log(`FAIL run ${r}, level ${run.level}, first difference at step ${n} of ${run.n}`);
          return;
        }
      }
    });
    console.log(bad ? `FAIL ${bad} of ${runs.length} runs differ` : `ok: ${runs.length} runs and all ${a.length / 4} states are the same`);
    process.exit(bad ? 1 : 0);
  }
  const run = runs[+rest[0]];
  const levels = [...builtIn, ...fs.readFileSync(out + '/extra.txt', 'utf8').split(/^=.*\n/m).slice(1).map(parseLevel)];
  let n = 0;
  play(levels[run.level], run.seed, run.start, (w, step) => {
    if (step >= run.n) return null;
    const o = run.at + step * 6;
    return { ticks: inputs.readUInt16LE(o), held: inputs[o + 2] & 15, pressed: inputs[o + 2] >> 4, flags: inputs[o + 3], px: inputs.readInt8(o + 4), py: inputs.readInt8(o + 5) };
  }, w => { print = []; state(w); console.log((n ? 'step ' + n : 'start') + ' ' + print.join(' ').replace(/ \n/g, '\n')); n++; });
}
