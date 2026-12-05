// Procedural models and textures: the locomotives and wagons, the tunnels,
// the crates and the wooden tray they stand in. No model or image files.
//
// Everything is built in board space: x and y lie in the board, z comes up
// out of it. A car faces +x.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { COLORS } from './config.js';
import { mulberry32 } from './generator.js';

const WOOD = '#e2b174';
const WOOD_EDGE = '#c58a4f';
const TILE_A = '#f6e6c8';
const TILE_B = '#efd9b2';
const GOLD = '#f5c542';
const INK = '#3b2a1e';
const ROPE = '#c79a62';
const DARK = '#2a1d14';

export const RIM = 0.3; // width of the wall around the grid
export const TUNNEL_DEPTH = 0.72; // how far a tunnel reaches out from the grid

let environmentMap = null;
export function setEnvironmentMap(texture) {
  environmentMap = texture;
}

// ------------------------------------------------------------- helpers ----

function paint(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const count = g.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    data[i * 3] = c.r;
    data[i * 3 + 1] = c.g;
    data[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return g;
}

export function lighten(color, amount) {
  return new THREE.Color(color).lerp(new THREE.Color('#ffffff'), amount);
}

export function darken(color, amount) {
  return new THREE.Color(color).lerp(new THREE.Color('#1a1626'), amount);
}

const css = (color) => `#${color.getHexString()}`;

function roundedRect(w, h, radius) {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  const r = Math.min(radius, w / 2, h / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

// A rounded slab lying in (x, y), spanning z in [z0, z0 + depth].
function slab(w, h, radius, z0, depth, bevel, x = 0, y = 0) {
  const geometry = new THREE.ExtrudeGeometry(roundedRect(w, h, radius), {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geometry.translate(x, y, z0 + bevel);
  return geometry;
}

function box(lx, ly, lz, x, y, z) {
  const geometry = new THREE.BoxGeometry(lx, ly, lz);
  geometry.translate(x, y, z);
  return geometry;
}

// Cylinders by the axis they lie along.
function cylY(radius, length, x, y, z, segments = 20) {
  const geometry = new THREE.CylinderGeometry(radius, radius, length, segments);
  geometry.translate(x, y, z);
  return geometry;
}

function cylX(radius, length, x, y, z, segments = 24) {
  const geometry = new THREE.CylinderGeometry(radius, radius, length, segments);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(x, y, z);
  return geometry;
}

function ball(radius, x, y, z) {
  const geometry = new THREE.SphereGeometry(radius, 18, 12);
  geometry.translate(x, y, z);
  return geometry;
}

// Turns a profile of [radius, height] points around the z axis.
function lathe(profile, x, y, z, segments = 24) {
  const geometry = new THREE.LatheGeometry(
    profile.map(([r, h]) => new THREE.Vector2(r, h)),
    segments,
  );
  geometry.rotateX(Math.PI / 2);
  geometry.translate(x, y, z);
  return geometry;
}

function plasticMaterial(extra = {}) {
  return new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.5,
    metalness: 0,
    clearcoat: 0.12,
    clearcoatRoughness: 0.5,
    envMap: environmentMap,
    envMapIntensity: 0.1, // low: the flat tops would mirror the bright ceiling of the room
    ...extra,
  });
}

function matteMaterial(extra = {}) {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0,
    envMap: environmentMap,
    envMapIntensity: 0.15,
    ...extra,
  });
}

// A canvas texture with something drawn on it, made once per key.
const textureCache = new Map();
function drawn(key, width, height, draw) {
  if (!textureCache.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext('2d'), width, height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    textureCache.set(key, texture);
  }
  return textureCache.get(key);
}

// Materials and geometries that live as long as the page; the scene must not
// dispose of meshes marked userData.shared.
const shared = new Map();
function once(key, make) {
  if (!shared.has(key)) shared.set(key, make());
  return shared.get(key);
}

function sharedMesh(geometry, material, shadow = true) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.shared = true;
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  return mesh;
}

// -------------------------------------------------------------- trains ----

