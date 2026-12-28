import { unpack } from './sim.js';
import { Pilot } from './planner.js';

// Plans ahead while the game goes on. It is told once where the game is, and answers with the steps up to the end, bit by bit.
// Then it can be told of another game of the same level.
const memory = new Map();
const LONGEST = 3000; // ms to look for a way before what was found is used

onmessage = ({ data: { game, seed } }) => {
  const pilot = new Pilot(unpack(game), seed, memory);
  while (!pilot.over) {
    const steps = pilot.next(() => { const end = Date.now() + LONGEST; return () => Date.now() > end; });
    postMessage({ steps, sign: pilot.sign });
  }
};
