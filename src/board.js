// Rope Train rules, with no rendering.
//
// The board is a grid. A train is a chain of cells, locomotive first; it moves
// one cell at a time and its wagons follow the cells it has been through. A
// loose wagon of the train's own colour is picked up by driving onto it: the
// train gets one car longer. A train that has all of its wagons may drive into
// the tunnel of its colour, which takes it off the board. Crates, other
// trains and wagons of other colours are in the way.
//
// Cells are numbered on a grid that has one extra ring around it, so every
// neighbour of a cell is a valid index. Tunnels stand on that ring.

export const UP = 0;
export const RIGHT = 1;
export const DOWN = 2;
export const LEFT = 3;
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];

export const WALL = -1;
export const WAGON = 100; // grid value of loose wagon 0
const TRAIL_MAX = 96;

export class Board {
  // level: { w, h, crates: [[x, y]], trains: [{ color, cells: [[x, y]], dir }],
  //          wagons: [{ color, x, y }], tunnels: [{ color, x, y, dir }] }
  // A tunnel is given by the cell in front of it and the way a train drives in.
  constructor(level) {
    this.w = level.w;
    this.h = level.h;
    this.W = level.w + 2;
    this.offset = [-this.W, 1, this.W, -1];
    const size = this.W * (level.h + 2);
    this.grid = new Int16Array(size).fill(WALL);
    this.tunnelAt = new Int8Array(size);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) this.grid[this.idx(x, y)] = 0;
    for (const [x, y] of level.crates) this.grid[this.idx(x, y)] = WALL;

    this.tunnels = level.tunnels.map((t, i) => {
      const entry = this.idx(t.x, t.y);
      const cell = entry + this.offset[t.dir];
      this.tunnelAt[cell] = i + 1;
      return { color: t.color, entry, cell, dir: t.dir };
    });
    this.wagons = level.wagons.map((w, i) => {
      const cell = this.idx(w.x, w.y);
      this.grid[cell] = WAGON + i;
      return { color: w.color, cell, taken: false };
    });
    this.trains = level.trains.map((t, i) => {
      const cells = t.cells.map(([x, y]) => this.idx(x, y));
      for (const cell of cells) this.grid[cell] = i + 1;
      const need = this.wagons.filter((w) => w.color === t.color).length;
      // trail: the cells the last car has left, newest last. The train can back up along them.
      return { color: t.color, cells, dir: t.dir, trail: [], need, total: need, gone: false };
    });
    this.left = this.trains.length;
    this.steps = 0;
    this.state = this.left ? 'playing' : 'won';
  }

  idx(x, y) {
    return (y + 1) * this.W + x + 1;
  }

  xy(cell) {
    return [(cell % this.W) - 1, Math.floor(cell / this.W) - 1];
  }

  clone() {
    const copy = Object.create(Board.prototype);
    Object.assign(copy, this);
    copy.grid = this.grid.slice();
    copy.wagons = this.wagons.map((w) => ({ ...w }));
    copy.trains = this.trains.map((t) => ({ ...t, cells: t.cells.slice(), trail: t.trail.slice() }));
    return copy;
  }

  tunnelOf(color) {
    return this.tunnels.findIndex((t) => t.color === color);
  }

  // What would happen if this train drove one cell that way. Either
  // { kind: 'move' | 'collect' | 'exit' | 'back' } or { kind: null, why }.
  probe(id, dir) {
    const train = this.trains[id];
    if (!train || train.gone) return { kind: null, why: 'gone' };
    const to = train.cells[0] + this.offset[dir];
    const tunnel = this.tunnelAt[to] - 1;
    if (tunnel >= 0) {
      if (this.tunnels[tunnel].color !== train.color) return { kind: null, why: 'tunnel', tunnel };
      if (train.need > 0) return { kind: null, why: 'closed', tunnel };
      return { kind: 'exit', tunnel };
    }
    const here = this.grid[to];
    if (here === 0) return { kind: 'move' };
    if (here === WALL) return { kind: null, why: 'wall' };
    if (here >= WAGON) {
      const wagon = here - WAGON;
      if (this.wagons[wagon].color === train.color) return { kind: 'collect', wagon };
      return { kind: null, why: 'wagon', wagon };
    }
    if (here - 1 !== id) return { kind: null, why: 'train', other: here - 1 };
    // Onto its own first wagon: the train backs up the way it came.
    if (to === train.cells[1]) {
      const behind = train.trail[train.trail.length - 1];
      if (behind !== undefined && this.grid[behind] === 0) return { kind: 'back' };
    }
    return { kind: null, why: 'self' };
  }

  // Drives the train one cell. Returns { ok, kind, train, from, to, ... }.
  step(id, dir) {
    const found = this.probe(id, dir);
    if (!found.kind || this.state !== 'playing') return { ok: false, train: id, dir, ...found };
    const train = this.trains[id];
    const from = train.cells[0];
    const to = from + this.offset[dir];
    const result = { ok: true, kind: found.kind, train: id, dir, from, to };

    if (found.kind === 'move') {
      const tail = train.cells.pop();
      this.grid[tail] = 0;
      train.trail.push(tail);
      if (train.trail.length > TRAIL_MAX) train.trail.shift();
      train.cells.unshift(to);
      this.grid[to] = id + 1;
      train.dir = dir;
    } else if (found.kind === 'collect') {
      this.wagons[found.wagon].taken = true;
      train.cells.unshift(to);
      this.grid[to] = id + 1;
      train.need -= 1;
      train.dir = dir;
      result.wagon = found.wagon;
    } else if (found.kind === 'back') {
      const behind = train.trail.pop();
      this.grid[from] = 0;
      train.cells.shift();
      train.cells.push(behind);
      this.grid[behind] = id + 1;
      train.dir = this.offset.indexOf(train.cells[0] - train.cells[1]);
      result.to = train.cells[0];
    } else {
      for (const cell of train.cells) this.grid[cell] = 0;
      train.gone = true;
      train.dir = dir;
      this.left -= 1;
      if (this.left === 0) this.state = 'won';
      result.tunnel = found.tunnel;
      result.cells = train.cells.slice();
    }
    this.steps += 1;
    result.state = this.state;
    return result;
  }
}
