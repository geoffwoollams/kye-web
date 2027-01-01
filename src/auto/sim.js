import { World } from '../engine/world.js';
import { KINDS } from '../engine/items.js';
import { WIDTH, HEIGHT } from '../engine/level.js';
import { seeded } from '../replay.js';

// A copy of a game that can be played ahead: the same rules, the same random numbers, and cheap to copy again.
// Death ends it.

const CELLS = WIDTH * HEIGHT, KIND_LIST = Object.values(KINDS), NUMBER = new Map(KIND_LIST.map((k, n) => [k, n]));
const AROUND = [-HEIGHT - 1, -HEIGHT, -HEIGHT + 1, -1, 0, 1, HEIGHT - 1, HEIGHT, HEIGHT + 1];
// Nothing gets into the cells at the edge of the board, whatever is or isn't in them.
export const EDGE = Uint8Array.from({ length: CELLS }, (_, c) => (c < HEIGHT || c >= CELLS - HEIGHT || c % HEIGHT === 0 || c % HEIGHT === HEIGHT - 1 ? 1 : 0));
const REST = 36; // steps after which a slider, rocky or bouncer that has not moved counts as lying still

const marks = new Int32Array(CELLS * KIND_LIST.length), mix = seeded(20261228);
for (let n = 0; n < marks.length; n++) marks[n] = mix.int(0, 2 ** 32);
const mark = (cell, kind) => marks[cell * KIND_LIST.length + NUMBER.get(kind)];

const moves = kind => !!(kind.forward || kind.enemy || kind.timer);
const PLAIN = ['level', 'clock', 'times', 'kinds', 'now', 'nextMove', 'firstDelay', 'rawX', 'rawY', 'follow', 'lastAuto', 'god', 'endless', 'cheated', 'count', 'dead', 'lives', 'allLives', 'limit',
  'survive', 'maxMoves', 'moves', 'sight', 'elapsed', 'state', 'reason', 'running', 'startX', 'startY', 'hasDiamonds', 'diamonds', 'spare', 'keys', 'locked', 'plates', 'gates'];

// Without a sticker on the board nothing that only lies there does anything in its turn, and it needs no copy until it moves.
const nothing = new Set(KIND_LIST.filter(kind => kind.stickable && !(kind.forward || kind.enemy || kind.auto || kind.blackhole || kind.timer || kind.sploder || kind.stickerUD || kind.stickerLR)));
for (const kind of KIND_LIST) kind.idle = nothing.has(kind);
const idle = kind => kind.idle;

// The cells that can be walked to from one, over free cells only. Returns how many; room.cells lists them, room.from says
// from where each was reached, and room.at[cell] is room.stamp for each.
export const SIDES = [1, -1, -HEIGHT, HEIGHT]; // in the order of the directions in Keys
export class Room {
  constructor() {
    this.cells = new Int16Array(CELLS);
    this.from = new Int8Array(CELLS);
    this.at = new Int32Array(CELLS);
    this.steps = new Int16Array(CELLS);
    this.stamp = this.size = 0;
  }

  explore(sim, avoid) {
    const { cells, from, at, stamp = 0 } = this, { grid } = sim, mine = this.stamp = stamp + 1, start = sim.kye.px * HEIGHT + sim.kye.py;
    let head = 0, tail = 1;
    cells[0] = start;
    at[start] = mine;
    from[start] = -1;
    while (head < tail) {
      const c = cells[head++];
      for (let d = 0; d < 4; d++) {
        const n = c + SIDES[d];
        if (at[n] === mine || EDGE[n] || grid[n] !== null || (avoid && avoid[n])) continue;
        at[n] = mine;
        from[n] = d;
        cells[tail++] = n;
      }
    }
    return this.size = tail;
  }

  // steps[n]: how far cells[n] is.
  count() {
    const { cells, from, steps } = this, far = Room.far;
    for (let n = 0; n < this.size; n++) { const c = cells[n]; steps[n] = far[c] = n === 0 ? 0 : far[c - SIDES[from[c]]] + 1; }
  }

  // The directions from Kye to a cell.
  path(cell) {
    const out = [];
    for (let d = this.from[cell]; d >= 0; d = this.from[cell]) { out.push(d); cell -= SIDES[d]; }
    return out.reverse();
  }

  // The same number for every place in the same room.
  get corner() { let least = CELLS; for (let n = 0; n < this.size; n++) if (this.cells[n] < least) least = this.cells[n]; return least; }
}

Room.far = new Int16Array(CELLS);

// Whether a monster in a cell can get to where Kye can.
const den = new Int32Array(CELLS), dens = new Int16Array(CELLS);
let denStamp = 0;
function meets(grid, start, room) {
  const mine = ++denStamp;
  let head = 0, tail = 1;
  dens[0] = start;
  den[start] = mine;
  while (head < tail) {
    const c = dens[head++];
    for (const s of SIDES) {
      const n = c + s;
      if (room.at[n] === room.stamp) return true;
      if (den[n] === mine || EDGE[n] !== 0 || grid[n] !== null) continue;
      den[n] = mine;
      dens[tail++] = n;
    }
  }
  return false;
}

