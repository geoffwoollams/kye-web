import { WIDTH, HEIGHT } from '../engine/level.js';
import { EDGE, Room, SIDES } from './sim.js';
import { carry } from './carry.js';
import { BY_CODE, KINDS } from '../engine/items.js';
import { seeded } from '../replay.js';

// Looks for a way to the diamonds by playing ahead on copies of the game. A plan is a list of steps of the game: a
// direction (see Keys) that is pressed in that step, or -1 for nothing.

const X = [0, 0, -1, 1], Y = [1, -1, 0, 0], CELLS = WIDTH * HEIGHT;
const PRESS = X.map((x, d) => ({ x, y: Y[d], down: true })), NOTHING = { x: 0, y: 0, down: false };
let pace = 4;
const QUICK = 4, EASY = 11;  // steps from one move to the next
const LONGEST_WAIT = 160;    // steps; a timer needs 150 for a digit
const WAITS = [[100, 2], [400, 3], [1500, 4.5]]; // steps, and how unlikely that is
const OPEN = 6000;           // games kept to go on from
const SETTLE = 240;          // steps
const FAR = 1e6;

const WALL = 60, EARTH = 25, THING = 45; // the price of what can't be pushed on, by what is behind it
const PATIENCE = 5000;      // steps to wait for a goal that comes by itself
const MOMENTS = [1, 7, 15, 25, 40, 60, 90, 130], HOLD = 3600;
const LOCKED = 50;           // a lock without a key, or a gate that is shut: a way may come
const HELD = 2000;           // boards a search holds at most: a phone has little memory
const SETS = 85, SHARED = 20; // per cent of the time for sharing it out between the sets of diamonds that are left; with goals the best comes first
const FEW = 12;              // more diamonds than that don't count as sets, only how many there are
const GOAL = 25;             // what a goal is worth

// ---- How far it is ---------------------------------------------------------------------------------------------------

const cost = new Map(Object.values(KINDS).map(k => [k, k.wall ? 0 : k.contact || k.door || k.kye ? 1 : k.kills ? 14 : k.blackhole ? 45 : k.timer ? 5 : k.sploder ? 9 : k.stickerUD || k.stickerLR ? 5 : 3]));
const dist = new Int32Array(CELLS), done = new Uint8Array(CELLS), via = new Int8Array(CELLS), danger = new Uint8Array(CELLS), rings = Array.from({ length: 128 }, () => []);

// The cells beside a monster.
function mark(sim) {
  danger.fill(0);
  for (const i of sim.thinkers) if (i.kind.kills && !i.stuck) for (const s of SIDES) danger[i.px * HEIGHT + i.py + s] = 1;
}

// The effort to get to every cell. What can be pushed counts as passable, at a price.
function flood(sim, fear, push) {
  const { grid, kye } = sim, start = kye.px * HEIGHT + kye.py;
  dist.fill(FAR);
  done.fill(0);
  mark(sim);
  let left = 1;
  dist[start] = 0;
  rings[0].push(start);
  for (let d = 0; left > 0; d++) {
    const ring = rings[d & 127];
    while (ring.length) {
      const c = ring.pop();
      left--;
      if (done[c]) continue;
      done[c] = 1;
      for (let k = 0; k < 4; k++) {
        const n = c + X[k] * HEIGHT + Y[k];
        if (done[n] || EDGE[n]) continue;
        const item = grid[n];
        let price = 1;
        if (item !== null) {
          const kind = item.kind;
          price = kind.lock ? (sim.keys > 0 ? 2 : LOCKED) : kind.gate ? LOCKED : cost.get(kind);
          if (!price || (kind.door && (item.dx !== X[k] || item.dy !== Y[k]))) continue;
          if (item.pushable && !kind.blackhole) {
            const after = n + X[k] * HEIGHT + Y[k], next = grid[after];
            if (EDGE[after]) price = 40;
            else if (next === null || next.kind.blackhole || next.kind.kye) price = price * push | 0;
            else price = next.kind.wall || next.kind.door ? WALL : next.kind.contact ? EARTH : THING;
          }
        }
        if (danger[n]) price += fear;
        if (d + price < dist[n]) {
          dist[n] = d + price;
          via[n] = k;
          rings[d + price & 127].push(n);
          left++;
        }
      }
    }
  }
}

// Marks the cells on the way to the nearest diamonds, or to a key. Returns the ways, as directions. Needs flood() before.
function routes(sim, hard, random, most) {
  const { grid } = sim, all = [], start = sim.kye.px * HEIGHT + sim.kye.py;
  onWay.fill(0);
  for (let c = HEIGHT; c < CELLS - HEIGHT; c++) if (grid[c] !== null && (grid[c].kind.diamond || (grid[c].kind.key && sim.keys === 0)) && dist[c] < FAR) all.push([dist[c] / (1 + hard[c]) * (random ? random.float(0.7, 1.4) : 1), c]);
  all.sort((a, b) => a[0] - b[0]);
  return all.slice(0, most).map(([, c]) => { const out = []; for (let k = c; k !== start; k -= SIDES[via[k]]) { out.push(via[k]); onWay[k] = 1; } return out.reverse(); });
}

// ---- What a player would do -------------------------------------------------------------------------------------------

// Everything that can be reached and taken, pushed or gone through, each with its likeliness. The likeliness comes from
// what is seen before trying: how far it is, whether it goes on with the same thing, whether it clears the way to a
// diamond, how far from such a way it is. Some searches keep closer to the ways than others.
const TRAITS = 24;
const WEIGHTS = [-1.84, 2.06, 0.43, 0.53, -0.81, 1.29, 0.17, 1.22, 0.41, -0.07, 0.6, -0.81, -0.67, -0.72, -0.87, -0.08, -0.37, 0.04, 0.6, -0.3, -0.46, -3.46, 0.26, -0.71];
const onWay = new Uint8Array(CELLS), wanted = new Uint8Array(CELLS);
const aside = new Uint8Array(CELLS), edge = new Int16Array(CELLS);

// aside: how far each cell is from the ways to the diamonds, straight through everything. What is done far from them
// seldom helps. Needs routes() before.
function strays() {
  let head = 0, tail = 0;
  for (let c = HEIGHT; c < CELLS - HEIGHT; c++) {
    aside[c] = onWay[c] ? 0 : 255;
    if (onWay[c]) edge[tail++] = c;
  }
  if (!tail) { aside.fill(0); return; }
  while (head < tail) {
    const c = edge[head++];
    for (let d = 0; d < 4; d++) {
      const n = c + SIDES[d];
      if (EDGE[n] || aside[n] !== 255) continue;
      aside[n] = aside[c] + 1;
      edge[tail++] = n;
    }
  }
}
const FETCH = 1;             // how unlikely it is to fetch a sticker, and to go for the next goal
const GUIDED = 0.3;

