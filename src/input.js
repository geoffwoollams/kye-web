import { UP, DOWN, LEFT, RIGHT } from './engine/keys.js';

// Keyboard, controller, mouse and touch. Everything ends up as directions held and pressed, a pointer, and named buttons.

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW', 'Numpad8'], down: ['ArrowDown', 'KeyS', 'Numpad2'], left: ['ArrowLeft', 'KeyA', 'Numpad4'], right: ['ArrowRight', 'KeyD', 'Numpad6'],
  restart: ['KeyR'], next: ['KeyN'], previous: ['KeyP'], pause: ['Escape'],
};
const SIGNS = new Map([['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowLeft', '←'], ['ArrowRight', '→'], ['Escape', 'Esc']]);

// What is printed on a key. printed: { code: the character it types }. Where letters of another script are typed, the key
// has the Latin one as well, which the help speaks of; and digits are printed on keys that type something else.
export function keyName(code, printed = {}) {
  const typed = Object.prototype.hasOwnProperty.call(printed, code) ? String(printed[code]) : '', big = typed.toUpperCase();
  const plain = SIGNS.get(code) || code.replace(/^Key|^Digit/, '').replace('Numpad', 'Num ');
  if ([...typed].length !== 1 || !typed.trim() || SIGNS.has(code) || /^(Digit|Numpad)/.test(code)) return plain;
  if (/^Key/.test(code) && /\p{L}/u.test(typed) && !/\p{Script=Latin}/u.test(typed)) return plain;
  return [...big].length === 1 ? big : typed;
}

// Whether a key with Ctrl is meant for this letter: the one it types, or its place where letters of another script are typed.
export function isLetter({ code, key }, letter) {
  if (/\p{L}/u.test(key) && !/\p{Script=Latin}/u.test(key)) return code === 'Key' + letter;
  return key.toUpperCase() === letter;
}

const DIRECTIONS = { up: UP, down: DOWN, left: LEFT, right: RIGHT };
// Two directions at once: the sideways one wins.
const DIAGONAL = { Numpad7: [UP, LEFT], Numpad9: [UP, RIGHT], Numpad1: [DOWN, LEFT], Numpad3: [DOWN, RIGHT] };
const SWIPE = 0.05; // of the width of the window

// Some browsers do not say what kind of pointer it is.
const isMouse = e => e.pointerType !== 'touch' && e.pointerType !== 'pen';

// Safari, and every browser on an iPhone, can zoom in on quick taps even where touch-action says not to.
export function calm(element, ...types) {
  for (const type of types) element.addEventListener(type, e => { if (e.cancelable && !e.target.closest('button')) e.preventDefault(); }, { passive: false });
}

// Two fingers zoom nowhere in the game. Only Safari and its like have the gesture events; they don't go by the page's own word.
export function still() {
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, e => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
}

export class Input {
  constructor(keys) {
    this.setKeys(keys);
    this.sources = {}; // name of a key, button or finger -> bits of the directions it holds
    this.pressed = 0;
    this.pointer = { x: 0, y: 0, click: false, toggle: false };
    this.onButton = () => {};     // restart, next, previous, pause
    this.onMenu = () => {};       // a direction, 'ok', 'back', 'menu' and so on, while a menu is open
    this.playing = () => false;
    this.toCell = () => ({ x: 0, y: 0 });
    this.pads = 0;
    this.padState = {};
    this.layout = {}; // code -> character, if the browser knows the keyboard
    this.typed = {};  // the same, from the keys that were pressed, where it isn't what the code says
    this.onTyped = () => {};
  }

  nameOf(code) { return keyName(code, { ...this.typed, ...this.layout }); }

  async askLayout() {
    try { this.layout = Object.fromEntries(await navigator.keyboard.getLayoutMap()); } catch (e) { /* this browser doesn't tell */ }
  }

