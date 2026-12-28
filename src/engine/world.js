import { KINDS, BY_CODE, isWallCode } from './items.js';
import { WIDTH, HEIGHT } from './level.js';

// The rules. The world advances in steps of 1/60 second; nothing here reads a clock, draws or makes a sound.
// `events` holds what happened in the last step: ['diamond'], ['effect', x, y], ['ghost', x, y], ...

export const STEPS_PER_SECOND = 60;

const steps = s => Math.round(s * STEPS_PER_SECOND * 1e6) / 1e6;
const exact = v => v;

// Time is counted in steps. Another clock can be given to compare with a program that counts in seconds.
const STEP_CLOCK = { delay: steps, round: exact, tick: 1 };

export const mathRandom = {
  int: (min, max) => min + Math.floor(Math.random() * (max - min)),
  float: (min, max) => min + Math.random() * (max - min),
};

const inside = (x, y) => x >= 1 && x <= 28 && y >= 1 && y <= 18;

const GUARD_STARTS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const PATH_X = [0, 0, -1, 1], PATH_Y = [1, -1, 0, 0];

// Shared by every path search, so that searching allocates nothing.
const visited = new Int32Array(WIDTH * HEIGHT), previous = new Int16Array(WIDTH * HEIGHT), queue = new Int16Array(WIDTH * HEIGHT);
let searchStamp = 0;

let serial = 0;

class Item {
  constructor(kind, x, y, now) {
    this.kind = kind;
    this.id = ++serial;
    // Where it stands, and the position it remembers. A timer that has just counted down remembers 0, 0 until it moves.
    this.px = x;
    this.py = y;
    this.x = this.y = 0;
    this.dx = kind.dir[0];
    this.dy = kind.dir[1];
    this.rot = kind.rot;
    this.thinker = 0;
    this.alive = true;
    this.stuck = false;
    this.pushable = kind.pushable;
    this.last = now; // sliders, rockies and bouncers: the last move. Others: the time of the next change
    this.wandering = this.touching = false;
    this.spawnDelay = this.spawnTries = 0;
    this.munches = -1;
    this.sprite = 0;
    this.moves = 5;
    this.fuse = 0;
    this.sploded = false;
  }
}

export class World {
  constructor(level, random = mathRandom, clock = STEP_CLOCK, now = 600) {
    const d = clock.delay;
    this.random = random;
    this.clock = clock;
    this.now = now;
    this.times = {
      first: d(0.4), repeat: d(0.05), follow: clock.round(d(0.05) * 3), hole: d(0.5), timer: d(2.5), fuse: d(0.1),
    };
    this.kinds = {}; // the delays of each kind, in this clock's units
    for (const n in KINDS) this.kinds[n] = d(KINDS[n].forward || KINDS[n].enemy || KINDS[n].auto);
    this.events = [];
    this.nextMove = 0;
    this.firstDelay = false;
    this.rawX = this.rawY = 0;
    this.follow = false;
    this.lastAuto = 0;
    this.god = this.endless = false; // cheats: nothing kills Kye, lives are not counted
    this.cheated = false;
    this.load(level);
  }

  after(delay) { return this.clock.round(this.now + delay); }

  // ---- The grid -------------------------------------------------------------------------------------------------

  at(x, y) { return inside(x, y) ? this.grid[x * HEIGHT + y] : null; }
  empty(x, y) { return inside(x, y) && this.grid[x * HEIGHT + y] === null; }
  put(x, y, item) { this.grid[x * HEIGHT + y] = item; }

  move(x, y, item) {
    if (!inside(x, y)) return;
    const old = this.at(item.px, item.py), next = this.at(x, y);
    // Kye can stand on a door, which keeps its cell.
    const leaving = item.kind.kye && old !== null && old.kind.door;
    const entering = item.kind.kye && next !== null && next.kind.door;
    if (!leaving && old === item) this.put(item.px, item.py, null);
    if (!entering) this.put(x, y, item);
    item.stuck = false;
    item.px = item.x = x;
    item.py = item.y = y;
  }

  canMoveTo(x, y, item) {
    const spot = this.at(x, y);
    if (spot !== null) {
      if (spot.kind.door && (item.kind.kye || item.kind.smart)) return x - item.x === spot.dx && y - item.y === spot.dy;
      return false;
    }
    return inside(x, y);
  }