const opposite = d => d ^ 1;

// Whether a thing in a cell follows Kye who goes in direction d and away from it.
const follows = (item, d) => item !== null && (d < 2 ? item.kind.stickerUD : item.kind.stickerLR);

function traits(f, steps, k, d, last, lastWay) {
  f[0] = Math.min(steps, 30) / 10;
  if (last < 0) return;
  if (k === last) f[d === lastWay ? 1 : d === opposite(lastWay) ? 3 : 2] = 1;
  f[4] = Math.min(Math.abs((last / HEIGHT | 0) - (k / HEIGHT | 0)) + Math.abs(last % HEIGHT - k % HEIGHT), 30) / 10;
  if (d === lastWay) f[18] = 1;
}

// ways: the cells on the way to the diamonds that are nearest, see routes(). last, lastWay: the cell of the thing that was
// moved or taken last, and in which direction.
function actions(sim, room, last, lastWay) {
  const { grid } = sim, out = [];
  room.explore(sim, null);
  room.count();
  // Kye is somewhere else by then.
  const { kye } = sim, start = kye.px * HEIGHT + kye.py, there = grid[start];
  if (there === kye) grid[start] = null;
  for (let n = 0; n < room.size; n++) {
    const c = room.cells[n];
    for (let d = 0; d < 4; d++) {
      const k = c + SIDES[d], item = grid[k], from = c - SIDES[d];
      if (item === null && !EDGE[k] && follows(grid[from], d)) { // a sticker comes along
        const f = new Float32Array(TRAITS);
        traits(f, room.steps[n], from, d, last, lastWay);
        f[22] = 1;
        if (onWay[from]) f[5] = 1;
        if (danger[c] || danger[k]) f[21] = 1;
        f[23] = Math.min(aside[from], 10) / 10;
        out.push({ c, d, k: from, f, cost: 0, drag: true, more: grid[k + SIDES[d]] === null && !EDGE[k + SIDES[d]] });
        continue;
      }
      if (item === null || EDGE[k] || item.kind.wall || item.kind.kye || deadly(sim, item)) continue;
      const { kind } = item;
      if (!(kind.contact || (kind.door ? item.dx === X[d] && item.dy === Y[d] : sim.canBePushed(item, X[d], Y[d])))) continue;
      const f = new Float32Array(TRAITS), t = k + SIDES[d];
      traits(f, room.steps[n], k, d, last, lastWay);
      if (onWay[k]) f[5] = 1;
      else if (kind.pushable && onWay[t]) f[6] = 1;
      f[kind.diamond ? 7 : kind.contact ? 8 : kind.stickerUD || kind.stickerLR ? 10 : kind.bouncer ? 12 : kind.forward ? 11 : kind.door ? 13 : kind.sploder || kind.timer || kind.auto ? 15 : kind.clocker || kind.anticlocker ? 14 : 9] = 1;
      if (kind.pushable) {
        if (grid[t] !== null) f[16] = 1;
        else {
          const solid = n => EDGE[n] !== 0 || (grid[n] !== null && grid[n].kind.wall);
          if ((solid(t + 1) || solid(t - 1)) && (solid(t + HEIGHT) || solid(t - HEIGHT))) f[17] = 1;
        }
        if (kind.forward) { if (item.dx === X[d] && item.dy === Y[d]) f[19] = 1; else if (item.dx === -X[d] && item.dy === -Y[d]) f[20] = 1; }
      }
      if (danger[c] || danger[k]) f[21] = 1;
      f[23] = Math.min(aside[k], 10) / 10;
      const after = t + SIDES[d];
      out.push({ c, d, k, f, cost: 0, drag: false, more: kind.contact ? grid[t] !== null && grid[t].kind.contact && !EDGE[t] : kind.pushable && grid[t] === null && !EDGE[after] && (grid[after] === null || grid[after].kind.blackhole) });
    }
  }
  grid[start] = there;
  return out;
}

// ---- The open games, best first -----------------------------------------------------------------------------------------

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }

  push(node, score) {
    const { a } = this, e = { node, score };
    let n = a.length;
    a.push(e);
    while (n) {
      const up = n - 1 >> 1;
      if (a[up].score <= score) break;
      a[n] = a[up];
      n = up;
    }
    a[n] = e;
  }

  pop() {
    const { a } = this, first = a[0], e = a.pop();
    if (a.length) {
      let n = 0;
      for (;;) {
        let k = 2 * n + 1;
        if (k >= a.length) break;
        if (k + 1 < a.length && a[k + 1].score < a[k].score) k++;
        if (a[k].score >= e.score) break;
        a[n] = a[k];
        n = k;
      }
      a[n] = e;
    }
    return first.node;
  }

  // Keeps the better half.
  thin() {
    this.a.sort((p, q) => p.score - q.score);
    return this.a.splice(this.a.length >> 1);
  }
}

// ---- What is known of a level beforehand --------------------------------------------------------------------------------

// Timers have another name every second.
const same = (kind, name) => kind.name === name || (kind.timer && name.startsWith('timer'));

// Whether it only comes past.
const sliding = (item, sim) => item.kind.forward > 0 && !item.kind.bouncer && !item.stuck && sim.now - item.moved <= 8;

// Whether Kye can walk to that cell.
const joined = ({ grid, kye }, to) => {
  const cells = [kye.px * HEIGHT + kye.py], been = new Set(cells);
  for (const c of cells) {
    if (c === to) return true;
    for (const side of SIDES) {
      const n = c + side;
      if (been.has(n) || (grid[n] !== null && !grid[n].kind.contact)) continue;
      been.add(n);
      cells.push(n);
    }
  }
  return false;
};

// Goals in order, for levels that are too long to be found out while somebody waits. Each: { kind, from, to }, from: cells as
// numbers, to: one, or -1 where they only have to be gone: diamonds and earth are taken, anything else is waited for. Kye can
// be a thing too. A goal says what has to be where, not how it gets there. With 'life' Kye waits in one of the cells until he
// loses a life, and comes back where he can walk to the other cell.
export class Guide {
  constructor(goals) { this.goals = goals; }

  // How many have been reached, if it was so many before. What has been done of the next one is a part of 1.
  look(sim, done) {
    const { goals } = this, { grid } = sim, is = (c, kind) => grid[c] !== null && same(grid[c].kind, kind);
    for (done = Math.floor(done); done < goals.length; done++) {
      const { from, to, kind } = goals[done];
      if (to < 0) {
        const left = from.filter(c => is(c, kind)).length;
        if (left) return done + (from.length - left) / (from.length + 1);
      } else if (kind === 'life') {
        if (!joined(sim, to)) break;
      } else if (!is(to, kind) || sliding(grid[to], sim)) {
        if (kind === 'kye' || grid.some(i => i !== null && same(i.kind, kind))) break; // else there is none of them left
      }
    }
    return done;
  }

