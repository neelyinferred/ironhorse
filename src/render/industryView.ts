import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { HeightField } from '../world/heightmap';
import * as B from '../game/balance';
import { typeOf, status, type Industry } from '../game/industry';
import { mulberry32 } from '../core/rng';

/**
 * Farms, mines, logging camps and the plants in town, on the map. A grain farm is a patchwork of fields with a farmhouse, a
 * red barn and a silo; a ranch is fenced pasture with a barn and cattle grazing; the mill and the
 * packing plant are brick buildings in town. Each has a small badge showing how it is doing.
 */

const mats = new Map<number, THREE.MeshStandardMaterial>();
const mat = (c: number, rough = 0.85) => {
  let m = mats.get(c);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, flatShading: true }); mats.set(c, m); }
  return m;
};
const WALL = 0xeae3d2, ROOF = 0x4d4a48, BARN = 0xa3352a, BARN_ROOF = 0x5a5550, SILO = 0xc9ccc8, BRICK = 0x9c4e36, BRICK_DARK = 0x6f3424, WOODC = 0x8a6a48;

function box(g: THREE.Object3D, w: number, h: number, d: number, c: number, x: number, y: number, z: number, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
  m.position.set(x, y + h / 2, z); m.rotation.y = ry;
  m.castShadow = true; m.receiveShadow = true;
  g.add(m);
  return m;
}
/** A gabled roof over a w × d building whose walls stand h high. */
function gable(g: THREE.Object3D, w: number, d: number, h: number, rise: number, c: number, x: number, y: number, z: number) {
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2 - 0.04, 0), new THREE.Vector2(w / 2 + 0.04, 0), new THREE.Vector2(0, rise)]);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d + 0.08, bevelEnabled: false }).translate(0, 0, -(d + 0.08) / 2);
  const m = new THREE.Mesh(geo, mat(c));
  m.position.set(x, y + h, z);
  m.castShadow = true;
  g.add(m);
}
function silo(g: THREE.Object3D, r: number, h: number, x: number, y: number, z: number, c = SILO) {
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 14), mat(c, 0.6));
  body.position.set(x, y + h / 2, z); body.castShadow = true;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x9aa0a4, 0.5));
  dome.position.set(x, y + h, z); dome.castShadow = true;
  g.add(body, dome);
}

/** A house: walls, a gabled roof, a chimney. */
function house(g: THREE.Object3D, x: number, y: number, z: number, wall = WALL, roof = ROOF) {
  box(g, 0.5, 0.32, 0.38, wall, x, y, z);
  gable(g, 0.38, 0.5, 0.32, 0.2, roof, x, y, z);
  g.children[g.children.length - 1].rotation.y = Math.PI / 2;
  box(g, 0.06, 0.2, 0.06, BRICK_DARK, x + 0.12, y + 0.36, z + 0.05);
}
function barn(g: THREE.Object3D, x: number, y: number, z: number, ry = 0) {
  const b = new THREE.Group();
  box(b, 0.62, 0.42, 0.9, BARN, 0, 0, 0);
  gable(b, 0.62, 0.9, 0.42, 0.3, BARN_ROOF, 0, 0, 0);
  box(b, 0.3, 0.3, 0.02, 0xf0ead8, 0, 0.0, 0.46); // white door frame
  box(b, 0.26, 0.27, 0.025, 0x7a241c, 0, 0.0, 0.465);
  b.position.set(x, y, z); b.rotation.y = ry;
  g.add(b);
}

/** A patch of ground draped over the terrain, coloured per point (world coordinates in `col`). */
function drape(hm: HeightField, ind: Industry, half: number, col: (u: number, v: number) => THREE.Color, lift = 0.05): THREE.Mesh {
  const seg = 24;
  const geo = new THREE.PlaneGeometry(half * 2, half * 2, seg, seg).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = Math.cos(ind.rot), s = Math.sin(ind.rot);
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i), v = pos.getZ(i);
    const wx = ind.x + u * c + v * s, wz = ind.z - u * s + v * c;
    pos.setXYZ(i, u, hm.get(wx, wz) + lift, v);
    const k = col(u / half, v / half);
    colors[i * 3] = k.r; colors[i * 3 + 1] = k.g; colors[i * 3 + 2] = k.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true;
  return m;
}

