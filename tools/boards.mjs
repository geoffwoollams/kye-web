// The boards that the server knows: server/api/lib/boards.php. The build writes it.
import fs from 'node:fs';
import path from 'node:path';
import { parseLevel } from '../src/engine/level.js';
import { clean } from '../src/share.js';
import { ALTERED, fingerprint } from '../src/boards.js';

const root = path.join(import.meta.dirname, '..'), FILE = path.join(root, 'server/api/lib/boards.php');

export function boardsFile() {
  const quote = s => `'${s.replace(/[\\']/g, '\\$&')}'`, lines = [];
  for (const part of fs.readFileSync(path.join(root, 'src/data/levels.txt'), 'utf8').replace(/^=/, '').split('\n=')) {
    const end = part.indexOf('\n'), key = part.slice(0, end), boards = [fingerprint(clean(parseLevel(part.slice(end + 1)))), ...(ALTERED[key] || [])];
    if (new Set(boards).size < boards.length) throw new Error(`${key}: the same board twice`);
    lines.push(`    ${quote(key)} => [${boards.map(quote).join(', ')}],\n`);
  }
  return `<?php\n// Made by tools/boards.mjs. The fingerprint of each level as it is now, then of the boards it had before.\nreturn [\n${lines.join('')}];\n`;
}

// A board that was known stays known, or old replays and times would lose their place.
export function writeBoards() {
  const now = boardsFile(), before = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
  if (now === before) return;
  const all = text => new Map(text.split('\n').filter(l => l.includes(' => [')).map(l => { const [key, boards] = l.split(' => ['); return [key.trim(), boards.match(/[0-9a-f]{16}/g)]; })), had = all(before);
  for (const [key, boards] of all(now)) for (const b of had.get(key) || []) if (!boards.includes(b)) throw new Error(`The level ${key} was altered: add '${b}' to its boards in src/boards.js`);
  fs.writeFileSync(FILE, now);
}