  learn({ code, key, ctrlKey, metaKey, altKey, shiftKey }) {
    if (!code || ctrlKey || metaKey || altKey || [...key].length !== 1 || (shiftKey && !/\p{L}/u.test(key))) return;
    const name = keyName(code, { [code]: key }), known = keyName(code, this.typed);
    if (name === known) return;
    if (name === keyName(code)) delete this.typed[code];
    else this.typed[code] = name;
    this.onTyped();
  }

  setKeys(keys) {
    this.map = {};
    for (const action in DEFAULT_KEYS) for (const code of (keys && keys[action]) || DEFAULT_KEYS[action]) this.map[code] = action;
  }

  get held() {
    let bits = 0;
    for (const s in this.sources) bits |= this.sources[s];
    return bits;
  }

  hold(source, bits) {
    const old = this.sources[source] || 0;
    this.pressed |= bits & ~old;
    if (bits) this.sources[source] = bits;
    else delete this.sources[source];
  }

  // Keys and sticks that are held go on counting in the next level. all: forget them too.
  release(all) {
    for (const s in this.sources) if (all || s === 'finger' || s === 'thumb') delete this.sources[s];
    this.pressed = 0;
    this.pointer.click = this.pointer.toggle = false;
    this.finger = null;
  }

  // Taken once for each step.
  take() {
    const r = { held: this.held, pressed: this.pressed, pointer: { ...this.pointer } };
    this.pressed = 0;
    this.pointer.click = this.pointer.toggle = false;
    return r;
  }