/** Something standing at (u, v) in the industry's own frame: its world height. */
function groundAt(hm: HeightField, ind: Industry, u: number, v: number) {
  const c = Math.cos(ind.rot), s = Math.sin(ind.rot);
  return hm.get(ind.x + u * c + v * s, ind.z - u * s + v * c);
}

function grainFarm(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const half = B.FARM_SIZE;
  // Four strip fields: ripe wheat, young corn, ploughed earth, more wheat; furrows across each.
  const crops = [0xd8b24c, 0x93b04b, 0x8d6a44, 0xc9a541].map((h) => new THREE.Color(h));
  const out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => {
    const strip = Math.max(0, Math.min(3, Math.floor((u + 1) * 2)));
    const furrow = 0.92 + 0.08 * Math.sin(v * 34);
    const edge = Math.abs(((u + 1) * 2) % 1 - 0.5) > 0.47 ? 0.75 : 1; // dark line between fields
    return out.copy(crops[strip]).multiplyScalar(furrow * edge);
  }));
  // The farmstead in a corner.
  const fx = -half * 0.55, fz = half * 0.62;
  house(g, fx, groundAt(hm, ind, fx, fz), fz);
  barn(g, fx + 0.9, groundAt(hm, ind, fx + 0.9, fz), fz, Math.PI / 2);
  silo(g, 0.16, 0.95, fx + 0.9, groundAt(hm, ind, fx + 0.9, fz - 0.75), fz - 0.75);
  void rand;
}

function ranch(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const half = B.FARM_SIZE;
  const grass = new THREE.Color(0x86ad57), out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => out.copy(grass).offsetHSL(0, 0, Math.sin(u * 9 + v * 5) * 0.025)));
  // Fence: posts round the edge with two rails between them.
  const posts: [number, number][] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const t = -half + (2 * half * i) / n;
    posts.push([t, -half], [half, t], [-t, half], [-half, -t]);
  }
  const postGeo = new THREE.BoxGeometry(0.04, 0.2, 0.04);
  const postMesh = new THREE.InstancedMesh(postGeo, mat(WOODC), posts.length);
  const tmp = new THREE.Object3D();
  posts.forEach(([u, v], i) => { tmp.position.set(u, groundAt(hm, ind, u, v) + 0.1, v); tmp.updateMatrix(); postMesh.setMatrixAt(i, tmp.matrix); });
  postMesh.castShadow = true;
  g.add(postMesh);
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < n; i++) {
      const a = -half + (2 * half * i) / n, b = a + (2 * half) / n;
      const p = (t: number): [number, number] => (side === 0 ? [t, -half] : side === 1 ? [half, t] : side === 2 ? [-t, half] : [-half, -t]);
      const [u0, v0] = p(a), [u1, v1] = p(b);
      for (const hgt of [0.08, 0.16]) {
        const y0 = groundAt(hm, ind, u0, v0) + hgt, y1 = groundAt(hm, ind, u1, v1) + hgt;
        const len = Math.hypot(u1 - u0, v1 - v0, y1 - y0);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, len), mat(WOODC));
        rail.position.set((u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2);
        rail.lookAt(u1, y1, v1);
        g.add(rail);
      }
    }
  }
  // Barn, house and a water trough.
  const fx = half * 0.5, fz = -half * 0.55;
  barn(g, fx, groundAt(hm, ind, fx, fz), fz);
  house(g, fx - 1.0, groundAt(hm, ind, fx - 1.0, fz + 0.2), fz + 0.2);
  box(g, 0.5, 0.08, 0.14, 0x6b5a48, fx - 0.2, groundAt(hm, ind, fx - 0.2, fz + 1.0), fz + 1.0);
  // Cattle grazing.
  const hides = [0x6b4228, 0x2b2420, 0xe8e0d0, 0x8a5a35, 0x3a2a20];
  for (let i = 0; i < 12; i++) {
    const u = (rand() * 2 - 1) * half * 0.8, v = (rand() * 0.9 + 0.05) * half * (rand() < 0.5 ? -0.2 : 1) ;
    const cow = new THREE.Group();
    const hide = hides[Math.floor(rand() * hides.length)];
    box(cow, 0.12, 0.09, 0.24, hide, 0, 0.06, 0);
    box(cow, 0.08, 0.08, 0.09, hide, 0, 0.1, 0.15);
    for (const [lx, lz] of [[-0.04, -0.08], [0.04, -0.08], [-0.04, 0.08], [0.04, 0.08]]) box(cow, 0.025, 0.06, 0.025, 0x2a211b, lx, 0, lz);
    cow.position.set(u, groundAt(hm, ind, u, v), v);
    cow.rotation.y = rand() * Math.PI * 2;
    g.add(cow);
  }
}