export class Sim extends World {
  // The grid is changed here only. `still` stands for everything that doesn't move by itself.
  put(x, y, item) {
    const cell = x * HEIGHT + y, old = this.grid[cell];
    if (old !== null && !old.kind.kye && !moves(old.kind)) this.still ^= mark(cell, old.kind);
    if (item !== null && !item.kind.kye && !moves(item.kind)) this.still ^= mark(cell, item.kind);
    this.grid[cell] = item;
    if (old && old.asleep) this.wake(old);
    this.wakeAround(cell);
    if (this.near === null) return;
    if (old !== null && (old.kind.stickerUD || old.kind.stickerLR)) this.reach(cell, old.kind, -1);
    if (item !== null && (item.kind.stickerUD || item.kind.stickerLR)) this.reach(cell, item.kind, 1);
  }

  // near: how many stickers could hold or pull something in a cell. Null if there are none.
  reach(cell, kind, n) {
    const way = kind.stickerUD ? 1 : HEIGHT;
    for (const far of [-2, -1, 1, 2]) {
      const c = cell + far * way;
      if (c < 0 || c >= CELLS) continue;
      this.near[c] += n;
      if (this.grid[c] !== null && this.grid[c].asleep) this.wake(this.grid[c]);
    }
  }

  // ---- What saves time: an item sleeps while its turns would change nothing, until something happens beside it ----------

  step(input) {
    this.turn = -1;
    super.step(input);
    this.turn = Infinity;
  }

  tickAll(items, count) {
    for (let i = 0; i < count; i++) {
      const item = items[i];
      if (item.asleep) continue;
      this.turn = item.thinker;
      this.tickItem(item);
    }
    this.turn = -1;
  }

  // Everything has had its turn by then.
  tickGates() {
    this.turn = Infinity;
    super.tickGates();
  }

  far(item) { return !item.stuck && (this.near === null || !this.near[item.px * HEIGHT + item.py]); }

  tickItem(item) {
    if (idle(item.kind) && this.far(item)) item.asleep = true;
    else super.tickItem(item);
  }

  pull(item) { if (this.near !== null && this.near[item.x * HEIGHT + item.y]) super.pull(item); }

  // A slider or rocky that runs against something lies still, and only goes on counting.
  tickForward(item) {
    const { dx } = item;
    super.tickForward(item);
    if (item.dx !== dx || item.last !== this.now || item.moved === this.now || item.kind.reverse || !item.alive || !this.far(item)) return;
    const ahead = this.grid[(item.px + item.dx) * HEIGHT + item.py + item.dy];
    if (ahead !== null && !ahead.kind.clocker && !ahead.kind.anticlocker && !ahead.kind.blackhole) item.asleep = true;
  }

  wake(item) {
    item.asleep = false;
    if (!item.kind.forward) return;
    const beat = Math.floor(this.kinds[item.kind.name]) + 1, past = this.now - (item.thinker <= this.turn ? 0 : 1) - item.last;
    if (past >= beat) item.last += past - past % beat;
  }

  wakeAround(cell) {
    for (const s of AROUND) {
      const item = this.grid[cell + s];
      if (item && item.asleep) this.wake(item);
    }
  }

  make(kind, x, y) {
    const item = super.make(kind, x, y);
    item.moved = this.now;
    item.asleep = false;
    return item;
  }

  move(x, y, item) {
    if (this.lazy && idle(item.kind)) {
      const own = { ...item };
      this.grid[item.px * HEIGHT + item.py] = own;
      super.move(x, y, own);
      return;
    }
    item.moved = this.now;
    super.move(x, y, item);
  }

  destroy(item, effect) {
    super.destroy(item, effect);
    if (this.lazy && idle(item.kind)) item.alive = true; // other copies still have it
    if (item.kind.contact || item.kind.lock) item.alive = true;
  }

  // spare: how many lives may be given for coming back somewhere else. The next death after that ends it. A life for the
  // last diamond is always well spent: the level is won.
  kill() {
    const last = this.hasDiamonds && this.diamonds === 0;
    if ((this.spare > 0 || last) && this.lives > 1) {
      if (!last) this.spare--;
      this.lives--;
      this.resetKye();
    } else this.end();
  }

  end() {
    this.lives = 0;
    this.running = false;
    this.state = 'dead';
  }

  resetKye() {
    const spot = this.freeSpot(this.startX, this.startY);
    if (spot === null) { this.end(); return; } // the level would start again
    this.countDiamonds();
    this.move(spot[0], spot[1], this.kye);
    this.running = true;
  }

