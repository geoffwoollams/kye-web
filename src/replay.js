import { STEPS_PER_SECOND, World } from './engine/world.js';
import { encode, decode } from './progress.js';
import { toLink, fromLink, toBytes, fromBytes } from './share.js';

// A replay is the level, the seed of the random numbers and what was pressed in each step. The same rules make the same
// game of it again. As text it is KYR_…_KYR around base64url of:
//   1, flags (1: won, 2: cheats, 4: Autoplay, 8: went back, both always with 2), the seed (4 bytes), steps, when it was played (Unix
//   seconds), then the version of the game, the key of a built-in level or nothing, and the level as in a link, each after
//   its length, then the input.
// The input is a list of: a byte with x + 1 + 3 * (y + 1), 16 new press, 32 pointer, 64 god mode, 128 unlimited lives;
// for the pointer two more with x, y * 32, 1024 click, 2048 follow or stop; and how many steps it lasts.
// Numbers have 7 bits a byte, the lowest first.

const LONGEST = 200000; // bytes of input

export function seeded(seed) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  // seeded(state) goes on from there.
  return { int: (min, max) => min + Math.floor(next() * (max - min)), float: (min, max) => min + next() * (max - min), get state() { return s >>> 0; } };
}

export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] || 1;
export const milliseconds = steps => Math.max(1, Math.round(steps * 1000 / STEPS_PER_SECOND));

const number = (bytes, v) => { while (v > 127) { bytes.push(v % 128 + 128); v = Math.floor(v / 128); } bytes.push(v); };

export class Recorder {
  constructor(seed) {
    this.seed = seed;
    this.bytes = [];
    this.look = this.where = -1;
    this.run = 0;
    this.auto = false; // whether Autoplay had a part in it
    this.back = false; // whether some of the game was taken back
  }

  // Called before each step with what the world is given.
  add({ x, y, down, pointer }, world) {
    const points = pointer && (pointer.click || pointer.toggle || world.follow), cell = v => Math.min(31, Math.max(0, v | 0));
    const look = x + 1 + 3 * (y + 1) | (down ? 16 : 0) | (points ? 32 : 0) | (world.god ? 64 : 0) | (world.endless ? 128 : 0);
    const where = points ? cell(pointer.x) | cell(pointer.y) << 5 | (pointer.click ? 1024 : 0) | (pointer.toggle ? 2048 : 0) : -1;
    if (look !== this.look || where !== this.where) {
      this.flush();
      this.look = look;
      this.where = where;
    }
    this.run++;
  }

  flush() {
    if (this.run && this.bytes.length < LONGEST) {
      this.bytes.push(this.look);
      if (this.where >= 0) this.bytes.push(this.where & 255, this.where >> 8);
      number(this.bytes, this.run);
    }
    this.run = 0;
  }

  // Takes the last steps back: gives the world as it was then, and goes on from there. Nothing if the game was too long to keep.
  goBack(steps, world) {
    this.flush();
    if (this.bytes.length >= LONGEST) return null;
    const player = new Player({ input: this.bytes }), upTo = Math.max(0, world.elapsed - steps), before = new World(world.level, seeded(this.seed));
    this.bytes = [];
    this.look = this.where = -1;
    while (before.elapsed < upTo) {
      const now = player.next();
      before.god = now.god;
      before.endless = now.endless;
      this.add(now, before);
      before.step(now);
    }
    this.back = before.cheated = true;
    return before;
  }

  // The replay, or nothing if the game was too long to keep.
  done(world, key) {
    this.flush();
    if (this.bytes.length >= LONGEST) return null;
    return { seed: this.seed, won: world.state === 'complete', cheated: world.cheated || this.auto || this.back, auto: this.auto, back: this.back, steps: world.elapsed, at: Math.floor(Date.now() / 1000), version: VERSION, key: key || '', level: world.level, input: this.bytes };
  }
}

// Gives the input of a replay step by step, and nothing at its end.
export class Player {
  constructor(replay) {
    this.bytes = replay.input;
    this.at = this.run = 0;
  }