/** A building's footing: down to the lowest ground under it so it never floats on a slope. */
function plinth(hm: HeightField, ind: Industry, g: THREE.Group, w: number, d: number): number {
  let lo = Infinity, hi = -Infinity;
  for (const [u, v] of [[-w, -d], [w, -d], [-w, d], [w, d], [0, 0]]) { const y = groundAt(hm, ind, u / 2, v / 2); lo = Math.min(lo, y); hi = Math.max(hi, y); }
  box(g, w + 0.1, hi - lo + 0.08, d + 0.1, 0x8a8178, 0, lo - 0.04, 0);
  return hi + 0.04;
}

function mill(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.1, 1.3);
  // Brick mill, three storeys, with a bakery wing and its chimney, and grain silos behind.
  box(g, 0.9, 0.95, 0.8, BRICK, -0.35, y, 0);
  gable(g, 0.9, 0.8, 0.95, 0.32, ROOF, -0.35, y, 0);
  for (const fy of [0.2, 0.5, 0.75]) for (const s of [-1, 1]) box(g, 0.12, 0.13, 0.01, 0x2d3236, -0.35 + s * 0.22, y + fy, 0.405);
  box(g, 0.6, 0.45, 0.6, 0xd6c3a0, 0.45, y, 0.12); // bakery
  gable(g, 0.6, 0.6, 0.45, 0.22, BARN_ROOF, 0.45, y, 0.12);
  const chim = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.2, 10), mat(BRICK_DARK));
  chim.position.set(0.62, y + 0.6, -0.05); chim.castShadow = true; g.add(chim);
  for (let i = 0; i < 3; i++) silo(g, 0.17, 1.05, -0.75 + i * 0.36, y, -0.55);
  // A loaf on the sign by the door.
  box(g, 0.24, 0.12, 0.02, 0xe8d8a8, 0.45, y + 0.3, 0.43);
}

function packer(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.2, 1.4);
  // Long brick shed with a sawtooth roof, a cold store, a chimney, and stock pens alongside.
  box(g, 1.5, 0.5, 0.7, BRICK, -0.15, y, -0.2);
  for (let i = 0; i < 4; i++) {
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.375, 0), new THREE.Vector2(0.375, 0.2)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.72, bevelEnabled: false }).translate(0, 0, -0.36);
    const m = new THREE.Mesh(geo, mat(i % 2 ? ROOF : 0x5d5a58));
    m.position.set(-0.9 + i * 0.375, y + 0.5, -0.2); m.castShadow = true;
    g.add(m);
  }
  box(g, 0.55, 0.38, 0.5, 0xd9d6cf, 0.85, y, -0.15); // cold store
  const chim = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 10), mat(BRICK_DARK));
  chim.position.set(-0.75, y + 0.55, -0.45); chim.castShadow = true; g.add(chim);
  // Pens.
  for (let i = 0; i <= 6; i++) box(g, 0.03, 0.16, 0.03, WOODC, -0.85 + i * 0.28, y, 0.5);
  for (const pz of [0.3, 0.5]) box(g, 1.7, 0.025, 0.02, WOODC, -0.01, y + 0.12, pz);
  for (let i = 0; i < 5; i++) box(g, 0.1, 0.08, 0.2, i % 2 ? 0x2b2420 : 0x6b4228, -0.7 + i * 0.32, y, 0.4, i * 0.7);
}

/**
 * A fishery, in its own frame with the water toward +X: a fish house and a smokehouse on the shore,
 * net racks and barrels, a plank wharf on piles running out over the water, and two boats moored at it.
 */
