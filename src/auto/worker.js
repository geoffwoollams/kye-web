import { unpack } from './sim.js';
import { Memory, Pilot } from './planner.js';

// Plans ahead while the game goes on. It is told once where the game is, and answers with the steps up to the end, bit by bit.
// Then it can be told of another game of the same level.
const memory = new Memory();

onmessage = ({ data: { game, seed } }) => {
  const pilot = new Pilot(unpack(game), seed, memory);
  while (!pilot.over) {
    const steps = pilot.next();
    postMessage({ steps, sign: pilot.sign, over: pilot.over, tired: memory.tired });
  }
};