  // How many diamonds and how much earth is gone before its turn: it may have held something back.
  early({ grid }, done) {
    let n = 0;
    for (let k = Math.floor(done) + 1; k < this.goals.length; k++) {
      const { from, to, kind } = this.goals[k];
      if (to < 0 && (kind === 'diamond' || kind === 'earth')) for (const c of from) if (grid[c] === null || grid[c].kind.name !== kind) n++;
    }
    return n;
  }
}

// Somebody may have played before, and in another order. Gives the lists that may fit where the game is, the likeliest first:
// for each place in the goals the board as it would be then is compared with the one there is.
export function enter(goals, sim) {
  if (!sim.moves) return [goals];
  const { grid, level } = sim, board = new Map(), sorts = new Map(), slides = kind => KINDS[kind] && (KINDS[kind].forward || KINDS[kind].enemy);
  for (const { from, to, kind } of goals) if (kind !== 'kye' && kind !== 'life') for (const c of to < 0 ? from : [...from, to]) {
    if (board.has(c)) continue;
    const kind = BY_CODE[level.rows[HEIGHT - 1 - c % HEIGHT]?.[c / HEIGHT | 0]];
    board.set(c, kind && !kind.kye ? kind.name : null);
  }
  const off = c => {
    const item = grid[c], now = item === null || item.kind.kye ? null : item.kind.name, then = board.get(c);
    return now === then ? 0 : (now !== null && slides(now)) || (then !== null && slides(then)) ? 0.2 : 1;
  };
  let sum = 0;
  for (const c of board.keys()) sum += off(c);
  sorts.set(0, sum);
  goals.forEach(({ from, to, kind }, n) => {
    if (kind !== 'kye' && kind !== 'life') {
      const change = (c, name) => { sum -= off(c); board.set(c, name); sum += off(c); };
      if (to < 0) for (const c of from) change(c, null);
      else {
        const c = from.find(c => board.get(c) === kind);
        if (c !== undefined) change(c, null);
        change(to, kind);
      }
    }
    sorts.set(n + 1, sum);
  });
  // Where Kye only has to walk somewhere nothing changes: the first of those places is enough.
  const places = [...sorts.keys()].filter(n => n === 0 || goals[n - 1].kind !== 'kye').sort((a, b) => sorts.get(a) - sorts.get(b) || a - b).slice(0, 4);
  return places.map(n => {
    const missed = goals.slice(0, n).filter(g => g.to < 0 && g.kind === 'diamond').flatMap(g => g.from).filter(c => grid[c] !== null && grid[c].kind.diamond);
    return [...goals.slice(n), ...(missed.length ? [{ kind: 'diamond', from: missed, to: -1 }] : [])];
  });
}

// ---- One search ------------------------------------------------------------------------------------------------------

const room = new Room();
let serial = 0;

// far: Kye goes to something and does something with it in one go, which suits puzzles. Otherwise one move at a time, which
// suits a chase. What a search prefers differs a little from seed to seed, so that another one goes another way.
export class Search {
  constructor(sim, seed, far, memory) {
    this.memory = memory;
    const random = this.random = seeded(seed);
    this.far = far;
    this.taste = { diamond: random.float(6, 30), far: random.float(0.05, 0.4), lost: random.float(40, 160), fear: random.int(3, 14), push: random.float(1, 3), noise: random.float(0.5, 8), again: random.float(2, 14), long: random.float(0, 0.12), like: 2 * 20 ** random.float(0, 1), vain: 15 * random.int(0, 2), focus: [0, 0, 0.1, 0.3][random.int(0, 4)] };
    this.tried = 0;
    this.from(sim);
  }

  from(sim) {
    this.visits = new Map();
    this.seen = new Set();
    this.good = new Heap();
    this.fresh = new Heap();
    this.sets = new Map();
    this.held = new Set();
    this.won = null;
    this.start = sim.copy();
    this.worth = this.memory.guide ? Math.min(1, FEW / sim.diamonds) : 1;
    this.root = this.node(sim, null, []);
    if (this.memory.guide) this.root.done = this.memory.guide.look(sim, sim.done || 0);
    this.early = this.memory.guide ? this.memory.guide.early(sim, this.root.done) : 0;
    this.rate(this.root);
    this.best = this.root;
    this.lively = sim.thinkers.some(i => i.kind.enemy || i.kind.forward || i.kind.auto || i.kind.timer) || sim.replaced.length > 0 || !!sim.limit;
    this.add(this.root, true);
  }

  // way: what is done from the parent on, as in a plan.
  node(sim, parent, way) {
    return { sim, parent, way, id: ++serial, depth: parent ? parent.depth + 1 : 0, diamonds: sim.diamonds, still: sim.still, worth: 0, cost: 0, last: -1, lastWay: -1, done: parent ? parent.done : 0, fresh: true, score: 0, again: 0, gone: 0, used: false };
  }

  // Lower is better.
  rate(node) {
    const { sim } = node, { diamond, far, lost, fear, push } = this.taste, { grid } = sim;
    flood(sim, fear, push);
    let near = FAR, all = 0, gone = 0, worth = 0, set = 0;
    const { hard } = this.memory;
    for (let c = HEIGHT; c < CELLS - HEIGHT; c++) {
      if (grid[c] === null || !grid[c].kind.diamond) continue;
      const d = dist[c], weight = 1 + hard[c];
      set = Math.imul(set ^ c, 0x01000193) + 7 | 0;
      worth += weight;
      if (d === FAR) { gone++; continue; }
      if (d / weight < near) near = d / weight;
      all += Math.min(d, 100) * weight;
    }
    node.gone = gone;
    // With many left, only how many there are.
    node.set = sim.diamonds > FEW ? -Math.ceil(sim.diamonds / FEW * 2) : set;
    node.worth = worth;
    node.score = (near === FAR ? 0 : near) + worth * diamond * this.worth + all * far * this.worth + gone * lost + (this.start.lives - sim.lives) * 30;
    if (this.memory.guide) {
      node.entry = node.parent && Math.floor(node.parent.done) === Math.floor(node.done) ? node.parent.entry : { vain: 0 };
      node.score += Math.min(node.entry.vain, 3) * this.taste.vain + (this.memory.guide.early(sim, node.done) - this.early) * GOAL - node.done * GOAL;
      node.set = Math.imul(node.done * 64 + 1, 0x9e3779b1) ^ node.set;
    }
    if (sim.survive) node.score = -sim.elapsed / 10;
  }

