import { STEPS_PER_SECOND } from '../engine/world.js';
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
const WAITS = [[100, 2], [400, 3], [1500, 4.5]]; // steps, and how unlikely that is
const OPEN = 6000;           // games kept to go on from
const SETTLE = 240;          // steps
const FAR = 1e6;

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
          via[n] = k;
          rings[d + price & 127].push(n);
          left++;
        }
      }
    }
  }
}

// ---- What a player would do -------------------------------------------------------------------------------------------

// Everything that can be reached and taken, pushed or gone through, each with its likeliness. The likeliness comes from
// what is seen before trying: how far it is, whether it goes on with the same thing, whether it clears the way to a
// diamond.
const TRAITS = 24;
export const WEIGHTS = [-1.85, 2.04, 0.16, 0.59, -0.53, 1.36, 0.28, 1.18, 0.06, -0.18, 0.55, -0.94, -1, -0.84, -0.12, 0.18, -0.37, 0.36, 0.49, -0.11, -0.93, -1.81, 0.27, 0];
const onWay = new Uint8Array(CELLS);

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
export function actions(sim, room, last, lastWay) {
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
      const after = t + SIDES[d];
      out.push({ c, d, k, f, cost: 0, drag: false, more: kind.contact ? grid[t] !== null && grid[t].kind.contact && !EDGE[t] : kind.pushable && grid[t] === null && !EDGE[after] && (grid[after] === null || grid[after].kind.blackhole) });
    }
  }
  grid[start] = there;
  return out;
}

