// Rope Train: boot and game flow (menu -> level -> win / fail).

import { Sfx } from './audio.js';
import { Board, DOWN, LEFT, RIGHT, UP } from './board.js';
import { COLORS, COLOR_LABELS, START_COINS, STORAGE_KEY } from './config.js';
import { Fx } from './fx.js';
import { Hud } from './hud.js';
import { LEVELS } from './levels.js';
import { GameScene } from './scene.js';
import { hint } from './sim.js';

const IDLE_HINT_DELAY = 6; // seconds without a drag before the first hint
const IDLE_HINT_REPEAT = 3.5;
const LOW_TIME = 10; // seconds left at which the clock turns red and ticks
const REACH = 0.55; // how far, in cells, the finger must be ahead of the locomotive before it drives
const SIDE_REACH = 0.4;
const BUMP_GAP = 0.4; // seconds between two bumps against the same thing
const FAIL_CARD_DELAY = 0.9;

function loadSave() {
  const fallback = { coins: START_COINS, done: {}, sound: true };
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (data && typeof data.coins === 'number') return { ...fallback, ...data, done: { ...data.done } };
  } catch {
    // Private mode or corrupted data: start fresh.
  }
  return fallback;
}

function storeSave(save) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch {
    // Storage unavailable; progress simply lasts for this visit.
  }
}