  add(node, fresh) {
    node.fresh = fresh;
    const { taste, random } = this, score = node.score + node.depth * taste.long + node.cost * taste.like + random.float(0, taste.noise);
    const { set: key, gone } = node.a ? node.node : node;
    let set = this.sets.get(key);
    if (!set) this.sets.set(key, set = { heap: new Heap(), looked: 0, gone });
    set.heap.push(node, score + node.again * taste.again);
    this.good.push(node, score + node.again * taste.again);
    if (fresh) this.fresh.push(node, score + node.again * 40);
    for (const heap of [set.heap, this.good, this.fresh]) if (heap.size > OPEN) heap.thin();
    if (this.held.add(node.sim).size > HELD) this.tidy();
  }

  // Lets go of half of the boards: keeps the best of all, and the best of every set in turn.
  tidy() {
    const held = this.held = new Set(), sorted = heap => heap.a.filter(e => !e.node.used).sort((p, q) => p.score - q.score);
    for (const e of sorted(this.good)) if (held.add(e.node.sim).size >= HELD / 4) break;
    const sets = [...this.sets.values()].map(s => sorted(s.heap));
    for (let n = 0, more = true; more && held.size < HELD / 2; n++) {
      more = false;
      for (const s of sets) if (n < s.length && held.size < HELD / 2) { held.add(s[n].node.sim); more = true; }
    }
    // What is in order is a heap too.
    for (const heap of [this.good, this.fresh, ...[...this.sets.values()].map(s => s.heap)]) heap.a = sorted(heap).filter(e => held.has(e.node.sim));
  }

  next() {
    if (this.tried % 100 < (this.memory.guide ? SHARED : SETS)) {
      // Every set of diamonds that has been left gets its turn, the least looked at first.
      let best = null, least = Infinity;
      for (const s of this.sets.values()) { const n = s.looked * (1 + 3 * s.gone); if (n < least && s.heap.size) { least = n; best = s; } }
      if (best) {
        best.looked++;
        while (best.heap.size) { const node = best.heap.pop(); if (!node.used) return node; }
      }
    }
    const heap = this.fresh.size && (this.tried & 3) === 0 ? this.fresh : this.good;
    for (const h of [heap, this.good, this.fresh]) while (h.size) {
      const node = h.pop();
      if (!node.used) return node;
    }
    return null;
  }

  // Looks at about so many more games. Returns whether there is anything left to try.
  think(games, enough) {
    for (const end = this.tried + games; this.tried < end && !enough();) {
      if (this.won) return false;
      const node = this.next();
      if (!node) return false;
      const { sim } = node;
      node.used = true;
      node.sim = null;
      if (node.a) this.act({ ...node, sim });
      else if (this.far) this.leap(node, sim);
      else this.go(node, sim);
    }
    return !this.won;
  }

  // One move in each direction, or waiting until something happens.
  go(node, sim) {
    for (let d = 0; d < 4 && !this.won; d++) {
      if (!sim.canOccupy(X[d], Y[d]) || deadly(sim, sim.at(sim.kye.px + X[d], sim.kye.py + Y[d]))) continue;
      const next = sim.copy();
      press(next, d, pace);
      this.look(node, next, [d, pace]);
    }
    if (this.lively && !this.won) this.wait(node, sim);
  }

  wait(node, sim) {
    const before = sim.all, { lives } = sim;
    let n = 0;
    for (; n < LONGEST_WAIT && sim.state === 'playing' && sim.lives === lives && (n < pace || sim.all === before); n++) sim.step(NOTHING);
    this.look(node, sim, [-1, n]);
  }

  // What can be done from there, the likeliest first. Each is only tried when its turn comes.
  leap(node, sim) {
    const { taste } = this;
    flood(sim, taste.fear, taste.push);
    const ways = routes(sim, this.memory.hard, this.random, 3);
    strays();
    const todo = actions(sim, room, node.last, node.lastWay), quiet = sim.quiet(room);
    if (!quiet) room.explore(sim, danger);
    let sum = 0;
    for (const a of todo) {
      let v = 0;
      for (let n = 0; n < TRAITS; n++) v += a.f[n] * WEIGHTS[n];
      a.cost = v;
      sum += Math.exp(v);
    }
    const all = Math.log(sum);
    for (const a of todo) if (quiet || room.at[a.c] === room.stamp) {
      const step = { way: room.path(a.c), d: a.d, c: a.c, k: a.k, drag: a.drag, run: false, cost: Math.min(all - a.cost, 7) + Math.min(taste.focus * aside[a.k], 4) };
      this.later(node, sim, quiet, step);
      if (a.more) this.later(node, sim, quiet, { ...step, run: true, cost: step.cost + 0.7 });
    }
    ways.forEach((way, n) => { if (way.length > 1) this.later(node, sim, false, { way, d: -1, cost: 1.5 + n }); });
    if (this.memory.guide) this.guided(node, sim, quiet);
    if (sim.plates.length && sim.gates.length) this.plates(node, sim, quiet);
    if (sim.near !== null) this.fetches(node, sim, quiet, ways);
    if (sim.spare > 0) this.deaths(node, sim, quiet);
    if (!quiet) {
      this.wait(node, sim.copy());
      for (const [wait, cost] of WAITS) this.later(node, sim, false, { d: -1, wait, cost });
    }
  }

  // Straight to the next goal.
  guided(node, sim, quiet) {
    const { grid } = sim, goal = this.memory.guide.goals[Math.floor(node.done)];
    if (!goal) return;
    if (goal.kind === 'life') { // the moment decides where he comes back
      room.explore(sim, danger);
      if (sim.spare > 0) goal.from.forEach(c => { if (room.at[c] === room.stamp) MOMENTS.forEach((wait, n) => this.later(node, sim, false, { way: room.path(c), wait, hold: true, d: -1, cost: GUIDED + n / 4 })); });
      return;
    }
    const { from, to, kind } = goal, walk = kind === 'kye' ? [to] : to < 0 && (kind === 'diamond' || kind === 'earth') ? from.filter(c => grid[c] !== null && grid[c].kind.name === kind) : [];
    walk.filter(c => dist[c] < FAR).sort((a, b) => dist[a] - dist[b]).slice(0, 3).forEach((c, n) => {
      const way = [];
      for (let k = c, start = sim.kye.px * HEIGHT + sim.kye.py; k !== start; k -= SIDES[via[k]]) way.push(via[k]);
      this.later(node, sim, false, { way: way.reverse(), d: -1, walk: true, cost: GUIDED + n / 2 });
    });
    if ((!quiet || this.lively) && !(to < 0 && kind === 'diamond')) {
      this.later(node, sim, false, { d: -1, wait: PATIENCE, until: true, cost: GUIDED + (quiet ? 1.5 : 0.5) });
      if (!quiet) for (const wait of [40, 200, 900]) this.later(node, sim, false, { d: -1, wait, cost: GUIDED + 0.7 });
    }
    if (walk.length || to < 0) return;
    // It may have come somewhere else by now.
    const [first] = from;
    for (const i of sim.thinkers) {
      if (!same(i.kind, kind) || !i.kind.stickable) continue;
      const at = i.px * HEIGHT + i.py, far = Math.abs(i.px - (first / HEIGHT | 0)) + Math.abs(i.py - first % HEIGHT);
      if (far < 5) this.later(node, sim, quiet, { carry: at, to, d: -1, cost: GUIDED + far / 4 });
    }
    if (grid[first] !== null && same(grid[first].kind, kind) && !sim.thinkers.includes(grid[first])) this.later(node, sim, quiet, { carry: first, to, d: -1, cost: GUIDED });
  }