// Marks the cells on the way to the nearest diamonds. Returns the ways, as directions. Needs flood() before.
function routes(sim, hard, random, most) {
  const { grid } = sim, all = [], start = sim.kye.px * HEIGHT + sim.kye.py;
  onWay.fill(0);
  for (let c = HEIGHT; c < CELLS - HEIGHT; c++) if (grid[c] !== null && grid[c].kind.diamond && dist[c] < FAR) all.push([dist[c] / (1 + hard[c]) * (random ? random.float(0.7, 1.4) : 1), c]);
  all.sort((a, b) => a[0] - b[0]);
  return all.slice(0, most).map(([, c]) => { const out = []; for (let k = c; k !== start; k -= SIDES[via[k]]) { out.push(via[k]); onWay[k] = 1; } return out.reverse(); });
}
export const look = sim => { flood(sim, 8, 2); routes(sim, new Float32Array(CELLS), null, 3); };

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
    this.taste = { diamond: random.float(6, 30), far: random.float(0.05, 0.4), lost: random.float(40, 160), fear: random.int(3, 14), push: random.float(1, 3), noise: random.float(0.5, 8), again: random.float(2, 14), long: random.float(0, 0.12), like: 2 * 20 ** random.float(0, 1) };
    this.tried = 0;
    this.from(sim);
  }

  from(sim) {
    this.visits = new Map();
    this.seen = new Set();
    this.good = new Heap();
    this.fresh = new Heap();
    this.won = null;
    this.walked = false; // whether Kye has walked about since, see rebase()
    this.start = sim.copy();
    this.root = this.node(sim, null, []);
    this.rate(this.root);
    this.best = this.root;
    this.other = null; // the best that isn't where it began
    this.lively = sim.thinkers.some(i => i.kind.enemy || i.kind.forward || i.kind.auto || i.kind.timer) || sim.replaced.length > 0 || !!sim.limit;
    this.add(this.root, true);
  }

  // Kye has walked about and is back, and nothing else has changed: what was found still holds, if check() says so.
  rebase(sim) {
    this.start = sim.copy();
    this.walked = true;
  }

  // way: what is done from the parent on, as in a plan.
  node(sim, parent, way) {
    return { sim, parent, way, id: ++serial, depth: parent ? parent.depth + 1 : 0, diamonds: sim.diamonds, still: sim.still, worth: 0, cost: 0, last: -1, lastWay: -1, fresh: true, score: 0, again: 0, gone: 0, used: false };
  }

  // Lower is better.
  rate(node) {
    const { sim } = node, { diamond, far, lost, fear, push } = this.taste, { grid } = sim;
    flood(sim, fear, push);
    let near = FAR, all = 0, gone = 0, worth = 0;
    const { hard } = this.memory;
    for (let c = HEIGHT; c < CELLS - HEIGHT; c++) {
      if (grid[c] === null || !grid[c].kind.diamond) continue;
      const d = dist[c], weight = 1 + hard[c];
      worth += weight;
      if (d === FAR) { gone++; continue; }
      if (d / weight < near) near = d / weight;
      all += Math.min(d, 100) * weight;
    }
    node.gone = gone;
    node.worth = worth;
    node.score = (near === FAR ? 0 : near) + worth * diamond + all * far + gone * lost + (this.start.lives - sim.lives) * 30;
    if (sim.survive) node.score = -sim.elapsed / 10;
  }

  add(node, fresh) {
    node.fresh = fresh;
    const { taste, random } = this, score = node.score + node.depth * taste.long + node.cost * taste.like + random.float(0, taste.noise);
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
      press(next, d, PACE);
      this.look(node, next, [d, PACE]);
    }
    if (this.lively && !this.won) this.wait(node, sim);
  }

  wait(node, sim) {
    const before = sim.all, { lives } = sim;
    let n = 0;
    for (; n < LONGEST_WAIT && sim.state === 'playing' && sim.lives === lives && (n < PACE || sim.all === before); n++) sim.step(NOTHING);
    this.look(node, sim, [-1, n]);
  }

  // What can be done from there, the likeliest first. Each is only tried when its turn comes.
  leap(node, sim) {
    const { taste } = this;
    flood(sim, taste.fear, taste.push);
    const ways = routes(sim, this.memory.hard, this.random, 3), todo = actions(sim, room, node.last, node.lastWay), quiet = sim.quiet(room);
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
      const step = { way: room.path(a.c), d: a.d, c: a.c, k: a.k, drag: a.drag, run: false, cost: Math.min(all - a.cost, 7) };
      this.later(node, sim, quiet, step);
      if (a.more) this.later(node, sim, quiet, { ...step, run: true, cost: step.cost + 0.7 });
    }
    ways.forEach((way, n) => { if (way.length > 1) this.later(node, sim, false, { way, d: -1, cost: 1.5 + n }); });
    if (sim.spare > 0) this.deaths(node, sim, quiet);
    if (!quiet) {
      this.wait(node, sim.copy());
      for (const [wait, cost] of WAITS) this.later(node, sim, false, { d: -1, wait, cost });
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
    if (a.wait && !a.die) {
      for (let n = 0; n < a.wait && next.state === 'playing' && next.lives === sim.lives; n++) next.step(NOTHING);
      this.look(node, next, [-1, next.elapsed - sim.elapsed], a.cost);
      return;
    }
    if (a.die) {
      for (const p of [...a.way, -1, d]) {
        const steps = p < 0 ? a.wait : PACE;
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
        press(next, p, PACE);
        way.push(p, PACE);
        if (next.state !== 'playing') break;
      }
      if (last >= 0) this.look(node, next, way, a.cost, last, lastWay);
      return;
    }
    // A sticker may come along on the way: then Kye really has to walk.
    let jump = quiet;
    if (quiet && next.near !== null) for (let n = 0, k = next.kye.px * HEIGHT + next.kye.py; n < a.way.length && jump; n++) { k += SIDES[a.way[n]]; if (next.near[k]) jump = false; }
    for (const p of a.way) {
      way.push(p, PACE);
      if (jump) continue;
      press(next, p, PACE);
      if (next.state !== 'playing') return;
    }
    if (jump) next.jump(c);
    else if (next.kye.px * HEIGHT + next.kye.py !== c || !open(next, d)) return;
    const { pushable } = next.grid[a.k] || {};
    let k = a.k;
    press(next, d, PACE);
    k += pushable || a.drag ? SIDES[d] : 0;
    if (a.run) while (next.state === 'playing' && open(next, d) && (a.drag ? next.grid[ahead(next, d)] === null && next.grid[k] !== null : next.grid[ahead(next, d)] !== null)) {
      way.push(d, PACE);
      press(next, d, PACE);
      k += SIDES[d];
    }
    let n = PACE;
    if (quiet) for (; n < SETTLE && next.state === 'playing' && !rests(next); n++) next.step(NOTHING);
    way.push(d, n);
    this.look(node, next, way, a.cost, k, d);
  }

  look(parent, sim, way, cost = 0, last = parent.last, lastWay = parent.lastWay) {
    this.tried++;
    if (sim.state !== 'playing' && sim.state !== 'complete') return;
    const node = this.node(sim, parent, way);
    node.cost = parent.cost + cost;
    node.last = last;
    node.lastWay = lastWay;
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
    if (better(node, this.best) && lasts(sim)) this.best = this.other = node;
    else if ((this.other === null || better(node, this.other)) && lasts(sim)) this.other = node;
    this.add(node, fresh);
  }

  // A jump took no time, so that the game may go another way when Kye walks. Then the search goes on from where it does.
  check(node) {
    if (!this.far && !this.walked) return true;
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

const ahead = (sim, d) => sim.kye.px * HEIGHT + sim.kye.py + SIDES[d];

// Whether Kye can go there, and lives.
const open = (sim, d) => sim.canOccupy(X[d], Y[d]) && !deadly(sim, sim.at(sim.kye.px + X[d], sim.kye.py + Y[d]));

// Whether a sticker would come along with Kye in a cell.
const pulls = (sim, c) => sim.near !== null && sim.near[c] > 0 && SIDES.some((s, d) => follows(sim.grid[c + 2 * s] || null, d));

const deadly = (sim, item) => item !== null && !sim.god && (item.kind.kills || item.kind.blackhole);

function press(sim, d, steps) {
  sim.step(d < 0 ? NOTHING : PRESS[d]);
  for (let n = 1; n < steps && sim.state === 'playing'; n++) sim.step(NOTHING);
}

function play(sim, way) { for (let i = 0; i < way.length && sim.state === 'playing'; i += 2) press(sim, way[i], way[i + 1]); }

const rests = sim => { for (const i of sim.thinkers) if (i.fuse > 0 || i.munches > 0 || (i.kind.forward && !i.stuck && sim.now - i.moved <= (i.kind.bouncer ? 34 : 8))) return false; return true; };

const better = (a, b) => a.gone < b.gone || (a.gone === b.gone && (a.worth < b.worth || (a.worth === b.worth && a.score < b.score)));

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

  rebase(sim) {
    this.start = sim;
    for (const s of this.searches) s.rebase(sim);
  }

  get won() { return this.searches.find(s => s.won) || null; }

  // enough: is asked now and then whether that will do.
  think(games, enough = () => false) {
    const part = 200;
    for (const end = this.tried + games; this.tried < end && !enough();) {
      let more = false;
      for (const s of this.searches) {
        const before = s.tried;
        more = s.think(part, enough) || more;
        this.tried += s.tried - before;
        if (s.won) return false;
      }
      if (!more) return false;
    }
    return true;
  }

  // The search that has come furthest.
  best() { return this.searches.reduce((a, b) => (better(b.best, a.best) ? b : a)); }

  // One that has at least tried something.
  any() { return this.searches.reduce((a, b) => (b.other !== null && (a.other === null || better(b.other, a.other)) ? b : a)); }

  plan() { return this.won.plan(this.won.won); }
}