  copy() {
    const c = new Copy();
    for (let n = 0; n < PLAIN.length; n++) c[PLAIN[n]] = this[PLAIN[n]];
    c.random = seeded(this.random.state);
    c.lazy = this.lazy;
    c.still = this.still;
    c.near = this.near && this.near.slice();
    const grid = c.grid = this.grid.slice(), kye = this.kye, items = c.items = [];
    const again = item => {
      const own = { ...item }, cell = item.px * HEIGHT + item.py;
      if (grid[cell] === item) grid[cell] = own;
      items.push(own);
      return own;
    };
    c.kye = again(kye);
    c.replaced = this.replaced.map(again);
    c.thinkers = this.thinkers.map(again);
    return c;
  }

  // Whether everything lies still, or moves only where it doesn't matter: then it makes no difference how long Kye walks.
  // room: the cells that Kye can walk to (see explore).
  quiet(room) {
    if (this.replaced.length || this.limit || this.plates.length) return false;
    for (const i of this.thinkers) {
      const { kind } = i;
      if (kind.forward) { if (!i.stuck && this.now - i.moved <= (kind.bouncer ? 34 : 8)) return false; }
      else if (kind.kills) { if (!i.stuck && meets(this.grid, i.px * HEIGHT + i.py, room)) return false; }
      else if (kind.auto) { const c = i.px * HEIGHT + i.py; for (const s of SIDES) if (this.grid[c + s] === null) return false; }
      else if (kind.timer || i.fuse > 0 || i.munches > 0) return false;
    }
    return true;
  }

  // Two games with the same number are the same for the player, except for where things are that move by themselves.
  key(place) {
    let key = this.still ^ Math.imul(place + 1, 0x9e3779b1);
    let enemies = 0;
    for (const i of this.thinkers) {
      if (i.kind.timer || (i.kind.forward && this.now - i.moved > REST)) key ^= mark(i.px * HEIGHT + i.py, i.kind);
      else if (i.kind.enemy) enemies++;
    }
    return key ^ Math.imul(enemies, 0x5bd1e995);
  }

  // Kye is somewhere else at once.
  jump(cell) {
    const { kye } = this, old = kye.px * HEIGHT + kye.py;
    if (this.grid[old] === kye) this.grid[old] = null;
    this.wakeAround(old);
    kye.px = kye.x = cell / HEIGHT | 0;
    kye.py = kye.y = cell % HEIGHT;
    this.grid[cell] = kye;
  }

  // Changes with everything that moves.
  get all() {
    let key = this.still;
    for (const i of this.thinkers) if (moves(i.kind)) key ^= mark(i.px * HEIGHT + i.py, i.kind);
    return key ^ this.replaced.length;
  }
}

function Copy() {
  this.follow = false;
  this.ghost = null;
  this.events = [];
  this.turn = Infinity;
}
Copy.prototype = Sim.prototype;


// ---- From one thread to another --------------------------------------------------------------------------------------

// off: another thing has its cell.
const itemData = (i, world) => ({ ...i, kind: i.kind.name, motion: null, off: world.grid[i.px * HEIGHT + i.py] !== i });

// Everything that the rest of the game depends on, as plain data.
export function pack(world) {
  const data = { level: world.level, random: world.random.state, plain: {}, kye: null, thinkers: [], replaced: [], others: [] }, seen = new Set([world.kye]);
  for (const name of PLAIN) if (!['level', 'clock', 'times', 'kinds', 'plates', 'gates'].includes(name)) data.plain[name] = world[name];
  data.kye = itemData(world.kye, world);
  for (const list of ['thinkers', 'replaced']) for (const i of world[list]) { seen.add(i); data[list].push(itemData(i, world)); }
  for (const i of world.grid) if (i !== null && !seen.has(i)) data.others.push(itemData(i, world));
  return data;
}

export function unpack(data) {
  const base = new World(data.level, seeded(1)), w = new Copy();
  for (const name of PLAIN) w[name] = name in data.plain ? data.plain[name] : base[name];
  w.random = seeded(data.random);
  w.spare = 0;
  w.grid = new Array(CELLS).fill(null);
  w.still = 0;
  w.lazy = false;
  w.near = new Uint8Array(CELLS);
  w.items = [];
  const back = (i, own) => {
    if (i.kind === 'gate') { // the one that the list has
      const gate = w.gates.find(g => g.px === i.px && g.py === i.py);
      w.put(gate.px, gate.py, gate);
      return gate;
    }
    const item = { ...i, kind: KINDS[i.kind], moved: w.now, asleep: false };
    if (!i.off) w.put(item.px, item.py, item);
    if (own) w.items.push(item);
    return item;
  };
  for (const i of data.others) back(i, false);
  w.thinkers = data.thinkers.map(i => back(i, true));
  w.replaced = data.replaced.map(i => back(i, true));
  w.kye = back(data.kye, true);
  if (!w.thinkers.some(i => i.kind.stickerUD || i.kind.stickerLR)) {
    w.lazy = true;
    w.near = null;
    w.thinkers = w.thinkers.filter(i => !idle(i.kind));
    w.items = [w.kye, ...w.replaced, ...w.thinkers];
  }
  return w;
}