function fishery(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const CLAP = 0x8c9ba3, CLAP_DARK = 0x5f6d75, SMOKE = 0x7a4a36, PLANK = 0x8a7458, PILE = 0x4f3f30, NET = 0x3d4a3a;
  const at = (u: number, v: number) => groundAt(hm, ind, u, v);
  const water = (u: number, v: number) => Math.max(at(u, v), 0);
  // Each building stands on a packed-earth base, stepping down to the shore.
  const base = (u: number, v: number, w: number, d: number) => {
    let lo = Infinity, hi = -Infinity;
    for (const [du, dv] of [[-w, -d], [w, -d], [-w, d], [w, d], [0, 0]]) { const h = at(u + du / 2, v + dv / 2); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    lo = Math.max(lo, 0); hi = Math.max(hi, 0.05);
    box(g, w + 0.08, hi - lo + 0.1, d + 0.08, 0x8a8178, u, lo - 0.06, v);
    return hi + 0.04;
  };
  // Fish house: long clapboard shed with a dark roof and a wide door toward the wharf.
  const hy = base(-0.75, -0.35, 1.1, 0.7);
  box(g, 1.0, 0.42, 0.6, CLAP, -0.75, hy, -0.35);
  gable(g, 1.0, 0.6, 0.42, 0.24, CLAP_DARK, -0.75, hy, -0.35);
  box(g, 0.02, 0.3, 0.3, 0x3b2f26, -0.24, hy, -0.35); // door
  for (const dv of [-0.18, 0.12]) box(g, 0.2, 0.1, 0.01, 0x2d3236, -0.95 + dv, hy + 0.22, -0.045); // windows
  // Smokehouse: small and tall, with a vent on the ridge.
  const sy = base(-0.95, 0.6, 0.5, 0.45);
  box(g, 0.42, 0.5, 0.38, SMOKE, -0.95, sy, 0.6);
  gable(g, 0.38, 0.42, 0.5, 0.2, CLAP_DARK, -0.95, sy, 0.6);
  g.children[g.children.length - 1].rotation.y = Math.PI / 2;
  box(g, 0.12, 0.12, 0.12, CLAP_DARK, -0.95, sy + 0.66, 0.6);
  // Net racks: posts with nets hung between them.
  for (let i = 0; i < 3; i++) {
    const u = -0.25 + i * 0.32, v = 1.05, gy = at(u, v);
    box(g, 0.03, 0.34, 0.03, PILE, u, gy, v);
    if (i < 2) box(g, 0.29, 0.22, 0.01, NET, u + 0.16, gy + 0.08, v);
  }
  // The wharf: a plank deck on piles from the shore out over the water.
  // It reaches past the beach to water deep enough for the boats.
  let wet = 4.5;
  for (let u = 0.3; u <= 6; u += 0.1) if (at(u, -0.5) < -0.05 && at(u, 0.5) < -0.05 && at(u, 0) < -0.05) { wet = u; break; }
  const root = -0.05, tip = Math.max(2.2, wet + 1.1), deck = Math.max(at(root, 0), 0) + 0.12;
  box(g, tip - root, 0.04, 0.46, PLANK, (root + tip) / 2, deck, 0);
  for (let u = root + 0.15; u <= tip; u += 0.38) for (const v of [-0.2, 0.2]) {
    const bottom = Math.min(at(u, v), 0) - 0.3;
    box(g, 0.05, deck - bottom, 0.05, PILE, u, bottom, v);
  }
  box(g, 0.05, 0.12, 0.46, PILE, tip, deck, 0); // end beam
  // Barrels and crates at the shore end.
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 10), mat(i % 2 ? 0x7a5a3c : 0x6a4c32));
    bar.position.set(0.1 + (i % 3) * 0.14, deck + 0.11 + (i >= 3 ? 0.14 : 0), (i % 3) * 0.1 - 0.12 + (i >= 3 ? 0.05 : 0)); bar.castShadow = true;
    g.add(bar);
  }
  // Two fishing boats moored either side of the wharf.
  for (const [u, v, hull] of [[tip - 0.75, -0.48, 0xe8e2d4], [tip - 0.35, 0.5, 0x9b3a2a]] as const) {
    const b = new THREE.Group();
    const wy = water(u, v);
    box(b, 0.85, 0.12, 0.26, hull, 0, 0, 0);
    box(b, 0.85, 0.025, 0.27, 0x3b2f26, 0, 0.11, 0); // gunwale
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.25, 4).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4), mat(hull));
    bow.scale.set(1, 0.9, 1); bow.position.set(0.53, 0.06, 0); b.add(bow);
    box(b, 0.22, 0.14, 0.16, 0xf1ece0, -0.18, 0.12, 0); // wheelhouse
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.7, 6), mat(PILE));
    mast.position.set(0.12, 0.47, 0); b.add(mast);
    b.position.set(u, wy - 0.02, v);
    b.rotation.y = (rand() - 0.5) * 0.15;
    g.add(b);
  }
}


const SOOT = 0x2b2826, COALC = 0x17171a, TIMBER = 0x6b5038, TIMBER_DARK = 0x4a3726, LOG_END = 0xc9a678, LOG_BARK = 0x5e4632;

