// Progress as a short text for the cookie: base64url of
//   version, last level + 1, then for each finished or skipped level: distance to the one before, time in 1/100 s, 0 if skipped
// as numbers of 7 bits a byte. The level numbers are the order of the built-in levels.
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

// best: { key: milliseconds }, skipped: a list of keys
export function pack(best, last, keys, skipped = []) {
  const bytes = [1];
  const number = v => { while (v > 127) { bytes.push(v & 127 | 128); v = Math.floor(v / 128); } bytes.push(v); };
  number(keys.indexOf(last) + 1);
  let before = -1;
  keys.forEach((key, n) => {
    const done = best[key] > 0;
    if (!done && !skipped.includes(key)) return;
    number(n - before - 1);
    number(done ? Math.min(0x7fffffff, Math.max(1, Math.ceil(best[key] / 10))) : 0);
    before = n;
  });
  return encode(bytes);
}

export function unpack(text, keys) {
  const bytes = decode(text || ''), best = {}, skipped = [];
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
      if (n >= keys.length || time > 0x7fffffff) break;
      if (time) best[keys[n]] = time;
      else skipped.push(keys[n]);
    }
    return { best, skipped, last: keys[last - 1] || null };
  } catch (e) {
    return { best, skipped, last: null }; // whatever could be read is kept
  }
}
