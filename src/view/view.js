import { PICTURES } from './pictures.js';
import { Motion } from './motion.js';
import { BY_CODE, KINDS } from '../engine/items.js';
import { WIDTH, HEIGHT } from '../engine/level.js';

// Draws a world. Only the cells where something changed are drawn again, and nothing at all when nothing moved.

const SHEET_COLUMNS = 8, SHEET_ROWS = 19;

export class View {
  constructor(canvas, sheet) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sheet = sheet;
    this.size = 0;
    this.calm = false;  // fewer effects
    this.dirty = new Uint8Array(WIDTH * HEIGHT);
    this.sparks = [];
    this.ghosts = [];
    this.drawn = [];
    this.motion = new Motion();
    this.frame = 0;
    this.time = 0;
    this.all = true;
  }

  // Sets the size of a cell in device pixels. The pictures are enlarged once, sharp, to that size.
  resize(cell, ratio) {
    if (cell !== this.size) {
      this.size = cell;
      this.canvas.width = cell * WIDTH;
      this.canvas.height = cell * HEIGHT;
      const whole = Math.max(1, Math.ceil(cell / 16)), big = whole * 16;
      const sheet = size => {
        const c = document.createElement('canvas');
        c.width = SHEET_COLUMNS * size;
        c.height = SHEET_ROWS * size;
        return c;
      };
      const sharp = sheet(big), ctx = sharp.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.sheet, 0, 0, sharp.width, sharp.height);
      this.pictures = sharp;
      if (cell !== big) {
        this.pictures = sheet(cell);
        const to = this.pictures.getContext('2d');
        to.imageSmoothingQuality = 'high';
        // One by one, so that no picture takes colour from the one beside it.
        for (let x = 0; x < SHEET_COLUMNS; x++) for (let y = 0; y < SHEET_ROWS; y++) to.drawImage(sharp, x * big, y * big, big, big, x * cell, y * cell, cell, cell);
      }
    }
    this.canvas.style.width = cell * WIDTH / ratio + 'px';
    this.canvas.style.height = cell * HEIGHT / ratio + 'px';
    this.all = true;
  }

  start() {
    this.sparks.length = this.ghosts.length = this.drawn.length = 0;
    this.time = 0;
    this.motion.start();
    this.all = true;
  }

  spark(x, y) {
    const dots = [];
    for (let n = 0; n < (this.calm ? 0 : 40); n++) {
      const angle = Math.random() * 7, way = Math.sqrt(Math.random());
      dots.push([Math.cos(angle) * way, Math.sin(angle) * way, Math.random()]);
    }
    this.sparks.push({ x, y, age: 0, dots });
  }

  ghost(x, y) { this.ghosts.push({ x, y, alpha: 0.196, speed: 0 }); }

  // Where an item's picture is now, and what it looks like. True if that is different from what is on the screen.
  update(item) {
    const p = PICTURES[item.kind.name];
    let v = item.view;
    if (!v) {
      v = item.view = { x: item.px, y: item.py, cell: -1, rot: 0, flip: 0, born: this.time, turn: 0, turnAt: this.time, oldX: item.px, oldY: item.py, frame: 0 };
    }
    const [x, y] = this.motion.place(item);

    let cell = p.cells[0], flip = 0;
    const age = this.time - v.born;
    if (item.kind.blackhole) cell = p.cells[item.sprite];
    else if (p.delay) cell = p.cells[(1 + Math.floor(age / p.delay)) % p.cells.length];

    if (p.turn && !this.calm) {
      if (p.axis === 'x' || p.axis === 'y') flip = Math.floor(age / p.turn[0]) % 2 ? (p.axis === 'x' ? 1 : 2) : 0;
      else while (this.time > v.turnAt + p.turn[0]) {
        v.turnAt += p.turn[0];
        v.turn += p.axis === 'random' && Math.random() < 0.5 ? -p.turn[1] : p.turn[1];
      }
    }
    if (item.kind.sploder && item.moves <= 1 && !this.calm) { // about to go off
      if (!v.armed) { v.armed = true; v.turnAt = this.time; }
      while (this.time > v.turnAt + 0.1) { v.turnAt += 0.1; v.turn += 22.5; }
    }
    const rot = (((p.rot || 0) + item.rot + v.turn) % 360 + 360) % 360;
    const changed = x !== v.x || y !== v.y || cell !== v.cell || rot !== v.rot || flip !== v.flip;
    if (changed) {
      v.oldX = v.x; v.oldY = v.y; v.oldRot = v.rot;
      v.x = x; v.y = y; v.cell = cell; v.rot = rot; v.flip = flip;
    }
    return changed;
  }

  // Marks the cells that a picture at x, y covers. A turned one sticks out.
  mark(x, y, wide) {
    const r = wide ? 0.25 : 0;
    const x1 = Math.min(WIDTH - 1, Math.ceil(x + r)), y1 = Math.min(HEIGHT - 1, Math.ceil(y + r));
    for (let cx = Math.max(0, Math.floor(x - r)); cx <= x1; cx++)
      for (let cy = Math.max(0, Math.floor(y - r)); cy <= y1; cy++) {
        const n = cx * HEIGHT + cy;
        if (!this.dirty[n]) { this.dirty[n] = 1; this.count++; }
      }
  }

  covers(x, y, wide) {
    const r = wide ? 0.25 : 0;
    const x1 = Math.min(WIDTH - 1, Math.ceil(x + r)), y1 = Math.min(HEIGHT - 1, Math.ceil(y + r));
    for (let cx = Math.max(0, Math.floor(x - r)); cx <= x1; cx++)
      for (let cy = Math.max(0, Math.floor(y - r)); cy <= y1; cy++) if (this.dirty[cx * HEIGHT + cy]) return true;
    return false;
  }

  // dt: seconds of play since the last call. Returns whether anything was drawn.
  draw(world, dt) {
    this.time += dt;
    this.count = 0;
    const frame = ++this.frame, wide = rot => rot % 90 !== 0;
    for (const item of world.items) {
      if (!item.alive) continue;
      const fresh = !item.view;
      if (this.update(item) || fresh) {
        const v = item.view;
        if (!fresh) this.mark(v.oldX, v.oldY, wide(v.oldRot));
        this.mark(v.x, v.y, wide(v.rot));
        if (fresh) this.drawn.push(item);
      }
      item.view.frame = frame;
    }
    // What is gone leaves its cells.
    let kept = 0;
    for (const item of this.drawn) {
      if (item.view.frame === frame) this.drawn[kept++] = item;
      else this.mark(item.view.x, item.view.y, wide(item.view.rot));
    }
    this.drawn.length = kept;
    this.floor = [world.plates, world.gates];
    for (const list of this.floor) for (const item of list) {
      const { cells } = PICTURES[item.kind.name], cell = cells[world.active(item) ? 1 : 0];
      if (!item.view) item.view = { x: item.px, y: item.py, cell: -1, rot: 0 };
      if (cell === item.view.cell) continue;
      item.view.cell = cell;
      this.mark(item.px, item.py);
    }
    this.effects(dt, world);
    this.light(world);

    if (this.all) {
      this.dirty.fill(1);
      this.count = WIDTH * HEIGHT;
    }
    if (!this.count) return false;
    this.paint();
    this.dirty.fill(0);
    this.all = false;
    return true;
  }

  effects(dt, world) {
    for (const s of this.sparks) {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) this.mark(Math.max(0, s.x + dx), Math.max(0, s.y + dy));
      s.age += dt;
    }
    if (this.sparks.length) this.sparks = this.sparks.filter(s => s.age < 0.5);
    for (const g of this.ghosts) {
      this.mark(g.x, g.y);
      // Fades like Unity's SmoothDamp with a time of 0.1.
      const omega = 20, e = omega * dt, exp = 1 / (1 + e + 0.48 * e * e + 0.235 * e * e * e), t = (g.speed + omega * g.alpha) * dt;
      g.speed = (g.speed - omega * t) * exp;
      g.alpha = (g.alpha + t) * exp;
    }
    if (this.ghosts.length) this.ghosts = this.ghosts.filter(g => g.alpha > 0.001);
    const f = world.ghost, old = this.follow;
    if ((f && f.x) !== (old && old.x) || (f && f.y) !== (old && old.y)) {
      if (old) this.mark(old.x, old.y);
      if (f) this.mark(f.x, f.y);
      this.follow = f ? { x: f.x, y: f.y } : null;
    }
  }

  // In the dark everything changes with every move of Kye.
  light(world) {
    const v = world.sight && world.kye.view, old = this.lamp;
    const lamp = this.lamp = v ? { x: v.x, y: v.y, far: world.sight } : null;
    if (!lamp !== !old || (lamp && (lamp.x !== old.x || lamp.y !== old.y || lamp.far !== old.far))) this.all = true;
  }

  dark() {
    const { ctx, size: s, lamp } = this, x = (lamp.x + 0.5) * s, y = (HEIGHT - 0.5 - lamp.y) * s;
    const fade = ctx.createRadialGradient(x, y, (lamp.far + 0.5) * s, x, y, (lamp.far + 0.75) * s);
    fade.addColorStop(0, 'rgba(12,12,28,0)');
    fade.addColorStop(1, 'rgb(12,12,28)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, WIDTH * s, HEIGHT * s);
  }

  paint() {
    const { ctx, size: s, dirty } = this;
    ctx.save();
    if (this.count < WIDTH * HEIGHT) {
      ctx.beginPath();
      for (let x = 0; x < WIDTH; x++) {
        for (let y = 0; y < HEIGHT; y++) {
          if (!dirty[x * HEIGHT + y]) continue;
          let n = 1;
          while (y + n < HEIGHT && dirty[x * HEIGHT + y + n]) n++;
          ctx.rect(x * s, (HEIGHT - y - n) * s, s, n * s);
          y += n;
        }
      }
      ctx.clip();
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, WIDTH * s, HEIGHT * s);
    const [plates, gates] = this.floor, flat = ({ view }) => { if (this.covers(view.x, view.y)) this.picture(view); };
    plates.forEach(flat);
    let above = false;
    for (const item of this.drawn) {
      const v = item.view;
      if (item.kind.door) above = true;
      else if (this.covers(v.x, v.y, v.rot % 90 !== 0)) this.picture(v);
    }
    ctx.globalAlpha = 0.196;
    if (this.follow) this.stamp(0, this.follow.x, this.follow.y);
    for (const g of this.ghosts) {
      ctx.globalAlpha = Math.max(0, g.alpha);
      this.stamp(0, g.x, g.y);
    }
    ctx.globalAlpha = 1;
    if (above) for (const item of this.drawn) if (item.kind.door && this.covers(item.view.x, item.view.y)) this.picture(item.view);
    gates.forEach(flat); // Kye and all others go through below the bars
    for (const p of this.sparks) this.burst(p);
    if (this.lamp) this.dark();
    ctx.restore();
  }

  stamp(cell, x, y) {
    const s = this.size;
    this.ctx.drawImage(this.pictures, cell % SHEET_COLUMNS * s, (cell / SHEET_COLUMNS | 0) * s, s, s, Math.round(x * s), Math.round((HEIGHT - 1 - y) * s), s, s);
  }

  picture(v) {
    const { ctx, size: s } = this;
    if (v.rot === 0 && !v.flip) this.stamp(v.cell, v.x, v.y);
    else {
      ctx.save();
      ctx.translate(Math.round(v.x * s) + s / 2, Math.round((HEIGHT - 1 - v.y) * s) + s / 2);
      if (v.rot) ctx.rotate(-v.rot * Math.PI / 180);
      if (v.flip) ctx.scale(v.flip === 2 ? -1 : 1, v.flip === 1 ? -1 : 1);
      // Turned by other than a right angle, the edge would take colour from the pictures around it.
      const e = v.rot % 90 ? 1 : 0;
      ctx.drawImage(this.pictures, v.cell % SHEET_COLUMNS * s + e, (v.cell / SHEET_COLUMNS | 0) * s + e, s - 2 * e, s - 2 * e, e - s / 2, e - s / 2, s - 2 * e, s - 2 * e);
      ctx.restore();
    }
  }

  burst(p) {
    const { ctx, size: s } = this, t = p.age / 0.5, r = 0.25 * (1 - t) * s;
    ctx.globalAlpha = t < 0.5 ? 1 : 2 - 2 * t;
    for (const [dx, dy, tone] of p.dots) {
      ctx.fillStyle = `rgb(255,${Math.round(203 + 52 * tone)},${Math.round(2 + 160 * tone)})`;
      ctx.beginPath();
      ctx.arc((p.x + 0.5 + dx * t) * s, (HEIGHT - 0.5 - p.y - dy * t) * s, r, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// One item's picture on a small canvas, for the help and the editor.
export function drawIcon(canvas, sheet, name, size) {
  const p = PICTURES[name], ctx = canvas.getContext('2d');
  canvas.width = canvas.height = size;
  ctx.imageSmoothingEnabled = false;
  ctx.translate(size / 2, size / 2);
  ctx.rotate(-((p.rot || 0) + KINDS[name].rot) * Math.PI / 180);
  ctx.drawImage(sheet, p.cells[0] % SHEET_COLUMNS * 16, (p.cells[0] / SHEET_COLUMNS | 0) * 16, 16, 16, -size / 2, -size / 2, size, size);
}

// Draws a whole level small on each canvas while its row is in sight or nearly, and lets go of it afterwards: hundreds
// of rows then need neither the time nor the memory. rows: [row, canvas, () => level or null]
export function drawSmall(sheet, scroll, rows) {
  const of = new Map(rows.map(([row, canvas, level]) => [row, { canvas, level }]));
  const whole = document.createElement('canvas');
  whole.width = WIDTH * 16;
  whole.height = HEIGHT * 16;
  const seen = new IntersectionObserver(list => {
    for (const { target, isIntersecting } of list) {
      const { canvas, level } = of.get(target);
      if (!isIntersecting) { canvas.width = canvas.height = 0; continue; }
      const l = canvas.width ? null : level();
      if (!l) continue;
      drawLevel(whole.getContext('2d'), sheet, l, 16);
      canvas.width = WIDTH * 6;
      canvas.height = HEIGHT * 6;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(whole, 0, 0, canvas.width, canvas.height);
    }
  }, { root: scroll, rootMargin: '400px 0px' });
  for (const row of of.keys()) seen.observe(row);
  return () => seen.disconnect();
}

// A whole level as it is before it starts: the editor and the pictures in the lists.
export function drawLevel(ctx, sheet, level, size, only) {
  ctx.imageSmoothingEnabled = size >= 16 ? false : true;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (only && (only.x !== x || only.y !== y)) continue;
      ctx.fillStyle = '#fff';
      ctx.fillRect(x * size, y * size, size, size);
      const kind = BY_CODE[level.rows[y][x]];
      if (!kind) continue;
      const p = PICTURES[kind.name], rot = (p.rot || 0) + kind.rot, c = p.cells[0];
      ctx.save();
      ctx.translate((x + 0.5) * size, (y + 0.5) * size);
      if (rot) ctx.rotate(-rot * Math.PI / 180);
      ctx.drawImage(sheet, c % SHEET_COLUMNS * 16, (c / SHEET_COLUMNS | 0) * 16, 16, 16, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }
}
