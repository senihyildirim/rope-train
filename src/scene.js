// Three.js view of a Board: the tray with its crates and tunnels, the trains
// and every animation. The Board decides what happens; this file only shows
// it.
//
// The grid lies in the (x, y) plane with its middle on the origin, and z
// comes up out of it toward the player. Grid row 0 is at the top (high y).

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { DX, DY, WALL } from './board.js';
import { AXLE } from './config.js';
import { RIM, TUNNEL_DEPTH, counterTexture, createCar, createCrate, createLabel, createRing, createRope, createTray, createTunnel, setEnvironmentMap } from './models.js';

const PITCH = THREE.MathUtils.degToRad(30); // the camera looks at the board from a little below
const FOV = 24;
const GAME_BAND = { top: 0.16, bottom: 0.96 }; // share of the frame the level may use
const MENU_BAND = { top: 0.35, bottom: 0.6 }; // on the menu the board is a showpiece

const STEP_TIME = 0.085; // seconds a train takes to drive one cell
const EXIT_SPEED = 8; // cells a second into the tunnel
const FLY_TIME = 0.34; // a picked-up wagon hopping to the back of its train
const TURN_RATE = 26; // radians a second a car may swing round
const HITCH = 0.36; // where the rope is tied, from the middle of a car
const LABEL_Z = 0.98;