/** A heap: a squat cone (spoil, coal, sawdust). */
function heap(g: THREE.Object3D, r: number, h: number, c: number, x: number, y: number, z: number) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 9), mat(c, 1));
  m.position.set(x, y + h / 2 - 0.02, z); m.castShadow = true; m.receiveShadow = true;
  g.add(m);
  return m;
}
/** A brick chimney with a dark cap band. */
function chimney(g: THREE.Object3D, r: number, h: number, x: number, y: number, z: number, c = BRICK_DARK) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r, h, 12), mat(c));
  m.position.set(x, y + h / 2, z); m.castShadow = true; g.add(m);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r * 0.85, 0.06, 12), mat(0x2a2522));
  cap.position.set(x, y + h - 0.03, z); g.add(cap);
}
/** A strut from a to b (local coordinates), square in section. */
function strut(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, t: number, c: number) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(t, t, len), mat(c));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.lookAt(b); m.castShadow = true;
  g.add(m);
}
/** A stack of logs lying along X: rows of cylinders, fewer on each layer up. */
function logDeck(g: THREE.Object3D, n: number, len: number, r: number, x: number, y: number, z: number, ry = 0) {
  const d = new THREE.Group();
  const geo = new THREE.CylinderGeometry(r, r, len, 8).rotateZ(Math.PI / 2);
  for (let layer = 0; layer < n; layer++) for (let i = 0; i < n - layer; i++) {
    const m = new THREE.Mesh(geo, [mat(LOG_BARK), mat(LOG_END), mat(LOG_END)]);
    m.position.set(0, r + layer * r * 1.7, (i - (n - layer - 1) / 2) * r * 2.02);
    m.castShadow = true; d.add(m);
  }
  d.position.set(x, y, z); d.rotation.y = ry;
  g.add(d);
}

/**
 * A coal mine: a timber headframe over the shaft with its sheave wheel, the brick engine house
 * that winds it (and its chimney), a black spoil heap, a coal pile and a few tubs on the yard.
 */
function coalMine(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const half = B.sizeOf(ind.kind);
  // Sooty in the middle where the coal is handled, fading out to dusty earth at the edges.
  const soot = new THREE.Color(SOOT), dust = new THREE.Color(0x8a7a60), out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => out.copy(soot).lerp(dust, Math.min(1, Math.max(0, Math.max(Math.abs(u), Math.abs(v)) * 1.6 - 0.55 + Math.sin(u * 9 + v * 5) * 0.08)))));
  const at = (u: number, v: number) => groundAt(hm, ind, u, v);
  // Headframe: four raking legs, braced, with the sheave wheel on top and a back-stay to the engine house.
  const hx = -0.35, hz = 0.1, base = at(hx, hz), top = base + 1.7;
  const legs = [[-0.32, -0.32], [0.32, -0.32], [0.32, 0.32], [-0.32, 0.32]];
  for (const [a, b] of legs) strut(g, new THREE.Vector3(hx + a, base, hz + b), new THREE.Vector3(hx + a * 0.35, top, hz + b * 0.35), 0.05, TIMBER_DARK);
  for (const f of [0.3, 0.6]) {
    const y = base + (top - base) * f, k = 1 - 0.65 * f;
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = legs[i], [a1, b1] = legs[(i + 1) % 4];
      strut(g, new THREE.Vector3(hx + a0 * k, y, hz + b0 * k), new THREE.Vector3(hx + a1 * k, y, hz + b1 * k), 0.03, TIMBER);
    }
  }
  box(g, 0.34, 0.06, 0.34, TIMBER_DARK, hx, top - 0.03, hz);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 18), mat(0x3a3d40, 0.5));
  wheel.position.set(hx, top + 0.2, hz); wheel.castShadow = true; g.add(wheel);
  strut(g, new THREE.Vector3(hx - 0.2, top + 0.2, hz), new THREE.Vector3(hx + 0.2, top + 0.2, hz), 0.025, 0x3a3d40); // axle
  strut(g, new THREE.Vector3(hx + 0.1, top, hz), new THREE.Vector3(hx + 1.0, base + 0.2, hz), 0.05, TIMBER_DARK); // back-stay
  box(g, 0.6, 0.35, 0.6, 0x7d6a52, hx, base, hz); // pithead shed round the shaft
  gable(g, 0.6, 0.6, 0.35, 0.16, ROOF, hx, base, hz);
  // Engine house and its chimney.
  const ex = 0.95, ez = 0.25, ey = at(ex, ez) - 0.05;
  box(g, 0.55, 0.65, 0.7, BRICK, ex, ey, ez);
  gable(g, 0.55, 0.7, 0.65, 0.22, ROOF, ex, ey, ez);
  for (const dz of [-0.18, 0.18]) box(g, 0.01, 0.2, 0.12, 0x2d3236, ex - 0.28, ey + 0.35, ez + dz);
  chimney(g, 0.09, 1.5, ex + 0.2, ey, ez - 0.45);
  // Spoil heap, coal pile, and tubs on a short track.
  heap(g, 0.75, 0.7, 0x3a3632, -1.1, at(-1.1, -1.1), -1.1);
  heap(g, 0.42, 0.32, COALC, 0.9, at(0.9, -1.1), -1.1);
  for (let i = 0; i < 3; i++) {
    const u = -0.1 + i * 0.32, v = -0.75;
    box(g, 0.2, 0.12, 0.14, 0x4a4d50, u, at(u, v) + 0.03, v);
    box(g, 0.16, 0.04, 0.1, COALC, u, at(u, v) + 0.13, v);
  }
  box(g, 1.2, 0.015, 0.1, 0x55504a, 0.2, at(0.2, -0.75), -0.75);
  void rand;
}

