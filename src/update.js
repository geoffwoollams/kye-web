// Finds out, while the game is open, whether the site has a newer version. Loading it is up to the game, at a moment when nothing is lost.
const OFTEN = 5 * 60e3, EVERY = 60 * 60e3; // ms: at most this often when somebody comes back, and at least this often otherwise
const NEXT = 'kye-next';

export class Update {
  // found: called once, when there is a newer version.
  constructor(found) {
    Object.assign(this, { found, ready: false, asked: Date.now() });
    this.mine = Array.from(document.querySelectorAll('script[src^="assets/"], link[rel=stylesheet]'), e => e.getAttribute('src') || e.getAttribute('href'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.look(OFTEN); });
    addEventListener('online', () => this.look(OFTEN));
    setInterval(() => this.look(EVERY), OFTEN);
  }

  async look(since) {
    if (this.ready || Date.now() - this.asked < since) return;
    this.asked = Date.now();
    try {
      const r = await fetch('./', { cache: 'no-cache' }), text = await r.text();
      if (this.ready || !r.ok || !text.includes('assets/main-') || this.mine.every(f => text.includes(f))) return;
      this.ready = true;
      this.found();
    } catch (e) { /* no connection */ }
  }

  // Starts the newer version, with this level if there is one. False: it can't now. Without a connection only a page that is kept
  // here comes back.
  load(key) {
    const kept = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!this.ready || (navigator.onLine === false && !kept)) return false;
    try { sessionStorage.setItem(NEXT, key || ''); } catch (e) { return false; }
    location.reload();
    return true;
  }
}

// The level with which this page goes on, or '' for the menu. null: it was opened by the player.
export function goesOn() {
  try {
    const key = sessionStorage.getItem(NEXT);
    sessionStorage.removeItem(NEXT);
    return key;
  } catch (e) { return null; }
}
