// Every item of the game: its level character, its picture and the rules that apply to it.
// Directions are [x, y] with y pointing up, times are in seconds.

const R = [1, 0], L = [-1, 0], U = [0, 1], D = [0, -1], NONE = [0, 0];

const block = { splodable: true, stickable: true, pushable: true };
const monster = { splodable: true, walkable: true, stickable: true, kills: true };
const forward = { ...block, forward: 0.09 };
const bouncer = { ...block, forward: 0.5, reverse: true, bouncer: true, canPush: true };
const door = { splodable: true, door: true };

const DEFS = {
  kye: { code: 'K', kye: true, splodable: true },
  diamond: { code: '*', diamond: true, contact: true, splodable: true, walkable: true },
  wall1: { code: '7', wall: true, round: 1 },
  wall2: { code: '8', wall: true, round: 2 },
  wall3: { code: '9', wall: true, round: 3 },
  wall4: { code: '4', wall: true, round: 4 },
  wall5: { code: '5', wall: true },
  wall6: { code: '6', wall: true, round: 6 },
  wall7: { code: '1', wall: true, round: 7 },
  wall8: { code: '2', wall: true, round: 8 },
  wall9: { code: '3', wall: true, round: 9 },
  earth: { code: 'e', contact: true, splodable: true, walkable: true },
  blocksquare: { code: 'b', ...block },
  blockrocky: { code: 'B', ...block, round: 5 },
  sliderup: { code: 'u', ...forward, dir: U },
  sliderdown: { code: 'd', ...forward, dir: D },
  sliderleft: { code: 'l', ...forward, dir: L },
  sliderright: { code: 'r', ...forward, dir: R },
  stickertb: { code: 's', stickable: true, pushable: true, stickerUD: true },
  stickerlr: { code: 'S', stickable: true, pushable: true, stickerLR: true },
  bouncerup: { code: 'U', ...bouncer, dir: U },
  bouncerdown: { code: 'D', ...bouncer, dir: D },
  bouncerleft: { code: 'L', ...bouncer, dir: L },
  bouncerright: { code: 'R', ...bouncer, dir: R },
  rockyup: { code: '^', ...forward, round: 5, dir: U },
  rockydown: { code: 'v', ...forward, round: 5, dir: D },
  rockyleft: { code: '<', ...forward, round: 5, dir: L },
  rockyright: { code: '>', ...forward, round: 5, dir: R },
  twister: { code: 'T', ...monster, enemy: 1 },
  gnasher: { code: 'E', ...monster, enemy: 1 },
  blob: { code: 'C', ...monster, enemy: 1 },
  virus: { code: '~', ...monster, enemy: 1 },
  spike: { code: '[', ...monster, enemy: 1 },
  anticlocker: { code: 'a', ...block, anticlocker: true },
  clocker: { code: 'c', ...block, clocker: true },
  autoslider: { code: 'A', ...block, dir: D, rot: -90, auto: 0.7, spawns: 'sliderright' },
  autorocky: { code: 'F', ...block, dir: D, rot: -90, auto: 0.7, spawns: 'rockyright' },
  blackhole: { code: 'H', blackhole: true, stickable: true },
  doorlr: { code: 'f', ...door, dir: R },
  doorrl: { code: 'g', ...door, dir: L },
  doorud: { code: 'h', ...door, dir: D },
  doordu: { code: 'i', ...door, dir: U },
  timer3: { code: '}' },
  timer4: { code: '|' },
  timer5: { code: '{' },
  timer6: { code: 'z' },
  timer7: { code: 'y' },
  timer8: { code: 'x' },
  timer9: { code: 'w' },
  sploder: { code: '!', stickable: true, pushable: true, round: 5, clocker: true, anticlocker: true, sploder: true },
  tracker: { code: '#', ...monster, enemy: 0.5, smart: true },
  guard: { code: '%', splodable: true, stickable: true, kills: true, enemy: 0.3, guard: true, rot: -90 },
  // The items that Kye for Unity doesn't have.
  key: { code: 'k', key: true, contact: true, splodable: true, walkable: true },
  lock: { code: 'X', wall: true, lock: true },
  plate: { code: 'P', plate: true },
  gate: { code: 'G', wall: true, gate: true },
  // Only ever made by a timer that counts down.
  timer2: {},
  timer1: {},
  timer0: {},
};
for (let n = 0; n <= 9; n++) Object.assign(DEFS['timer' + n], block, { walkable: true, timer: true, next: n ? 'timer' + (n - 1) : null });

const FLAGS = ['kye', 'diamond', 'wall', 'contact', 'splodable', 'walkable', 'stickable', 'pushable', 'canPush', 'kills', 'bouncer',
  'reverse', 'clocker', 'anticlocker', 'door', 'blackhole', 'sploder', 'stickerUD', 'stickerLR', 'smart', 'guard', 'timer', 'key', 'lock', 'plate', 'gate'];

export const KINDS = {};
export const BY_CODE = {};
for (const name in DEFS) {
  const d = DEFS[name];
  const kind = { name, code: d.code || null, round: d.round || 0, dir: d.dir || NONE, rot: d.rot || 0,
    forward: d.forward || 0, enemy: d.enemy || 0, auto: d.auto || 0, spawns: d.spawns || null, next: d.next || null };
  for (const f of FLAGS) kind[f] = !!d[f];
  // Walls, earth, diamonds, keys, doors and Kye never do anything by themselves.
  kind.works = kind.stickable || !!(kind.forward || kind.enemy || kind.auto || kind.blackhole || kind.timer || kind.sploder);
  KINDS[name] = kind;
  if (kind.code) BY_CODE[kind.code] = kind;
}

// The timer digit is part of the name in the level format; the ones a level can hold are 3 to 9.
export const isWallCode = c => c >= '1' && c <= '9' && c.length === 1;
