// Progress as a short text for the cookie: base64url of
//   version, last level + 1, then for each finished or skipped level: distance to the one before, time in 1/100 s, 0 if skipped
// as numbers of 7 bits a byte. The level numbers are the order of the built-in levels. Times on the present board of an altered level
// follow after a distance of FAR and a 0: the number of the level, the board (8 bytes), the time. Earlier versions of the game stop there.
// The levels passed with cheats are among those times, 64 levels at a time: the number of the group, a bit for each level (8 bytes), and a time of 0,
// for which earlier versions leave it out.
const FAR = 1000000;
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i, n = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0);
    s += ABC[n >> 18] + ABC[n >> 12 & 63] + (left > 1 ? ABC[n >> 6 & 63] : '') + (left > 2 ? ABC[n & 63] : '');
  }
  return s;
}

export function decode(text) {
  const out = [];
  let n = 0, bits = 0;
  for (const c of text) {
    const v = ABC.indexOf(c === '+' ? '-' : c === '/' ? '_' : c);
    if (v < 0) return null;
    n = (n << 6 | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) out.push(n >> (bits -= 8) & 255);
  }
  return out;
}

// best: { key: milliseconds }, skipped: a list of keys, boards: { 'key@board': milliseconds }, cheated: a list of keys
export function pack(best, last, keys, skipped = [], boards = {}, cheated = []) {
  const bytes = [1];
  const number = v => { while (v > 127) { bytes.push(v & 127 | 128); v = Math.floor(v / 128); } bytes.push(v); };
  number(keys.indexOf(last) + 1);
  const hundredths = ms => Math.min(0x7fffffff, Math.max(1, Math.ceil(ms / 10)));
  let before = -1;
  keys.forEach((key, n) => {
    const done = best[key] > 0;
    if (!done && !skipped.includes(key)) return;
    number(n - before - 1);
    number(done ? hundredths(best[key]) : 0);
    before = n;
  });
  const groups = new Map();
  keys.forEach((key, n) => {
    if (!cheated.includes(key)) return;
    const group = n >> 6, bits = groups.get(group) || Array(8).fill(0);
    bits[(n & 63) >> 3] |= 1 << (n & 7);
    groups.set(group, bits);
  });
  if (Object.keys(boards).length || groups.size) { number(FAR); number(0); }
  Object.keys(boards).forEach(name => {
    const at = name.lastIndexOf('@');
    number(keys.indexOf(name.slice(0, at)));
    for (let i = at + 1; i < name.length; i += 2) bytes.push(parseInt(name.substr(i, 2), 16));
    number(hundredths(boards[name]));
  });
  for (const [group, bits] of groups) {
    number(group);
    bytes.push(...bits);
    number(0);
  }
  return encode(bytes);
}

export function unpack(text, keys) {
  const bytes = decode(text || ''), best = {}, skipped = [], boards = {}, cheated = [];
  if (!bytes || bytes[0] !== 1) return null;
  let at = 1;
  const number = () => {
    let v = 0, scale = 1, b;
    do {
      if (at >= bytes.length || scale > 2 ** 35) throw new Error('short');
      b = bytes[at++];
      v += (b & 127) * scale;
      scale *= 128;
    } while (b > 127);
    return v;
  };
  try {
    const last = number();
    let n = -1;
    while (at < bytes.length) {
      n += number() + 1;
      const time = number() * 10;
      if (n >= FAR) {
        while (at < bytes.length) {
          const which = number(), eight = bytes.slice(at, at += 8), ms = number() * 10;
          if (!ms) cheated.push(...keys.slice(which * 64, which * 64 + 64).filter((key, i) => eight[i >> 3] >> (i & 7) & 1));
          else if (keys[which]) boards[`${keys[which]}@${eight.map(b => (b + 256).toString(16).slice(1)).join('')}`] = ms;
        }
        break;
      }
      if (n >= keys.length || time > 0x7fffffff) break;
      if (time) best[keys[n]] = time;
      else skipped.push(keys[n]);
    }
    return { best, skipped, boards, cheated, last: keys[last - 1] || null };
  } catch (e) {
    return { best, skipped, boards, cheated, last: null }; // whatever could be read is kept
  }
}
