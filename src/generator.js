// Level generator. A level is built from its seed so that it can always be
// won: the trains are laid out last-to-leave first, and each new train gets a
// route home that works while all the trains after it are still standing
// where they start. Its wagons and its own start are put, where possible, on
// the routes of those later trains, so they have to wait for it.

import { Board, DX, DY } from './board.js';
import { openTrains, plan, solve } from './sim.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const key = (x, y) => `${x},${y}`;
const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const between = ([lo, hi], rng) => lo + Math.floor(rng() * (hi - lo + 1));

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Crates, some of them in pairs, that leave the rest of the grid in one piece.
function layCrates(spec, rng) {
  const { w, h } = spec;
  const taken = new Set();
  const crates = [];
  const add = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h || taken.has(key(x, y))) return false;
    taken.add(key(x, y));
    crates.push([x, y]);
    return true;
  };
  for (let guard = 0; crates.length < spec.crates && guard < 200; guard++) {
    const x = Math.floor(rng() * w);
    const y = Math.floor(rng() * h);
    if (!add(x, y)) continue;
    if (crates.length < spec.crates && rng() < 0.5) {
      const d = Math.floor(rng() * 4);
      add(x + DX[d], y + DY[d]);
    }
  }
  // One piece?
  const free = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!taken.has(key(x, y))) free.push([x, y]);
  const seen = new Set([key(...free[0])]);
  const stack = [free[0]];
  while (stack.length) {
    const [x, y] = stack.pop();
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      const k = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || taken.has(k) || seen.has(k)) continue;
      seen.add(k);
      stack.push([nx, ny]);
    }
  }
  return seen.size === free.length ? crates : null;
}

// One tunnel per colour on the rim, no two side by side.
function layTunnels(spec, crates, rng) {
  const { w, h } = spec;
  const blocked = new Set(crates.map(([x, y]) => key(x, y)));
  const spots = [];
  for (let x = 0; x < w; x++) spots.push({ x, y: 0, dir: 0 }, { x, y: h - 1, dir: 2 });
  for (let y = 0; y < h; y++) spots.push({ x: 0, y, dir: 3 }, { x: w - 1, y, dir: 1 });
  shuffle(spots, rng);
  const tunnels = [];
  for (const color of spec.colors) {
    const spot = spots.find(
      (s) =>
        !blocked.has(key(s.x, s.y)) &&
        tunnels.every((t) => (t.dir === s.dir ? Math.abs(t.x - s.x) + Math.abs(t.y - s.y) > 1 : t.x !== s.x || t.y !== s.y)),
    );
    if (!spot) return null;
    tunnels.push({ color, ...spot });
  }
  return tunnels;
}

function build(spec, rng) {
  const { w, h } = spec;
  const crates = layCrates(spec, rng);
  if (!crates) return null;
  const tunnels = layTunnels(spec, crates, rng);
  if (!tunnels) return null;

  const solid = new Set(crates.map(([x, y]) => key(x, y))); // where nothing new may be put
  const routes = []; // cells the trains laid so far drive over
  const trains = [];
  const wagons = [];
  const freeCells = () => {
    const out = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!solid.has(key(x, y))) out.push([x, y]);
    return out;
  };
  // A free cell, by preference one a later train wants to drive over.
  const place = (used) => {
    const open = (c) => !solid.has(key(...c)) && !used.has(key(...c));
    const knots = routes.filter(open);
    if (knots.length && rng() < spec.knot) return pick(knots, rng);
    const free = freeCells().filter(open);
    return free.length ? pick(free, rng) : null;
  };

  const colors = shuffle(spec.colors.slice(), rng);
  for (let n = 0; n < colors.length; n++) {
    const color = colors[n];
    let laid = null;
    for (let attempt = 0; attempt < 60 && !laid; attempt++) {
      const used = new Set();
      const head = place(used);
      if (!head) break;
      used.add(key(...head));
      // The wagons it starts with trail behind it.
      const cells = [head];
      const cars = between(spec.cars, rng);
      let stuck = false;
      while (cells.length < cars && !stuck) {
        const [x, y] = cells[cells.length - 1];
        const options = [0, 1, 2, 3]
          .map((d) => [x + DX[d], y + DY[d]])
          .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < w && ny < h && !solid.has(key(nx, ny)) && !used.has(key(nx, ny)));
        if (!options.length) stuck = true;
        else {
          const next = pick(options, rng);
          cells.push(next);
          used.add(key(...next));
        }
      }
      if (stuck) continue;
      const dir = cells.length > 1 ? [0, 1, 2, 3].find((d) => cells[1][0] + DX[d] === head[0] && cells[1][1] + DY[d] === head[1]) : Math.floor(rng() * 4);

      const own = [];
      const count = between(spec.wagons, rng);
      while (own.length < count) {
        const cell = place(used);
        if (!cell) break;
        used.add(key(...cell));
        own.push({ color, x: cell[0], y: cell[1] });
      }
      if (own.length < count) continue;

      const train = { color, cells, dir };
      const board = new Board({ w, h, crates, tunnels, trains: [train, ...trains], wagons: [...own, ...wagons] });
      const dirs = plan(board, 0);
      if (!dirs || dirs.length < spec.minRoute) continue;
      const route = [];
      for (const d of dirs.slice(0, -1)) {
        board.step(0, d);
        route.push(board.xy(board.trains[0].cells[0]));
      }
      laid = { train, own, route };
    }
    if (!laid) return null;
    trains.unshift(laid.train);
    wagons.unshift(...laid.own);
    routes.push(...laid.route);
    for (const [x, y] of laid.train.cells) solid.add(key(x, y));
    for (const wagon of laid.own) solid.add(key(wagon.x, wagon.y));
  }

  // trains[] is now in the order of the built-in solution; mix it so that the
  // order on the board gives nothing away.
  shuffle(trains, rng);
  return { id: spec.id, name: spec.name, w, h, crates, tunnels, trains, wagons };
}

// spec: { id, name, seed, w, h, colors, crates, cars: [lo, hi], wagons: [lo, hi],
//         knot, minRoute, open, minSteps }
// cars: how long a train is at the start, locomotive included.
// wagons: loose wagons per train. knot: how often a wagon or a train is put
// in the way of another train. open: at most this many trains can go home
// before any other has moved.
export function generateLevel(spec) {
  const rng = mulberry32(spec.seed * 7919 + 101);
  const full = { crates: 0, cars: [1, 1], wagons: [1, 2], knot: 0.5, minRoute: 3, open: 99, minSteps: 0, ...spec };
  for (let attempt = 0; attempt < 400; attempt++) {
    const level = build(full, rng);
    if (!level) continue;
    const board = new Board(level);
    const solution = solve(board);
    if (!solution || solution.steps < full.minSteps) continue;
    if (openTrains(board).length > full.open) continue;
    return { ...level, solution };
  }
  throw new Error(`Could not generate level for seed ${spec.seed}`);
}
