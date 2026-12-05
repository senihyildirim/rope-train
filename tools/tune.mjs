// Level tuning helper:
//   node tools/tune.mjs [easy|medium|hard|all] [seedCount] [specOverridesJson] [show|sum]
// For each seed it prints the size of the level, how many cells the built-in
// solution drives, how many trains can go home before any other has moved,
// and how often a bot that does not plan wins. Seeds in src/levels.js were
// picked here. "show" also draws each board; "sum" prints only the totals.

import { Board } from '../src/board.js';
import { generateLevel, mulberry32 } from '../src/generator.js';
import { LEVEL_SPECS } from '../src/levels.js';
import { measure } from '../src/sim.js';

const which = process.argv[2];
const seedCount = Number(process.argv[3] ?? 30);
const overrides = JSON.parse(process.argv[4] ?? '{}');
const mode = process.argv[5] ?? '';
const pct = (v) => `${Math.round(v * 100)}%`.padStart(4);
const letter = { blue: 'B', red: 'R', yellow: 'Y', green: 'G', purple: 'U', orange: 'O' };

// Capital = locomotive, small = wagon (loose or coupled), # = crate, tunnels on the rim.
function draw(level) {
  const rows = [];
  for (let y = -1; y <= level.h; y++) rows.push(Array.from({ length: level.w + 2 }, (_, i) => (y < 0 || y >= level.h || i === 0 || i === level.w + 1 ? ' ' : '.')));
  const put = (x, y, ch) => {
    rows[y + 1][x + 1] = ch;
  };
  for (const [x, y] of level.crates) put(x, y, '#');
  for (const w of level.wagons) put(w.x, w.y, letter[w.color].toLowerCase());
  for (const t of level.trains) {
    t.cells.forEach(([x, y], i) => put(x, y, i ? '+' : letter[t.color]));
  }
  const dx = [0, 1, 0, -1];
  const dy = [-1, 0, 1, 0];
  for (const t of level.tunnels) put(t.x + dx[t.dir], t.y + dy[t.dir], letter[t.color]);
  for (const row of rows) console.log('   ' + row.join(' '));
  const board = new Board(level);
  console.log('   ' + level.solution.moves.map((m) => `${letter[board.trains[m.train].color]}${m.dirs.length}`).join(' -> '));
}

for (const base of LEVEL_SPECS) {
  if (which && which !== 'all' && base.id !== which) continue;
  const total = { steps: 0, open: 0, hasty: 0, n: 0 };
  console.log(`\n${base.name}`);
  for (let seed = 1; seed <= seedCount; seed++) {
    const spec = { ...base, ...overrides, seed };
    let level;
    try {
      level = generateLevel(spec);
    } catch {
      if (mode !== 'sum') console.log(`  seed ${String(seed).padStart(3)}  no level`);
      continue;
    }
    const m = measure(level, mulberry32(seed), 150);
    total.steps += m.steps;
    total.open += m.open;
    total.hasty += m.hasty;
    total.n += 1;
    if (mode !== 'sum') {
      console.log(`  seed ${String(seed).padStart(3)}  wagons ${String(m.wagons).padStart(2)}  steps ${String(m.steps).padStart(3)}  open ${m.open}/${m.trains}  hasty ${pct(m.hasty)}`);
    }
    if (mode === 'show') draw(level);
  }
  if (total.n) console.log(`  mean of ${total.n}: steps ${(total.steps / total.n).toFixed(1)}  open ${(total.open / total.n).toFixed(2)}  hasty ${pct(total.hasty / total.n)}`);
}