  // Whether Kye can clear it out of the way by walking into it.
  clears(item) { return item.kind.contact || (item.kind.lock && this.keys > 0); }

  canBePushed(item, dx, dy) {
    if (!item.pushable) return false;
    const x = item.px + dx, y = item.py + dy;
    if (!inside(x, y)) return false;
    const spot = this.at(x, y);
    return spot === null || spot.kind.blackhole;
  }

  canOccupy(dx, dy) {
    const x = this.kye.px + dx, y = this.kye.py + dy;
    if (!inside(x, y)) return false;
    const spot = this.at(x, y);
    if (spot === null || spot.kind.blackhole) return true;
    if (spot.kind.door) return spot.dx === dx && spot.dy === dy;
    return this.clears(spot) || this.canBePushed(spot, dx, dy);
  }

  shove(item, dx, dy, shoved, pulled) {
    if (!item.alive) return;
    if (pulled) shoved = true;
    if (item.stuck && !shoved) return;
    let held = null;
    if (pulled && (item.kind.stickerUD || item.kind.stickerLR)) held = this.at(item.px - dx, item.py - dy);
    const x = item.px + dx, y = item.py + dy;
    if (!this.canMoveTo(x, y, item)) return;
    this.move(x, y, item);
    if (held !== null && held.kind.stickable) this.shove(held, dx, dy, false, true);
    if (item.kind.sploder && !pulled) this.tock(item);
  }

  // A destroyed item that still has its cell (see px and x above) fills it until the end of the step.
  destroy(item, effect) {
    if (this.at(item.x, item.y) === item) this.put(item.x, item.y, null);
    if (effect) this.events.push(['effect', item.x, item.y]);
    item.alive = false;
    this.dead = true;
  }

  // ---- Loading -------------------------------------------------------------------------------------------------

  load(level) {
    if (this.items) for (const i of this.items) i.alive = false;
    this.level = level;
    this.grid = new Array(WIDTH * HEIGHT).fill(null);
    this.items = [];     // everything, in the order it was made
    this.replaced = [];  // timers that replaced another one: they think first
    this.thinkers = [];  // the rest of the items that do something, in the order they think
    this.plates = [];
    this.gates = [];
    this.keys = 0;       // that Kye carries
    this.locked = false; // whether the level has keys or locks
    this.count = 0;
    this.dead = false;
    const { time = 0, survive = false, lives = 3, moves = 0, sight = 0 } = level.options || {};
    this.lives = this.allLives = lives || Infinity;
    this.limit = time * STEPS_PER_SECOND; // 0: none
    this.survive = survive;
    this.maxMoves = moves; // 0: any number
    this.moves = 0;
    this.sight = sight; // how far Kye sees in the dark; 0: it is light
    this.elapsed = 0;
    this.follow = false;
    this.ghost = null;
    this.state = 'playing'; // or 'complete', 'failed'
    this.reason = '';
    this.running = true;
    this.kye = null;

    for (let y = 0; y < HEIGHT; y++) {
      const row = level.rows[HEIGHT - 1 - y];
      for (let x = 0; x < WIDTH; x++) {
        const code = row[x];
        let kind = BY_CODE[code];
        if (!kind) continue;
        const border = x === 0 || x === WIDTH - 1 || y === 0 || y === HEIGHT - 1;
        if (border && !isWallCode(code)) kind = KINDS.wall5;
        if (kind.plate || kind.gate) {
          this.lay(kind, x, y);
          continue;
        }
        const item = this.add(kind, x, y);
        if (kind.kye) this.kye = item;
        if (kind.key || kind.lock) this.locked = true;
      }
    }
    if (this.kye === null) {
      const three = this.at(3, 3);
      if (three !== null) this.destroy(three, false);
      this.gates = this.gates.filter(g => g.alive);
      this.kye = this.add(KINDS.kye, 3, 3);
    }
    this.startX = this.kye.px;
    this.startY = this.kye.py;
    this.resetKye();
    this.hasDiamonds = this.diamonds > 0;
    for (const i of this.items) if (i.kind.guard && i.alive) this.startGuard(i);
    this.clear();
    this.tickGates();
  }