  // Onto a plate that nothing lies on: Kye himself, or something that stays there.
  plates(node, sim, quiet) {
    const { grid } = sim, start = sim.kye.px * HEIGHT + sim.kye.py;
    for (const p of sim.plates) {
      const c = p.px * HEIGHT + p.py;
      if (grid[c] !== null) continue;
      if (dist[c] < FAR) {
        const way = [];
        for (let k = c; k !== start; k -= SIDES[via[k]]) way.push(via[k]);
        this.later(node, sim, false, { way: way.reverse(), d: -1, walk: true, cost: 1 });
      }
      const things = [];
      for (let t = HEIGHT; t < CELLS - HEIGHT; t++) if (grid[t] !== null && grid[t].pushable && !EDGE[t]) things.push([Math.abs((t / HEIGHT | 0) - p.px) + Math.abs(t % HEIGHT - p.py), t]);
      things.sort((a, b) => a[0] - b[0]).slice(0, 4).forEach(([, t], n) => this.later(node, sim, quiet, { carry: t, to: c, d: -1, cost: 1 + n / 2 }));
    }
  }

  // What stands in the way and can't be pushed on from there is pulled out with a sticker: that has to come there first.
  fetches(node, sim, quiet, ways) {
    const { grid } = sim, start = sim.kye.px * HEIGHT + sim.kye.py, blocked = new Set();
    for (const way of ways) {
      let c = start;
      for (let n = 0, found = 0; n < way.length && found < 3; n++) {
        c += SIDES[way[n]];
        const item = grid[c];
        if (item === null || !item.kind.stickable || item.kind.stickerUD || item.kind.stickerLR) continue;
        const after = c + SIDES[way[n]];
        if (!item.pushable || EDGE[after] || grid[after] !== null) { blocked.add(c); found++; }
      }
    }
    let n = 0;
    for (const sticker of sim.thinkers) if (sticker.kind.stickerUD || sticker.kind.stickerLR) for (const c of blocked) {
      if (sim.near[c] && Math.abs(sticker.px * HEIGHT + sticker.py - c) === (sticker.kind.stickerUD ? 1 : HEIGHT)) continue; // it is there
      this.later(node, sim, quiet, { fetch: sticker.px * HEIGHT + sticker.py, to: c, d: -1, cost: FETCH + n++ / 4 });
    }
  }

  // The sticker holds what stood in the way: Kye goes away with both until there is room at the side, and pushes it there.
  pullOut(node, sim, way, a, line, quiet, found) {
    const back = found < a.to ? (line === 1 ? 0 : 3) : line === 1 ? 1 : 2, away = opposite(back), held = found + SIDES[back];
    if (sim.grid[held] === null || !sim.grid[held].stuck) return;
    const { kind } = sim.grid[held];
    const walkTo = (on, cell, out) => {
      room.explore(on, quiet ? null : danger);
      if (room.at[cell] !== room.stamp) return false;
      for (const p of room.path(cell)) { press(on, p, pace); out.push(p, pace); if (on.state !== 'playing') return false; }
      return on.kye.px * HEIGHT + on.kye.py === cell;
    };
    if (!walkTo(sim, found + SIDES[away], way)) return;
    let tries = 0;
    for (let n = 0; n < 28 && tries < 3; n++) {
      if (sim.grid[ahead(sim, away)] !== null) break;
      press(sim, away, pace);
      way.push(away, pace);
      if (sim.state !== 'playing') return;
      const now = sim.kye.px * HEIGHT + sim.kye.py + 2 * SIDES[back];
      if (sim.grid[now] === null || sim.grid[now].kind !== kind) break;
      for (const side of line === 1 ? [2, 3] : [0, 1]) {
        if (sim.grid[now + SIDES[side]] !== null) continue;
        const next = sim.copy(), out = way.slice();
        if (!walkTo(next, now - SIDES[side], out)) continue;
        for (let k = 0; k < 3 && open(next, side) && next.grid[ahead(next, side)] !== null; k++) {
          press(next, side, pace);
          out.push(side, pace);
          if (next.state !== 'playing') break;
          if (quiet) for (let w = 0; w < SETTLE && next.state === 'playing' && !rests(next, w); w++) { next.step(NOTHING); out[out.length - 1]++; }
          this.look(node, next.copy(), out.slice(), a.cost + 0.7 + tries * 0.3 + k * 0.3, now, side);
        }
        tries++;
      }
    }
  }

  // Where Kye comes back is another place if the start is taken, and depends on the moment. So several of them.
  deaths(node, sim, quiet) {
    const { grid } = sim, start = grid[sim.startX * HEIGHT + sim.startY], free = start === null || start.kind.kye;
    room.explore(sim, null);
    let found = 0;
    for (let n = 0; n < room.size && found < 2; n++) for (let d = 0; d < 4; d++) {
      const item = grid[room.cells[n] + SIDES[d]];
      if (item === null || EDGE[room.cells[n] + SIDES[d]] || !(item.kind.kills || item.kind.blackhole)) continue;
      found++;
      for (let w = 0; w < (free ? 6 : 24); w++) this.later(node, sim, quiet, { way: room.path(room.cells[n]), d, wait: (free ? 10 : 2) * w + 1, die: true, cost: 2 + w / (free ? 1 : 4) });
      break;
    }
  }

  later(node, sim, quiet, a) {
    this.add({ node, sim, quiet, a, used: false, score: node.score, again: node.again, depth: node.depth + 1, cost: node.cost + a.cost }, node.fresh);
  }

