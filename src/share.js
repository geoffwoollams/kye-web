import { parseLevel, levelText, cleanOptions, readOptions, withOptions, WIDTH, HEIGHT } from './engine/level.js';
import { BY_CODE, isWallCode } from './engine/items.js';
import { encode, decode } from './progress.js';

// Levels as text: links, K64 (the clipboard format of Kye for Unity) and .kye files.

const LONGEST = 300; // of a name, hint or message

export function toBytes(text) { return Array.from(new TextEncoder().encode(text)); }
export function fromBytes(bytes) {
  const b = Uint8Array.from(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); }
}

// Whatever comes from outside: only known items, only walls on the border, one line for each text.
export function clean(level) {
  const line = s => String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, LONGEST).replace(/[\ud800-\udbff]$/, '').trim();
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) {
    let row = '';
    for (let x = 0; x < WIDTH; x++) {
      let c = (level.rows[y] || '')[x] || ' ';
      if (!BY_CODE[c]) c = ' ';
      const border = x === 0 || y === 0 || x === WIDTH - 1 || y === HEIGHT - 1;
      row += border && c !== ' ' && !isWallCode(c) ? '5' : c;
    }
    rows.push(row);
  }
  return { name: line(level.name), hint: line(level.hint), message: line(level.message), rows, ...withOptions(cleanOptions(level.options)) };
}

// The part of a link after #level=: 1, the texts, then the board with repeats as (128 + times, item).
// With options it begins with 2, and they are one more line of text.
export function toLink(level) {
  const { options } = level;
  const bytes = [options ? 2 : 1, ...toBytes([level.name, level.hint, level.message, ...(options ? [JSON.stringify(options)] : []), ''].join('\n'))], board = level.rows.join('');
  for (let i = 0; i < board.length;) {
    let n = 1;
    while (n < 127 && board[i + n] === board[i]) n++;
    if (n > 2) bytes.push(128 + n, board.charCodeAt(i));
    else for (let k = 0; k < n; k++) bytes.push(board.charCodeAt(i));
    i += n;
  }
  return encode(bytes);
}

export function fromLink(text) {
  if (text.length > 8000) return null;
  const bytes = decode(text);
  if (!bytes || (bytes[0] !== 1 && bytes[0] !== 2)) return null;
  let at = 1;
  const lines = [];
  while (lines.length < 2 + bytes[0]) {
    const end = bytes.indexOf(10, at);
    if (end < 0) return null;
    lines.push(fromBytes(bytes.slice(at, end)));
    at = end + 1;
  }
  let board = '';
  while (at < bytes.length && board.length < WIDTH * HEIGHT) {
    const b = bytes[at++];
    if (b < 128) board += String.fromCharCode(b);
    else if (at < bytes.length) board += String.fromCharCode(bytes[at++]).repeat(b - 128);
  }
  if (board.length !== WIDTH * HEIGHT) return null;
  const rows = [];
  for (let y = 0; y < HEIGHT; y++) rows.push(board.slice(y * WIDTH, y * WIDTH + WIDTH));
  return clean({ name: lines[0], hint: lines[1], message: lines[2], rows, options: readOptions(lines[3]) });
}

export const toK64 = level => 'K64_' + btoa(String.fromCharCode(...toBytes(levelText(level)))) + '_K64';

export function fromK64(text) {
  const m = /K64_([A-Za-z0-9+/=\s]{1,20000})_K64/.exec(text);
  if (!m) return null;
  try {
    const raw = atob(m[1].replace(/\s/g, ''));
    return clean(parseLevel(fromBytes(Array.from(raw, c => c.charCodeAt(0)))));
  } catch (e) { return null; }
}

// A .k64 file is K64 text, one or more. A .kye file: the number of levels, then 23 lines for each.
export function fromFile(bytes) {
  const text = fromBytes(bytes), k64 = text.match(/K64_[A-Za-z0-9+/=\s]{1,20000}_K64/g);
  if (k64) return k64.slice(0, 2000).map(fromK64).filter(l => l);
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
  const count = parseInt(lines[0], 10);
  if (!(count > 0) || lines.length < 24) return [];
  const levels = [];
  for (let at = 1; at + 22 < lines.length && levels.length < Math.min(count, 2000); at += 23) levels.push(clean(parseLevel(lines.slice(at, at + 23).join('\n'))));
  return levels;
}

// Marks belong to the letters before them, and the two joiners to the scripts that need them. No system takes more than
// 255 bytes for a name.
export function fileName(name) {
  let out = '', room = 180;
  for (const c of name.replace(/[^\p{L}\p{M}\p{N}\u200c\u200d _-]/gu, '').trim()) if ((room -= toBytes(c).length) >= 0) out += c; else break;
  return out.trim() || 'level';
}

// The game only reads .kye files; its tests write them.
export const toFile = levels => [levels.length, ...levels.map(l => levelText({ ...l, options: null }).replace(/\n$/, ''))].join('\n').replace(/\n/g, '\r\n') + '\r\n';