  make(kind, x, y) {
    const item = new Item(kind, x, y, this.now);
    if (kind.enemy) item.last = this.after(this.kinds[kind.name]);
    else if (kind.auto) {
      item.last = this.after(this.kinds[kind.name]);
      item.spawnDelay = 4;
    } else if (kind.blackhole) item.last = this.after(this.times.hole);
    else if (kind.timer) item.last = this.after(this.times.timer);
    this.put(x, y, item);
    this.items.push(item);
    return item;
  }

  add(kind, x, y) {
    const item = this.make(kind, x, y);
    item.x = x;
    item.y = y;
    item.thinker = this.count++;
    if (kind.works) this.thinkers.push(item);
    return item;
  }

  // Plates and gates belong to the floor: what is in the grid lies on them. A gate is in the grid itself while it is shut.
  lay(kind, x, y) {
    const item = new Item(kind, x, y, this.now);
    item.x = x;
    item.y = y;
    if (kind.gate) this.put(x, y, item);
    (kind.gate ? this.gates : this.plates).push(item);
  }

  // Whether something lies on a plate, or a gate is open.
  active(item) {
    const over = this.grid[item.px * HEIGHT + item.py];
    return item.kind.gate ? over !== item : over !== null;
  }

  // After everything has moved: all gates are open while something lies on any plate. One with something in it stays open
  // until that is gone.
  tickGates() {
    const { gates } = this;
    if (gates.length === 0) return;
    const open = this.plates.some(p => this.active(p));
    let moved = false;
    for (const g of gates) {
      const there = this.grid[g.px * HEIGHT + g.py];
      if (open ? there !== g : there !== null) continue;
      this.put(g.px, g.py, open ? null : g);
      moved = true;
    }
    if (moved) this.events.push(['gate']);
  }

  // Forget what was destroyed during the step.
  clear() {
    if (!this.dead) return;
    this.dead = false;
    const alive = i => i.alive;
    for (const i of this.items) if (!i.alive && !i.kind.diamond && this.at(i.px, i.py) === i) this.put(i.px, i.py, null);
    this.items = this.items.filter(alive);
    this.replaced = this.replaced.filter(alive);
    this.thinkers = this.thinkers.filter(alive);
  }

  // ---- Kye -----------------------------------------------------------------------------------------------------

  // Kye goes back to the start; everything else stays as it is.
  resetKye() {
    const spot = this.freeSpot(this.startX, this.startY);
    if (spot === null) {
      this.load(this.level);
      return;
    }
    this.countDiamonds();
    this.move(spot[0], spot[1], this.kye);
    this.running = true;
  }

  countDiamonds() {
    this.diamonds = 0;
    for (const i of this.grid) if (i !== null && i.kind.diamond) this.diamonds++;
  }

  freeSpot(x, y) {
    if (this.empty(x, y) || this.at(x, y).kind.kye) return [x, y];
    for (let r = 1; r < 40; r++) {
      for (let t = 0; t < 4 * r + 1; t++) {
        const nx = x + this.random.int(-r, r + 1), ny = y + this.random.int(-r, r + 1);
        if (this.empty(nx, ny)) return [nx, ny];
      }
    }
    return null;
  }

  fail(reason) {
    this.lives = 0;
    this.running = false;
    this.state = 'failed';
    this.reason = reason;
  }

  kill(reason = 'You ran out of lives!') {
    if (!this.endless) this.lives--;
    this.events.push(['death']);
    if (this.lives > 0) {
      this.events.push(['ghost', this.kye.x, this.kye.y]);
      this.resetKye();
    } else this.fail(reason);
  }

  caught() {
    if (this.god) return false;
    const { x, y } = this.kye;
    const near = i => i !== null && i.kind.kills && !i.stuck;
    if (!(near(this.at(x - 1, y)) || near(this.at(x + 1, y)) || near(this.at(x, y + 1)) || near(this.at(x, y - 1)))) return false;
    this.kill();
    return true;
  }

  // One step toward the pointer. Unlike the keys this can be diagonal.
  toward(pointer, input) {
    const kye = this.kye;
    if (!inside(pointer.x, pointer.y) || (kye.x === pointer.x && kye.y === pointer.y)) return;
    const spot = this.at(pointer.x, pointer.y);
    if (spot === null || spot.kind.door || this.clears(spot)) {
      if (this.follow) this.ghost = { x: pointer.x, y: pointer.y };
      else this.events.push(['ghost', pointer.x, pointer.y]);
    }
    if (this.follow && this.clock.round(this.now - this.lastAuto) < this.times.follow) return;
    input.x = Math.sign(pointer.x - kye.x);
    input.y = Math.sign(pointer.y - kye.y);
    input.down = true;
    this.lastAuto = this.now;
  }

