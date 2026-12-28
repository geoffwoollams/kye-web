import { pack, sign } from './sim.js';
import { newSeed } from '../replay.js';

// Plays instead of the player: gives the directions pressed for one step after another. It plans in a worker, so that the
// page stays smooth, and the game waits while there is no plan yet.

export const ATTEMPTS = 10; // games in a row that it may lose

export class Autoplay {
  constructor() {
    this.on = false;
    this.attempt = 0;
    this.worker = null;
    this.onBroken = () => {};
    this.forget();
  }

  start() {
    this.on = true;
    this.attempt = 1;
    this.tired = false; // it has thought about the level for long enough
  }

  stop() {
    this.on = false;
    this.forget();
  }

  // The game is not where it was any more: plan anew from wherever it is. learned: what it has learned of the level is
  // still of use, if the worker has nothing else to do.
  forget(learned) {
    if (this.worker && !(learned && (this.last || !this.asked))) {
      this.worker.terminate();
      this.worker = null;
    }
    this.asked = false;
    this.plans = [];
    this.at = 0;
    this.stands = performance.now();
    this.done = false; // whether it has planned the game to its end
    this.last = false; // whether no more plans will come
  }

  // It has nothing left to try in this game.
  get hopeless() { return this.last && !this.plans.length; }

  // Still at it, and Kye has stood still for longer than a moment.
  get slow() { return this.on && !this.done && performance.now() - this.stands > 500; }

  get thinking() { return this.on && !this.plans.length && !this.hopeless; }

  // What is held and pressed in the next step, or nothing if there is no plan yet.
  take(world) {
    if (!this.asked) this.ask(world);
    const plan = this.plans[0];
    if (!plan) return null;
    const way = plan.steps[this.at++];
    if (way >= 0) this.stands = performance.now();
    return way < 0 ? { held: 0, pressed: 0 } : { held: 1 << way, pressed: 1 << way };
  }

  // After the step.
  taken(world) {
    const plan = this.plans[0];
    if (!plan || this.at < plan.steps.length) return;
    this.plans.shift();
    this.at = 0;
    if (world.state === 'playing' && plan.sign !== sign(world)) this.forget(true);
  }

  ask(world) {
    this.asked = true;
    try {
      const worker = this.worker || new Worker(FILES.worker);
      this.worker = worker;
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        this.tired = data.tired;
        this.done = data.over;
        if (!data.steps) this.last = true;
        else if (data.steps.length) this.plans.push(data);
      };
      worker.onerror = e => { e.preventDefault(); if (worker === this.worker) this.onBroken(); };
      worker.postMessage({ game: pack(world), seed: newSeed() });
    } catch (e) { this.onBroken(); }
  }
}
