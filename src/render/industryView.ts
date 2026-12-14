import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { HeightField } from '../world/heightmap';
import * as B from '../game/balance';
import { typeOf, status, type Industry } from '../game/industry';
import { mulberry32 } from '../core/rng';

/**
 * Farms and food plants on the map. A grain farm is a patchwork of fields with a farmhouse, a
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
    else if (ind.kind === 'mill') mill(hm, ind, body);
    else packer(hm, ind, body);
    // Buildings were placed in the industry's own frame at world heights: rotate around its centre.
    g.add(body);
    body.traverse((o) => (o.userData.industryId = ind.id));

    this.badge = document.createElement('div');
    const label = new CSS2DObject(this.badge);
    const top = hm.get(ind.x, ind.z) + (ind.kind === 'grainfarm' || ind.kind === 'ranch' || ind.kind === 'fishery' ? 1.6 : 2.2);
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