  // input: { x, y, down } as Keys gives it, and optionally pointer { x, y } with click and toggle (follow the pointer).
  tickKye(input) {
    const kye = this.kye, prevX = kye.x, prevY = kye.y;
    const pointer = input.pointer;
    let { x: ix, y: iy } = input, down = input.down;
    if (pointer) {
      if (pointer.toggle) {
        this.follow = !this.follow;
        if (!this.follow) this.ghost = null;
      }
      if (pointer.click || this.follow) {
        const to = { x: ix, y: iy, down };
        this.toward(pointer, to);
        ix = to.x;
        iy = to.y;
        down = to.down;
      }
    }

    if (ix !== 0 || iy !== 0) {
      if (down) { // a new press moves at once
        this.nextMove = 0;
        this.firstDelay = true;
      } else if (ix !== this.rawX || iy !== this.rawY) // an older key took over again
        this.nextMove = Math.min(this.nextMove, this.after(this.times.repeat));
    }
    this.rawX = ix;
    this.rawY = iy;

    // Without moves left Kye can only wait for the time to be over.
    if (this.maxMoves && this.moves >= this.maxMoves) ix = iy = 0;

    // A blocked direction leaves the other one free.
    if (ix !== 0 && !this.canOccupy(ix, 0)) ix = 0;
    if (iy !== 0 && !this.canOccupy(0, iy)) iy = 0;

    if (this.caught() || (ix === 0 && iy === 0) || this.now < this.nextMove) return;

    const x = kye.x + ix, y = kye.y + iy;
    const item = this.at(x, y);
    if (item !== null && !this.touch(item, ix, iy)) return;
    // Kye may be another one by now: a full board starts the level again.
    this.move(x, y, this.kye);
    this.moves++;
    this.nextMove = this.after(this.firstDelay ? this.times.first : this.times.repeat);
    this.firstDelay = false;
    if (this.caught()) return;
    if (this.kye.x !== prevX || this.kye.y !== prevY) this.stickersFollow(this.kye.x, this.kye.y);
  }

  // Kye walks into an item. True if Kye can go there.
  touch(item, dx, dy) {
    const kind = item.kind;
    if (kind.diamond) {
      this.events.push(['diamond']);
      this.diamonds--;
      this.destroy(item, false);
      return true;
    }
    if (kind.sploder) this.tock(item);
    if (!this.god && (kind.kills || (kind.blackhole && item.munches <= 0))) {
      if (kind.blackhole) this.trigger(item);
      this.kill();
      return false;
    }
    if (this.clears(item)) {
      if (kind.key) this.keys++;
      if (kind.lock) this.keys--;
      this.events.push([kind.key ? 'key' : kind.lock ? 'unlock' : 'pop']);
      this.destroy(item, false);
      return true;
    }
    if (kind.door) return item.dx === dx && item.dy === dy;
    if (!item.pushable || kind.blackhole) return false;
    const x = item.px + dx, y = item.py + dy;
    if (!inside(x, y)) return false;
    const next = this.at(x, y);
    if (next === null) {
      this.shove(item, dx, dy, true, false);
      item.stuck = false;
      return true;
    }
    if (!next.kind.blackhole) return false;
    this.consume(next, item);
    return true;
  }

  // ---- Stickers ------------------------------------------------------------------------------------------------

  stickersFollow(x, y) {
    const left = this.at(x - 2, y), right = this.at(x + 2, y), down = this.at(x, y - 2), up = this.at(x, y + 2);
    if (up !== null && up.kind.stickerUD) this.shove(up, 0, -1, true, true);
    if (down !== null && down.kind.stickerUD) this.shove(down, 0, 1, true, true);
    if (left !== null && left.kind.stickerLR) this.shove(left, 1, 0, true, true);
    if (right !== null && right.kind.stickerLR) this.shove(right, -1, 0, true, true);
  }

  // Is there a sticker at this distance that holds in that direction?
  stickerAt(x, y, dx, dy) {
    const i = this.at(x + dx, y + dy);
    return i !== null && (dx !== 0 ? i.kind.stickerLR : i.kind.stickerUD);
  }

