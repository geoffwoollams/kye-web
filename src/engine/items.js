// Every item of the game: its level character, its picture and the rules that apply to it.
// Directions are [x, y] with y pointing up, times are in seconds.

const R = [1, 0], L = [-1, 0], U = [0, 1], D = [0, -1], NONE = [0, 0];

const block = { splodable: true, stickable: true, pushable: true };
const monster = { splodable: true, walkable: true, stickable: true, kills: true };
const forward = { ...block, forward: 0.09 };
const bouncer = { ...block, forward: 0.5, reverse: true, bouncer: true, canPush: true };
const door = { splodable: true, door: true };

const DEFS = {
  kye: { code: 'K', nice: 'Kye', kye: true, splodable: true },
  diamond: { code: '*', nice: 'Diamond', diamond: true, contact: true, splodable: true, walkable: true },
  wall1: { code: '7', nice: 'Wall', wall: true, round: 1 },
  wall2: { code: '8', nice: 'Wall', wall: true, round: 2 },
  wall3: { code: '9', nice: 'Wall', wall: true, round: 3 },
  wall4: { code: '4', nice: 'Wall', wall: true, round: 4 },
  wall5: { code: '5', nice: 'Wall', wall: true },
  wall6: { code: '6', nice: 'Wall', wall: true, round: 6 },
  wall7: { code: '1', nice: 'Wall', wall: true, round: 7 },
  wall8: { code: '2', nice: 'Wall', wall: true, round: 8 },
  wall9: { code: '3', nice: 'Wall', wall: true, round: 9 },
  earth: { code: 'e', nice: 'Earth', contact: true, splodable: true, walkable: true },
  blocksquare: { code: 'b', nice: 'Block Square', ...block },
  blockrocky: { code: 'B', nice: 'Block Rocky', ...block, round: 5 },
  sliderup: { code: 'u', nice: 'Slider Up', ...forward, dir: U },
  sliderdown: { code: 'd', nice: 'Slider Down', ...forward, dir: D },
  sliderleft: { code: 'l', nice: 'Slider Left', ...forward, dir: L },
  sliderright: { code: 'r', nice: 'Slider Right', ...forward, dir: R },
  stickertb: { code: 's', nice: 'Sticker TB', stickable: true, pushable: true, stickerUD: true },
  stickerlr: { code: 'S', nice: 'Sticker LR', stickable: true, pushable: true, stickerLR: true },
  bouncerup: { code: 'U', nice: 'Bouncer Up', ...bouncer, dir: U },
  bouncerdown: { code: 'D', nice: 'Bouncer Down', ...bouncer, dir: D },
  bouncerleft: { code: 'L', nice: 'Bouncer Left', ...bouncer, dir: L },
  bouncerright: { code: 'R', nice: 'Bouncer Right', ...bouncer, dir: R },
  rockyup: { code: '^', nice: 'Rocky Up', ...forward, round: 5, dir: U },
  rockydown: { code: 'v', nice: 'Rocky Down', ...forward, round: 5, dir: D },
  rockyleft: { code: '<', nice: 'Rocky Left', ...forward, round: 5, dir: L },
  rockyright: { code: '>', nice: 'Rocky Right', ...forward, round: 5, dir: R },
  twister: { code: 'T', nice: 'Twister', ...monster, enemy: 1 },
  gnasher: { code: 'E', nice: 'Gnasher', ...monster, enemy: 1 },
  blob: { code: 'C', nice: 'Blob', ...monster, enemy: 1 },
  virus: { code: '~', nice: 'Virus', ...monster, enemy: 1 },
  spike: { code: '[', nice: 'Spike', ...monster, enemy: 1 },
  anticlocker: { code: 'a', nice: 'Anti-Clocker', ...block, anticlocker: true },
  clocker: { code: 'c', nice: 'Clocker', ...block, clocker: true },
  autoslider: { code: 'A', nice: 'Auto Slider', ...block, dir: D, rot: -90, auto: 0.7, spawns: 'sliderright' },
  autorocky: { code: 'F', nice: 'Auto Rocky', ...block, dir: D, rot: -90, auto: 0.7, spawns: 'rockyright' },
  blackhole: { code: 'H', nice: 'Blackhole', blackhole: true, stickable: true },
  doorlr: { code: 'f', nice: 'Door LR', ...door, dir: R },
  doorrl: { code: 'g', nice: 'Door RL', ...door, dir: L },
  doorud: { code: 'h', nice: 'Door UD', ...door, dir: D },
  doordu: { code: 'i', nice: 'Door DU', ...door, dir: U },
  timer3: { code: '}', nice: 'Timer 3' },
  timer4: { code: '|', nice: 'Timer 4' },
  timer5: { code: '{', nice: 'Timer 5' },
  timer6: { code: 'z', nice: 'Timer 6' },
  timer7: { code: 'y', nice: 'Timer 7' },
  timer8: { code: 'x', nice: 'Timer 8' },
  timer9: { code: 'w', nice: 'Timer 9' },
  sploder: { code: '!', nice: 'Sploder', stickable: true, pushable: true, round: 5, clocker: true, anticlocker: true, sploder: true },
  tracker: { code: '#', nice: 'Tracker', ...monster, enemy: 0.5, smart: true },
  guard: { code: '%', nice: 'Guard', splodable: true, stickable: true, kills: true, enemy: 0.3, guard: true, rot: -90 },
  // Only ever made by a timer that counts down.
  timer2: { nice: 'Timer 2' },
  timer1: { nice: 'Timer 1' },
  timer0: { nice: 'Timer 0' },
};
for (let n = 0; n <= 9; n++) Object.assign(DEFS['timer' + n], block, { walkable: true, timer: true, next: n ? 'timer' + (n - 1) : null });

const FLAGS = ['kye', 'diamond', 'wall', 'contact', 'splodable', 'walkable', 'stickable', 'pushable', 'canPush', 'kills', 'bouncer',
  'reverse', 'clocker', 'anticlocker', 'door', 'blackhole', 'sploder', 'stickerUD', 'stickerLR', 'smart', 'guard', 'timer'];

export const KINDS = {};
export const BY_CODE = {};
for (const name in DEFS) {
  const d = DEFS[name];
  const kind = { name, code: d.code || null, nice: d.nice, round: d.round || 0, dir: d.dir || NONE, rot: d.rot || 0,
    forward: d.forward || 0, enemy: d.enemy || 0, auto: d.auto || 0, spawns: d.spawns || null, next: d.next || null };
  for (const f of FLAGS) kind[f] = !!d[f];
  // Walls, earth, diamonds, doors and Kye never do anything by themselves.
  kind.works = kind.stickable || !!(kind.forward || kind.enemy || kind.auto || kind.blackhole || kind.timer || kind.sploder);
  KINDS[name] = kind;
  if (kind.code) BY_CODE[kind.code] = kind;
}

// The timer digit is part of the name in the level format; the ones a level can hold are 3 to 9.
export const isWallCode = c => c >= '1' && c <= '9' && c.length === 1;
