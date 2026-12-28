import { t, tn, k, say } from './i18n.js';

// What the things of the game and the rules of a level are called.

const HUNTS = k('A monster which slowly moves toward Kye, with random steps in between.');

// As the help lists them: the picture, the name, what it does.
export const THINGS = [
  ['kye', 'Kye', k('You are Kye. Move around the level to collect diamonds. You can push some objects to find a way.')],
  ['diamond', k('Diamond'), k('Collect all diamonds to complete the level.')],
  ['earth', k('Earth'), k('A basic block which disappears when Kye steps on it.')],
  ['blocksquare', k('Square block'), k('A basic block which can be moved.')],
  ['blockrocky', k('Round block'), k('A round block which can be moved and lets some other objects slide past.')],
  ['sliderup', k('Slider'), k('Moves forward into empty space.')],
  ['stickerlr', k('Sticker'), k('Can be moved. Pulls other items toward it and holds them in place.')],
  ['bouncerup', k('Bouncer'), k('Moves forward and turns around when it hits another object.')],
  ['rockyup', k('Rocky'), k('Moves forward and can slide past round objects.')],
  ['clocker', k('Clocker'), k('Clockers and anti-clockers turn the objects which hit them.')],
  ['autoslider', k('Auto slider'), k('Makes sliders.')],
  ['autorocky', k('Auto rocky'), k('Makes rockies.')],
  ['blackhole', k('Black hole'), k('Eats objects which move into it.')],
  ['timer9', k('Timer'), k('Counts down to zero, then disappears.')],
  ['doorlr', k('Door'), k('Can only be passed in one direction. Careful!')],
  ['key', k('Golden key'), k('Kye picks it up by walking over it and can carry several. Each key opens one lock.')],
  ['lock', k('Lock'), k('A wall, until Kye walks into it with a golden key. Then both are gone.')],
  ['plate', k('Pressure plate'), k('All gates are open while Kye or anything else is on a pressure plate.')],
  ['gate', k('Gate'), k('A wall while it is shut. When it is open, everything can go through.')],
  ['twister', k('Twister'), HUNTS],
  ['gnasher', k('Gnasher'), HUNTS],
  ['blob', k('Blob'), HUNTS],
  ['virus', k('Virus'), HUNTS],
  ['spike', k('Spike'), HUNTS],
  ['tracker', k('Tracker'), k('A smart monster which hunts Kye.')],
  ['guard', k('Guard'), k('A monster which moves along walls.')],
  ['wall5', k('Wall'), k('A wall. Some objects slide past its round corners.')],
  ['sploder', k('Sploder'), k('Can be touched 5 times before it explodes and destroys what is near.')],
];
const TITLES = Object.fromEntries(THINGS.map(([name, title]) => [name.replace(/up$|lr$|\d$/, ''), title]));

const WAYS = {
  up: k('{thing}: up'), down: k('{thing}: down'), left: k('{thing}: left'), right: k('{thing}: right'),
  stickertb: k('{thing}: up and down'), stickerlr: k('{thing}: left and right'),
  doorlr: k('{thing}: left to right'), doorrl: k('{thing}: right to left'), doorud: k('{thing}: downward'), doordu: k('{thing}: upward'),
};

// One of the editor's items by its name in KINDS, and '' for nothing.
export function itemName(name) {
  if (!name) return t('Eraser');
  if (name === 'anticlocker') return t('Anti-clocker');
  const m = /^(slider|bouncer|rocky|sticker|door|timer|wall)(\w+)$/.exec(name);
  if (!m) return say(TITLES[name]);
  const thing = say(TITLES[m[1]]);
  if (m[1] === 'wall') return thing;
  return m[1] === 'timer' ? t('{thing}: {n}', { thing, n: +m[2] }) : say(WAYS[m[2]] || WAYS[name], { thing });
}

// The options of a level, one for each.
export function optionTexts(o) {
  const out = [];
  if (o && o.time) {
    const time = `${Math.floor(o.time / 60)}:${String(o.time % 60).padStart(2, '0')}`;
    out.push(o.survive ? t('survive for {time}', { time }) : t('time limit {time}', { time }));
  }
  if (o && o.moves) out.push(tn(o.moves, '{n} move', '{n} moves'));
  if (o && o.lives !== undefined) out.push(o.lives ? tn(o.lives, '{n} life', '{n} lives') : t('unlimited lives'));
  if (o && o.sight) out.push(t('darkness'));
  return out;
}

// Why a game ended, as the rules put it.
export const REASONS = [k('You ran out of lives!'), k('Be careful of Sploders!'), k('A diamond was destroyed!'), k('Time ran out!'), k('No moves left!'), k('You survived!')];
