// Route planner, solver and bots. The game uses the planner for its hints;
// tools/tune.mjs and ?sim=1 use the rest to measure how hard a level is.

import { Board, WALL, WAGON } from './board.js';

// Shortest way for one train to reach its goal while everything else stands
// still: 'finish' = pick up all of its wagons and drive into its tunnel,
// 'next' = reach the nearest wagon (or the tunnel once it has them all).
// Returns the list of directions, or null. order: which way to try first.
export function plan(board, id, goal = 'finish', order = [0, 1, 2, 3], limit = 60000) {
  const train = board.trains[id];
  if (!train || train.gone) return null;
  const own = [];
  board.wagons.forEach((w) => {
    if (!w.taken && w.color === train.color) own.push(w.cell);
  });
  const full = (1 << own.length) - 1;

  const nodes = [{ cells: train.cells, mask: 0, prev: -1, dir: -1 }];
  const seen = new Set([`${train.cells.join(',')}|0`]);
  const trace = (i, last) => {
    const dirs = [last];
    for (let n = nodes[i]; n.prev >= 0; n = nodes[n.prev]) dirs.push(n.dir);
    return dirs.reverse();
  };

  for (let i = 0; i < nodes.length && nodes.length < limit; i++) {
    const { cells, mask } = nodes[i];
    for (const dir of order) {
      const to = cells[0] + board.offset[dir];
      const tunnel = board.tunnelAt[to] - 1;
      if (tunnel >= 0) {
        if (board.tunnels[tunnel].color === train.color && mask === full) return trace(i, dir);
        continue;
      }
      const here = board.grid[to];
      if (here === WALL) continue;
      let grow = false;
      let bit = 0;
      if (here >= WAGON) {
        const k = own.indexOf(to);
        if (k < 0) continue;
        bit = 1 << k;
        grow = !(mask & bit);
      } else if (here !== 0 && here - 1 !== id) {
        continue;
      }
      if (cells.includes(to)) continue;
      if (grow && goal === 'next') return trace(i, dir);
      const next = grow ? [to, ...cells] : [to, ...cells.slice(0, -1)];
      const nextMask = grow ? mask | bit : mask;
      const key = `${next.join(',')}|${nextMask}`;
      if (seen.has(key)) continue;
      seen.add(key);
      nodes.push({ cells: next, mask: nextMask, prev: i, dir });
    }
  }
  return null;
}

export function drive(board, id, dirs) {
  for (const dir of dirs) if (!board.step(id, dir).ok) return false;
  return true;
}

// Trains that could go all the way home right now.
export function openTrains(board) {
  const open = [];
  board.trains.forEach((train, id) => {
    if (!train.gone && plan(board, id)) open.push(id);
  });
  return open;
}

// Sends the trains home one after the other. A train that is home is never
// in the way again, so any train that can go may go first.
// Returns { moves: [{ train, dirs }], steps } or null.
export function solve(start) {
  const board = start.clone();
  const moves = [];
  let steps = 0;
  while (board.state === 'playing') {
    let went = false;
    for (let id = 0; id < board.trains.length && !went; id++) {
      const dirs = plan(board, id);
      if (!dirs) continue;
      drive(board, id, dirs);
      moves.push({ train: id, dirs });
      steps += dirs.length;
      went = true;
    }
    if (!went) return null;
  }
  return { moves, steps };
}

// The next stretch to drive: a train that can still get home, and its way to
// the next wagon or the tunnel. Falls back to any train that reaches a wagon.
export function hint(board) {
  for (let id = 0; id < board.trains.length; id++) {
    const dirs = plan(board, id);
    if (!dirs) continue;
    const probe = board.clone();
    for (let i = 0; i < dirs.length; i++) {
      const kind = probe.step(id, dirs[i]).kind;
      if (kind === 'collect' || kind === 'exit') return { train: id, dirs: dirs.slice(0, i + 1), kind };
    }
  }
  for (let id = 0; id < board.trains.length; id++) {
    const dirs = plan(board, id, 'next');
    if (dirs) return { train: id, dirs, kind: 'collect' };
  }
  return null;
}

function shuffled(list, rng) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// A player who does not plan: takes any train and drives it the shortest way
// to its nearest wagon, then the next, then the tunnel. Never backs up.
// Loses when no train can get anywhere.
export function hastyRun(level, rng) {
  const board = new Board(level);
  while (board.state === 'playing') {
    const ids = shuffled(board.trains.map((_, id) => id).filter((id) => !board.trains[id].gone), rng);
    let went = false;
    for (const id of ids) {
      const dirs = plan(board, id, 'next', shuffled([0, 1, 2, 3], rng));
      if (!dirs) continue;
      drive(board, id, dirs);
      went = true;
      break;
    }
    if (!went) return false;
  }
  return true;
}

export function hastyRate(level, rng, trials = 200) {
  let wins = 0;
  for (let i = 0; i < trials; i++) if (hastyRun(level, rng)) wins++;
  return wins / trials;
}

export function measure(level, rng, trials = 200) {
  const board = new Board(level);
  const solution = solve(board);
  return {
    trains: level.trains.length,
    wagons: level.wagons.length,
    crates: level.crates.length,
    steps: solution ? solution.steps : -1,
    open: openTrains(board).length,
    hasty: hastyRate(level, rng, trials),
  };
}

// ?sim=1: one row per level with how hard the bots find it.
export async function renderReport(target) {
  const { LEVELS } = await import('./levels.js');
  const { mulberry32 } = await import('./generator.js');
  const rows = LEVELS.map((spec) => {
    const level = spec.build();
    const m = measure(level, mulberry32(spec.seed));
    return [spec.name, `${level.w} × ${level.h}`, m.trains, m.wagons, m.crates, m.steps, `${m.open} of ${m.trains}`, `${Math.round(m.hasty * 100)}%`, `${spec.time} s`];
  });
  const head = ['Level', 'Grid', 'Trains', 'Loose wagons', 'Crates', 'Cells driven in the built-in solution', 'Trains that can go home first', 'Hasty bot wins', 'Time'];
  const table = document.createElement('table');
  const line = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  table.innerHTML = line(head, 'th') + rows.map((r) => line(r, 'td')).join('');
  target.replaceChildren(table);
}
