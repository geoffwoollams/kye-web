import { pack, unpack } from './progress.js';

// What is kept on this device: best times, the last level, settings and the player's own levels. The best times are
// written twice, to local storage and to a cookie, and read back from both.

const NAME = 'kye', COOKIE = 'kye_p', DAYS = 400;
const MAX = 0x7fffffff;
export const PER_SKIP = 5; // finished levels

const read = () => { try { return JSON.parse(localStorage.getItem(NAME)); } catch (e) { return null; } };
const cookie = () => { try { return (document.cookie.match(/(?:^|; )kye_p=([^;]*)/) || [])[1] || ''; } catch (e) { return ''; } };
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), v => (v + 256).toString(16).slice(1)).join('');
const folder = () => location.pathname.replace(/[^/]*$/, '');

// Asked for before anything else is there.
export const chosenLanguage = () => { const s = read(); return (s && s.settings && typeof s.settings.language === 'string' && s.settings.language) || ''; };

export const CHEATS = ['unlock', 'lives', 'god'];

export class Store {
  constructor(keys) {
    this.keys = keys;
    this.known = new Set(keys);
    this.best = {};
    this.skipped = [];  // the levels that a skip was used on, also those finished since
    this.last = null;   // { key, at }
    this.settings = {};
    this.mine = [];     // { name, text }
    this.owner = '';    // the account that the best times belong to
    this.imported = false;
    this.pid = '';
    this.age = '';      // changes when everything is erased, so that another tab doesn't bring it back
    this.refresh();
    const c = unpack(cookie(), keys);
    if (c) {
      // The cookie counts in hundredths, rounded up, so the exact time wins if both have it.
      this.merge(c.best, c.skipped);
      if (!this.last && c.last) this.last = { key: c.last, at: 0 };
    }
    if (!this.pid) this.pid = random();
    addEventListener('storage', e => { if (e.key === NAME) this.refresh(); });
  }

  // Takes over what is stored, which another tab may have changed.
  refresh() {
    const s = read();
    if (!s) return;
    if ((s.age || '') !== this.age) {
      this.best = {};
      this.skipped = [];
      this.last = null;
      this.age = String(s.age || '');
    }
    this.merge(s.best, s.skipped);
    if (s.last && this.known.has(s.last.key) && (!this.last || +s.last.at > this.last.at)) this.last = { key: s.last.key, at: +s.last.at || 0 };
    if (s.settings && typeof s.settings === 'object') {
      for (const k of Object.keys(this.settings)) if (!(k in s.settings)) delete this.settings[k];
      Object.assign(this.settings, s.settings);
    }
    if (Array.isArray(s.mine)) this.mine.splice(0, this.mine.length, ...s.mine.filter(l => l && typeof l.text === 'string' && typeof l.name === 'string'));
    this.owner = typeof s.owner === 'string' ? s.owner : '';
    this.imported = this.imported || !!s.imported;
    if (/^[0-9a-f]{32}$/.test(s.pid)) this.pid = s.pid;
  }

  // Keeps the lower time of each level, and every level that was skipped. Returns whether anything was new.
  merge(best, skipped) {
    let news = false;
    for (const key of Array.isArray(skipped) ? skipped : []) {
      if (!this.known.has(key) || this.skipped.includes(key)) continue;
      this.skipped.push(key);
      news = true;
    }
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

  // Every change goes through here. Returns whether it was stored; the cookie has only the best times and the skipped levels.
  change(what) {
    this.refresh();
    what();
    return this.write();
  }

  write() {
    const { best, skipped, last, settings, mine, owner, imported, pid, age } = this;
    let kept = true;
    try { localStorage.setItem(NAME, JSON.stringify({ best, skipped, last, settings, mine, owner, imported, pid, age })); } catch (e) { kept = false; }
    this.bake();
    return kept;
  }

  // Writes the cookie if it says something else, or always, so that it lasts longer again. Returns whether it did.
  bake(always) {
    const value = pack(this.best, this.last && this.last.key, this.keys, this.skipped);
    if (cookie() === value && !always) return false;
    try { document.cookie = `${COOKIE}=${value}; path=${folder()}; max-age=${DAYS * 86400}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`; } catch (e) { /* cookies are off */ }
    return cookie() === value;
  }

  finish(key, ms) {
    let better = false;
    this.change(() => { better = this.merge({ [key]: ms }); });
    // Asks not to be cleared when space runs out. Firefox would ask the player, and there it is rarely needed.
    if (navigator.storage && navigator.storage.persist && !/Firefox/.test(navigator.userAgent)) navigator.storage.persist().catch(() => {});
    return better;
  }

  played(key) { this.change(() => { this.last = { key, at: Date.now() }; }); }

  get finished() { return Object.keys(this.best).length; }

  // How many are left to use. Two devices without a connection can use more than there are.
  get skips() { return Math.max(0, Math.floor(this.finished / PER_SKIP) - this.skipped.length); }

  passed(key) { return !!this.best[key] || this.skipped.includes(key); }

  // A level that is neither finished nor skipped, and has one after it.
  canSkip(key) { return this.skips > 0 && this.known.has(key) && !this.passed(key) && key !== this.keys[this.keys.length - 1]; }

  // Returns whether it was skipped: another tab may have used the last one.
  skip(key) {
    let done = false;
    this.change(() => { if (this.canSkip(key)) done = this.merge(null, [key]); });
    return done;
  }

  // The cheats that are on. The main switch alone is none.
  get cheats() {
    const s = this.settings;
    return s.cheats ? CHEATS.filter(c => s[c]) : [];
  }

  // Whether there is a button for Autoplay. That alone marks nothing: only what Autoplay has played does.
  get goBack() { return !!(this.settings.cheats && this.settings.back); }
  get autoplay() { return !!(this.settings.cheats && this.settings.autoplay); }

  // The first level, the ones that were finished or skipped, and the one after each of those.
  unlocked(key) {
    const n = this.keys.indexOf(key);
    if (n >= 0 && this.cheats.includes('unlock')) return true;
    return n === 0 || (n > 0 && (this.passed(key) || this.passed(this.keys[n - 1])));
  }

  // The highest level that finishing and skipping levels has opened. The game starts there, whatever the cheats open.
  get highest() {
    return this.keys[Math.min(this.keys.reduce((open, k, n) => (this.passed(k) ? n + 1 : open), 0), this.keys.length - 1)];
  }

  // Leaves the settings and the player's own levels.
  clear() {
    this.refresh();
    this.best = {};
    this.skipped = [];
    this.last = null;
    this.owner = '';
    this.age = random();
    this.write();
  }
}

// The Unity version of the game keeps its saves in the browser's database, at the same address.
// Gives undefined if the browser doesn't answer.
export function readUnitySave() {
  return new Promise(resolve => {
    setTimeout(resolve, 2000);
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
