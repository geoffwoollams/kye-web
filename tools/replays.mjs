// Plays the replays that the server collected and says which of them are real.
// In, or in the file named: lines of id, tab, replay (mariadb -N -e 'SELECT id, replay FROM replays WHERE verified = 0 AND hidden = 0').
// Out: SQL that marks those that end as they say and takes the others out. Nothing here touches a database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { World } from '../src/engine/world.js';
import { fromCode, seeded, Player } from '../src/replay.js';

// Won without cheats, at the step that it says.
function real(r) {
  if (!r || !r.won || r.cheated) return false;
  const world = new World(r.level, seeded(r.seed)), player = new Player(r);
  for (let now; world.state === 'playing' && world.elapsed < r.steps && (now = player.next());) {
    world.god = now.god;
    world.endless = now.endless;
    world.step(now);
  }
  return world.state === 'complete' && world.elapsed === r.steps && !world.cheated;
}

const out = [];
let good = 0, bad = 0;
for (const line of fs.readFileSync(process.argv[2] || 0, 'utf8').split('\n')) {
  const m = /^(\d+)\t([\w-]+)\r?$/.exec(line);
  if (!m) continue;
  // Only as long as the row still holds this replay.
  const same = (n = '') => `${n}id = ${m[1]} AND ${n}verified = 0 AND SHA2(${n}replay, 256) = '${crypto.createHash('sha256').update(m[2]).digest('hex')}'`;
  let ok = false;
  try { ok = real(fromCode(m[2])); } catch (e) { /* not a game */ }
  if (ok) {
    good++;
    // It takes the place of the one of the same player that was checked before.
    out.push(`DELETE o FROM replays o JOIN replays n ON n.level_key = o.level_key AND n.board = o.board AND n.player = o.player WHERE o.verified = 1 AND ${same('n.')};`,
      `UPDATE replays SET verified = 1 WHERE ${same()};`);
  } else {
    bad++;
    out.push(`UPDATE replays SET hidden = 1 WHERE ${same()};`);
  }
}
console.log(`-- ${good} real, ${bad} not\nSTART TRANSACTION;\n${out.join('\n')}\nCOMMIT;`);
