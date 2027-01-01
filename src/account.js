// The player's account. A guest needs none of this: every call may fail and the game goes on.
import { t } from './i18n.js';
import * as replays from './replay.js';
import { site, events } from './files.js';
import { toLink, clean } from './share.js';

// A browser that a program drives, as in tests, sends no events, replays or bug reports.
const driven = () => navigator.webdriver === true;

const API = 'api/';

export const NAMES = { google: 'Google', microsoft: 'Microsoft', discord: 'Discord' };

const sha256 = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');

// The same for a level wherever it comes from.
export const levelCode = level => toLink(clean(level));

export class Account {
  constructor(store) {
    this.store = store;
    this.user = null;
    this.providers = [];
    this.csrf = null;
    this.events = '';
    this.replays = false; // whether the server keeps replays
    this.views = []; // replays that were watched before it was known whether the server keeps them
    this.plays = []; // levels that were played before it was known whether there is a server
    this.waiting = []; // events that could not be sent yet
    this.reached = false;
    this.busy = null;
    this.timer = 0;
    this.tries = 0; // how often the server gave no answer
    this.changed = () => {};
  }

  // The server calls somebody without a name Player.
  get called() { return this.user.name === 'Player' ? t('Player') : this.user.name; }

  // One at a time.
  load() {
    if (!this.asking) this.asking = this.ask().finally(() => { this.asking = null; });
    return this.asking;
  }

  // Without an answer the server is asked again: soon, then less often, and when the player comes back to the page.
  // Until then nobody can tell whether the player is signed in.
  again() {
    clearTimeout(this.next);
    this.next = setTimeout(() => this.load(), [3, 10, 30][this.tries++] * 1000 || 60e3);
    if (this.listens) return;
    this.listens = true;
    document.addEventListener('visibilitychange', () => { if (!this.reached && !document.hidden) this.load(); });
  }

