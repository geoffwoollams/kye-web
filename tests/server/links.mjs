// The levels as they stand in replays, with the fingerprint of each: [key, link, board]. For the checks of the server part.
import fs from 'node:fs';
import path from 'node:path';
import { parseLevel } from '../../src/engine/level.js';
import { clean, toLink } from '../../src/share.js';
import { ALTERED, fingerprint } from '../../src/boards.js';

const text = fs.readFileSync(path.join(import.meta.dirname, '../../src/data/levels.txt'), 'utf8').replace(/^=/, ''), out = [];
const add = (key, level) => out.push([key, toLink(level), fingerprint(level)]);
for (const part of text.split('\n=')) {
  const end = part.indexOf('\n'), key = part.slice(0, end), level = clean(parseLevel(part.slice(end + 1)));
  add(key, level);
  if (key === 'first') { // as it was before
    add('first before', { ...level, rows: level.rows.map((r, y) => (y === 1 ? r.replace('K ', 'K*') : y === 18 ? r.replace('*', ' ') : r)) });
    if (out[1][2] !== ALTERED.first[0]) throw new Error('not the board of before');
  }
  if (out.length < 30) for (const options of [{ time: 90 }, { time: 5999, survive: true, lives: 1 }, { lives: 0, moves: 40, sight: 3 }]) add('', { ...level, options });
}
add('', clean({ name: 'Größe ∞', hint: '', message: '', rows: Array(20).fill('5'.repeat(30)) }));
add('', clean({ name: '', hint: '', message: '', rows: [] }));
console.log(JSON.stringify(out));