  heldAt(x, y) {
    return this.stickerAt(x, y, -1, 0) || this.stickerAt(x, y, 1, 0) || this.stickerAt(x, y, 0, -1) || this.stickerAt(x, y, 0, 1);
  }

  pull(item) {
    if (item.stuck) return;
    const { x, y } = item;
    if (this.heldAt(x, y)) {
      item.stuck = true;
      return;
    }
    const dx = this.stickerAt(x, y, -2, 0) ? -1 : this.stickerAt(x, y, 2, 0) ? 1 : 0;
    const dy = this.stickerAt(x, y, 0, -2) ? -1 : this.stickerAt(x, y, 0, 2) ? 1 : 0;
    if ((dx !== 0 || dy !== 0) && this.empty(x + dx, y + dy)) {
      this.shove(item, dx, dy, false, false);
      item.stuck = true;
    }
  }

  // ---- What items do by themselves -------------------------------------------------------------------------------

  tickAll(items, count) { for (let i = 0; i < count; i++) this.tickItem(items[i]); }

  tickItem(item) {
    if (!item.alive) return;
    const kind = item.kind;
    if (kind.stickable) this.pull(item);
    if (kind.forward && !item.stuck) this.tickForward(item);
    if (kind.enemy && !item.stuck) this.tickEnemy(item);
    if (kind.auto) this.tickAuto(item);
    if (kind.blackhole) this.tickHole(item);
    if (kind.timer) this.tickTimer(item);
    if (kind.sploder && item.fuse > 0 && this.now > item.fuse) {
      item.fuse = 0;
      this.splode(item);
    }
    if (kind.stickable) this.pull(item);
    if (item.stuck && !this.heldAt(item.px, item.py)) item.stuck = false;
  }

  rotate(item, anti) {
    const { dx, dy } = item;
    item.dx = anti ? dy : -dy;
    item.dy = anti ? -dx : dx;
    // Avoids -0, which would make a difference in a comparison with Object.is.
    item.dx += 0;
    item.dy += 0;
    item.rot += anti ? -90 : 90;
  }

  // Sliders, rockies and bouncers.
  tickForward(item) {
    if (!(this.now > this.clock.round(item.last + this.kinds[item.kind.name]))) return;
    item.last = this.now;
    const kind = item.kind, { dx, dy } = item;
    const x = item.px + dx, y = item.py + dy;
    const spot = this.at(x, y);
    if (spot === null) {
      if (inside(x, y)) this.move(x, y, item);
      else if (kind.reverse) this.reverse(item);
      return;
    }
    const other = spot.kind;
    const free = this.empty(spot.px + dx, spot.py + dy);
    const next = this.at(x + dx, y + dy);
    const pushes = kind.canPush && spot.pushable;

    if (other.sploder) this.tock(spot);
    if (other.blackhole && !(kind.bouncer && pushes && (free || (next !== null && next.kind.blackhole && next.munches <= 0)))) {
      this.consume(spot, item);
      return;
    }
    if (other.blackhole) {
      if (free) this.shove(spot, dx, dy, true, false);
      else this.consume(next, spot);
    } else if (other.clocker && other.anticlocker) this.rotate(item, this.random.int(0, 2) === 1);
    else if (other.clocker) this.rotate(item, false);
    else if (other.anticlocker) this.rotate(item, true);
    else if (kind.round === 5 && other.round > 0) this.roll(item);
    else if (pushes && free) this.shove(spot, dx, dy, true, false);

    if (kind.reverse) {
      this.reverse(item);
      if (other.reverse) this.reverse(spot);
    }
  }

  reverse(item) {
    item.rot += 180;
    item.dx = -item.dx + 0;
    item.dy = -item.dy + 0;
    item.last = this.now;
  }

  // A rocky slides past something round.
  roll(item) {
    const { dx, dy, px, py } = item;
    const lx = -dy, ly = dx; // to its left; the right is the opposite
    const left = this.empty(px + lx, py + ly) && this.empty(px + dx + lx, py + dy + ly);
    const right = this.empty(px - lx, py - ly) && this.empty(px + dx - lx, py + dy - ly);
    if (!left && !right) return;
    const side = left && right ? (this.random.int(0, 2) === 0 ? 1 : -1) : left ? 1 : -1;
    item.last = this.now;
    this.shove(item, dx + side * lx, dy + side * ly, false, false);
  }

