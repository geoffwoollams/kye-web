// The four directions. Kye moves one way at a time: the direction pressed last wins, and when it is let go
// the newest one that is still held takes over.
export const UP = 0, DOWN = 1, LEFT = 2, RIGHT = 3;
const X = [0, 0, -1, 1], Y = [1, -1, 0, 0];

export class Keys {
  constructor() {
    this.order = [0, 0, 0, 0];
    this.count = 0;
    this.x = this.y = 0;
    this.down = false;
  }

  // held and pressed are bit sets of the directions held now, and pressed since the last call.
  frame(held, pressed) {
    held |= pressed; // a tap shorter than one step still counts
    let winner = -1;
    for (let k = 0; k < 4; k++) {
      if (pressed >> k & 1) this.order[k] = ++this.count;
      else if (!(held >> k & 1)) this.order[k] = 0;
      if (held >> k & 1 && (winner < 0 || this.order[k] > this.order[winner])) winner = k;
    }
    this.x = winner < 0 ? 0 : X[winner];
    this.y = winner < 0 ? 0 : Y[winner];
    this.down = pressed !== 0;
  }
}