  attach(board) {
    addEventListener('keydown', e => this.learn(e), true);
    addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const bits = DIAGONAL[e.code] && !this.map[e.code] ? DIAGONAL[e.code].reduce((b, d) => b | 1 << d, 0) : 0;
      const action = this.map[e.code];
      if (!bits && !action) return;
      if (!this.playing()) {
        const way = bits || (action in DIRECTIONS ? 1 << DIRECTIONS[action] : 0);
        if (way && !e.repeat && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) this.sources[e.code] = way;
        return;
      }
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (e.repeat) return;
      if (bits) this.hold(e.code, bits);
      else if (action in DIRECTIONS) this.hold(e.code, 1 << DIRECTIONS[action]);
      else this.onButton(action);
    });
    addEventListener('keyup', e => (e.key === 'Meta' ? this.release(true) : this.hold(e.code, 0)));
    addEventListener('blur', () => this.release(true));

    // Mouse: a click is one step that way, the right button makes Kye follow. Touch: a tap is one step, and a finger
    // that slides is held like a key, in the direction of its last move.
    calm(board, 'touchstart', 'touchend');
    board.addEventListener('contextmenu', e => e.preventDefault());
    board.addEventListener('pointerdown', e => {
      if (!this.playing()) return;
      e.preventDefault();
      if (isMouse(e)) {
        Object.assign(this.pointer, this.toCell(e.clientX, e.clientY));
        if (e.button === 0) this.pointer.click = true;
        if (e.button === 2) this.pointer.toggle = true;
        return;
      }
      if (this.finger) return;
      this.finger = { id: e.pointerId, x: e.clientX, y: e.clientY, slid: false, at: e.timeStamp };
    });
    addEventListener('pointermove', e => {
      if (isMouse(e)) {
        if (this.playing()) Object.assign(this.pointer, this.toCell(e.clientX, e.clientY));
        return;
      }
      const f = this.finger;
      if (!f || f.id !== e.pointerId) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y, way = Math.min(48, Math.max(14, innerWidth * SWIPE));
      if (Math.max(Math.abs(dx), Math.abs(dy)) < way) return;
      const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? RIGHT : LEFT) : dy > 0 ? DOWN : UP;
      f.slid = true;
      f.x = e.clientX;
      f.y = e.clientY;
      this.hold('finger', 1 << d);
    });
    const up = e => {
      const f = this.finger;
      if (!f || f.id !== e.pointerId) return;
      this.finger = null;
      this.hold('finger', 0);
      if (e.type === 'pointerup' && !f.slid && this.playing()) Object.assign(this.pointer, this.toCell(e.clientX, e.clientY), { click: true });
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);

    addEventListener('gamepadconnected', () => { this.pads++; this.onPads(); });
    addEventListener('gamepaddisconnected', () => { this.pads = Math.max(0, this.pads - 1); this.hold('pad', 0); this.onPads(); });
  }

  onPads() {}

  // Buttons on the screen. A thumb can slide from one to the other.
  attachPad(pad) {
    const at = e => {
      const r = pad.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      if (Math.hypot(x, y) < r.width * 0.1) return this.sources.thumb || 0;
      return 1 << (Math.abs(x) > Math.abs(y) ? (x > 0 ? RIGHT : LEFT) : y > 0 ? DOWN : UP);
    };
    const show = () => { pad.dataset.on = this.sources.thumb ? ['up', 'down', 'left', 'right'][Math.log2(this.sources.thumb)] : ''; };
    let id = null;
    pad.addEventListener('pointerdown', e => {
      if (!this.playing()) return;
      e.preventDefault();
      id = e.pointerId;
      if (pad.setPointerCapture) pad.setPointerCapture(id);
      this.hold('thumb', at(e));
      show();
    });
    pad.addEventListener('pointermove', e => { if (e.pointerId === id) { this.hold('thumb', at(e)); show(); } });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, e => { if (e.pointerId === id) { id = null; this.hold('thumb', 0); show(); } });
    calm(pad, 'touchstart', 'touchend');
    pad.addEventListener('contextmenu', e => e.preventDefault());
  }

  // Controllers have to be asked. Called on every frame of play, and by a slow timer in menus.
  poll(now) {
    if (!this.pads || !navigator.getGamepads) return;
    let bits = 0;
    const buttons = {};
    for (const pad of navigator.getGamepads()) {
      if (!pad || !pad.connected) continue;
      const on = n => pad.buttons[n] && pad.buttons[n].pressed;
      const { axes } = pad;
      if (pad.mapping === 'standard') {
        if (on(12)) bits |= 1 << UP;
        if (on(13)) bits |= 1 << DOWN;
        if (on(14)) bits |= 1 << LEFT;
        if (on(15)) bits |= 1 << RIGHT;
      }
      for (const a of pad.mapping === 'standard' ? [0, 2] : [0]) {
        if (axes[a] < -0.5) bits |= 1 << LEFT;
        if (axes[a] > 0.5) bits |= 1 << RIGHT;
        if (axes[a + 1] < -0.5) bits |= 1 << UP;
        if (axes[a + 1] > 0.5) bits |= 1 << DOWN;
      }
      if (on(0)) buttons.a = true;
      if (on(1)) buttons.b = true;
      if (on(2) || on(6)) buttons.x = true;
      if (on(3)) buttons.y = true;
      if (on(7)) buttons.put = true;
      if (on(4)) buttons.l = true;
      if (on(5)) buttons.r = true;
      if (on(8) || on(9)) buttons.start = true;
    }
    const old = this.padState, hit = b => buttons[b] && !old[b];
    if (this.playing()) {
      this.hold('pad', bits);
      if (hit('start') || hit('b')) this.onButton('pause');
      else if (hit('y')) this.onButton('restart');
    } else {
      if (bits) this.sources.pad = bits;
      else delete this.sources.pad;
      const fresh = bits & ~(old.bits || 0);
      if (fresh) this.repeatAt = now + 400;
      if (fresh || (bits && now > this.repeatAt)) {
        if (!fresh) this.repeatAt = now + 90;
        for (const d of [UP, DOWN, LEFT, RIGHT]) if (bits >> d & 1) { this.onMenu(['up', 'down', 'left', 'right'][d]); break; }
      }
      if (hit('a')) this.onMenu('ok');
      if (hit('b')) this.onMenu('back');
      if (hit('start')) this.onMenu('menu');
      if (hit('x')) this.onMenu('erase');
      if (hit('put')) this.onMenu('put');
      if (hit('l')) this.onMenu('before');
      if (hit('r')) this.onMenu('after');
    }
    buttons.bits = bits;
    this.padState = buttons;
  }
}