/**
 * A logging camp: a clearing in the forest with stumps, a log bunkhouse with a stovepipe, an
 * open-sided saw shed with a log on the carriage, log decks waiting for the train, and sawdust.
 */
function loggingCamp(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const half = B.sizeOf(ind.kind);
  // Worked earth and sawdust round the buildings; the rest of the clearing is stumps on the forest floor.
  const earth = new THREE.Color(0x7f6a4a), dust = new THREE.Color(0x9c8761), out = new THREE.Color();
  g.add(drape(hm, ind, 1.9, (u, v) => out.copy(earth).lerp(dust, Math.max(0, Math.min(1, 0.5 + Math.sin(u * 9 + v * 6) * 0.3)))));
  const at = (u: number, v: number) => groundAt(hm, ind, u, v);
  // Stumps across the clearing.
  const stumpGeo = new THREE.CylinderGeometry(0.07, 0.09, 0.12, 7);
  const stumps = new THREE.InstancedMesh(stumpGeo, mat(0x8a6a48), 40);
  const tmp = new THREE.Object3D();
  for (let i = 0; i < 40; i++) {
    const a = rand() * Math.PI * 2, r = 1.2 + rand() * (half - 1.4);
    const u = Math.cos(a) * r, v = Math.sin(a) * r;
    tmp.position.set(u, at(u, v) + 0.05, v); tmp.rotation.y = rand() * 3; tmp.updateMatrix();
    stumps.setMatrixAt(i, tmp.matrix);
  }
  stumps.castShadow = true;
  g.add(stumps);
  // Bunkhouse: walls of stacked logs, a shingle roof, a stovepipe.
  const bx = -0.7, bz = 0.6, by = at(bx, bz) - 0.04;
  box(g, 0.9, 0.36, 0.5, 0x7a5636, bx, by, bz);
  for (let i = 0; i < 4; i++) box(g, 0.94, 0.025, 0.52, 0x5c3f27, bx, by + 0.06 + i * 0.09, bz);
  gable(g, 0.9, 0.5, 0.36, 0.2, 0x4a3f36, bx, by, bz);
  box(g, 0.14, 0.22, 0.01, 0x2d241c, bx + 0.15, by, bz + 0.255);
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6), mat(0x2a2a2a, 0.5));
  pipe.position.set(bx - 0.25, by + 0.6, bz); g.add(pipe);
  // Saw shed: a roof on posts over a saw table, a log on the carriage.
  const sx = 0.6, sz = 0.3, sy = at(sx, sz);
  for (const [du, dv] of [[-0.5, -0.3], [0.5, -0.3], [0.5, 0.3], [-0.5, 0.3]]) box(g, 0.05, 0.42, 0.05, TIMBER_DARK, sx + du, sy, sz + dv);
  gable(g, 1.1, 0.72, 0.42, 0.18, 0x6f6a62, sx, sy, sz);
  box(g, 0.9, 0.12, 0.16, TIMBER, sx, sy, sz);
  logDeck(g, 1, 0.8, 0.07, sx, sy + 0.12, sz);
  const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.01, 16).rotateX(Math.PI / 2), mat(0xbfc4c8, 0.3));
  blade.position.set(sx + 0.15, sy + 0.2, sz); g.add(blade);
  heap(g, 0.35, 0.2, 0xd9c39a, sx + 0.75, at(sx + 0.75, sz + 0.55), sz + 0.55); // sawdust
  // Log decks waiting for the train.
  for (const [u, v, n] of [[0.1, -1.0, 4], [1.1, -0.95, 3], [-0.9, -0.9, 3]] as const) logDeck(g, n, 0.9, 0.075, u, at(u, v), v);
}