  async ask() {
    if (site) {
      // No server part, only a place for the events.
      Object.assign(this, { events: driven() ? '' : events, reached: true });
      return this.flush();
    }
    try {
      const r = await fetch(API + 'session.php', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
      if (!r || r.status >= 500) {
        this.again();
        throw new Error('no answer');
      }
      clearTimeout(this.next);
      this.tries = 0;
      if (!r.ok || !/json/.test(r.headers.get('content-type'))) {
        this.store.bake(true); // no server part that would send it back
        throw new Error('no server');
      }
      const s = await r.json();
      this.user = s.user || null;
      this.providers = Array.isArray(s.providers) ? s.providers.filter(p => NAMES[p]) : [];
      this.csrf = s.csrf || null;
      this.events = typeof s.events === 'string' && !driven() ? s.events : '';
      this.replays = s.replays === true && !driven();
      this.reached = true;
      this.flush();
      for (const v of this.views.splice(0)) this.watched(...v);
      for (const l of this.plays.splice(0)) this.playedLevel(l);
      this.forget();
      // The answer brought the cookie back as it was when it was asked.
      if (this.store.bake()) this.later();
    } catch (e) { this.reached = false; }
    this.changed();
    if (this.user) await this.sync();
  }

  // Whose progress is on this device? Somebody else's is not mixed into this account.
  own() {
    const { store, user } = this;
    if (store.owner && store.owner !== user.id) store.clear();
    if (store.owner !== user.id) store.change(() => { store.owner = user.id; });
  }

  signIn(provider, link) { location.href = `${API}login.php?provider=${provider}${link ? '&link=1' : ''}`; }

  async post(name, body, again = true) {
    const r = await fetch(API + name + '.php', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-CSRF': this.csrf || '' }, body: JSON.stringify(body || {}),
    });
    if ((r.status === 401 || r.status === 403) && again) {
      // Another tab may have signed in or out.
      const s = await (await fetch(API + 'session.php', { credentials: 'same-origin', cache: 'no-store' })).json(), before = this.user;
      this.user = s.user || null;
      this.csrf = s.csrf || null;
      this.changed();
      if (this.user && before && this.user.id === before.id) return this.post(name, body, false);
    }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'http ' + r.status);
    return r.json();
  }

  // Sends everything and takes over what the account has. The lower time of each level and board is kept on both sides,
  // so it doesn't matter how often this happens or which device is first.
  sync() {
    if (!this.user) return Promise.resolve(false);
    if (this.busy) { this.more = true; return this.busy; }
    this.busy = (async () => {
      let ok = false;
      try {
        do {
          this.more = false;
          this.own();
          const { best, boards, last, skipped, cheated } = this.store;
          const r = await this.post('sync', { levels: { ...best, ...boards }, skipped, cheated, last: last && last.at ? last : null });
          this.store.change(() => {
            const now = this.store.last;
            this.store.merge(r.levels, r.skipped, r.cheated);
            if (r.last && this.store.known.has(r.last.key) && (!now || r.last.at > now.at)) this.store.last = r.last;
          });
          ok = true;
        } while (this.more);
      } catch (e) { ok = false; }
      this.busy = null;
      this.changed();
      return ok;
    })();
    return this.busy;
  }

  later() {
    clearTimeout(this.timer);
    if (this.user) this.timer = setTimeout(() => this.sync(), 1500);
    // A browser may keep a cookie longer if the server has sent it.
    else if (this.reached) this.timer = setTimeout(() => this.load(), 4000);
  }

  // Afterwards this device starts from the beginning; the account keeps the progress.
  async signOut(everywhere) {
    if (!await this.sync()) return false;
    await this.post('logout', { everywhere: !!everywhere });
    this.report('user_signedout', { reason: everywhere ? 'everywhere' : 'this device' });
    this.gone();
    return true;
  }

  async remove() {
    await this.post('delete', { confirm: 'delete' });
    this.report('account_deleted');
    this.user = null; // progress stays on this device
    this.store.change(() => { this.store.owner = ''; });
    this.csrf = null;
    this.changed();
  }

  async unlink(provider) {
    await this.post('unlink', { provider });
    await this.load();
  }

  gone() {
    this.user = null;
    this.csrf = null;
    this.store.clear();
    this.changed();
  }

  // Events wait until the server has said where they go, or until there is a connection again. Until then it isn't
  // known either whether the player is signed in.
  report(event, data) {
    if (this.reached && !this.events) return;
    const known = this.reached || this.user;
    if (this.waiting.push({ pid: this.store.pid, event, version: VERSION, ...data, ...(site && { platform: 'Offline HTML' }), ...(known && this.who()) }) > 50) this.waiting.shift();
    if (this.reached) this.flush();
  }

  who() { return { signedin: !!this.user, ...(this.user && this.user.mark && { account: this.user.mark }) }; }

  flush() {
    const list = this.waiting;
    this.waiting = [];
    if (!this.events) return;
    for (const one of list) {
      const all = 'signedin' in one ? one : { ...this.who(), ...one };
      // A file is no site: it can only send, without reading the answer.
      fetch(this.events, { method: 'POST', keepalive: true, credentials: 'omit', ...(site ? { mode: 'no-cors' } : { headers: { 'Content-Type': 'application/json' } }), body: JSON.stringify(all) })
        .catch(() => { if (this.waiting.length < 50) this.waiting.push(all); });
    }
  }

  // What has to do with replays needs no account either. The browser's number says whether it is the same player.
  async replayPost(name, data, seconds = 15, credentials = 'omit') {
    const r = await fetch(API + name + '.php', { method: 'POST', credentials, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: this.store.pid, ...data }), signal: AbortSignal.timeout(seconds * 1000) });
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }

  // The site keeps a replay that is kept here, under a short number for links. Gives the number, or nothing if it can't be had now.
  async saveReplay(code, name) {
    const had = replays.numberOf(code);
    if (had || !this.replays || code.length > 60000) return had;
    try {
      const { id } = await this.replayPost('save', { replay: code, name }, 8);
      if (!replays.isNumber(id)) return undefined;
      if (replays.setNumber(code, id)) {
        replays.setGone(replays.gone().filter(i => i !== id)); // deleted before, and saved again
        return id;
      }
      this.unsaveReplay(id); // deleted here in the meantime
    } catch (e) { /* the link can hold the replay itself */ }
    return undefined;
  }

  unsaveReplay(id) {
    replays.setGone([...replays.gone().filter(i => i !== id), id]);
    return this.forget();
  }

  // Without a connection this waits until there is one.
  async forget() {
    if (!this.replays) return;
    for (const id of replays.gone()) {
      try { await this.replayPost('unsave', { id }); } catch (e) { return; }
      replays.setGone(replays.gone().filter(i => i !== id));
    }
  }

  async savedReplay(id) {
    if (site) return null;
    try {
      const r = await fetch(API + 'saved.php?id=' + id, { credentials: 'omit', signal: AbortSignal.timeout(15000) }), { replay } = await r.json();
      return r.ok && typeof replay === 'string' ? replay : null;
    } catch (e) { return null; }
  }

  // The site counts how often the replays it keeps are watched.
  async watched(code, key) {
    if (!this.reached) { if (this.views.push([code, key]) > 20) this.views.shift(); return; }
    if (!this.replays) return;
    try {
      await this.replayPost('watched', { hash: await sha256(code), key }, 15, 'same-origin');
    } catch (e) { /* not counted */ }
  }

  // The levels in the account: { id, text, share: whether others may see it }, the newest first. change: { save: text, share, id: the one it replaces } or { delete: id }.
  async levels(change) {
    const { levels } = await this.post('levels', change);
    if (!Array.isArray(levels)) throw new Error('no levels');
    return levels.filter(l => l && Number.isInteger(l.id) && typeof l.text === 'string');
  }

  // A level for the page of community levels, from somebody without an account.
  async shareLevel(level) {
    if (driven()) throw new Error('driven');
    await this.replayPost('share', { level: levelCode(level) });
  }

  // The site counts how often the levels it keeps are played. It is told only the hash, which says nothing about any other level.
  async playedLevel(level) {
    if (site || driven()) return;
    if (!this.reached) { if (this.plays.push(level) > 20) this.plays.shift(); return; }
    try { await this.replayPost('played', { hash: await sha256(levelCode(level)) }, 15, 'same-origin'); } catch (e) { /* not counted */ }
  }

  // The server keeps the fastest ones of each level.
  sendReplay(replay) {
    if (!this.replays || replay.length > 60000) return;
    fetch(API + 'replay.php', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: this.store.pid, replay }) }).catch(() => {});
  }

  // Works without an account. Throws an error with the server's word for it.
  async complain(report) {
    if (driven()) throw new Error('driven');
    const r = await fetch(API + 'report.php', { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok || !answer.ok) throw new Error(answer.error || 'http ' + r.status);
  }
}

// What the player uses, in a few words.
export function machine() {
  const a = navigator.userAgent, find = list => { for (const [name, look] of list) { const m = look.exec(a); if (m) return name + (m[1] ? ' ' + m[1].replace(/_/g, '.') : ''); } return 'Unknown'; };
  return {
    os: find([['Windows', /Windows/], ['Android', /Android ?([\d.]*)/], ['iOS', /(?:iPhone|iPad|iPod).*? OS ([\d_]+)/], ['macOS', /Mac OS X/], ['ChromeOS', /CrOS/], ['Linux', /Linux/]]),
    browser: find([['Edge', /Edg\w*\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Samsung Internet', /SamsungBrowser\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]]),
  };
}
