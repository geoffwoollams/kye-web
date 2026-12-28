import { WIDTH, HEIGHT } from '../engine/level.js';
import { EDGE, Room, SIDES, sign } from './sim.js';
import { KINDS } from '../engine/items.js';
import { seeded } from '../replay.js';

// Looks for a way to the diamonds by playing ahead on copies of the game. A plan is a list of steps of the game: a
// direction (see Keys) that is pressed in that step, or -1 for nothing.

const X = [0, 0, -1, 1], Y = [1, -1, 0, 0], CELLS = WIDTH * HEIGHT;
const PRESS = X.map((x, d) => ({ x, y: Y[d], down: true })), NOTHING = { x: 0, y: 0, down: false };
export const PACE = 4;       // steps from one move to the next
const LONGEST_WAIT = 160;    // steps; a timer needs 150 for a digit
const OPEN = 6000;           // games kept to go on from
const SETTLE = 240;          // steps
const FAR = 1e6;

// ---- How far it is ---------------------------------------------------------------------------------------------------

const cost = new Map(Object.values(KINDS).map(k => [k, k.wall ? 0 : k.contact || k.door || k.kye ? 1 : k.kills ? 14 : k.blackhole ? 45 : k.timer ? 5 : k.sploder ? 9 : k.stickerUD || k.stickerLR ? 5 : 3]));
const dist = new Int32Array(CELLS), done = new Uint8Array(CELLS), danger = new Uint8Array(CELLS), rings = Array.from({ length: 128 }, () => []);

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
          price = cost.get(kind);
          if (!price || (kind.door && (item.dx !== X[k] || item.dy !== Y[k]))) continue;
          if (item.pushable && !kind.blackhole) {
            const after = n + X[k] * HEIGHT + Y[k], next = grid[after];
            if (EDGE[after]) price = 40;
            else if (next === null || next.kind.blackhole || next.kind.kye) price = price * push | 0;
            else price = next.kind.wall || next.kind.door ? 40 : next.kind.contact ? 14 : 20;
          }
        }
        if (danger[n]) price += fear;
        if (d + price < dist[n]) {
          dist[n] = d + price;
          rings[d + price & 127].push(n);
          left++;
        }
      }
    }
  }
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
    this.taste = { diamond: random.float(6, 30), far: random.float(0.05, 0.4), lost: random.float(40, 160), fear: random.int(3, 14), push: random.float(1, 3), noise: random.float(0.5, 8), again: random.float(2, 14), long: random.float(0, 0.12) };
    this.tried = 0;
    this.from(sim);
  }

  from(sim) {
    this.visits = new Map();
    this.seen = new Set();
    this.good = new Heap();
    this.fresh = new Heap();
    this.won = null;
    this.start = sim.copy();
    this.root = this.node(sim, null, []);
    this.rate(this.root);
    this.best = this.root;
    this.lively = sim.thinkers.some(i => i.kind.enemy || i.kind.forward || i.kind.auto || i.kind.timer) || sim.replaced.length > 0 || !!sim.limit;
    this.add(this.root, true);
  }

  // way: what is done from the parent on, as in a plan.
  node(sim, parent, way) {
    return { sim, parent, way, id: ++serial, depth: parent ? parent.depth + 1 : 0, diamonds: sim.diamonds, still: sim.still, score: 0, again: 0, gone: 0, used: false };
  }

  // Lower is better.
  rate(node) {
    const { sim } = node, { diamond, far, lost, fear, push } = this.taste, { grid } = sim;
    flood(sim, fear, push);
    let near = FAR, all = 0, gone = 0;
    for (let c = HEIGHT; c < CELLS - HEIGHT; c++) {
      if (grid[c] === null || !grid[c].kind.diamond) continue;
      const d = dist[c];
      if (d === FAR) { gone++; continue; }
      if (d < near) near = d;
      all += Math.min(d, 100);
    }
    node.gone = gone;
    node.score = (near === FAR ? 0 : near) + sim.diamonds * diamond + all * far + gone * lost;
    if (sim.survive) node.score = -sim.elapsed / 10;
  }

  add(node, fresh) {
    const { taste, random } = this, score = node.score + node.depth * taste.long + random.float(0, taste.noise);
    this.good.push(node, score + node.again * taste.again);
    if (fresh) this.fresh.push(node, score + node.again * 40);
    for (const heap of [this.good, this.fresh]) if (heap.size > OPEN) heap.thin();
  }

  next() {
    const heap = this.fresh.size && (this.tried & 3) === 0 ? this.fresh : this.good;
    for (const h of [heap, this.good, this.fresh]) while (h.size) {
      const node = h.pop();
      if (!node.used) return node;
    }
    return null;
  }

  // Looks at about so many more games. Returns whether there is anything left to try.
  think(games) {
    for (const end = this.tried + games; this.tried < end;) {
      if (this.won) return false;
      const node = this.next();
      if (!node) return false;
      const { sim } = node;
      node.used = true;
      node.sim = null;
      if (this.far) this.leap(node, sim);
      else this.go(node, sim);
    }
    return !this.won;
  }

  // One move in each direction, or waiting until something happens.
  go(node, sim) {
    for (let d = 0; d < 4 && !this.won; d++) {
      if (!sim.canOccupy(X[d], Y[d]) || deadly(sim, sim.at(sim.kye.px + X[d], sim.kye.py + Y[d]))) continue;
      const next = sim.copy();
      press(next, d, PACE);
      this.look(node, next, [d, PACE]);
    }
    if (this.lively && !this.won) this.wait(node, sim);
  }

  wait(node, sim) {
    const before = sim.all;
    let n = 0;
    for (; n < LONGEST_WAIT && sim.state === 'playing' && (n < PACE || sim.all === before); n++) sim.step(NOTHING);
    this.look(node, sim, [-1, n]);
  }

  // Everything that can be reached and taken, pushed or gone through.
  leap(node, sim) {
    room.explore(sim, null);
    const quiet = sim.quiet(room), todo = [], { grid } = sim;
    if (!quiet) {
      mark(sim);
      room.explore(sim, danger);
    }
    for (let n = 0; n < room.size; n++) {
      const c = room.cells[n];
      for (let d = 0; d < 4; d++) {
        const item = grid[c + SIDES[d]];
        if (item === null || EDGE[c + SIDES[d]] || item.kind.wall || item.kind.kye || deadly(sim, item)) continue;
        const { kind } = item;
        if (kind.contact || (kind.door ? item.dx === X[d] && item.dy === Y[d] : sim.canBePushed(item, X[d], Y[d]))) todo.push([c, d, room.path(c)]);
      }
    }
    for (const [c, d, path] of todo) {
      if (this.won) return;
      const next = sim.copy(), way = [];
      for (const p of path) {
        way.push(p, PACE);
        if (quiet) continue;
        press(next, p, PACE);
        if (next.state !== 'playing') break;
      }
      if (quiet) next.jump(c);
      else if (next.state === 'playing' && next.kye.px * HEIGHT + next.kye.py !== c) { this.look(node, next, way); continue; }
      if (next.state === 'playing') {
        press(next, d, PACE);
        let n = PACE;
        if (quiet) for (; n < SETTLE && next.state === 'playing' && !rests(next); n++) next.step(NOTHING);
        way.push(d, n);
      }
      this.look(node, next, way);
    }
    if (!quiet && !this.won) this.wait(node, sim);
  }

  look(parent, sim, way) {
    this.tried++;
    if (sim.state !== 'playing' && sim.state !== 'complete') return;
    const node = this.node(sim, parent, way);
    if (sim.state === 'complete') {
      if (this.check(node)) this.won = node;
      return;
    }
    let place = sim.kye.px * HEIGHT + sim.kye.py;
    if (this.far) { room.explore(sim, null); place = room.corner; }
    const key = sim.key(place), visits = this.visits.get(key) || 0;
    if (visits >= (this.lively ? 5 : 1)) return;
    this.visits.set(key, visits + 1);
    const before = this.memory.get(key) || 0;
    this.memory.set(key, before + 1);
    node.again = visits + before;
    // The board as it was not before with as many diamonds left.
    const board = sim.still ^ Math.imul(sim.diamonds, 0x9e3779b1), fresh = !this.seen.has(board);
    if (fresh) this.seen.add(board);
    this.rate(node);
    if (better(node, this.best) && lasts(sim)) this.best = node;
    this.add(node, fresh);
  }

  // A jump took no time, so that the game may go another way when Kye walks. Then the search goes on from where it does.
  check(node) {
    if (!this.far) return true;
    const way = [], sim = this.start.copy();
    for (let n = node; n.parent; n = n.parent) way.unshift(n);
    for (const n of way) {
      play(sim, n.way);
      if (sim.state === 'complete') { node.parent = n.parent; node.way = n.way; return true; }
      if (sim.state !== 'playing') return false;
      if (sim.still !== n.still || sim.diamonds !== n.diamonds) {
        const real = this.node(sim, n.parent, n.way);
        this.visits.clear();
        this.rate(real);
        this.add(real, true);
        return false;
      }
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
      if (sim.still !== n.still || sim.diamonds !== n.diamonds) break;
    }
    return out;
  }
}

