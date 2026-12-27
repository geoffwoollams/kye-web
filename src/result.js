import { h } from './ui.js';
import { t, k, say } from './i18n.js';
import { drawIcon } from './view/view.js';

// What is shown when a level was finished or lost.

const CHEERS = [k('Well done!'), k('Brilliant!'), k('Sparkling!'), k('Hooray!'), k('Kye-tastic!')], SIGHS = [k('Oh no!'), k('Ouch!'), k('Not this time!'), k('Oops!')];
const MONSTERS = ['gnasher', 'twister', 'blob', 'virus', 'spike'];
const any = list => list[Math.floor(Math.random() * list.length)];

export function showResult({ won, reason, line, time, note, record, last, progress, skip, sheet, calm }, buttons) {
  const icon = (name, look) => {
    const c = h('canvas', { class: look });
    drawIcon(c, sheet, name, 64);
    return c;
  };
  // Who stands beside Kye.
  const cause = /Sploder/.test(reason) ? 'sploder' : /diamond/.test(reason) ? 'diamond' : /^Time/.test(reason) ? 'timer3' : '';
  const sides = won ? ['diamond', 'diamond'] : [cause || any(MONSTERS), cause || any(MONSTERS)];
  const scene = h('div', { class: 'scene', 'aria-hidden': 'true' }, icon(sides[0], 'side'), h('div', { class: 'hero' }), icon(sides[1], 'side'));

  let n = 0;
  // The letters arrive one by one, except where they are joined or carry marks: there whole words do.
  const cry = say(any(won ? CHEERS : SIGHS)), whole = /[\p{M}\p{Script=Arabic}]/u.test(cry), words = cry.split(' ');
  const title = h('h2', { class: words.some(w => w.length > 11) ? 'long' : '' }, words.flatMap(word => [h('span', { class: 'word' }, (whole ? [word] : [...word]).map(letter => {
    const e = h('span', {}, letter);
    e.style.animationDelay = 0.04 * n++ + 's';
    return e;
  })), ' ']));

  const rain = h('div', { class: 'rain', 'aria-hidden': 'true' });
  if (won && !calm) for (let i = 0; i < 28; i++) {
    const c = icon(i % 7 ? 'diamond' : 'kye', '');
    c.style.left = (i + Math.random()) / 28 * 100 + '%';
    c.style.animationDuration = 2.4 + Math.random() * 2 + 's';
    c.style.animationDelay = Math.random() * 2 + 's';
    rain.append(c);
  }

  const done = progress && h('div', { class: 'done' }, h('i', {}));
  if (done) done.firstChild.style.width = progress[0] / progress[1] * 100 + '%';

  const what = won ? t('Level complete') : t('Level failed');
  return h('section', { id: won ? 'complete' : 'failed', class: 'screen center result', role: 'dialog', 'aria-label': what }, rain,
    h('div', { class: 'box' }, scene, h('p', { class: 'what' }, what), title, line && h('p', { class: 'line', dir: 'auto' }, line),
      time && h('p', { class: 'time' }, h('b', {}, time), record && h('span', { class: 'record' }, t('New best time!')), note && h('span', {}, note)),
      done, progress && h('p', { class: 'soft' }, last ? t('That was the last level!') : t('{n} of {all} levels finished', { n: progress[0], all: progress[1] }), !last && skip && !skip.earned && [' · ', h('span', { class: 'next-skip' }, t('Next skip: {n} / {all}', { n: skip.towards, all: skip.per }))]),
      skip && skip.earned && h('p', { class: 'earned' }, h('b', {}, t('You earned a skip!')), ' ', t('Use it on any level you are stuck on. Skips: {n}', { n: skip.left })),
      buttons));
}