// ---- A whole level ------------------------------------------------------------------------------------------------------

const ROUND = 1000;   // games looked at before going on with what is best
const ROUNDS = 4;     // how often that without a diamond, before
const LONGEST = 3000; // ms for one round
const FIRST = 600;    // ms until Kye moves
const AHEAD = 150;    // ms before the steps run out: then more have to come
const STRIDE = 9;     // steps from one move to the next when he only walks about
const MOST = 90000;   // ms to think about a level, all games together
const STAND = 4;      // times FIRST that Kye stands at most
const WANDERS = 3;    // moving on without one, and how often that in a game

function walk(from, steps) {
  const sim = from.copy();
  for (const d of steps) sim.step(d < 0 ? NOTHING : PRESS[d]);
  return sim;
}

// What is known of a level from one game to the next: how often each place was looked at, and how much more each diamond
// is worth because it was left over.
export class Memory {
  constructor() {
    this.seen = new Map();
    this.hard = new Float32Array(CELLS);
    this.games = 0;
    this.spent = 0; // ms
    this.tired = false; // no more after that
  }
}

// Plans one game from where it is to its end. Each answer goes on from where the last one ended. Kye is not to stand about
// while it thinks, so it answers with a stroll when nothing better is found in time.
export class Pilot {
  // clock: gives the time in ms.
  constructor(sim, seed, memory = new Memory(), clock = () => performance.now()) {
    this.memory = memory;
    this.clock = clock;
    this.random = seeded(seed ^ 0x5bd1e995);
    this.planner = new Planner(sim, seed, memory);
    this.wanders = 0;
    this.sign = '';    // of the game after the last answer
    this.over = false; // solved, or there is nothing left to try
    this.won = false;
    this.until = clock() + FIRST; // when what it has answered is over, in the game
    this.strolls = this.stands = 0;
    this.fresh();
  }