const deadly = (sim, item) => item !== null && !sim.god && (item.kind.kills || item.kind.blackhole);

function press(sim, d, steps) {
  sim.step(d < 0 ? NOTHING : PRESS[d]);
  for (let n = 1; n < steps && sim.state === 'playing'; n++) sim.step(NOTHING);
}

function play(sim, way) { for (let i = 0; i < way.length && sim.state === 'playing'; i += 2) press(sim, way[i], way[i + 1]); }

const rests = sim => { for (const i of sim.thinkers) if (i.fuse > 0 || i.munches > 0 || (i.kind.forward && !i.stuck && sim.now - i.moved <= (i.kind.bouncer ? 34 : 8))) return false; return true; };

const better = (a, b) => a.gone < b.gone || (a.gone === b.gone && (a.diamonds < b.diamonds || (a.diamonds === b.diamonds && a.score < b.score)));

// Whether Kye can stay there for a while.
function lasts(sim) {
  if (sim.god) return true;
  const ahead = sim.copy();
  for (let n = 0; n < 60; n++) ahead.step(NOTHING);
  return ahead.state === 'playing' || ahead.state === 'complete';
}

// ---- Several searches side by side ---------------------------------------------------------------------------------------

export class Planner {
  constructor(sim, seed, memory) {
    this.memory = memory;
    this.random = seeded(seed);
    this.tried = 0;
    this.from(sim);
  }

