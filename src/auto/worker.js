import { unpack } from './sim.js';
import { Pilot } from './planner.js';

// Is told where a game is, and answers with the steps to its end, or nothing if it finds no way. Then come others for some
// of them.
onmessage = ({ data: { game, seed, goals } }) => {
  const pilot = new Pilot(unpack(game), seed, goals), steps = pilot.plan();
  postMessage(steps && { from: 0, steps });
  if (steps) for (const other of pilot.better()) postMessage(other);
  close();
};