class Game {
  constructor() {
    this.frame = document.getElementById('frame');
    const glCanvas = document.getElementById('gl');
    this.canvas = glCanvas;

    this.save = loadSave();
    this.sfx = new Sfx();
    this.sfx.enabled = this.save.sound;
    this.scene = new GameScene(glCanvas);
    this.fx = new Fx(document.getElementById('fx'));
    this.levels = LEVELS.map((spec) => {
      const level = spec.build();
      return { ...spec, level, trains: level.trains.length, wagons: level.wagons.length };
    });

    const withClick = (fn) => () => {
      this.sfx.click();
      fn();
    };
    this.hud = new Hud({
      pickLevel: (i) => {
        this.sfx.click();
        this.startLevel(i);
      },
      next: withClick(() => this.startLevel(this.levelIndex + 1)),
      replay: withClick(() => this.startLevel(this.levelIndex)),
      home: withClick(() => this.showMenu()),
      resume: withClick(() => this.setPaused(false)),
      openSettings: () => {
        // Only while a round is running; the end-of-level cards have their own buttons.
        if (this.state !== 'intro' && this.state !== 'playing') return;
        this.sfx.click();
        this.setPaused(true);
      },
      toggleSound: () => this.toggleSound(),
    });

    this.state = 'boot'; // menu | intro | playing | winning | losing | ended
    this.levelIndex = 0;
    this.board = null;
    this.tutorial = false; // level 1, until its first train is home
    this.idle = 0;
    this.paused = false;
    this.drag = null; // { id, x, y, pointer, bumpAt }
    this.timeLeft = 0;
    this.clock = false; // runs from the first drag
    this.lastTick = 0;
    this.hinted = { steps: -1, value: null };

    this.scene.on.couple = (color, at, complete) => {
      this.sfx.couple();
      if (complete) this.sfx.ready();
      this.fx.spark(at.x, at.y, COLORS[color]);
    };
    this.scene.on.home = (color, at) => {
      this.sfx.whistle();
      this.fx.burst(at.x, at.y, COLORS[color]);
    };

    glCanvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      this.grab(e);
    });
    glCanvas.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.pointer) return;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    const drop = (e) => {
      if (this.drag && e.pointerId === this.drag.pointer) this.release();
    };
    glCanvas.addEventListener('pointerup', drop);
    glCanvas.addEventListener('pointercancel', drop);
    glCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('pointerdown', () => this.sfx.unlock(), { capture: true });
    new ResizeObserver(() => this.resize()).observe(this.frame);
    this.resize();

    this.hud.setCoins(this.save.coins);
    this.scene.onFrame = (dt) => this.frameTick(dt);
    this.scene.start();
  }

  resize() {
    const rect = this.frame.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (!width || !height) return;
    this.frame.style.fontSize = `${width / 36}px`;
    this.scene.resize(width, height);
    this.fx.resize(width, height);
    if (this.tutorial && this.state === 'playing' && !this.drag) this.showTutorial();
  }

  frameTick(dt) {
    this.fx.update(dt);
    this.hud.update(dt);
    this.driveDrag();
    this.runClock(dt);
    this.updateIdleHint(dt);
  }

  // ------------------------------------------------------------------ flow --

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      this.release();
      this.hud.showSettings(this.save.sound);
    } else {
      this.idle = 0;
      this.hud.hideSettings();
    }
  }

  resetRound() {
    this.paused = false;
    this.drag = null;
    this.clock = false;
    this.fx.clear();
    this.hud.hideModals();
    this.hud.hideHint();
  }

  showMenu() {
    this.resetRound();
    this.state = 'menu';
    this.tutorial = false;
    this.board = new Board(this.levels[0].level);
    this.scene.loadBoard(this.board, { menu: true });
    this.hud.showMenu(this.levels, this.save.done);
  }

  startLevel(index) {
    this.resetRound();
    this.levelIndex = Math.max(0, Math.min(this.levels.length - 1, index));
    this.hud.hideMenu();

    const spec = this.levels[this.levelIndex];
    this.board = new Board(spec.level);
    const introTime = this.scene.loadBoard(this.board);
    this.hud.setLevel(this.levelIndex + 1);
    this.timeLeft = spec.time;
    this.lastTick = 0;
    this.hud.setTime(this.timeLeft, false);

    this.tutorial = this.levelIndex === 0;
    this.idle = 0;
    this.state = 'intro';
    this.scene.after(introTime, () => {
      this.state = 'playing';
      this.showTutorial();
    });
  }

  // The clock starts with the first drag and stops while the game is paused.
  runClock(dt) {
    if (this.state !== 'playing' || this.paused || !this.clock) return;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    const low = this.timeLeft <= LOW_TIME;
    this.hud.setTime(this.timeLeft, low);
    const second = Math.ceil(this.timeLeft);
    if (low && second !== this.lastTick && this.timeLeft > 0) {
      this.lastTick = second;
      this.sfx.tick();
    }
    if (this.timeLeft <= 0) this.timeUp();
  }

  timeUp() {
    this.state = 'losing';
    this.release();
    this.hud.hideHint();
    this.sfx.thud();
    this.scene.after(FAIL_CARD_DELAY, () => this.lose());
  }

  // The next stretch worth driving, worked out once per position.
  nextHint() {
    if (this.hinted.steps !== this.board.steps) this.hinted = { steps: this.board.steps, value: hint(this.board) };
    return this.hinted.value;
  }

  showTutorial(withHand = true) {
    if (!this.tutorial || this.state !== 'playing' || (withHand && this.drag)) return;
    const next = this.nextHint();
    if (!next) {
      this.hud.hideHint();
      return;
    }
    const train = this.board.trains[next.train];
    const label = `<b style="color:${COLORS[train.color]}">${COLOR_LABELS[train.color]}</b>`;
    this.hud.showHint(
      next.kind === 'exit'
        ? `It has all its wagons! Drive it into the ${label} tunnel.`
        : `Drag the ${label} locomotive onto a ${label} wagon. The wagon hooks on behind!`,
    );
    const cells = [train.cells[0]];
    for (const dir of next.dirs) cells.push(cells[cells.length - 1] + this.board.offset[dir]);
    if (withHand) this.hud.setHandPath(cells.map((cell) => this.scene.cellClient(cell)));
  }

  // After a few seconds without a drag, a train that can get somewhere hops.
  updateIdleHint(dt) {
    if (this.state !== 'playing' || this.paused || this.drag || this.tutorial) return;
    this.idle += dt;
    if (this.idle < IDLE_HINT_DELAY) return;
    this.idle = IDLE_HINT_DELAY - IDLE_HINT_REPEAT;
    const next = this.nextHint();
    if (next) this.scene.nudge(next.train);
  }

  toggleSound() {
    this.save.sound = !this.save.sound;
    this.sfx.enabled = this.save.sound;
    storeSave(this.save);
    this.hud.setSoundLabel(this.save.sound);
    this.sfx.click();
  }

  // ------------------------------------------------------------------ drag --

  grab(e) {
    if (this.state !== 'playing' || this.paused || this.drag) return;
    const id = this.scene.pickTrain(e.clientX, e.clientY);
    if (id < 0) return;
    this.drag = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId, bumpAt: -1 };
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Not every pointer can be captured; the drag still works inside the canvas.
    }
    this.clock = true;
    this.idle = 0;
    this.scene.select(id);
    this.sfx.click();
    this.hud.setHandPath(null);
  }

  release() {
    if (!this.drag) return;
    this.drag = null;
    this.idle = 0;
    this.scene.select(-1);
    if (this.tutorial) this.scene.after(0.35, () => this.showTutorial());
  }

  // Drives the dragged train one cell toward the finger, when it is ready for it.
  driveDrag() {
    const drag = this.drag;
    if (!drag || this.state !== 'playing' || this.paused || this.scene.busy(drag.id)) return;
    const train = this.board.trains[drag.id];
    const at = this.scene.ground(drag.x, drag.y);
    if (!at || train.gone) return;
    const [hx, hy] = this.board.xy(train.cells[0]);
    const dx = at.x - hx;
    const dy = at.y - hy;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < REACH) return;
    const across = dx > 0 ? RIGHT : LEFT;
    const along = dy > 0 ? DOWN : UP;
    const tries = ax >= ay ? [across] : [along];
    if (Math.min(ax, ay) > SIDE_REACH) tries.push(ax >= ay ? along : across);

    let blocked = null;
    for (const dir of tries) {
      const result = this.board.step(drag.id, dir);
      if (result.ok) {
        this.stepped(result);
        return;
      }
      blocked ??= result;
    }
    if (this.scene.time - drag.bumpAt < BUMP_GAP) return;
    drag.bumpAt = this.scene.time;
    this.scene.bump(drag.id, blocked.dir);
    this.sfx.thud();
    if (blocked.why === 'closed') this.scene.denyTunnel(blocked.tunnel);
  }

  stepped(result) {
    const wait = this.scene.play(result);
    if (result.kind === 'move' || result.kind === 'back') this.sfx.chug();
    if (result.kind === 'collect' && this.tutorial) this.showTutorial(false);
    if (result.kind !== 'exit') return;

    this.drag = null;
    if (result.state === 'won') {
      this.state = 'winning';
      this.hud.hideHint();
      this.scene.after(wait + 0.45, () => this.win());
    } else if (this.tutorial) {
      this.tutorial = false;
      this.hud.setHandPath(null);
      this.hud.showHint('Now bring the other train home. The clock is running!');
      this.scene.after(4, () => this.state === 'playing' && this.hud.hideHint());
    }
  }

  win() {
    if (this.state !== 'winning') return;
    this.state = 'ended';
    const level = this.levels[this.levelIndex];
    this.save.done[level.id] = true;
    this.save.coins += level.reward;
    storeSave(this.save);
    this.fx.confetti();
    this.sfx.win();
    this.hud.setCoins(this.save.coins, true);
    this.scene.after(0.75, () => {
      this.hud.showWin({
        reward: level.reward,
        timeLeft: this.timeLeft,
        hasNext: this.levelIndex < this.levels.length - 1,
      });
    });
  }

  lose() {
    if (this.state !== 'losing') return;
    this.state = 'ended';
    this.sfx.lose();
    this.hud.showFail({ trainsLeft: this.board.left });
  }

  // Debug helper: drives the hinted stretch, one cell at a time. Returns the
  // number of cells it will drive (0 when there is nothing to do).
  autoDrive() {
    if (this.state !== 'playing') return 0;
    const next = this.nextHint();
    if (!next) return 0;
    this.clock = true;
    const go = (i) => {
      if (this.state !== 'playing' || i >= next.dirs.length) return;
      if (this.scene.busy(next.train)) {
        this.scene.after(0.01, () => go(i));
        return;
      }
      const result = this.board.step(next.train, next.dirs[i]);
      if (result.ok) this.stepped(result);
      go(i + 1);
    };
    go(0);
    return next.dirs.length;
  }
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const loading = document.getElementById('loading');

  if (params.has('sim')) {
    const target = document.getElementById('sim-report');
    target.classList.add('show');
    loading.classList.add('hidden');
    import('./sim.js').then((sim) => sim.renderReport(target));
    return;
  }

  // The signs over the tunnels are drawn with the game font, so wait for it (briefly).
  try {
    await Promise.race([document.fonts.load("700 80px 'Fredoka'"), new Promise((resolve) => setTimeout(resolve, 1500))]);
  } catch {
    // The signs fall back to the system font.
  }

  let game;
  try {
    game = new Game();
  } catch (error) {
    console.error(error);
    loading.textContent = 'This device could not start WebGL.';
    return;
  }
  window.RT = game;

  const level = Number.parseInt(params.get('level') ?? '', 10);
  if (Number.isInteger(level) && level >= 1 && level <= game.levels.length) game.startLevel(level - 1);
  else game.showMenu();
  requestAnimationFrame(() => game.hud.hideLoading());
}

boot();