  get tried() { return this.planner.tried; }

  // A new search, with all of its rounds before it.
  fresh() {
    this.first = this.mark = this.planner.tried;
    this.since = this.clock();
  }

  // The next steps, or nothing if it has given up.
  next() {
    const { planner, memory, clock } = this, begun = clock();
    for (;;) {
      const more = planner.think(this.mark + ROUND - planner.tried, () => { const now = clock(); return now >= this.until - AHEAD || now >= this.since + LONGEST; });
      const late = memory.spent + clock() - begun > MOST;
      if (planner.won) {
        this.over = this.won = true;
        return this.give(this.walks(planner.plan()), begun);
      }
      if (late) {
        memory.tired = true;
        break;
      }
      if (!more || planner.tried >= this.mark + ROUND || clock() >= this.since + LONGEST) {
        this.mark = planner.tried;
        this.since = clock();
        const last = !more || planner.tried >= this.first + ROUNDS * ROUND, steps = this.go(planner.best(), !last || planner.start.spare > 0);
        if (steps) {
          this.strolls = 0;
          this.fresh();
          return this.give(steps, begun);
        }
        if (last) {
          // Nothing left: then a life may be given.
          if (planner.start.spare || planner.start.lives < 2 || planner.start.lives > 9 || memory.games < 1) break;
          planner.start.spare = planner.start.lives - 1;
          planner.from(planner.start);
          this.first = planner.tried - ROUNDS * ROUND / 2;
          this.mark = planner.tried;
        }
      }
      if (clock() >= this.until - AHEAD) {
        const steps = this.stroll();
        if (steps) return this.give(steps, begun);
        // There is none: Kye stands for a while, and then does what looks best so far.
        if (this.stands++ > STAND) {
          const best = this.go(planner.any(), false, true);
          if (best) {
            this.fresh();
            return this.give(best, begun);
          }
        }
        this.until = clock() + FIRST;
      }
    }
    this.over = true;
    memory.games++;
    memory.spent += clock() - begun;
    // The diamonds it was left with are better taken first.
    const { grid, diamonds } = planner.start;
    if (diamonds < 9) for (let c = 0; c < CELLS; c++) if (grid[c] !== null && grid[c].kind.diamond && !EDGE[c]) memory.hard[c] += 0.5;
    return null;
  }

  give(steps, begun) {
    this.stands = 0;
    const now = this.clock();
    this.memory.spent += now - begun;
    this.until = Math.max(this.until, now) + steps.length * 1000 / STEPS_PER_SECOND;
    return steps;
  }

  // Goes to the best place that a search has found. further: only if it brings a diamond.
  go(search, further, anyhow) {
    const { planner } = this, { start } = planner, best = anyhow && search.best === search.root ? search.other : search.best;
    if (best === null || best === search.root || (!anyhow && best.diamonds >= start.diamonds && (further || this.wanders >= WANDERS))) return null;
    const steps = this.walks(search.plan(best)), sim = walk(start, steps);
    if (!steps.length || sim.state !== 'playing') return null;
    if (sim.diamonds >= start.diamonds && !anyhow) {
      if (further || this.wanders >= WANDERS) return null;
      this.wanders++;
    }
    this.sign = sign(sim);
    sim.spare = 0;
    planner.from(sim);
    return steps;
  }