/** The plant's own footing, then a gasworks: the retort house with its stacks, a coal heap, and the round gasholder in its guide frame. */
function gasworks(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.2, 1.4);
  // Retort house: long brick shed, two squat stacks, a lantern along the ridge.
  box(g, 0.75, 0.5, 1.05, BRICK, -0.6, y, 0);
  gable(g, 0.75, 1.05, 0.5, 0.24, ROOF, -0.6, y, 0);
  g.children[g.children.length - 1].rotation.y = Math.PI / 2;
  for (const dz of [-0.3, 0.3]) chimney(g, 0.07, 0.95, -0.6, y + 0.5, dz);
  for (const dz of [-0.36, -0.12, 0.12, 0.36]) box(g, 0.01, 0.2, 0.1, 0x2d3236, -0.22, y + 0.15, dz);
  heap(g, 0.3, 0.22, COALC, -0.65, y, 0.75);
  // Gasholder: a drum in a ring of iron columns tied at the top.
  const gx = 0.5, gz = -0.05, r = 0.5;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.62, 24), mat(0x5d6b5c, 0.6));
  drum.position.set(gx, y + 0.31, gz); drum.castShadow = true; g.add(drum);
  const crown = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 6, 0, Math.PI * 2, 0, 0.35), mat(0x4f5c4e, 0.6));
  crown.position.set(gx, y + 0.62 - r * Math.cos(0.35), gz); g.add(crown);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, cx = gx + Math.cos(a) * (r + 0.06), cz = gz + Math.sin(a) * (r + 0.06);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.95, 6), mat(0x3b3f3c, 0.5));
    col.position.set(cx, y + 0.475, cz); col.castShadow = true; g.add(col);
  }
  for (const h of [0.55, 0.94]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.06, 0.015, 4, 32).rotateX(Math.PI / 2), mat(0x3b3f3c, 0.5));
    ring.position.set(gx, y + h, gz); g.add(ring);
  }
  // A gas lamp at the gate.
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.4, 6), mat(0x2a2a2a));
  lamp.position.set(0.1, y + 0.2, 0.62); g.add(lamp);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffcf6a, emissiveIntensity: 2 }));
  glow.position.set(0.1, y + 0.42, 0.62); g.add(glow);
}

/** A power station: a tall brick turbine hall with arched windows, two stacks, a coal yard and poles carrying the lines away. */
function powerStation(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.3, 1.5);
  box(g, 1.5, 0.85, 0.8, BRICK, -0.15, y, -0.15);
  gable(g, 1.5, 0.8, 0.85, 0.2, ROOF, -0.15, y, -0.15);
  box(g, 0.9, 0.12, 0.18, 0x6f6a62, -0.15, y + 0.95, -0.15); // ridge lantern
  // Tall arched windows down both long sides.
  for (const side of [1, -1]) for (let i = 0; i < 5; i++) {
    const u = -0.75 + i * 0.3, z = -0.15 + side * 0.405;
    box(g, 0.14, 0.42, 0.01, 0x2d3236, u, y + 0.25, z);
    const arch = new THREE.Mesh(new THREE.CircleGeometry(0.07, 12, 0, Math.PI), mat(0x2d3236));
    arch.position.set(u, y + 0.67, z + side * 0.001); arch.rotation.y = side > 0 ? 0 : Math.PI; g.add(arch);
    box(g, 0.2, 0.03, 0.02, 0xd8c9a8, u, y + 0.22, z + side * 0.005); // sill
  }
  box(g, 0.5, 0.5, 0.6, BRICK_DARK, 0.85, y, -0.2); // boiler house
  for (const dx of [0.75, 1.0]) chimney(g, 0.1, 2.0, dx, y + 0.5, -0.35);
  heap(g, 0.38, 0.3, COALC, 0.85, y, 0.5);
  // Poles carrying the line off toward town.
  for (let i = 0; i < 3; i++) {
    const u = -0.95 + i * 0.5, v = 0.62;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.7, 6), mat(TIMBER_DARK));
    pole.position.set(u, y + 0.35, v); pole.castShadow = true; g.add(pole);
    box(g, 0.22, 0.025, 0.025, TIMBER_DARK, u, y + 0.62, v);
  }
  strut(g, new THREE.Vector3(-0.95, y + 0.66, 0.62), new THREE.Vector3(0.05, y + 0.66, 0.62), 0.008, 0x222222); // the line
}

