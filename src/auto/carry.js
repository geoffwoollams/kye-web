import { WIDTH, HEIGHT } from '../engine/level.js';
import { EDGE, SIDES } from './sim.js';

// How to bring one thing to another cell: every place where the thing and Kye can be is looked at, while the rest of the
// board lies still. Things are pushed; a sticker also comes along when Kye goes away from it.

const CELLS = WIDTH * HEIGHT;
const seen = new Int32Array(CELLS * CELLS), before = new Int32Array(CELLS * CELLS), queue = new Int32Array(CELLS * CELLS);
let stamp = 0;

// wanted: 1 for each cell where the thing may end up. Returns the directions, and the cell, or nothing.
// avoid: cells that Kye keeps out of, or nothing. most: how many places are looked at.
export function carry(sim, thing, wanted, avoid = null, most = 60000) {
  const { grid, kye } = sim, start = kye.px * HEIGHT + kye.py;
  if (grid[thing] === null) return null;
  const { kind } = grid[thing];
  const line = kind.stickerUD ? 1 : kind.stickerLR ? HEIGHT : 0, mine = ++stamp;
  // Earth is cleared by going there. The thing itself and Kye are somewhere else by then.
  const free = c => EDGE[c] === 0 && (grid[c] === null || c === thing || c === start);
  const open = c => free(c) || (EDGE[c] === 0 && grid[c].kind.contact);
  let head = 0, tail = 1;
  queue[0] = thing * CELLS + start;
  seen[queue[0]] = mine;
  before[queue[0]] = -1;
  while (head < tail && head < most) {
    const at = queue[head++], t = at / CELLS | 0, k = at % CELLS;
    if (wanted[t]) {
      const way = [];
      for (let s = at; before[s] >= 0; s = before[s]) way.push(SIDES.indexOf(s % CELLS - before[s] % CELLS));
      return { way: way.reverse(), cell: t };
    }
    for (let d = 0; d < 4; d++) {
      const s = SIDES[d], to = k + s;
      let now = t;
      if (to === t) {
        if (!free(t + s)) continue;
        now = t + s;
      } else {
        if (!open(to) || (avoid !== null && avoid[to])) continue;
        if (line && (t - to === 2 * line || to - t === 2 * line)) {
          const between = (t + to) / 2;
          if (free(between)) now = between;
        }
      }
      const next = now * CELLS + to;
      if (seen[next] === mine) continue;
      seen[next] = mine;
      before[next] = at;
      queue[tail++] = next;
    }
  }
  return null;
}