  // Tries one of them.
  act({ node, sim, quiet, a }) {
    const next = sim.copy(), way = [], { d, c } = a;
    if (a.hold) {
      way.push(-1, a.wait);
      for (let n = 0; n < a.wait && next.lives === sim.lives; n++) next.step(NOTHING);
      for (const p of a.way) {
        if (next.lives < sim.lives) break;
        press(next, p, pace);
        way.push(p, pace);
      }
      let n = 0;
      for (; n < HOLD && next.state === 'playing' && next.lives === sim.lives; n++) next.step(NOTHING);
      way.push(-1, n + 30);
      for (n = 0; n < 30; n++) next.step(NOTHING);
      if (next.lives < sim.lives) this.look(node, next, way, a.cost);
      return;
    }
    if (a.wait && !a.die) {
      // Until the goal is reached, and not longer: what comes next may be in a hurry.
      const there = a.until ? Math.floor(node.done) + 1 : Infinity;
      for (let n = 0; n < a.wait && next.state === 'playing' && next.lives === sim.lives && !(a.until && this.memory.guide.look(next, node.done) >= there); n++) next.step(NOTHING);
      // It doesn't come by itself. Whatever led here may have been the mistake.
      if (a.until && next.elapsed - sim.elapsed >= a.wait && this.memory.guide.look(next, node.done) <= node.done) node.entry.vain++;
      this.look(node, next, [-1, next.elapsed - sim.elapsed], a.cost);
      return;
    }
    if (a.carry) {
      wanted.fill(0);
      wanted[a.to] = 1;
      const found = carry(sim, a.carry, wanted, quiet ? null : danger);
      this.tried++;
      if (found === null || !found.way.length) return;
      for (const p of found.way) {
        if (!open(next, p)) break;
        press(next, p, pace);
        way.push(p, pace);
        if (next.state !== 'playing') return;
      }
      if (quiet) for (; next.state === 'playing' && way[way.length - 1] < SETTLE && !rests(next, way[way.length - 1]); way[way.length - 1]++) next.step(NOTHING);
      this.look(node, next, way, a.cost, a.to, found.way.at(-1));
      return;
    }
    if (a.fetch) {
      if (sim.grid[a.fetch] === null) return; // it was swallowed or blown up in the same moment
      const line = sim.grid[a.fetch].kind.stickerUD ? 1 : HEIGHT;
      wanted.fill(0);
      for (const n of [-2, -1, 1, 2]) if (!EDGE[a.to + n * line] && (Math.abs(n) === 1 || sim.grid[a.to + n / 2 * line] === null)) wanted[a.to + n * line] = 1;
      const found = carry(sim, a.fetch, wanted, quiet ? null : danger);
      this.tried++; // it takes about as long
      if (found === null || !found.way.length) return;
      for (const p of found.way) {
        if (!open(next, p)) break;
        press(next, p, pace);
        way.push(p, pace);
        if (next.state !== 'playing') return;
      }
      this.look(node, next, way, a.cost, found.cell, found.way.at(-1));
      this.pullOut(node, next, way, a, line, quiet, found.cell);
      return;
    }
    if (a.die) {
      for (const p of [...a.way, -1, d]) {
        const steps = p < 0 ? a.wait : pace;
        if (next.lives === sim.lives) press(next, p, steps);
        way.push(p, steps);
        if (next.lives < sim.lives) break;
      }
      if (next.lives < sim.lives) this.look(node, next, way, a.cost, -1, -1);
      return;
    }
    if (d < 0) { // to a diamond, through whatever can be cleared out of the way
      let last = -1, lastWay = -1;
      for (const p of a.way) {
        if (!open(next, p)) break;
        const k = ahead(next, p), item = next.grid[k];
        if (item !== null) { last = item.pushable ? k + SIDES[p] : k; lastWay = p; }
        press(next, p, pace);
        way.push(p, pace);
        if (next.state !== 'playing') break;
      }
      if (last >= 0 || a.walk) this.look(node, next, way, a.cost, last < 0 ? node.last : last, last < 0 ? node.lastWay : lastWay);
      return;
    }
    // A sticker may come along on the way: then Kye really has to walk.
    let jump = quiet && !this.lively;
    if (quiet && next.near !== null) for (let n = 0, k = next.kye.px * HEIGHT + next.kye.py; n < a.way.length && jump; n++) { k += SIDES[a.way[n]]; if (next.near[k]) jump = false; }
    for (const p of a.way) {
      way.push(p, pace);
      if (jump) continue;
      press(next, p, pace);
      if (next.state !== 'playing') return;
    }
    if (jump) next.jump(c);
    else if (next.kye.px * HEIGHT + next.kye.py !== c || !open(next, d)) return;
    const { pushable } = next.grid[a.k] || {};
    let k = a.k;
    press(next, d, pace);
    k += pushable || a.drag ? SIDES[d] : 0;
    if (a.run) while (next.state === 'playing' && open(next, d) && (a.drag ? next.grid[ahead(next, d)] === null && next.grid[k] !== null : next.grid[ahead(next, d)] !== null)) {
      way.push(d, pace);
      press(next, d, pace);
      k += SIDES[d];
    }
    let n = pace;
    if (quiet) for (; n < SETTLE && next.state === 'playing' && !rests(next, n); n++) next.step(NOTHING);
    way.push(d, n);
    this.look(node, next, way, a.cost, k, d);
  }

  look(parent, sim, way, cost = 0, last = parent.last, lastWay = parent.lastWay) {
    this.tried++;
    if (sim.state !== 'playing' && sim.state !== 'complete') return;
    if (sim.near === null && last !== parent.last && sim.state === 'playing' && lost(sim)) return;
    const node = this.node(sim, parent, way);
    node.cost = parent.cost + cost;
    node.last = last;
    node.lastWay = lastWay;
    if (this.memory.guide) { node.done = this.memory.guide.look(sim, node.done); if (node.done > (this.memory.most || 0)) this.memory.most = node.done; }
    if (sim.state === 'complete') {
      if (this.check(node)) this.won = node;
      return;
    }
    let place = sim.kye.px * HEIGHT + sim.kye.py;
    if (this.far) { room.explore(sim, null); place = room.corner; }
    const key = sim.key(place), visits = this.visits.get(key) || 0;
    if (visits >= (this.lively ? 5 : 1)) return;
    this.visits.set(key, visits + 1);
    const before = this.memory.seen.get(key) || 0;
    this.memory.seen.set(key, before + 1);
    node.again = visits + before;
    // The board as it was not before with as many diamonds left.
    const board = sim.still ^ Math.imul(sim.diamonds, 0x9e3779b1), fresh = !this.seen.has(board);
    if (fresh) this.seen.add(board);
    this.rate(node);
    if (better(node, this.best) && lasts(sim)) this.best = node;
    this.add(node, fresh);
  }

