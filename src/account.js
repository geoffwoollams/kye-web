// The player's account. A guest needs none of this: every call may fail and the game goes on.
const API = 'api/';

export const NAMES = { google: 'Google', microsoft: 'Microsoft', discord: 'Discord' };

export class Account {
  constructor(store) {
    this.store = store;
    this.user = null;
    this.providers = [];
    this.csrf = null;
    this.events = '';
    this.reached = false;
    this.busy = null;
    this.timer = 0;
    this.changed = () => {};
  }

  async load() {
    try {
      const r = await fetch(API + 'session.php', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok || !/json/.test(r.headers.get('content-type'))) throw new Error('no server');
      const s = await r.json();
      this.user = s.user || null;
      this.providers = Array.isArray(s.providers) ? s.providers.filter(p => NAMES[p]) : [];
      this.csrf = s.csrf || null;
      this.events = typeof s.events === 'string' ? s.events : '';
      this.reached = true;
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

  // Sends everything and takes over what the account has. The lower time of each level is kept on both sides,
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
          const { best, last } = this.store;
          const r = await this.post('sync', { levels: best, last: last && last.at ? last : null });
          this.store.change(() => {
            const now = this.store.last;
            this.store.merge(r.levels);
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
    this.gone();
    return true;
  }

  async remove() {
    await this.post('delete', { confirm: 'delete' });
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

  report(event, data) {
    if (!this.events) return;
    try {
      fetch(this.events, { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pid: this.store.pid, event, version: VERSION, ...data }) }).catch(() => {});
    } catch (e) { /* not important */ }
  }
}
