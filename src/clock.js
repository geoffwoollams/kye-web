// Turns the time between frames into steps of the game, so that it runs at the same speed on every screen.
export const STEP = 1 / 60;
const LONGEST = 0.1; // a longer wait than this (a hidden tab, a busy computer) stops the game instead of making it jump

export class Clock {
  constructor() { this.reset(); }

  reset() {
    this.last = -1;
    this.owed = 0;
  }

  // now: milliseconds. Returns the seconds of play since the last frame and the number of steps they hold.
  frame(now) {
    if (this.last < 0) this.last = now;
    const dt = Math.min(LONGEST, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.owed += dt;
    let steps = Math.floor(this.owed / STEP + 1e-6);
    // On a screen of about 60 frames a second every frame gets one step, and small differences wait until they add up to
    // half a step. Otherwise some frames would have none and the next one two.
    if (steps !== 1 && dt > STEP * 0.8 && dt < STEP * 1.2 && this.owed > STEP * 0.5 && this.owed < STEP * 2.5) steps = 1;
    this.owed -= steps * STEP;
    return { dt, steps };
  }
}