/** A furniture factory: a brick workshop under a sawtooth roof, a lumber yard of stacked boards, a chimney. */
function furnitureFactory(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.1, 1.3);
  box(g, 1.3, 0.48, 0.7, BRICK, -0.25, y, -0.2);
  for (let i = 0; i < 4; i++) {
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.325, 0), new THREE.Vector2(0.325, 0.18)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.72, bevelEnabled: false }).translate(0, 0, -0.36);
    const m = new THREE.Mesh(geo, mat(i % 2 ? ROOF : 0x5d5a58));
    m.position.set(-0.9 + i * 0.325, y + 0.48, -0.2); m.castShadow = true;
    g.add(m);
  }
  for (let i = 0; i < 4; i++) box(g, 0.16, 0.16, 0.01, 0x2d3236, -0.75 + i * 0.32, y + 0.2, 0.155);
  box(g, 0.3, 0.3, 0.02, 0x3b2a1e, 0.25, y, 0.16); // loading door
  chimney(g, 0.07, 1.1, -0.85, y + 0.48, -0.45);
  // Lumber yard: stacks of sawn boards with spacers.
  for (const [u, v, n] of [[0.75, -0.3, 5], [0.75, 0.25, 4], [-0.55, 0.45, 3]] as const) {
    for (let k = 0; k < n; k++) box(g, 0.5, 0.04, 0.3, k % 2 ? 0xd6b98a : 0xc9a874, u, y + k * 0.05, v);
  }
  // A finished chair by the door.
  box(g, 0.08, 0.02, 0.08, 0x7a4e2c, 0.5, y + 0.07, 0.4);
  box(g, 0.08, 0.1, 0.015, 0x7a4e2c, 0.5, y + 0.08, 0.36);
}

/** One farm or plant: its model and its badge. */
export class IndustryView {
  group = new THREE.Group();
  private badge: HTMLDivElement;

  constructor(hm: HeightField, public ind: Industry) {
    const g = this.group;
    const rand = mulberry32(ind.id * 7919 + 13);
    g.position.set(ind.x, 0, ind.z);
    g.rotation.y = ind.rot;
    const body = new THREE.Group();
    if (ind.kind === 'grainfarm') grainFarm(hm, ind, body, rand);
    else if (ind.kind === 'ranch') ranch(hm, ind, body, rand);
    else if (ind.kind === 'fishery') fishery(hm, ind, body, rand);
    else if (ind.kind === 'coalmine') coalMine(hm, ind, body, rand);
    else if (ind.kind === 'logging') loggingCamp(hm, ind, body, rand);
    else if (ind.kind === 'mill') mill(hm, ind, body);
    else if (ind.kind === 'gasworks') gasworks(hm, ind, body);
    else if (ind.kind === 'power') powerStation(hm, ind, body);
    else if (ind.kind === 'furniture') furnitureFactory(hm, ind, body);
    else packer(hm, ind, body);
    // Buildings were placed in the industry's own frame at world heights: rotate around its centre.
    g.add(body);
    body.traverse((o) => (o.userData.industryId = ind.id));

    this.badge = document.createElement('div');
    const label = new CSS2DObject(this.badge);
    const top = hm.get(ind.x, ind.z) + (ind.kind === 'coalmine' ? 2.4 : ind.kind === 'power' ? 3.0 : typeOf(ind).makes ? 1.6 : 2.2);
    label.position.set(0, top, 0);
    g.add(label);
    this.refresh();
  }

  /** Its badge: what it is and how it is doing. */
  refresh() {
    const st = status(this.ind);
    this.badge.className = `industry-label ${st.tone}`;
    this.badge.textContent = typeOf(this.ind).icon;
    this.badge.title = `${typeOf(this.ind).name}: ${st.label}`;
  }

  dispose() {
    this.badge.remove();
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}
