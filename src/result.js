import { h } from './ui.js';
import { drawIcon } from './view/view.js';

// What is shown when a level was finished or lost.

const CHEERS = ['Well done!', 'Brilliant!', 'Sparkling!', 'Hooray!', 'Kye-tastic!'], SIGHS = ['Oh no!', 'Ouch!', 'Not this time!', 'Oops!'];
const MONSTERS = ['gnasher', 'twister', 'blob', 'virus', 'spike'];
const any = list => list[Math.floor(Math.random() * list.length)];

export function showResult({ won, line, time, note, record, last, progress, sheet, calm }, buttons) {
  const icon = (name, look) => {
    const c = h('canvas', { class: look });
    drawIcon(c, sheet, name, 64);
    return c;
  };
  // Who stands beside Kye.
  const cause = /Sploder/.test(line) ? 'sploder' : /diamond/.test(line) ? 'diamond' : /^Time/.test(line) ? 'timer3' : '';
  const sides = won ? ['diamond', 'diamond'] : [cause || any(MONSTERS), cause || any(MONSTERS)];
  const scene = h('div', { class: 'scene', 'aria-hidden': 'true' }, icon(sides[0], 'side'), h('div', { class: 'hero' }), icon(sides[1], 'side'));

  let n = 0;
  const title = h('h2', {}, any(won ? CHEERS : SIGHS).split(' ').flatMap(word => [h('span', { class: 'word' }, [...word].map(letter => {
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

  const what = won ? 'Level complete' : 'Level failed';
  return h('section', { id: won ? 'complete' : 'failed', class: 'screen center result', role: 'dialog', 'aria-label': what }, rain,
    h('div', { class: 'box' }, scene, h('p', { class: 'what' }, what), title, line && h('p', { class: 'line' }, line),
      time && h('p', { class: 'time' }, h('b', {}, time), record && h('span', { class: 'record' }, 'New best time!'), note && h('span', {}, note)),
      done, progress && h('p', { class: 'soft' }, last ? 'That was the last level!' : `${progress[0]} of ${progress[1]} levels finished`),
      buttons));
}
