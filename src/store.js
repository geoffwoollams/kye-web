import { pack, unpack } from './progress.js';

// What is kept on this device: best times, the last level, settings and the player's own levels. The best times are
// written twice, to local storage and to a cookie, and read back from both.

const NAME = 'kye', COOKIE = 'kye_p', DAYS = 400;
const MAX = 0x7fffffff;

const read = () => { try { return JSON.parse(localStorage.getItem(NAME)) || {}; } catch (e) { return {}; } };
const cookie = () => { try { return (document.cookie.match(/(?:^|; )kye_p=([^;]*)/) || [])[1] || ''; } catch (e) { return ''; } };
export const folder = () => location.pathname.replace(/[^/]*$/, '');

export class Store {
  constructor(keys) {
    this.keys = keys;
    this.known = new Set(keys);
    const s = read();
    this.best = {};
    this.last = null; // { key, at }
    this.settings = s.settings && typeof s.settings === 'object' ? s.settings : {};
    this.mine = Array.isArray(s.mine) ? s.mine.filter(l => l && typeof l.text === 'string') : [];
    this.imported = !!s.imported;
    this.pid = /^[0-9a-f]{32}$/.test(s.pid) ? s.pid : '';
    this.merge(s.best);
    if (s.last && this.known.has(s.last.key)) this.last = { key: s.last.key, at: +s.last.at || 0 };
    const c = unpack(cookie(), keys);
    if (c) {
      // The cookie counts in hundredths, rounded up, so the exact time wins if both have it.
      this.merge(c.best);
      if (!this.last && c.last) this.last = { key: c.last, at: 0 };
    }
    if (!this.pid) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      this.pid = Array.from(b, v => (v + 256).toString(16).slice(1)).join('');
    }
    // Another tab may have finished something.
    addEventListener('storage', e => { if (e.key === NAME) this.merge(read().best); });
  }

  // Keeps the lower time of each level. Returns whether anything was new.
  merge(best) {
    let news = false;
    if (best && typeof best === 'object') {
      for (const key of Object.keys(best)) {
        const t = Math.floor(best[key]);
        if (!this.known.has(key) || !(t > 0 && t <= MAX) || (this.best[key] && this.best[key] <= t)) continue;
        this.best[key] = t;
        news = true;
      }
    }
    return news;
  }

  save() {
    // What another tab wrote since is kept too.
    this.merge(read().best);
    const { best, last, settings, mine, imported, pid } = this;
    let kept = true;
    try { localStorage.setItem(NAME, JSON.stringify({ best, last, settings, mine, imported, pid })); } catch (e) { kept = false; }
    this.bake(pack(best, last && last.key, this.keys));
    return kept || cookie() !== '';
  }

  bake(value) {
    try { document.cookie = `${COOKIE}=${value}; path=${folder()}; max-age=${value ? DAYS * 86400 : 0}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`; } catch (e) { /* cookies are off */ }
  }

  finish(key, ms) {
    const better = this.merge({ [key]: ms });
    this.save();
    return better;
  }

  played(key) {
    this.last = { key, at: Date.now() };
    this.save();
  }

  // The first level, the ones that were finished, and the one after each of those.
  unlocked(key) {
    const n = this.keys.indexOf(key);
    return n <= 0 || !!this.best[key] || !!this.best[this.keys[n - 1]];
  }

  // Leaves the settings and the player's own levels.
  clear() {
    this.best = {};
    this.last = null;
    try { localStorage.removeItem(NAME); } catch (e) { /* nothing to remove */ }
    this.save();
  }
}

// The Unity version of the game keeps its saves in the browser's database, at the same address.
export function readUnitySave() {
  return new Promise(resolve => {
    if (!window.indexedDB) return resolve(null);
    const request = indexedDB.open('/idbfs');
    request.onerror = request.onblocked = () => resolve(null);
    // It isn't there: don't make one.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => {
      const db = request.result, found = { best: {}, last: null, pid: '' };
      const done = value => { db.close(); resolve(value); };
      if (!db.objectStoreNames.contains('FILE_DATA')) return done(null);
      let any = false;
      const walk = db.transaction('FILE_DATA', 'readonly').objectStore('FILE_DATA').openCursor();
      walk.onerror = () => done(null);
      walk.onsuccess = () => {
        const at = walk.result;
        if (!at) return done(any ? found : null);
        if (/\/settings\.v3\.json$/.test(String(at.key)) && at.value && at.value.contents) {
          try {
            const save = JSON.parse(new TextDecoder().decode(at.value.contents));
            for (const r of save.LevelRecords || []) {
              const key = String(r.LevelName).trim().toLowerCase(), ms = Math.round(r.BestTime * 1000);
              if (ms > 0 && (!found.best[key] || ms < found.best[key])) found.best[key] = ms;
            }
            found.last = String(save.LastLevelPlayed || '').trim().toLowerCase() || found.last;
            if (/^[0-9a-f]{32}$/.test(save.PlayerID)) found.pid = save.PlayerID;
            any = true;
          } catch (e) { /* not a save that can be read */ }
        }
        at.continue();
      };
    };
  });
}