function carGeometry(color, kind) {
  const base = COLORS[color];
  const body = [];
  const metal = [];
  const wheels = (x, r) => {
    for (const side of [-1, 1]) {
      body.push(paint(cylY(r, 0.09, x, side * 0.225, r), INK));
      metal.push(cylY(r * 0.45, 0.11, x, side * 0.225, r, 12));
    }
  };

  if (kind === 'wagon') {
    body.push(paint(box(0.68, 0.32, 0.08, 0, 0, 0.16), INK));
    body.push(paint(slab(0.7, 0.5, 0.1, 0.18, 0.24, 0.03), base));
    body.push(paint(slab(0.7, 0.5, 0.1, 0.4, 0.035, 0.012), lighten(base, 0.28)));
    body.push(paint(slab(0.54, 0.34, 0.06, 0.415, 0.024, 0), darken(base, 0.5)));
    wheels(0.2, 0.1);
    wheels(-0.2, 0.1);
    metal.push(box(0.07, 0.1, 0.05, 0.36, 0, 0.17), box(0.07, 0.1, 0.05, -0.36, 0, 0.17));
  } else {
    body.push(paint(box(0.72, 0.34, 0.08, 0, 0, 0.17), INK));
    body.push(paint(cylX(0.185, 0.46, 0.1, 0, 0.37, 28), base));
    body.push(paint(cylX(0.2, 0.06, 0.31, 0, 0.37, 28), darken(base, 0.3)));
    body.push(paint(slab(0.3, 0.5, 0.07, 0.2, 0.37, 0.03, -0.23, 0), base));
    body.push(paint(box(0.16, 0.515, 0.12, -0.23, 0, 0.44), '#dff3ff'));
    body.push(paint(slab(0.38, 0.56, 0.08, 0.57, 0.07, 0.025, -0.23, 0), darken(base, 0.32)));
    body.push(paint(ball(0.055, 0.345, 0, 0.37), '#fff4c4'));
    wheels(0.2, 0.11);
    wheels(-0.2, 0.11);
    metal.push(
      lathe(
        [
          [0.001, 0],
          [0.07, 0],
          [0.07, 0.1],
          [0.125, 0.21],
          [0.09, 0.21],
          [0.001, 0.17],
        ],
        0.2,
        0,
        0.52,
      ),
    );
    metal.push(ball(0.08, 0.0, 0, 0.54));
    metal.push(cylX(0.192, 0.04, -0.03, 0, 0.37, 28), cylX(0.192, 0.04, 0.12, 0, 0.37, 28));
    metal.push(box(0.06, 0.46, 0.1, 0.38, 0, 0.15));
    metal.push(box(0.07, 0.1, 0.05, -0.37, 0, 0.17));
  }
  return { body: mergeGeometries(body), metal: mergeGeometries(metal.map((g) => (g.index ? g.toNonIndexed() : g))) };
}

// A locomotive or a wagon. It stands on z = 0 and faces +x.
export function createCar(color, kind) {
  const parts = once(`car:${kind}:${color}`, () => carGeometry(color, kind));
  const plastic = once('plastic', () => plasticMaterial());
  const gold = once('gold', () => new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.3, metalness: 0.75, envMap: environmentMap, envMapIntensity: 1 }));
  const group = new THREE.Group();
  group.add(sharedMesh(parts.body, plastic), sharedMesh(parts.metal, gold));
  return group;
}

// The rope between two cars: a unit length along x, scaled to fit.
export function createRope() {
  const geometry = once('rope', () => cylX(0.032, 1, 0, 0, 0, 8));
  const material = once('rope-material', () => new THREE.MeshStandardMaterial({ color: ROPE, roughness: 0.9 }));
  return sharedMesh(geometry, material, false);
}

// The ring under the locomotive that is being dragged.
export function createRing() {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.54, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false }));
  mesh.renderOrder = 2;
  return mesh;
}

// ------------------------------------------------------------- tunnels ----

function arch(radius, leg) {
  const shape = new THREE.Shape();
  shape.moveTo(-radius, 0);
  shape.lineTo(-radius, leg);
  shape.absarc(0, leg, radius, Math.PI, 0, true);
  shape.lineTo(radius, 0);
  shape.closePath();
  return shape;
}

// Extrudes a shape drawn in (y, z) along x, from x0 to x1.
function alongX(shape, x0, x1) {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 20 });
  geometry.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
  geometry.translate(x0, 0, 0);
  return geometry;
}

// A tunnel mouth. Its origin is the middle of the cell outside the grid that
// it stands on, and trains drive into it along +x; the grid ends at x = -0.5.
export function createTunnel(color) {
  const geometry = once(`tunnel:${color}`, () => {
    const base = COLORS[color];
    const outer = 0.47;
    const inner = 0.35;
    const leg = 0.2;
    const back = TUNNEL_DEPTH - 0.5;
    const vault = arch(outer, leg);
    vault.holes.push(arch(inner, leg));
    const trim = arch(outer + 0.04, leg);
    trim.holes.push(arch(inner, leg));
    return mergeGeometries([
      paint(alongX(vault, -0.5, back), base),
      paint(alongX(trim, -0.54, -0.46), lighten(base, 0.4)),
      paint(alongX(arch(outer, leg), back - 0.08, back), darken(base, 0.18)),
      paint(alongX(arch(inner, leg), -0.1, back - 0.08), DARK),
    ]);
  });
  const material = once('tunnel-material', () => plasticMaterial({ roughness: 0.6 }));
  const group = new THREE.Group();
  group.add(sharedMesh(geometry, material));
  return group;
}

// The sign over a tunnel: how many of its wagons the train has, "2/3".
// It turns green once the tunnel is open.
export function counterTexture(text, ready = false) {
  return drawn(`counter:${text}:${ready}`, 224, 128, (ctx) => {
    ctx.beginPath();
    ctx.roundRect(6, 6, 212, 116, 58);
    ctx.fillStyle = ready ? '#3fc43a' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = ready ? 'rgba(20, 80, 20, 0.45)' : 'rgba(70, 45, 20, 0.28)';
    ctx.stroke();
    ctx.fillStyle = ready ? '#ffffff' : INK;
    ctx.font = "700 84px 'Fredoka', system-ui, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 112, 70);
  });
}

