import { get, worker as startWorker } from '../files.js';
import { pack } from './sim.js';
import { newSeed } from '../replay.js';

// Plays instead of the player: gives the directions pressed for one step after another. It plans in a worker, so that the
// page stays smooth, and the game waits until the whole way to its end is known: then nothing it does can be a mistake.

let known = null; // the goals of the levels, by key

export class Autoplay {
  constructor() {
    this.on = false;
    this.onBroken = () => {};
    this.forget();
  }

  start() { this.on = true; }

  stop() {
    this.on = false;
    this.forget();
  }

  // The game is not where it was any more: plan anew from wherever it is.
  forget() {
    if (this.worker) this.worker.terminate();
    this.worker = this.steps = null;
    this.at = 0;
    this.late = false;
    this.hopeless = false; // it has found no way
  }

  get thinking() { return this.on && !this.steps && !this.hopeless; }

  // What is held and pressed in the next step, or nothing if there is no plan yet.
  take(world, key) {
    // The settings may have changed what can happen.
    const rules = world.god + 2 * world.endless;
    if (this.rules !== rules || (this.steps && this.at >= this.steps.length)) this.forget();
    this.rules = rules;
    if (!this.worker && !this.steps && !this.hopeless) this.ask(world, key);
    if (!this.steps) return null;
    const way = this.steps[this.at++];
    return way < 0 ? { held: 0, pressed: 0 } : { held: 1 << way, pressed: 1 << way };
  }

  ask(world, key) {
    try {
      const worker = this.worker = startWorker(FILES.worker), game = pack(world);
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        if (this.steps) {
          // Each belongs to those before it: when one comes too late, the ones after it are of no use either.
          if (this.at > data.from) this.late = true;
          else if (!this.late) this.steps = [...this.steps.slice(0, data.from), ...data.steps];
        } else if (data) this.steps = data.steps;
        else {
          this.forget();
          this.hopeless = true;
        }
      };
      worker.onerror = e => { e.preventDefault(); if (worker === this.worker) this.onBroken(); };
      const go = all => { if (worker === this.worker) worker.postMessage({ game, seed: newSeed(), goals: all[key] ? all[key].map(([kind, from, to]) => ({ kind, from, to })) : null }); };
      // They are only a help: it goes on without them.
      known ||= get(FILES.goals).then(r => r.json()).catch(() => { known = null; return {}; });
      known.then(go);
    } catch (e) { this.onBroken(); }
  }
}