export const ease = {
  linear: (t) => t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inCubic: (t) => t * t * t,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const turn = (from, to) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export class GameScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.NoToneMapping; // keeps the toy colours fully saturated
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envMap = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    setEnvironmentMap(this.envMap);

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#f3dcc0', 1.2));
    this.keyLight = new THREE.DirectionalLight('#ffffff', 1.75);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.03;
    this.keyLight.shadow.radius = 3;
    const shadowCam = this.keyLight.shadow.camera;
    shadowCam.near = 1;
    shadowCam.far = 60;
    shadowCam.left = shadowCam.bottom = -8;
    shadowCam.right = shadowCam.top = 8;
    this.scene.add(this.keyLight, this.keyLight.target);

    // The table everything stands on; it only catches shadows.
    const table = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.17 }));
    table.position.z = -0.3;
    table.receiveShadow = true;
    this.scene.add(table);

    this.camera = new THREE.PerspectiveCamera(FOV, 9 / 16, 2, 300);

    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.board = null;
    this.menu = false;
    this.trains = []; // train views, by train id
    this.wagons = []; // loose wagons, by wagon id; null once picked up
    this.tunnels = []; // { group, label, home }
    this.ring = null;
    this.selected = -1;
    this.busyUntil = 0; // scene time at which the last train is in its tunnel

    // Hooks for sound and effects; main.js fills these in.
    this.on = { couple: null, home: null };

    this.tweens = [];
    this.time = 0;
    this.width = 360;
    this.height = 640;
    this.onFrame = null;
    this.raf = 0;

    this.v3 = new THREE.Vector3();
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.25);
  }

  // ------------------------------------------------------------ sizing ----

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.fitCamera();
  }

  // Backs the camera off until the tray and its tunnels fit their band of
  // the frame, then slides the picture to centre it there.
  fitCamera() {
    if (!this.board) return;
    const band = this.menu ? MENU_BAND : GAME_BAND;
    const hw = this.board.w / 2 + TUNNEL_DEPTH + 0.1;
    const hh = this.board.h / 2 + TUNNEL_DEPTH + 0.1;
    const points = [];
    for (const x of [-hw, hw]) points.push([x, -hh, 0], [x, hh, 0], [x, hh, LABEL_Z + 0.2], [x, -hh, 0.7]);
    const target = new THREE.Vector3(0, 0, 0);
    const back = new THREE.Vector3(0, -Math.sin(PITCH), Math.cos(PITCH));
    const camera = this.camera;
    camera.aspect = this.width / this.height;
    camera.clearViewOffset();

    const probe = new THREE.Vector3();
    const measure = (distance) => {
      camera.position.copy(target).addScaledVector(back, distance);
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      let maxX = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [x, y, z] of points) {
        probe.set(x, y, z).project(camera);
        maxX = Math.max(maxX, Math.abs(probe.x));
        minY = Math.min(minY, probe.y);
        maxY = Math.max(maxY, probe.y);
      }
      return { maxX, minY, maxY };
    };

    let lo = 4;
    let hi = 250;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      const m = measure(mid);
      if (m.maxX <= 0.97 && m.maxY - m.minY <= 2 * (band.bottom - band.top)) hi = mid;
      else lo = mid;
    }
    const m = measure(hi);
    const wanted = 1 - (band.top + band.bottom); // where the middle of the band is, in NDC
    const shift = (((m.maxY + m.minY) / 2 - wanted) / 2) * this.height;
    camera.setViewOffset(this.width, this.height, 0, -shift, this.width, this.height);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    this.keyLight.target.position.copy(target);
    this.keyLight.position.copy(target).add(new THREE.Vector3(-6, 8, 18));
  }

  // ------------------------------------------------------------- level ----

  clearWorld() {
    this.tweens.length = 0;
    this.world.traverse((o) => {
      if (!o.isMesh || o.userData.shared) return;
      o.geometry.dispose();
      o.material.dispose();
    });
    this.world.clear();
    this.trains = [];
    this.wagons = [];
    this.tunnels = [];
    this.ring = null;
    this.selected = -1;
    this.busyUntil = 0;
  }

  // Middle of a cell, in world units. Works for the ring of cells around the grid too.
  cellPos(cell) {
    const [x, y] = this.board.xy(cell);
    return { x: x - (this.board.w - 1) / 2, y: (this.board.h - 1) / 2 - y };
  }

  // The line a train lies on: its cells, locomotive first, and the cell its
  // last car has just left (so that car knows which way it came from).
  pathOf(train) {
    const pts = train.cells.map((cell) => this.cellPos(cell));
    const behind = train.trail[train.trail.length - 1];
    if (behind !== undefined) pts.push(this.cellPos(behind));
    return pts;
  }

  // Builds the scene for a board. Returns how long the intro takes.
  loadBoard(board, { intro = true, menu = false } = {}) {
    this.clearWorld();
    this.board = board;
    this.menu = menu;
    const pops = []; // things that pop up one after the other

    const angle = (dir) => Math.atan2(-DY[dir], DX[dir]);
    const gaps = board.tunnels.map((t) => {
      const p = this.cellPos(t.cell);
      return { side: t.dir, at: t.dir === 0 || t.dir === 2 ? p.x : p.y };
    });
    this.world.add(createTray(board.w, board.h, gaps));

    for (let y = 0; y < board.h; y++) {
      for (let x = 0; x < board.w; x++) {
        const cell = board.idx(x, y);
        if (board.grid[cell] !== WALL) continue;
        const crate = createCrate();
        const p = this.cellPos(cell);
        crate.position.set(p.x, p.y, 0);
        crate.rotation.z = (((x * 7 + y * 13) % 5) - 2) * 0.035;
        this.world.add(crate);
        pops.push(crate);
      }
    }

    board.tunnels.forEach((t, i) => {
      const group = createTunnel(t.color);
      const p = this.cellPos(t.cell);
      // The cell is a whole cell out; the mouth stays against the grid.
      group.position.set(p.x, p.y, 0);
      group.rotation.z = angle(t.dir);
      const label = createLabel();
      const out = TUNNEL_DEPTH / 2 - 0.5;
      label.position.set(p.x + DX[t.dir] * out, p.y - DY[t.dir] * out, LABEL_Z);
      label.rotation.x = PITCH;
      this.world.add(group, label);
      this.tunnels.push({ group, label, home: { x: p.x, y: p.y }, shake: 0 });
      pops.push(group);
      this.showCount(i);
    });

    board.wagons.forEach((w, i) => {
      const car = createCar(w.color, 'wagon');
      const p = this.cellPos(w.cell);
      car.position.set(p.x, p.y, 0);
      car.rotation.z = i % 2 ? Math.PI / 2 : 0;
      car.userData.rot = car.rotation.z;
      this.world.add(car);
      this.wagons.push(car);
      pops.push(car);
    });

    board.trains.forEach((train, id) => {
      const cars = train.cells.map((_, i) => createCar(train.color, i ? 'wagon' : 'loco'));
      const view = { id, cars, ropes: [], pts: this.pathOf(train), base: 0, anim: null, pop: 1, exiting: false, gone: false, bump: null, hop: 0 };
      for (const car of cars) this.world.add(car);
      this.trains.push(view);
      this.layout(view, 1);
      if (intro && !menu) {
        view.pop = 0.001;
        this.tween({ delay: 0.25 + id * 0.08, dur: 0.4, ease: ease.outBack, update: (k) => (view.pop = Math.max(0.001, k)) });
      }
    });

    this.ring = createRing();
    this.ring.visible = false;
    this.world.add(this.ring);

    let introTime = 0;
    if (intro && !menu) {
      pops.forEach((obj, i) => {
        obj.scale.setScalar(0.001);
        const delay = 0.05 + i * 0.025;
        this.tween({ delay, dur: 0.36, ease: ease.outBack, update: (k) => obj.scale.setScalar(Math.max(0.001, k)) });
        introTime = Math.max(introTime, delay + 0.36);
      });
      introTime = Math.max(introTime, 0.25 + board.trains.length * 0.08 + 0.4);
    }
    this.fitCamera();
    return introTime;
  }

  // The sign over a tunnel: wagons its train has / wagons it needs.
  showCount(index) {
    const tunnel = this.tunnels[index];
    const train = this.board.trains.find((t) => t.color === this.board.tunnels[index].color);
    if (!train) return;
    const ready = train.need === 0;
    const text = train.gone ? '✓' : train.total ? `${train.total - train.need}/${train.total}` : 'GO';
    tunnel.label.material.map = counterTexture(text, ready);
    tunnel.label.material.needsUpdate = true;
  }

  // ------------------------------------------------------------ trains ----

  // A point on a train's line, `d` cells behind the front of it.
  sample(view, d, out) {
    const pts = view.pts;
    const last = pts.length - 1;
    if (last === 0) {
      const dir = this.board.trains[view.id].dir;
      out.x = pts[0].x - DX[dir] * d;
      out.y = pts[0].y + DY[dir] * d;
    } else if (d <= 0) {
      out.x = pts[0].x + (pts[0].x - pts[1].x) * -d;
      out.y = pts[0].y + (pts[0].y - pts[1].y) * -d;
    } else if (d >= last) {
      out.x = pts[last].x + (pts[last].x - pts[last - 1].x) * (d - last);
      out.y = pts[last].y + (pts[last].y - pts[last - 1].y) * (d - last);
    } else {
      const i = Math.floor(d);
      out.x = lerp(pts[i].x, pts[i + 1].x, d - i);
      out.y = lerp(pts[i].y, pts[i + 1].y, d - i);
    }
    return out;
  }

  // Puts every car of a train, and the ropes between them, where they belong.
  layout(view, dt) {
    const front = { x: 0, y: 0 };
    const rear = { x: 0, y: 0 };
    view.cars.forEach((car, i) => {
      const d = i + view.base;
      this.sample(view, d - AXLE, front);
      this.sample(view, d + AXLE, rear);
      let x = (front.x + rear.x) / 2;
      let y = (front.y + rear.y) / 2;
      let z = 0;
      const want = Math.atan2(front.y - rear.y, front.x - rear.x);
      if (car.userData.rot === undefined) car.userData.rot = want;
      const swing = turn(car.userData.rot, want);
      const most = TURN_RATE * dt;
      car.userData.rot += Math.max(-most, Math.min(most, swing));
      let scale = view.pop;
      if (view.exiting) scale *= clamp01((d - 0.1) / 0.4);

      const fly = car.userData.fly;
      if (fly) {
        fly.t += dt;
        const k = ease.inOutCubic(clamp01(fly.t / FLY_TIME));
        x = lerp(fly.x, x, k);
        y = lerp(fly.y, y, k);
        z = Math.sin(Math.PI * k) * 0.85;
        car.userData.rot = fly.rot + turn(fly.rot, want) * k;
        scale *= 1 + Math.sin(Math.PI * k) * 0.18;
        if (fly.t >= FLY_TIME) car.userData.fly = null;
      }
      if (i === 0) {
        if (view.bump) {
          const k = Math.sin(Math.PI * clamp01(view.bump.t / 0.16));
          x += view.bump.x * k * 0.13;
          y += view.bump.y * k * 0.13;
          view.bump.t += dt;
          if (view.bump.t >= 0.16) view.bump = null;
        }
        z += view.hop;
      }
      car.visible = scale > 0.02;
      car.position.set(x, y, z);
      car.rotation.z = car.userData.rot;
      car.scale.setScalar(Math.max(0.001, scale));
    });

    for (let i = 0; i < view.cars.length - 1; i++) {
      const a = view.cars[i];
      const b = view.cars[i + 1];
      if (!view.ropes[i]) {
        view.ropes[i] = createRope();
        this.world.add(view.ropes[i]);
      }
      const rope = view.ropes[i];
      const ax = a.position.x - Math.cos(a.rotation.z) * HITCH * a.scale.x;
      const ay = a.position.y - Math.sin(a.rotation.z) * HITCH * a.scale.x;
      const bx = b.position.x + Math.cos(b.rotation.z) * HITCH * b.scale.x;
      const by = b.position.y + Math.sin(b.rotation.z) * HITCH * b.scale.x;
      const length = Math.hypot(bx - ax, by - ay);
      rope.visible = a.visible && b.visible && !b.userData.fly && length > 0.01;
      rope.position.set((ax + bx) / 2, (ay + by) / 2, 0.19 + (a.position.z + b.position.z) / 2);
      rope.rotation.z = Math.atan2(by - ay, bx - ax);
      rope.scale.set(Math.max(0.01, length), view.pop, view.pop);
    }
  }

  // True while a train is still driving the step it was last given.
  busy(id) {
    const view = this.trains[id];
    return !view || view.gone || view.exiting || view.anim !== null;
  }

  // Plays one result of Board.step. Returns how long it takes.
  play(result) {
    const view = this.trains[result.train];
    const train = this.board.trains[result.train];
    if (result.kind === 'move' || result.kind === 'collect') {
      view.pts = this.pathOf(train);
      view.base = 1;
      view.anim = { from: 1, to: 0, t: 0, dur: STEP_TIME, done: null };
      if (result.kind === 'collect') {
        const car = this.wagons[result.wagon];
        this.wagons[result.wagon] = null;
        car.userData.fly = { t: 0, x: car.position.x, y: car.position.y, rot: car.rotation.z };
        car.userData.rot = car.rotation.z;
        view.cars.push(car);
        this.showCount(this.board.tunnelOf(train.color));
        this.pulseLabel(this.board.tunnelOf(train.color));
        if (this.on.couple) this.on.couple(train.color, this.toClient({ x: car.position.x, y: car.position.y, z: 0.4 }), train.need === 0);
        return FLY_TIME;
      }
      return STEP_TIME;
    }
    if (result.kind === 'back') {
      view.pts = [this.cellPos(result.from), ...this.pathOf(train)];
      view.base = 0;
      view.anim = {
        from: 0,
        to: 1,
        t: 0,
        dur: STEP_TIME,
        done: () => {
          view.pts.shift();
          view.base = 0;
        },
      };
      return STEP_TIME;
    }

    // Into the tunnel: the whole train follows the locomotive in.
    const tunnel = this.board.tunnels[result.tunnel];
    view.pts = [this.cellPos(tunnel.cell), ...result.cells.map((cell) => this.cellPos(cell))];
    view.base = 1;
    view.exiting = true;
    const n = view.cars.length;
    const dur = (n + 0.9) / EXIT_SPEED;
    view.anim = {
      from: 1,
      to: 0.1 - n,
      t: 0,
      dur,
      done: () => {
        view.gone = true;
        for (const obj of [...view.cars, ...view.ropes]) this.world.remove(obj);
        this.showCount(result.tunnel);
        this.pulseLabel(result.tunnel);
      },
    };
    if (this.selected === view.id) this.select(-1);
    this.busyUntil = Math.max(this.busyUntil, this.time + dur);
    const mouth = this.cellPos(tunnel.entry);
    if (this.on.home) this.on.home(train.color, this.toClient({ x: lerp(mouth.x, view.pts[0].x, 0.5), y: lerp(mouth.y, view.pts[0].y, 0.5), z: 0.4 }), dur);
    return dur;
  }

  // ---------------------------------------------------------- feedback ----

  select(id) {
    this.selected = id;
    if (this.ring) this.ring.visible = id >= 0;
  }

  // The locomotive runs into something.
  bump(id, dir) {
    const view = this.trains[id];
    if (view && !view.bump) view.bump = { t: 0, x: DX[dir], y: -DY[dir] };
  }

  // The idle hint: the locomotive of this train hops.
  nudge(id) {
    const view = this.trains[id];
    if (!view || view.gone) return;
    this.tween({ key: `hop${id}`, dur: 0.7, update: (k) => (view.hop = Math.abs(Math.sin(k * Math.PI * 2)) * 0.28 * (1 - k * 0.4)), done: () => (view.hop = 0) });
  }

  // A train without all its wagons tried the tunnel: the tunnel says no.
  denyTunnel(index) {
    const tunnel = this.tunnels[index];
    if (!tunnel) return;
    const side = this.board.tunnels[index].dir % 2 === 0 ? 'x' : 'y';
    this.tween({
      key: `deny${index}`,
      dur: 0.34,
      update: (k) => {
        tunnel.group.position.x = tunnel.home.x;
        tunnel.group.position.y = tunnel.home.y;
        tunnel.group.position[side] += Math.sin(k * Math.PI * 5) * 0.05 * (1 - k);
      },
    });
    this.pulseLabel(index);
  }

  pulseLabel(index) {
    const tunnel = this.tunnels[index];
    if (!tunnel) return;
    this.tween({ key: `label${index}`, dur: 0.36, update: (k) => tunnel.label.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.4) });
  }

  // --------------------------------------------------------- projection ----

  toClient(world) {
    const rect = this.canvas.getBoundingClientRect();
    const v = this.v3.set(world.x, world.y, world.z ?? 0).project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  cellClient(cell) {
    const p = this.cellPos(cell);
    return this.toClient({ x: p.x, y: p.y, z: 0.25 });
  }

  // Where a client position lies on the board, in grid units: whole numbers
  // are the middles of the cells.
  ground(clientX, clientY) {
    if (!this.board) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.ray.intersectPlane(this.plane, this.v3);
    if (!hit) return null;
    return { x: hit.x + (this.board.w - 1) / 2, y: (this.board.h - 1) / 2 - hit.y };
  }

  // The train whose locomotive is under (or nearest to) a client position: its id, or -1.
  pickTrain(clientX, clientY) {
    const at = this.ground(clientX, clientY);
    if (!at) return -1;
    let best = -1;
    let bestDist = 0.85;
    this.board.trains.forEach((train, id) => {
      if (train.gone) return;
      const [x, y] = this.board.xy(train.cells[0]);
      const dist = Math.hypot(at.x - x, at.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = id;
      }
    });
    return best;
  }

  // ---------------------------------------------------------- animation ----

  tween({ key = null, delay = 0, dur = 0.3, ease: fn = ease.linear, update, done }) {
    if (key) this.cancel(key);
    this.tweens.push({ key, t: -delay, dur, fn, update, done });
  }

  cancel(key) {
    this.tweens = this.tweens.filter((tw) => tw.key !== key);
  }

  after(seconds, done) {
    this.tween({ delay: Math.max(0, seconds), dur: 0.0001, update: () => {}, done });
  }

  step(dt) {
    this.time += dt;
    const active = this.tweens;
    this.tweens = [];
    const finished = [];
    for (const tw of active) {
      tw.t += dt;
      if (tw.t < 0) {
        this.tweens.push(tw);
        continue;
      }
      const k = Math.min(1, tw.t / tw.dur);
      tw.update(tw.fn(k), k);
      if (k < 1) this.tweens.push(tw);
      else if (tw.done) finished.push(tw.done);
    }
    for (const done of finished) done();

    for (const view of this.trains) {
      if (view.gone) continue;
      const anim = view.anim;
      if (anim) {
        anim.t += dt;
        const k = Math.min(1, anim.t / anim.dur);
        view.base = lerp(anim.from, anim.to, k);
        if (k >= 1) {
          view.anim = null;
          if (anim.done) anim.done();
          if (view.gone) continue;
        }
      }
      this.layout(view, dt);
    }

    if (this.ring && this.ring.visible) {
      const view = this.trains[this.selected];
      if (!view || view.gone || view.exiting) this.ring.visible = false;
      else {
        const loco = view.cars[0];
        this.ring.position.set(loco.position.x, loco.position.y, 0.016);
        this.ring.scale.setScalar(1 + Math.sin(this.time * 7) * 0.06);
      }
    }
  }

  start() {
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.step(dt);
      this.renderer.render(this.scene, this.camera);
      if (this.onFrame) this.onFrame(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }
}