export function createLabel() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.4), new THREE.MeshBasicMaterial({ map: counterTexture('0/0'), transparent: true, depthWrite: false }));
  mesh.renderOrder = 3;
  return mesh;
}

// -------------------------------------------------------------- crates ----

function crateTexture() {
  return drawn('crate', 256, 256, (ctx, W, H) => {
    const rng = mulberry32(11);
    ctx.fillStyle = '#d9a05c';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = css(new THREE.Color('#d9a05c').offsetHSL(0, 0, (rng() - 0.5) * 0.06));
      ctx.fillRect(0, (i * H) / 5, W, H / 5 - 3);
    }
    ctx.strokeStyle = '#b9793b';
    ctx.lineWidth = 30;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(28, 28);
    ctx.lineTo(W - 28, H - 28);
    ctx.moveTo(W - 28, 28);
    ctx.lineTo(28, H - 28);
    ctx.stroke();
    ctx.lineWidth = 34;
    ctx.strokeStyle = '#c4853f';
    ctx.strokeRect(17, 17, W - 34, H - 34);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(90, 50, 15, 0.45)';
    ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
    ctx.strokeRect(34, 34, W - 68, H - 68);
    ctx.fillStyle = 'rgba(70, 40, 12, 0.6)';
    for (const [x, y] of [
      [17, 17],
      [W - 17, 17],
      [17, H - 17],
      [W - 17, H - 17],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

export function createCrate() {
  const geometry = once('crate', () => box(0.84, 0.84, 0.62, 0, 0, 0.31));
  const material = once('crate-material', () => new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.8, envMap: environmentMap, envMapIntensity: 0.15 }));
  const group = new THREE.Group();
  group.add(sharedMesh(geometry, material));
  return group;
}

// ------------------------------------------------------------ the tray ----

function tileTexture() {
  const texture = drawn('tiles', 256, 256, (ctx, W) => {
    const half = W / 2;
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * half;
      const y = Math.floor(i / 2) * half;
      ctx.fillStyle = (i % 2) ^ Math.floor(i / 2) ? TILE_B : TILE_A;
      ctx.fillRect(x, y, half, half);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(150, 105, 55, 0.22)';
      ctx.beginPath();
      ctx.roundRect(x + 5, y + 5, half - 10, half - 10, 14);
      ctx.stroke();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

// The tray the trains run in: a floor of w by h tiles with its middle on the
// origin and its top at z = 0, and a wall around it with a gap for every
// tunnel. gaps: [{ side: 0 up | 1 right | 2 down | 3 left, at }] where `at`
// is the x (up, down) or y (left, right) of the middle of the gap.
export function createTray(w, h, gaps) {
  const group = new THREE.Group();
  const parts = [paint(slab(w + RIM * 2 + 0.1, h + RIM * 2 + 0.1, 0.3, -0.3, 0.3, 0.05), WOOD_EDGE)];
  const top = 0.24;
  const hole = 0.5;
  for (const side of [0, 1, 2, 3]) {
    const flat = side === 0 || side === 2;
    const half = flat ? w / 2 + RIM : h / 2;
    const cuts = gaps
      .filter((g) => g.side === side)
      .map((g) => g.at)
      .sort((a, b) => a - b);
    let from = -half;
    for (const at of [...cuts, null]) {
      const to = at === null ? half : at - hole;
      if (to - from > 0.02) {
        const mid = (from + to) / 2;
        const off = (flat ? h : w) / 2 + RIM / 2;
        if (flat) parts.push(paint(box(to - from, RIM, top, mid, side === 0 ? off : -off, top / 2), WOOD));
        else parts.push(paint(box(RIM, to - from, top, side === 1 ? off : -off, mid, top / 2), WOOD));
      }
      if (at !== null) {
        from = at + hole;
        // The floor of the gap, where the track runs into the tunnel.
        const off = (flat ? h : w) / 2 + RIM / 2;
        if (flat) parts.push(paint(box(hole * 2, RIM + 0.06, 0.012, at, side === 0 ? off : -off, 0.006), '#8a6a45'));
        else parts.push(paint(box(RIM + 0.06, hole * 2, 0.012, side === 1 ? off : -off, at, 0.006), '#8a6a45'));
      }
    }
  }
  const body = new THREE.Mesh(mergeGeometries(parts), matteMaterial({ roughness: 0.7 }));
  body.castShadow = true;
  body.receiveShadow = true;

  const map = tileTexture();
  map.repeat.set(w / 2, h / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, roughness: 0.85, envMap: environmentMap, envMapIntensity: 0.1 }));
  floor.position.z = 0.003;
  floor.receiveShadow = true;
  floor.userData.keepMap = true;

  group.add(body, floor);
  return group;
}
