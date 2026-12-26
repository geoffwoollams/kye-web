// Where the picture of each item is between two cells. A picture goes the way its item went, never through what is
// beside it, and arrives when the item can move again: it is never behind by more than one move.

const SLIDE = 6; // steps that a slider or a rocky takes for a cell when it moves by itself: it glides
const HOP = 3;   // steps for every other move: as fast as Kye goes

// The cells from one place to another, along one axis and then the other. Nothing if one between them is taken.
function route(world, x, y, tx, ty, upFirst) {
  const cells = [];
  for (const up of [upFirst, !upFirst]) {
    while (up ? y !== ty : x !== tx) {
      if (up) y += Math.sign(ty - y); else x += Math.sign(tx - x);
      if ((x !== tx || y !== ty) && !world.empty(x, y)) return null;
      cells.push([x, y]);
    }
  }
  return cells;
}

// The way of an item that is now somewhere else, or nothing if it jumped.
export function way(world, item, x, y) {
  const { px, py, kind } = item, dx = Math.abs(px - x), dy = Math.abs(py - y), near = dx <= 1 && dy <= 1;
  if (dx + dy === 1) return [[px, py]];
  if (dx > 2 || dy > 2 || (kind.kye && !near)) return null;
  const up = item.dx !== 0; // a rocky first goes aside, then on
  const one = route(world, x, y, px, py, up), other = route(world, x, y, px, py, !up);
  if (!near) return one || other;
  if (kind.forward ? one || other : !one !== !other) return one || other;
  // Free on both sides, or something has just come there: only a wall is in the way. Kye can push between two walls.
  const wall = (cx, cy) => { const i = world.at(cx, cy); return i !== null && i.kind.wall; };
  const aside = up ? [x, py] : [px, y], ahead = up ? [px, y] : [x, py];
  if (wall(...aside) === wall(...ahead) && !kind.forward) return [[px, py]];
  return [wall(...aside) ? ahead : aside, [px, py]];
}

// path: [time, x, y] for each corner.
function at(path, time) {
  let n = 1;
  while (n < path.length - 1 && path[n][0] <= time) n++;
  const [t1, x1, y1] = path[n - 1], [t2, x2, y2] = path[n], part = Math.min(1, Math.max(0, (time - t1) / (t2 - t1)));
  return [x1 + (x2 - x1) * part, y1 + (y2 - y1) * part];
}

export class Motion {
  constructor() { this.start(); }

  // Time is counted in steps of the game.
  start() { this.ticks = this.now = 0; }

  // After each step of the world.
  step(world) {
    const from = this.ticks++;
    for (const item of world.items) {
      const m = item.motion;
      if (!m) item.motion = { x: item.px, y: item.py, path: null };
      else if (item.alive && (m.x !== item.px || m.y !== item.py)) {
        const cells = way(world, item, m.x, m.y), own = item.kind.forward && !item.kind.bouncer && item.last === world.now;
        if (cells) this.go(m, cells, from, own ? SLIDE : HOP);
        else m.path = null;
        m.x = item.px;
        m.y = item.py;
      }
    }
  }

  // What is left of the last move is added to this one, and both are over in time.
  go(m, cells, from, steps) {
    const points = m.path ? [at(m.path, from), ...m.path.filter(p => p[0] > from).map(p => [p[1], p[2]]), ...cells] : [[m.x, m.y], ...cells];
    const far = points.map((p, n) => (n ? Math.abs(p[0] - points[n - 1][0]) + Math.abs(p[1] - points[n - 1][1]) : 0)), all = far.reduce((a, b) => a + b) || 1;
    let gone = 0;
    m.path = points.map((p, n) => [from + (gone += far[n]) / all * steps, p[0], p[1]]).filter((p, n) => !n || far[n]);
  }

  // Before drawing. owed: the part of a step that has passed since the last one.
  play(owed) { this.now = Math.max(this.now, this.ticks + owed); }

  // While the game stands still the pictures still arrive.
  settle(steps) { this.ticks = this.now += steps; }

  place(item) {
    const m = item.motion || (item.motion = { x: item.px, y: item.py, path: null });
    if (m.path && this.now >= m.path[m.path.length - 1][0]) m.path = null;
    return m.path ? at(m.path, this.now) : [item.px, item.py];
  }
}