  next() {
    const { bytes } = this;
    if (!this.run) {
      if (this.at >= bytes.length) return null;
      const look = bytes[this.at++];
      let pointer;
      if (look & 32) {
        const where = bytes[this.at++] | bytes[this.at++] << 8;
        pointer = { x: where & 31, y: where >> 5 & 31, click: !!(where & 1024), toggle: !!(where & 2048) };
      }
      let scale = 1, b;
      do {
        b = bytes[this.at++];
        this.run += (b & 127) * scale;
        scale *= 128;
      } while (b > 127 && scale < 2 ** 35);
      if (!(this.run > 0)) { this.run = 0; this.at = bytes.length; return null; }
      this.now = { x: (look & 15) % 3 - 1, y: Math.min(2, Math.floor((look & 15) / 3)) - 1, down: !!(look & 16), pointer, god: !!(look & 64), endless: !!(look & 128) };
    }
    this.run--;
    return this.now;
  }
}

// Which cheats were on in any of its steps.
export function cheats(replay) {
  const player = new Player(replay), used = { god: false, endless: false };
  for (let now = player.next(); now; now = player.next()) {
    used.god ||= now.god;
    used.endless ||= now.endless;
    player.run = 0; // the rest of the same input says the same
  }
  return used;
}

export function toCode(r) {
  const bytes = [1, (r.won ? 1 : 0) | (r.cheated || r.auto || r.back ? 2 : 0) | (r.auto ? 4 : 0) | (r.back ? 8 : 0), r.seed >>> 24, r.seed >>> 16 & 255, r.seed >>> 8 & 255, r.seed & 255];
  number(bytes, r.steps);
  number(bytes, r.at);
  for (const part of [toBytes(r.version), toBytes(r.key), decode(toLink(r.level))]) { number(bytes, part.length); bytes.push(...part); }
  return encode(bytes.concat(r.input));
}

export function fromCode(code) {
  if (code.length > 400000) return null;
  const bytes = decode(code);
  if (!bytes || bytes[0] !== 1 || bytes.length < 12) return null;
  let at = 6;
  const count = () => { let v = 0, scale = 1, b; do { b = bytes[at++]; v += (b & 127) * scale; scale *= 128; } while (b > 127 && scale < 2 ** 42); return v; };
  const part = () => { const n = count(), p = bytes.slice(at, at + n); at += n; return p; };
  const steps = count(), when = count(), version = fromBytes(part()).slice(0, 20), key = fromBytes(part()).slice(0, 64), level = fromLink(encode(part()));
  if (!level || !(steps > 0) || at >= bytes.length) return null;
  return { seed: (bytes[2] << 24 | bytes[3] << 16 | bytes[4] << 8 | bytes[5]) >>> 0, won: !!(bytes[1] & 1), cheated: !!(bytes[1] & 14), auto: !!(bytes[1] & 4), back: !!(bytes[1] & 8), steps, at: when, version, key, level, input: bytes.slice(at) };
}

// Files hold it like this: KYR_…_KYR.
export function fromText(text) {
  const m = /^KYR_([\w-]+)_KYR$/.exec(text.trim());
  return m && fromCode(m[1]);
}

// ---- What is kept in this browser, apart from the rest so that it can't crowd out the progress -------------------------

const NAME = 'kye_replays', ROOM = 1200000;
export const kept = () => {
  try { return JSON.parse(localStorage.getItem(NAME)).filter(r => r && typeof r.code === 'string' && typeof r.name === 'string'); } catch (e) { return []; }
};
const write = list => { try { localStorage.setItem(NAME, JSON.stringify(list)); return true; } catch (e) { return false; } };

// The number of a replay that is kept on the site, in place of the replay itself in a link.
export const isNumber = code => /^[A-Za-z0-9]{10}$/.test(code);
export const numberOf = code => (kept().find(k => k.code === code) || {}).id;
// Returns whether the replay is still kept here.
export function setNumber(code, id) {
  const list = kept(), k = list.find(k => k.code === code);
  if (k) k.id = id;
  return !!k && write(list);
}

// Those that were deleted here and have to go from the site too.
const GONE = 'kye_replays_gone';
export const gone = () => { try { return JSON.parse(localStorage.getItem(GONE)).filter(isNumber); } catch (e) { return []; } };
export const setGone = list => { try { if (list.length) localStorage.setItem(GONE, JSON.stringify(list)); else localStorage.removeItem(GONE); } catch (e) { /* no storage */ } };

// Returns whether it was kept.
export function keep(r) {
  const code = toCode(r), list = kept();
  if (list.some(k => k.code === code)) return true;
  list.unshift({ key: r.key, name: r.level.name, won: r.won, cheated: r.cheated, steps: r.steps, at: r.at, code });
  return list.reduce((n, k) => n + k.code.length, 0) < ROOM && write(list);
}
export const drop = code => write(kept().filter(k => k.code !== code));