  // A jump took no time, so that the game may go another way when Kye walks. If it is not won then, the search goes on from
  // where it does.
  check(node) {
    const way = [], sim = this.start.copy();
    let real = null;
    for (let n = node; n.parent; n = n.parent) way.unshift(n);
    for (const n of way) {
      play(sim, n.way);
      if (sim.state === 'complete') { node.parent = n.parent; node.way = n.way; return true; }
      if (sim.state !== 'playing') break;
      if (real === null && (sim.still !== n.still || sim.diamonds !== n.diamonds)) real = this.node(sim.copy(), n.parent, n.way);
    }
    if (real !== null) {
      this.visits.clear();
      this.rate(real);
      this.add(real, true);
    }
    return false;
  }

  // The steps from the start to a node, up to where the game goes as it was thought.
  plan(node) {
    const out = [], all = [], sim = this.start.copy();
    for (let n = node; n.parent; n = n.parent) all.unshift(n);
    for (const n of all) {
      const before = out.length;
      for (let i = 0; i < n.way.length; i += 2) { out.push(n.way[i]); for (let k = 1; k < n.way[i + 1]; k++) out.push(-1); }
      play(sim, n.way);
      if (sim.state === 'complete') { out.length = sim.elapsed - this.start.elapsed; break; }
      if (sim.state !== 'playing') { out.length = before; break; }
      if (node !== this.won && (sim.still !== n.still || sim.diamonds !== n.diamonds)) break;
    }
    return out;
  }
}

const ahead = (sim, d) => sim.kye.px * HEIGHT + sim.kye.py + SIDES[d];

// Whether Kye can go there, and lives.
const open = (sim, d) => sim.canOccupy(X[d], Y[d]) && !deadly(sim, sim.at(sim.kye.px + X[d], sim.kye.py + Y[d]));

const deadly = (sim, item) => item !== null && !sim.god && (item.kind.kills || item.kind.blackhole);

function press(sim, d, steps) {
  sim.step(d < 0 ? NOTHING : PRESS[d]);
  for (let n = 1; n < steps && sim.state === 'playing'; n++) sim.step(NOTHING);
}

function play(sim, way) { for (let i = 0; i < way.length && sim.state === 'playing'; i += 2) press(sim, way[i], way[i + 1]); }

// Bouncers may go on for ever: after a while nobody waits for them.
const rests = (sim, waited) => { for (const i of sim.thinkers) if (i.fuse > 0 || i.munches > 0 || (i.kind.forward && !i.stuck && (i.kind.bouncer ? waited < 60 && sim.now - i.moved <= 34 : sim.now - i.moved <= 8))) return false; return true; };

const better = (a, b) => a.gone < b.gone || (a.gone === b.gone && (a.worth < b.worth || (a.worth === b.worth && a.score < b.score)));

// Whether a diamond is out of reach for good, even if everything that may still move is out of the way. What this can't be
// sure of counts as within reach.
const reach = new Int32Array(CELLS), loose = new Int32Array(CELLS), cells = new Int16Array(CELLS);
let turn = 0;

export function lost(sim) {
  if (sim.survive) return false;
  const { grid } = sim, stamp = ++turn;
  let all = sim.near !== null, keys = sim.keys > 0; // a sticker may get hold of anything
  for (const i of grid) if (i !== null && i.kind.key) { keys = true; break; }
  for (const i of sim.thinkers) if (i.kind.bouncer || i.kind.sploder || i.kind.auto) { all = true; break; }
  let size = 1;
  cells[0] = sim.kye.px * HEIGHT + sim.kye.py;
  reach[cells[0]] = stamp;
  const free = c => {
    const item = grid[c];
    if (item === null || loose[c] === stamp) return true;
    const { kind } = item;
    if (kind.lock) return keys;
    if (kind.gate) return sim.plates.length > 0;
    return !kind.wall && !kind.blackhole && (!item.pushable || all || kind.forward > 0 || kind.timer);
  };
  for (let done = 0, again = true; again;) {
    again = false;
    for (; done < size; done++) for (const s of SIDES) {
      const c = cells[done] + s;
      if (c < 0 || c >= CELLS || reach[c] === stamp) continue;
      const item = grid[c];
      // Whoever loses a life may come back anywhere.
      if (item !== null && (item.kind.enemy || item.kind.blackhole)) return false;
      if (!free(c)) continue;
      reach[c] = stamp;
      cells[size++] = c;
    }
    // What can be pushed from there, into a cell that is free or may become so.
    for (let n = 0; n < size; n++) for (const s of SIDES) {
      const c = cells[n] + s, to = c + s;
      if (c < 0 || c >= CELLS || reach[c] === stamp || EDGE[c] || EDGE[to] || !grid[c] || !grid[c].pushable || !(free(to) || grid[to].kind.blackhole)) continue;
      loose[c] = reach[c] = stamp;
      cells[size++] = c;
      again = true;
    }
  }
  for (let c = 0; c < CELLS; c++) if (grid[c] !== null && grid[c].kind.diamond && !EDGE[c] && reach[c] !== stamp) return true;
  return false;
}

// Whether Kye can stay there for a while.
function lasts(sim) {
  if (sim.god) return true;
  const ahead = sim.copy();
  for (let n = 0; n < 60; n++) ahead.step(NOTHING);
  return ahead.state === 'playing' || ahead.state === 'complete';
}

// ---- Several searches side by side ---------------------------------------------------------------------------------------

export class Planner {
  // chase: half of the searches go move by move.
  constructor(sim, seed, memory, chase = false, gait = QUICK) {
    this.gait = gait;
    this.memory = memory;
    this.random = seeded(seed);
    this.most = this.since = 0;
    memory.most = 0;
    this.tried = 0;
    this.start = sim;
    this.searches = [true, !chase, true, !chase].map(far => new Search(sim.copy(), this.random.int(1, 2 ** 31), far, this.memory));
  }

  get won() { return this.searches.find(s => s.won) || null; }

  // enough: is asked now and then whether that will do.
  think(games, enough = () => false) {
    pace = this.gait;
    const part = 200;
    for (const end = this.tried + games; this.tried < end && !enough();) {
      let more = false;
      for (const s of this.searches) {
        const before = s.tried;
        more = s.think(part, enough) || more;
        this.tried += s.tried - before;
        if (s.won) return false;
      }
      if (this.memory.most > this.most) {
        this.most = this.memory.most;
        this.since = this.tried;
      }
      if (!more) return false;
    }
    return true;
  }

  // No further goal has been reached for so long that starting again helps more.
  get stale() { return this.most > 0 && this.tried - this.since > 8000 + this.since / 2; }

  // The search that has come furthest.
  best() { return this.searches.reduce((a, b) => (better(b.best, a.best) ? b : a)); }