  from(sim) {
    this.start = sim;
    this.searches = [true, false, true, false].map(far => new Search(sim.copy(), this.random.int(1, 2 ** 31), far, this.memory));
  }

  get won() { return this.searches.find(s => s.won) || null; }

  // enough: is asked now and then whether that will do.
  think(games, enough = () => false) {
    const part = 200;
    for (const end = this.tried + games; this.tried < end && !enough();) {
      let more = false;
      for (const s of this.searches) {
        const before = s.tried;
        more = s.think(part) || more;
        this.tried += s.tried - before;
        if (s.won) return false;
      }
      if (!more) return false;
    }
    return true;
  }

  // The search that has come furthest.
  best() { return this.searches.reduce((a, b) => (better(b.best, a.best) ? b : a)); }

  plan() { return this.won.plan(this.won.won); }
}

// ---- A whole level ------------------------------------------------------------------------------------------------------

const ROUND = 1000;  // games looked at before going on with what is best
const ROUNDS = 4;    // how often that without a diamond, before
const WANDERS = 3;   // moving on without one, and how often that in a game

function walk(from, steps) {
  const sim = from.copy();
  for (const d of steps) sim.step(d < 0 ? NOTHING : PRESS[d]);
  return sim;
}

// Plans one game from where it is to its end. Each answer goes on from where the last one ended.
export class Pilot {
  // memory: how often each place was looked at, also in earlier games of the level. It rather goes where it was less.
  constructor(sim, seed, memory = new Map()) {
    this.planner = new Planner(sim, seed, memory);
    this.wanders = 0;
    this.sign = '';    // of the game after the last answer
    this.over = false; // solved, or there is nothing left to try
    this.won = false;
  }

  get tried() { return this.planner.tried; }

  // The next steps, or nothing if it has given up. enough: gives what ends a round early.
  next(enough) {
    const { planner } = this;
    for (let n = 1, more = true; more && n <= ROUNDS; n++) {
      more = planner.think(ROUND, enough && enough());
      if (planner.won) {
        this.over = this.won = true;
        return planner.plan();
      }
      const steps = this.go(planner.best(), more && n < ROUNDS);
      if (steps) return steps;
    }
    this.over = true;
    return null;
  }

  // Goes to the best place that a search has found. further: only if it brings a diamond.
  go(search, further) {
    const { planner } = this, { start } = planner, { best } = search;
    if (best === search.root || (best.diamonds >= start.diamonds && (further || this.wanders >= WANDERS))) return null;
    const steps = search.plan(best), sim = walk(start, steps);
    if (!steps.length || sim.state !== 'playing') return null;
    if (sim.diamonds >= start.diamonds) {
      if (further || this.wanders >= WANDERS) return null;
      this.wanders++;
    }
    this.sign = sign(sim);
    planner.from(sim);
    return steps;
  }
}