  tickAuto(item) {
    if (this.now > item.last) {
      this.rotate(item, false);
      item.last = this.after(this.kinds[item.kind.name]);
      item.spawnDelay--;
    }
    if (item.spawnDelay > 0) return;
    const x = item.px + item.dx, y = item.py + item.dy;
    if (this.empty(x, y)) {
      const spawn = this.add(KINDS[item.kind.spawns], x, y);
      spawn.dx = item.dx;
      spawn.dy = item.dy;
      spawn.rot = item.rot;
      item.spawnDelay = 4;
    } else if (++item.spawnTries === 4) item.spawnDelay = 4; // only the first time it is blocked
  }

  tickTimer(item) {
    if (this.now < item.last) return;
    const { px, py } = item;
    const next = item.kind.next ? this.make(KINDS[item.kind.next], px, py) : null;
    if (next !== null) {
      next.rot = item.rot;
      this.replaced.push(next);
    }
    this.destroy(item, false);
    this.put(px, py, next);
  }

  // ---- Black holes ---------------------------------------------------------------------------------------------

  trigger(hole) {
    hole.pushable = true;
    hole.munches = 4;
    hole.last = this.now;
  }

  consume(hole, item) {
    if (item.kind.kye) {
      this.trigger(hole);
      return;
    }
    if (hole.munches > 0) return;
    this.events.push(['blackhole']);
    this.destroy(item, false);
    this.trigger(hole);
  }

  tickHole(hole) {
    if (!(this.now > hole.last)) return;
    if (hole.munches > 0) hole.sprite = 8 - hole.munches--;
    else {
      hole.pushable = false;
      hole.sprite = this.random.int(0, 3);
    }
    hole.last = this.after(this.times.hole);
  }

  // ---- Sploders ------------------------------------------------------------------------------------------------

  tock(item) {
    item.moves--;
    item.rot -= 45;
    if (item.moves <= 0) this.splode(item);
  }

  splode(item) {
    if (item.sploded) return;
    item.sploded = true;
    this.events.push(['boom']);
    for (const dy of [1, 0, -1]) for (const dx of [-1, 0, 1]) if (dx !== 0 || dy !== 0) this.boom(item.x + dx, item.y + dy);
    this.destroy(item, true);
  }

  boom(x, y) {
    const item = this.at(x, y);
    if (item === null) return;
    const kind = item.kind;
    if (kind.sploder) item.fuse = this.after(this.times.fuse);
    else if (!kind.splodable) return;
    else if (kind.diamond) {
      item.alive = false; // it keeps its cell: the level is over
      this.fail('A diamond was destroyed!');
    } else if (kind.kye) { if (!this.god) this.kill('Be careful of Sploders!'); }
    else this.destroy(item, true);
  }

  // ---- Monsters ------------------------------------------------------------------------------------------------

  // Starts along a wall if there is one: a wall at its side with a free cell ahead is best.
  startGuard(item) {
    const { x, y } = item;
    let best = -1;
    for (const [dx, dy] of GUARD_STARTS) {
      const sx = x - dy, sy = y + dx;
      const touching = !this.empty(sx, sy);
      const wall = touching && (!inside(sx, sy) || this.at(sx, sy).kind.wall);
      const score = (wall ? 4 : touching ? 2 : 0) + (this.empty(x + dx, y + dy) ? 1 : 0);
      if (score > best) {
        best = score;
        item.dx = dx;
        item.dy = dy;
      }
    }
    item.touching = !this.empty(x - item.dy, y + item.dx);
    this.face(item);
  }

  face(item) { item.rot = (item.dx === 1 ? 0 : item.dy === 1 ? 90 : item.dx === -1 ? 180 : -90) - 90; }