  // Where a plan only waits for a while, Kye goes for a walk and is back in time, if the plan ends as well with it.
  walks(steps) {
    const { random } = this, { start } = this.planner, waits = [];
    if (start.maxMoves) return steps;
    for (let k = 0, from = 0; k <= steps.length; k++) if (k === steps.length || steps[k] >= 0) {
      if (k - from > 60) waits.push([from, k]);
      from = k + 1;
    }
    if (!waits.length) return steps;
    waits.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
    let end = walk(start, steps);
    for (const [from, to] of waits.slice(0, 8)) for (let n = 0; n < 2; n++) {
      const sim = walk(start, steps.slice(0, from)), tried = steps.slice();
      let at = from + STRIDE, fine = sim.state === 'playing';
      press(sim, -1, STRIDE);
      while (fine && to - at >= 3 * STRIDE) {
        mark(sim);
        room.explore(sim, danger);
        if (room.size < 2) break;
        const path = room.path(room.cells[random.int(1, room.size)]).slice(0, Math.min(random.int(3, 12), Math.floor((to - at) / STRIDE / 2)));
        if (!path.length) break;
        for (const d of [...path, ...path.map(opposite).reverse()]) {
          const c = ahead(sim, d);
          if (sim.state !== 'playing' || sim.grid[c] !== null || pulls(sim, c)) { fine = false; break; }
          press(sim, d, STRIDE);
          tried[at] = d;
          at += STRIDE;
        }
      }
      if (!fine || at === from + STRIDE) continue;
      const now = walk(start, tried);
      if (now.state !== end.state || now.diamonds > end.diamonds || now.lives < end.lives || (now.state === 'playing' && !lasts(now))) continue;
      steps = tried;
      end = now;
      break;
    }
    return steps;
  }

  // Walks about on free cells, which loses nothing: Kye lives, touches nothing, pulls nothing along and takes no diamond out
  // of reach. Where moves or time are short, he stands. If nothing else moves he comes back, and the search goes on as it was. Else it begins anew from there.
  stroll() {
    const { planner, random } = this, { start } = planner, s = planner.searches[0];
    if (start.maxMoves || start.limit) return null;
    room.explore(start, null);
    if (room.size < 2) return null;
    const quiet = start.quiet(room), { all } = start, kye = start.kye.px * HEIGHT + start.kye.py;
    const least = quiet ? 100 : Math.min(150 * ++this.strolls, 600), rating = { sim: start, score: 0, gone: 0 };
    s.rate(rating);
    let found = null;
    for (let n = 0; n < (quiet ? 8 : 10) && !(quiet && found); n++) {
      const sim = start.copy(), steps = [], spare = sim.spare;
      sim.spare = 0;
      let fine = true;
      while (fine && steps.length < least) {
        // Without a danger near, any cell; and back again.
        mark(sim);
        room.explore(sim, danger);
        if (room.size < 2) { fine = false; break; }
        const path = room.path(room.cells[random.int(1, room.size)]).slice(0, random.int(3, 12));
        for (const d of quiet ? [...path, ...path.map(opposite).reverse()] : path) {
          const c = ahead(sim, d);
          if (sim.grid[c] !== null || pulls(sim, c)) { fine = steps.length > least / 2 && !quiet; break; }
          press(sim, d, STRIDE);
          for (let k = 0; k < STRIDE; k++) steps.push(k ? -1 : d);
          if (sim.state !== 'playing') { fine = false; break; }
        }
        if (!path.length) fine = false;
      }
      if (!steps.length || !fine || sim.diamonds !== start.diamonds) continue;
      if (quiet && (sim.all !== all || sim.kye.px * HEIGHT + sim.kye.py !== kye)) continue;
      const node = { sim, score: 0, gone: 0 };
      if (!quiet) {
        s.rate(node);
        if (node.gone > rating.gone || (found && node.score >= found.node.score) || !lasts(sim)) continue;
      }
      sim.spare = spare;
      found = { sim, steps, node };
    }
    if (!found) return null;
    this.sign = sign(found.sim);
    if (quiet) planner.rebase(found.sim);
    else {
      planner.from(found.sim);
      this.since = this.clock();
    }
    return found.steps;
  }
}
