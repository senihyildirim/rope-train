// The three demo levels. Each one is generated from its seed (see
// generator.js). Seeds were picked with tools/tune.mjs: in each of them only
// one train can go home before another has moved, the built-in solution
// drives 23 / 47 / 61 cells, and a bot that drives any train the shortest
// way to its nearest wagon, without planning, wins about 100% / 70% / 20% of
// the time.
//
// w, h: the grid. colors: one train, and one tunnel, per colour.
// crates: cells that are walled off.
// cars: how long a train is at the start, locomotive included.
// wagons: loose wagons each train has to pick up.
// knot: how often a wagon or a train is put in the way of another train.
// open: at most this many trains can go home before any other has moved.
// minSteps: fewest cells the built-in solution drives.
// time: seconds on the clock.

import { generateLevel } from './generator.js';

export const LEVEL_SPECS = [
  {
    id: 'easy',
    name: 'EASY',
    seed: 9,
    w: 5,
    h: 6,
    colors: ['blue', 'red'],
    crates: 2,
    cars: [1, 2],
    wagons: [2, 2],
    knot: 0.4,
    open: 2,
    minSteps: 14,
    time: 60,
    reward: 50,
  },
  {
    id: 'medium',
    name: 'MEDIUM',
    seed: 7,
    w: 6,
    h: 7,
    colors: ['blue', 'red', 'yellow'],
    crates: 4,
    cars: [1, 2],
    wagons: [2, 3],
    knot: 0.7,
    open: 2,
    minSteps: 30,
    time: 100,
    reward: 100,
  },
  {
    id: 'hard',
    name: 'HARD',
    seed: 9,
    w: 6,
    h: 8,
    colors: ['blue', 'red', 'yellow', 'green'],
    crates: 5,
    cars: [1, 2],
    wagons: [2, 3],
    knot: 0.85,
    open: 1,
    minSteps: 50,
    time: 140,
    reward: 200,
  },
];

export const LEVELS = LEVEL_SPECS.map((spec) => ({ ...spec, build: () => generateLevel(spec) }));