  // The diamonds that were left where each search got stuck: the next time they are worth more, so that they come sooner.
  learn(more) {
    for (const s of this.searches) {
      const { grid, diamonds } = walk(this.start, s.plan(s.best));
      if (diamonds < 9) for (let c = 0; c < CELLS; c++) if (grid[c] !== null && grid[c].kind.diamond && !EDGE[c]) this.memory.hard[c] += more;
    }
  }

  plan() { return this.won.plan(this.won.won); }
}

// ---- A whole level ------------------------------------------------------------------------------------------------------

const ROUND = 40000;  // games looked at before it starts anew with other preferences
const MOST = 120000;  // ms to think
const SHORT = 800, LEAD = 4000; // ms: to look for how slow a plan can be, and before the steps that shall be others
const WALK = 14, PUSH = 14, TOUCH = 30; // steps before a move, so that one can follow it: the last before a thing is touched

function walk(from, steps) {
  const sim = from.copy();
  for (const d of steps) sim.step(d < 0 ? NOTHING : PRESS[d]);
  return sim;
}

// What is known of a level from one round to the next: how often each place was looked at, how much more each diamond is
// worth because it was left over, and the goals, if there are any.
export class Memory {
  constructor(goals) {
    this.seen = new Map();
    this.hard = new Float32Array(CELLS);
    this.guide = goals ? new Guide(goals) : null;
  }
}

// Plans a game from where it is to its end. Nothing is played before the whole way is known, so nothing can be spoiled.
export class Pilot {
  // goals: see Guide. clock: gives the time in ms. most: how long it may think.
  constructor(sim, seed, goals = null, clock = () => performance.now(), most = MOST) {
    this.sim = sim;
    this.random = seeded(seed);
    this.goals = goals;
    this.clock = clock;
    this.until = clock() + most;
    this.tried = this.round = 0;
  }

  // The steps to the end, or nothing.
  plan() {
    const { sim, clock } = this, late = () => clock() >= this.until;
    if (lost(sim)) return null;
    const guided = this.goals ? enter(this.goals, sim).map(goals => new Memory(goals)) : [], free = new Memory();
    for (let n = 0, ends = 0; !late(); n++) { // ends: rounds in which everything was tried
      // The goals may not suit where the game is, so every third round goes without. The later ones may give lives.
      const memory = guided.length && n % 3 < 2 ? guided[(n - (n / 3 | 0)) % guided.length] : free, start = sim.copy();
      if ((memory !== free && memory.guide.goals.some(g => g.kind === 'life') || (n > 1 && n % 2 === 1)) && sim.lives > 1 && sim.lives < 10) start.spare = sim.lives - 1;
      const planner = new Planner(start, this.random.int(1, 2 ** 31), memory, n % 3 === 2);
      let more = true;
      while (more && !late() && !planner.stale && planner.tried < (memory === free ? ROUND : ROUND / 2)) more = planner.think(1000, late);
      this.tried += planner.tried;
      if (planner.won) {
        const got = calm(start, planner.plan(), clock, SHORT);
        if (got) {
          this.found = { ...got, start, at: clock() };
          return got.steps;
        }
      }
      planner.learn(0.1);
      if (!more && !late() && ++ends > 9) return null;
    }
    return null;
  }

  // Where it is quick, another way may be easier to follow. This is looked for while the first part is being played: gives
  // from: from which step on others take the place of the rest.
  * better() {
    const { clock, found } = this;
    let { steps, quick } = found;
    for (let n = 0; n < 8 && quick > 0.1; n++) {
      const from = Math.ceil((clock() - found.at + LEAD) * 0.06), until = clock() + LEAD * 0.7;
      if (steps.length - from < 300) return;
      const start = walk(found.start, steps.slice(0, from)), rest = steps.slice(from);
      let got = null;
      if (n % 2) {
        const planner = new Planner(start, this.random.int(1, 2 ** 31), new Memory(this.goals && enter(this.goals, start)[0]), false, EASY);
        while (planner.think(1000, () => clock() >= until) && clock() < until);
        this.tried += planner.tried;
        got = planner.won && calm(start, planner.plan(), clock, SHORT);
      } else got = calm(start, rest, clock, LEAD * 0.7);
      const was = calm(start, rest, clock, 0).quick;
      quick = was;
      if (!got || got.quick >= was) continue;
      quick = got.quick;
      steps = [...steps.slice(0, from), ...got.steps];
      yield { from, steps: got.steps };
    }
  }
}

// The same plan at the pace of somebody who wants to be followed. Where the game doesn't allow it, it stays quick: that is
// the part of the moves given with it.
export function calm(start, steps, clock = () => 0, most = Infinity) {
  const sim = start.copy(), moves = []; // { d, gap: steps before it, slow: what it would like }
  let gap = 0, last = null;
  for (const d of steps) {
    if (d >= 0) {
      const item = sim.grid[ahead(sim, d)], thing = item && !item.kind.contact ? item.thinker ?? item : null;
      moves.push({ d, gap, slow: item === null ? WALK : thing !== null && thing === last ? PUSH : thing === null ? WALK : TOUCH });
      last = thing;
      gap = 0;
    }
    sim.step(d < 0 ? NOTHING : PRESS[d]);
    gap++;
  }
  const { lives } = sim, rest = gap + 1;
  if (sim.state !== 'complete') return null;
  const write = () => { const out = []; for (const { d, gap } of moves) { for (let n = out.length ? 1 : 0; n < gap; n++) out.push(-1); out.push(d); } for (let n = 1; n < rest + SETTLE; n++) out.push(-1); return out; };
  // Tries it for a part of the moves at a time, and then for those that are left also with other pauses.
  const until = clock() + most;
  const holds = () => { const now = walk(start, write()); return now.state === 'complete' && now.lives >= lives; };
  const slow = (from, to) => {
    const part = moves.slice(from, to), before = part.map(m => m.gap);
    if (clock() >= until || part.every(m => m.gap >= m.slow)) return;
    for (const m of part) m.gap = Math.max(m.gap, m.slow);
    if (holds()) return;
    part.forEach((m, n) => { m.gap = before[n]; });
    if (part.length === 1) return;
    const middle = from + to >> 1;
    slow(from, middle);
    slow(middle, to);
  };
  if (!start.limit) {
    slow(0, moves.length);
    for (const m of moves) for (const gap of [WALK - 3, WALK + 6, WALK - 7]) if (m.gap < WALK - 7 && clock() < until) {
      const before = m.gap;
      m.gap = gap;
      if (!holds()) m.gap = before;
    }
  }
  const out = write(), end = walk(start, out);
  if (end.state !== 'complete') return { steps, quick: 1 };
  out.length = end.elapsed - start.elapsed;
  return { steps: out, quick: moves.filter(m => m.gap < WALK - 4).length / moves.length };
}
