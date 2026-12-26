export const WIDTH = 30, HEIGHT = 20;

// Level text: name, hint, message, then 20 rows of 30 characters, top row first. A line of JSON can follow with what is
// different from an ordinary level: time (seconds), survive (true: Kye wins when the time is over), lives (1, or 0 for
// any number), moves (how many steps Kye has), sight (it is dark, and Kye sees so many cells far). Kye for Unity doesn't
// read that line.
export const LONGEST_TIME = 5999, MOST_MOVES = 9999, WIDEST_SIGHT = 15;

export function cleanOptions(o) {
  const out = {};
  if (o && typeof o === 'object') {
    const time = typeof o.time === 'number' ? Math.floor(o.time) : 0;
    if (time >= 1 && time <= LONGEST_TIME) {
      out.time = time;
      if (o.survive === true) out.survive = true;
    }
    if (o.lives === 0 || o.lives === 1) out.lives = o.lives;
    for (const [name, most] of [['moves', MOST_MOVES], ['sight', WIDEST_SIGHT]]) {
      const n = typeof o[name] === 'number' ? Math.floor(o[name]) : 0;
      if (n >= 1 && n <= most) out[name] = n;
    }
  }
  return Object.keys(out).length ? out : null;
}

export function readOptions(line) {
  if (!/^\s*\{/.test(line || '') || line.length > 1000) return null;
  try { return cleanOptions(JSON.parse(line)); } catch (e) { return null; }
}

export function parseLevel(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push((lines[3 + y] || '').slice(0, WIDTH).padEnd(WIDTH));
  return { name: (lines[0] || '').trim(), hint: (lines[1] || '').trim(), message: (lines[2] || '').trim(), rows, ...withOptions(readOptions(lines[3 + HEIGHT])) };
}

export const withOptions = options => (options ? { options } : {});

export const levelText = l => [l.name, l.hint, l.message, ...l.rows, ...(l.options ? [JSON.stringify(l.options)] : [])].join('\n') + '\n';

// The options in words, one for each.
export function optionTexts(o) {
  const out = [];
  if (o && o.time) out.push(`${o.survive ? 'survive for' : 'time limit'} ${Math.floor(o.time / 60)}:${String(o.time % 60).padStart(2, '0')}`);
  if (o && o.moves) out.push(o.moves === 1 ? '1 move' : o.moves + ' moves');
  if (o && o.lives !== undefined) out.push(o.lives ? '1 life' : 'unlimited lives');
  if (o && o.sight) out.push('darkness');
  return out;
}

// Whether it can be completed at all.
export const canBeWon = l => countDiamonds(l) > 0 || !!(l.options && l.options.survive);

export const countDiamonds = l => l.rows.join('').split('*').length - 1;