  tickEnemy(item) {
    if (this.now < item.last) return;
    const kind = item.kind, speed = this.kinds[kind.name], { x, y } = item;
    let dx = 0, dy = 0;

    if (kind.guard) {
      const touching = !this.empty(x - item.dy, y + item.dx);
      const ahead = this.empty(x + item.dx, y + item.dy);
      if (item.touching && !touching) { // the wall ended: turn into the gap
        this.rotate(item, false);
        dx = item.dx;
        dy = item.dy;
      } else if (ahead) {
        dx = item.dx;
        dy = item.dy;
      } else { // blocked: turn now, move the next time
        this.rotate(item, true);
        this.random.int(0, 2); // drawn and not used, so that the order of the random numbers stays that of Kye for Unity
      }
      item.touching = touching;
    } else if (kind.smart) {
      item.wandering = false;
      const step = this.path(item, false) || this.path(item, true);
      if (step === null) {
        item.last = this.after(speed);
        return;
      }
      [dx, dy] = step;
    } else if (this.random.int(0, 2) === 0) {
      const d = this.random.int(0, 5);
      if (d === 4) {
        item.last = this.after(speed);
        return;
      }
      dx = d === 0 ? -1 : d === 1 ? 1 : 0;
      dy = d === 2 ? -1 : d === 3 ? 1 : 0;
      item.wandering = true;
    } else {
      item.wandering = false;
      if (this.kye.y === y) dx = this.kye.x > x ? 1 : -1;
      else dy = this.kye.y > y ? 1 : -1;
    }

    const spot = this.at(item.px + dx, item.py + dy);
    if (spot === null) this.move(item.px + dx, item.py + dy, item);
    else if (kind.smart && spot.kind.enemy && !spot.kind.smart && !spot.kind.guard) {
      this.events.push(['kill']);
      this.destroy(spot, false);
      this.move(item.px + dx, item.py + dy, item);
    } else if (item.wandering && spot.kind.blackhole && !kind.guard) this.consume(spot, item);

    if (kind.guard) {
      this.face(item);
      item.last = this.after(speed);
    } else item.last = this.after(this.clock.round(speed * this.random.float(0.9, 1.1)));
  }

  // The first step of the shortest way to Kye, over free cells only or also over what can be cleared away.
  path(item, obstacles) {
    const start = item.x * HEIGHT + item.y, target = this.kye.x * HEIGHT + this.kye.y;
    if (start === target) return null;
    const stamp = ++searchStamp;
    let head = 0, tail = 0, found = false;
    queue[tail++] = start;
    visited[start] = stamp;
    while (head < tail && !found) {
      const cell = queue[head++], cx = cell / HEIGHT | 0, cy = cell % HEIGHT;
      for (let k = 0; k < 4; k++) {
        const nx = cx + PATH_X[k], ny = cy + PATH_Y[k];
        if (!inside(nx, ny)) continue;
        const n = nx * HEIGHT + ny;
        if (visited[n] === stamp) continue;
        if (n !== target) {
          const spot = this.grid[n];
          if (spot !== null && !(obstacles && spot.kind.walkable)) continue;
        }
        visited[n] = stamp;
        previous[n] = cell;
        if (n === target) {
          found = true;
          break;
        }
        queue[tail++] = n;
      }
    }
    if (!found) return null;
    let cell = target;
    while (previous[cell] !== start) cell = previous[cell];
    return [(cell / HEIGHT | 0) - item.x, cell % HEIGHT - item.y];
  }

  // Seconds left, if there is a limit.
  get left() { return Math.ceil((this.limit - this.elapsed) / STEPS_PER_SECOND); }

  // ---- One step ------------------------------------------------------------------------------------------------

  step(input) {
    if (this.state !== 'playing') return;
    this.now = this.clock.next ? this.clock.next() : this.now + this.clock.tick;
    this.elapsed++;
    this.events.length = 0;
    if (this.god || this.endless) this.cheated = true;
    this.tickKye(input);
    if (this.running) {
      // New items think from the next step on.
      const { replaced, thinkers } = this, r = replaced.length, n = thinkers.length;
      this.tickAll(replaced, r);
      this.tickAll(thinkers, n);
    }
    if (this.hasDiamonds && this.diamonds === 0 && this.running) {
      this.running = false;
      this.state = 'complete';
      this.events.push(['complete']);
    } else if (this.limit && this.running && this.elapsed >= this.limit) {
      if (this.survive) {
        this.running = false;
        this.state = 'complete';
        this.reason = 'You survived!';
        this.events.push(['complete']);
      } else this.fail('Time ran out!');
    } else if (this.maxMoves && this.running && !this.survive && this.moves >= this.maxMoves) this.fail('No moves left!');
    this.clear();
    this.tickGates();
  }
}
