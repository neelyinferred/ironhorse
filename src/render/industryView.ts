import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { HeightField } from '../world/heightmap';
import * as B from '../game/balance';
import { typeOf, status, modelScale, type Industry } from '../game/industry';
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
/** A bit of work going on at a site, stepped each frame: t is its running time (seconds), dt the step. */
type Anim = (t: number, dt: number) => void;
const smooth = (x: number) => x * x * (3 - 2 * x);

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
  const c = Math.cos(ind.rot), s = Math.sin(ind.rot), big = modelScale(ind);
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i), v = pos.getZ(i);
    const wx = ind.x + big * (u * c + v * s), wz = ind.z + big * (-u * s + v * c);
    pos.setXYZ(i, u, (hm.get(wx, wz) + lift) / big, v);
    const k = col(u / half, v / half);
    colors[i * 3] = k.r; colors[i * 3 + 1] = k.g; colors[i * 3 + 2] = k.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.receiveShadow = true;
  return m;
}

/**
 * Something standing at (u, v) in the industry's own frame: the ground's height there.
 * An upgraded site is the same model drawn bigger (scaled k about sea level), so the ground
 * is read k times further out and given back divided by k: scaled up, it lands on the terrain.
 */
function groundAt(hm: HeightField, ind: Industry, u: number, v: number) {
  const c = Math.cos(ind.rot), s = Math.sin(ind.rot), k = modelScale(ind);
  return hm.get(ind.x + k * (u * c + v * s), ind.z + k * (-u * s + v * c)) / k;
}

function grainFarm(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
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
  // An ox team ploughing the bare field, up one furrow and down the next.
  const team = new THREE.Group();
  for (const x of [-0.07, 0.07]) {
    const ox = new THREE.Group();
    box(ox, 0.11, 0.1, 0.24, 0x8a5a35, 0, 0.07, 0);
    box(ox, 0.08, 0.08, 0.09, 0x7a4c2c, 0, 0.11, 0.15);
    box(ox, 0.12, 0.015, 0.015, 0xe8e0d0, 0, 0.18, 0.17); // horns
    for (const [lx, lz] of [[-0.035, -0.08], [0.035, -0.08], [-0.035, 0.08], [0.035, 0.08]]) box(ox, 0.025, 0.07, 0.025, 0x2a211b, lx, 0, lz);
    ox.position.x = x; team.add(ox);
  }
  box(team, 0.22, 0.02, 0.02, WOODC, 0, 0.17, 0.08); // yoke
  box(team, 0.015, 0.015, 0.3, 0x3a3532, 0, 0.09, -0.18); // chain back to the plough
  box(team, 0.05, 0.06, 0.14, 0x4a3a2c, 0, 0.02, -0.38); // plough
  const man = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.16, 6), mat(0x3c4a5e));
  man.position.set(0, 0.08, -0.52); team.add(man);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.015, 8), mat(0x6b5a3a));
  hat.position.set(0, 0.17, -0.52); team.add(hat);
  team.traverse((o) => (o.castShadow = true));
  team.scale.setScalar(1.8); // larger than life, so it reads from the usual height
  g.add(team);
  const lanes = [0.25, 0.55, 0.85, 1.15, 1.45], len = half * 1.8, speed = 0.12, turn = 1.2;
  const leg = len / speed + turn;
  anims.push((t) => {
    const k = Math.floor(t / leg) % (lanes.length * 2 - 2), lane = k < lanes.length ? k : lanes.length * 2 - 2 - k;
    const p = Math.min(1, (t % leg) / (len / speed)), up = k % 2 === 0;
    const u = lanes[lane], v = (up ? -1 : 1) * (len / 2) * (1 - 2 * p);
    team.position.set(u, groundAt(hm, ind, u, v), v);
    team.rotation.y = up ? 0 : Math.PI;
  });
  void rand;
}

function ranch(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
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
  herd(hm, ind, g, rand, anims, half, 12, (cow, r) => { const hide = [0x6b4228, 0x2b2420, 0xe8e0d0, 0x8a5a35, 0x3a2a20][Math.floor(r() * 5)]; box(cow, 0.12, 0.09, 0.24, hide, 0, 0.06, 0); box(cow, 0.08, 0.08, 0.09, hide, 0, 0.1, 0.15); });
}

/** Cattle on a pasture, each wandering off to graze somewhere else now and then. `hide` dresses each one (modelled facing +z). */
function herd(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[], half: number, count: number, hide: (cow: THREE.Group, r: () => number) => void) {
  for (let i = 0; i < count; i++) {
    const u = (rand() * 2 - 1) * half * 0.8, v = (rand() * 0.9 + 0.05) * half * (rand() < 0.5 ? -0.2 : 1);
    const cow = new THREE.Group();
    hide(cow, rand);
    for (const [lx, lz] of [[-0.04, -0.08], [0.04, -0.08], [-0.04, 0.08], [0.04, 0.08]]) box(cow, 0.025, 0.06, 0.025, 0x2a211b, lx, 0, lz);
    cow.position.set(u, groundAt(hm, ind, u, v), v);
    cow.rotation.y = rand() * Math.PI * 2;
    g.add(cow);
    const r = mulberry32(ind.id * 131 + i);
    let tu = u, tv = v, wait = r() * 8;
    anims.push((_t, dt) => {
      if (wait > 0) { wait -= dt; return; }
      const du = tu - cow.position.x, dv = tv - cow.position.z, d = Math.hypot(du, dv);
      if (d < 0.02) {
        wait = 4 + r() * 10;
        tu = Math.max(-half * 0.85, Math.min(half * 0.85, cow.position.x + (r() - 0.5) * 1.6));
        tv = Math.max(-half * 0.85, Math.min(half * 0.85, cow.position.z + (r() - 0.5) * 1.6));
        return;
      }
      const step = Math.min(d, 0.06 * dt);
      cow.position.x += (du / d) * step; cow.position.z += (dv / d) * step;
      cow.position.y = groundAt(hm, ind, cow.position.x, cow.position.z);
      const want = Math.atan2(du, dv);
      let turn = want - cow.rotation.y;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      cow.rotation.y += Math.max(-dt * 2, Math.min(dt * 2, turn));
    });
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
function fishery(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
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
  // Laid out close together, to fit a narrow shore.
  const hy = base(-0.6, -0.35, 1.1, 0.7);
  box(g, 1.0, 0.42, 0.6, CLAP, -0.6, hy, -0.35);
  gable(g, 1.0, 0.6, 0.42, 0.24, CLAP_DARK, -0.6, hy, -0.35);
  box(g, 0.02, 0.3, 0.3, 0x3b2f26, -0.09, hy, -0.35); // door
  for (const dv of [-0.18, 0.12]) box(g, 0.2, 0.1, 0.01, 0x2d3236, -0.8 + dv, hy + 0.22, -0.045); // windows
  // Smokehouse: small and tall, with a vent on the ridge.
  const sy = base(-0.8, 0.5, 0.5, 0.45);
  box(g, 0.42, 0.5, 0.38, SMOKE, -0.8, sy, 0.5);
  gable(g, 0.38, 0.42, 0.5, 0.2, CLAP_DARK, -0.8, sy, 0.5);
  g.children[g.children.length - 1].rotation.y = Math.PI / 2;
  box(g, 0.12, 0.12, 0.12, CLAP_DARK, -0.8, sy + 0.66, 0.5);
  // Net racks: posts with nets hung between them.
  for (let i = 0; i < 3; i++) {
    const u = -0.25 + i * 0.32, v = 0.85, gy = at(u, v);
    box(g, 0.03, 0.34, 0.03, PILE, u, gy, v);
    if (i < 2) box(g, 0.29, 0.22, 0.01, NET, u + 0.16, gy + 0.08, v);
  }
  // The wharf: a plank deck on piles from the shore out over the water.
  // It reaches past the beach to water deep enough for the boats.
  // Up the hill, it starts at the shore below, at the foot of the funicular.
  const lift = ind.lift;
  let shore = 0;
  if (lift) { shore = lift.len; for (let u = 0.5; u <= lift.len; u += 0.05) if (at(u, 0) < 0.35) { shore = u; break; } }
  let wet = shore + 4.5;
  for (let u = shore + 0.3; u <= shore + 6; u += 0.1) if (at(u, -0.5) < -0.05 && at(u, 0.5) < -0.05 && at(u, 0) < -0.05) { wet = u; break; }
  const root = lift ? shore - 0.45 : -0.05, tip = Math.max(root + 2.25, wet + 1.1), deck = Math.max(at(root, 0), 0) + 0.12;
  box(g, tip - root, 0.04, 0.46, PLANK, (root + tip) / 2, deck, 0);
  for (let u = root + 0.15; u <= tip; u += 0.38) for (const v of [-0.2, 0.2]) {
    const bottom = Math.min(at(u, v), 0) - 0.3;
    box(g, 0.05, deck - bottom, 0.05, PILE, u, bottom, v);
  }
  box(g, 0.05, 0.12, 0.46, PILE, tip, deck, 0); // end beam
  if (lift) funicular(g, at, root, deck, anims, ind.id);
  // Barrels and crates at the shore end.
  for (let i = 0; i < 5; i++) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 10), mat(i % 2 ? 0x7a5a3c : 0x6a4c32));
    bar.position.set(root + 0.15 + (i % 3) * 0.14, deck + 0.11 + (i >= 3 ? 0.14 : 0), (i % 3) * 0.1 - 0.12 + (i >= 3 ? 0.05 : 0)); bar.castShadow = true;
    g.add(bar);
  }
  // Two fishing boats moored either side of the wharf.
  const boats: THREE.Group[] = [];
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
    boats.push(b);
  }
  // The red boat goes out to the fishing grounds, circles while it casts and hauls its net, and
  // comes home. Only where there's open water to go to.
  const boat = boats[1], home = boat.position.clone(), homeRot = boat.rotation.y;
  const deep = (u: number, v: number) => at(u, v) < -0.08;
  let spot: THREE.Vector3 | null = null;
  for (let r = 3.2; r >= 1.6 && !spot; r -= 0.4) for (const a of [0, 0.35, -0.35, 0.7, -0.7]) {
    const u = home.x + Math.cos(a) * r, v = home.z + Math.sin(a) * r;
    let clear = true;
    for (let f = 0.1; f <= 1; f += 0.1) if (!deep(home.x + (u - home.x) * f, home.z + (v - home.z) * f)) { clear = false; break; }
    if (clear && deep(u + 0.4, v) && deep(u, v + 0.4) && deep(u, v - 0.4)) { spot = new THREE.Vector3(u, home.y, v); break; }
  }
  if (spot) {
    const net = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(0.3, 18).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2f3d33, transparent: true, opacity: 0.45, depthWrite: false }));
    const floats = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.012, 4, 24).rotateX(Math.PI / 2), mat(0xe8b040));
    net.add(mesh, floats);
    net.visible = false;
    g.add(net);
    const OUT = 9, FISH = 12, BACK = 9, MOORED = 10, CYCLE = OUT + FISH + BACK + MOORED;
    const face = (dx: number, dz: number) => Math.atan2(-dz, dx); // the boat is modelled bow to +x
    anims.push((t) => {
      const c = (t + ind.id * 7) % CYCLE;
      net.visible = false;
      if (c < OUT || (c >= OUT + FISH && c < OUT + FISH + BACK)) {
        const going = c < OUT, f = smooth(going ? c / OUT : (c - OUT - FISH) / BACK);
        const [a, b] = going ? [home, spot!] : [spot!, home];
        boat.position.lerpVectors(a, b, f);
        boat.rotation.y = face(b.x - a.x, b.z - a.z);
      } else if (c < OUT + FISH) {
        // Round the net in a slow circle; the net spreads, then is hauled in.
        const f = (c - OUT) / FISH, ang = f * Math.PI * 2;
        boat.position.set(spot!.x + Math.sin(ang) * 0.35, home.y, spot!.z + 0.35 - Math.cos(ang) * 0.35); // round the net, from where it arrived
        boat.rotation.y = face(Math.cos(ang), Math.sin(ang));
        net.visible = true;
        net.position.set(spot!.x, home.y + 0.03, spot!.z + 0.35);
        net.scale.setScalar(Math.max(0.05, Math.sin(f * Math.PI)));
      } else { boat.position.copy(home); boat.rotation.y = homeRot; }
      boat.position.y = home.y + Math.sin(t * 1.7) * 0.01; // riding the swell
    });
  }
}

/** A beam from a to b (in the group's frame): w wide, h deep. */
function beam(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, c: number) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, w), mat(c));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.rotation.order = 'YZX';
  m.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
  m.rotation.z = Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z));
  m.castShadow = true;
  g.add(m);
  return m;
}

/**
 * A fishery's funicular, along local +X: from a winding house beside the buildings up top, down the
 * hill to the wharf at `foot` (deck height `deckY`). Its rails ride the slope, on trestles over any
 * dip; a wagon of fish boxes is wound up, emptied and let down again.
 */
function funicular(g: THREE.Object3D, at: (u: number, v: number) => number, foot: number, deckY: number, anims: Anim[], seed: number) {
  const RAIL = 0x3a3634, SLEEPER = 0x5a4632, PILE = 0x4f3f30;
  const top = 0.3, topY = Math.max(at(top, 0), 0) + 0.06;
  // The line: straight from top to foot, held just clear of any rise in the ground between.
  const n = Math.max(4, Math.ceil((foot - top) / 0.2));
  const line: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, u = top + (foot - top) * f;
    const y = Math.max(topY + (deckY - topY) * f, Math.max(at(u, -0.15), at(u, 0.15), 0) + 0.06);
    line.push(new THREE.Vector3(u, y, 0));
  }
  for (let i = 0; i < n; i++) {
    const a = line[i], b = line[i + 1];
    for (const v of [-0.11, 0.11]) beam(g, a.clone().setZ(v), b.clone().setZ(v), 0.025, 0.025, RAIL);
    box(g, 0.05, 0.02, 0.34, SLEEPER, a.x, a.y - 0.03, 0);
    // Trestle legs where the line stands clear of the ground.
    const gy = Math.max(at(a.x, 0), 0);
    if (a.y - gy > 0.15 && i % 2 === 0) for (const v of [-0.13, 0.13]) box(g, 0.035, a.y - gy, 0.035, PILE, a.x, gy, v);
  }
  // The winding house at the top: a little shed over the drum, its cable running down the middle.
  box(g, 0.36, 0.32, 0.4, 0x8c9ba3, top - 0.12, topY - 0.06, 0);
  gable(g, 0.36, 0.4, 0.32, 0.14, 0x5f6d75, top - 0.12, topY - 0.06, 0);
  for (let i = 0; i < n; i++) beam(g, line[i].clone().setY(line[i].y + 0.012), line[i + 1].clone().setY(line[i + 1].y + 0.012), 0.008, 0.008, 0x1d1d1d);
  // The wagon: a stepped car of fish boxes, level on its slope.
  const car = new THREE.Group();
  box(car, 0.34, 0.1, 0.24, 0x6b4a30, 0, 0.02, 0);
  box(car, 0.3, 0.07, 0.2, 0xb9c6cc, 0, 0.12, 0);
  for (const du of [-0.11, 0.11]) for (const dv of [-0.1, 0.1]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 8).rotateX(Math.PI / 2), mat(0x1d1d1d));
    w.position.set(du, 0.0, dv); car.add(w);
  }
  g.add(car);
  const lens: number[] = [0];
  for (let i = 0; i < n; i++) lens.push(lens[i] + line[i].distanceTo(line[i + 1]));
  const total = lens[n];
  const place = (d: number) => {
    let i = 0;
    while (i < n - 1 && lens[i + 1] < d) i++;
    const a = line[i], b = line[i + 1], f = (d - lens[i]) / Math.max(1e-6, lens[i + 1] - lens[i]);
    car.position.lerpVectors(a, b, Math.min(1, Math.max(0, f))).y += 0.03;
    car.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
  };
  // Loading at the wharf, wound up, unloading at the top, let down again.
  const LOAD = 5, UP = 7, UNLOAD = 4, DOWN = 6, CYCLE = LOAD + UP + UNLOAD + DOWN;
  place(total);
  anims.push((t) => {
    const c = (t + seed * 3) % CYCLE;
    if (c < LOAD) place(total);
    else if (c < LOAD + UP) place(total * (1 - smooth((c - LOAD) / UP)));
    else if (c < LOAD + UP + UNLOAD) place(0);
    else place(total * smooth((c - LOAD - UP - UNLOAD) / DOWN));
  });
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
function coalMine(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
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
  // The winding wheel turns as the cage goes up and down; a full tub runs out along the track.
  const tub = new THREE.Group();
  box(tub, 0.2, 0.12, 0.14, 0x4a4d50, 0, 0.03, 0);
  box(tub, 0.16, 0.04, 0.1, COALC, 0, 0.13, 0);
  tub.traverse((o) => (o.castShadow = true));
  g.add(tub);
  anims.push((t, dt) => {
    const wind = Math.sin(t * 0.5) > -0.3; // winding, then a pause at the top or bottom
    if (wind) wheel.rotation.z += dt * 3;
    const f = smooth(0.5 - 0.5 * Math.cos(t * 0.6)), u = -0.45 + f * 1.25, v = -0.75;
    tub.position.set(u, at(u, v), v);
  });
  void rand;
}

/**
 * A logging camp: a clearing in the forest with stumps, a log bunkhouse with a stovepipe, an
 * open-sided saw shed with a log on the carriage, log decks waiting for the train, and sawdust.
 */
function loggingCamp(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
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
  // The saw spins, and out at the edge of the clearing a tree comes down, then another.
  const tree = new THREE.Group(), pivot = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.5, 6).translate(0, 0.25, 0), mat(0x5b4129));
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.85, 7).translate(0, 0.85, 0), mat(0x2e5631));
  pivot.add(trunk, crown); tree.add(pivot);
  const jack = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.16, 6), mat(0xa33a2a)); body.position.y = 0.08;
  const axe = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.12), mat(0x5a4a3a)); axe.position.set(0.04, 0.13, 0.04);
  jack.add(body, axe);
  tree.add(jack); jack.position.set(-0.2, 0, 0.06); jack.scale.setScalar(1.7);
  tree.traverse((o) => (o.castShadow = true));
  g.add(tree);
  const CHOP = 5, FALL = 1.6, LIE = 4, GONE = 2, CYCLE = CHOP + FALL + LIE + GONE;
  let place = -1;
  anims.push((t, dt) => {
    blade.rotation.z -= dt * 18;
    const n = Math.floor(t / CYCLE), c = t % CYCLE;
    if (n !== place) {
      // A new tree at the edge of the clearing, falling away from the camp.
      place = n;
      const r = mulberry32(ind.id * 977 + n), a = r() * Math.PI * 2, d = 1.55 + r() * 0.3;
      const u = Math.cos(a) * d, v = Math.sin(a) * d;
      tree.position.set(u, at(u, v), v);
      tree.rotation.y = Math.atan2(u, v);
    }
    tree.visible = c < CHOP + FALL + LIE;
    pivot.rotation.x = c < CHOP ? 0 : Math.min(Math.PI / 2 - 0.08, (Math.PI / 2) * Math.pow(Math.min(1, (c - CHOP) / FALL), 2));
    jack.visible = c < CHOP + FALL;
    axe.rotation.x = c < CHOP ? Math.sin(t * 9) * 0.9 : 0; // swinging the axe
  });
}

/** A flag on a pole, fluttering in the wind. */
function flag(g: THREE.Object3D, c: number, x: number, y: number, z: number, h: number, anims: Anim[], phase: number) {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, h, 5), mat(0x3a3532));
  pole.position.set(x, y + h / 2, z); g.add(pole);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.09, 4, 1).translate(0.08, 0, 0), new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide, roughness: 0.9 }));
  cloth.position.set(x, y + h - 0.05, z); g.add(cloth);
  const pos = cloth.geometry.attributes.position as THREE.BufferAttribute, base = Float32Array.from(pos.array as Float32Array);
  anims.push((t) => {
    for (let i = 0; i < pos.count; i++) {
      const u = base[i * 3];
      pos.setZ(i, Math.sin(t * 5 + phase + u * 30) * 0.02 * (u / 0.16));
    }
    pos.needsUpdate = true;
  });
}

/** A theatre: a pale stone hall under a copper dome, a columned portico and its pediment, flags on the roof. */
function theatre(hm: HeightField, ind: Industry, g: THREE.Group, anims: Anim[]) {
  const y = plinth(hm, ind, g, 2.1, 1.5);
  const STONE = 0xe6dcc4, TRIM = 0xc9bc9c, COPPER = 0x5f9e86;
  // The hall and its stage house behind.
  box(g, 1.3, 0.7, 0.8, STONE, 0, y, -0.15);
  box(g, 1.0, 0.95, 0.4, TRIM, 0, y, -0.45);
  box(g, 1.34, 0.06, 0.84, TRIM, 0, y + 0.7, -0.15); // cornice
  // The dome on a drum.
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.16, 16), mat(STONE)); drum.position.set(0, y + 0.84, -0.1); drum.castShadow = true;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(COPPER, 0.5)); dome.position.set(0, y + 0.92, -0.1); dome.castShadow = true;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8), mat(COPPER, 0.5)); lantern.position.set(0, y + 1.27, -0.1);
  g.add(drum, dome, lantern);
  // The portico: steps, six columns, the pediment.
  box(g, 1.0, 0.05, 0.36, TRIM, 0, y, 0.43);
  box(g, 0.9, 0.05, 0.3, TRIM, 0, y + 0.05, 0.42);
  for (let i = 0; i < 6; i++) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.52, 8), mat(0xf2ead8)); col.position.set(-0.4 + i * 0.16, y + 0.36, 0.5); col.castShadow = true; g.add(col);
  }
  box(g, 0.94, 0.06, 0.3, TRIM, 0, y + 0.62, 0.42);
  const shape = new THREE.Shape([new THREE.Vector2(-0.49, 0), new THREE.Vector2(0.49, 0), new THREE.Vector2(0, 0.2)]);
  const ped = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false }).translate(0, 0, -0.15), mat(STONE));
  ped.position.set(0, y + 0.68, 0.42); ped.castShadow = true; g.add(ped);
  // Doors and the playbills either side.
  for (const u of [-0.24, 0, 0.24]) box(g, 0.1, 0.2, 0.01, 0x5a2a22, u, y + 0.1, 0.25);
  for (const u of [-0.56, 0.56]) box(g, 0.12, 0.18, 0.01, 0xb8382c, u, y + 0.22, 0.255);
  // Gas lamps by the steps; flags over the cornice.
  for (const u of [-0.58, 0.58]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.3, 5), mat(0x2b2826)); post.position.set(u, y + 0.15, 0.68); g.add(post);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffcf6a, emissiveIntensity: 1.5 })); glow.position.set(u, y + 0.32, 0.68); g.add(glow);
  }
  flag(g, 0xb8382c, -0.6, y + 0.76, -0.5, 0.35, anims, 0);
  flag(g, 0xd9a520, 0.6, y + 0.76, -0.5, 0.35, anims, 1.7);
}

/** A sports arena: oval stands in tiers, full of people, round a green field with a match on. */
function arena(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
  const y = plinth(hm, ind, g, 3.2, 2.6);
  const A = 1.15, Bv = 0.8; // the field's half-length and half-width
  // The field, marked out.
  const field = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2).scale(A, 1, Bv), mat(0x4f8f3a, 1));
  field.position.y = y + 0.01; field.receiveShadow = true; g.add(field);
  const line = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.005, Bv * 1.6), mat(0xf2efe6)); line.position.set(0, y + 0.015, 0); g.add(line);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.008, 4, 24).rotateX(Math.PI / 2), mat(0xf2efe6)); ring.position.set(0, y + 0.015, 0); g.add(ring);
  for (const sgn of [-1, 1]) {
    // Goals at each end.
    for (const dv of [-0.12, 0.12]) box(g, 0.015, 0.14, 0.015, 0xf2efe6, sgn * (A - 0.12), y, dv);
    box(g, 0.015, 0.015, 0.26, 0xf2efe6, sgn * (A - 0.12), y + 0.14, 0);
  }
  // The stands: three rising tiers of seats round the oval, each with its crowd.
  const crowd = [0xb8382c, 0x2f4f8f, 0xe6dcc4, 0x3a3532, 0xd9a520, 0x6b8e4e, 0x7a4a36];
  const N = 36;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const ry = -Math.atan2(sa * A, ca * Bv) + Math.PI / 2;
    for (let k = 0; k < 3; k++) {
      const out = 0.12 + k * 0.16, u = ca * (A + out), v = sa * (Bv + out);
      const seg = 2 * Math.PI * (A + Bv) / 2 / N + 0.06;
      box(g, seg, 0.08 + k * 0.1, 0.16, 0x9a9488, u, y, v, ry);
      const fan = new THREE.Mesh(new THREE.BoxGeometry(seg * 0.9, 0.04, 0.08), mat(crowd[Math.floor(rand() * crowd.length)]));
      fan.position.set(u, y + 0.08 + k * 0.1 + 0.02, v); fan.rotation.y = ry; g.add(fan);
    }
  }
  // A roof over the main stand, on posts.
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.03, 0.5), mat(0x7a2e26)); roof.position.set(0, y + 0.62, -(Bv + 0.3)); roof.rotation.x = -0.12; roof.castShadow = true; g.add(roof);
  for (const u of [-0.65, 0, 0.65]) box(g, 0.03, 0.6, 0.03, 0x3a3532, u, y, -(Bv + 0.52));
  // Floodlights didn't exist yet; flags did.
  for (const [u, v, c, ph] of [[-A - 0.55, 0, 0xb8382c, 0], [A + 0.55, 0, 0x2f4f8f, 2], [0, Bv + 0.55, 0xd9a520, 4]] as const) flag(g, c, u, y + 0.4, v, 0.45, anims, ph);
  // The match: two sides of five chasing a ball up and down.
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), mat(0xf2efe6)); g.add(ball);
  const players: { m: THREE.Mesh; side: number; home: THREE.Vector2; ph: number }[] = [];
  for (let side = 0; side < 2; side++) for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.1, 6), mat(side ? 0x2f4f8f : 0xb8382c));
    m.castShadow = true; g.add(m);
    players.push({ m, side, home: new THREE.Vector2((side ? 1 : -1) * (0.2 + (i % 3) * 0.3), (i - 2) * 0.25), ph: rand() * 6 });
  }
  anims.push((t) => {
    // The ball wanders the field; each player keeps to his place but is drawn to it.
    const bx = Math.sin(t * 0.37) * 0.8 + Math.sin(t * 1.1) * 0.2, bz = Math.sin(t * 0.53 + 1) * 0.45;
    ball.position.set(bx, y + 0.03 + Math.abs(Math.sin(t * 3)) * 0.06, bz);
    for (const p of players) {
      const k = 0.35 + 0.15 * Math.sin(t * 0.7 + p.ph);
      const px = p.home.x + (bx - p.home.x) * k + Math.sin(t * 1.3 + p.ph) * 0.05, pz = p.home.y + (bz - p.home.y) * k;
      p.m.position.set(px, y + 0.05 + Math.abs(Math.sin(t * 8 + p.ph)) * 0.015, pz);
    }
  });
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

const OIL_TANK = 0x7a2e22, OIL_DARK = 0x1c1816, TANK_GREY = 0x8d8f8c;

/** A storage tank: a squat drum with a shallow cone roof. */
function tank(g: THREE.Object3D, r: number, h: number, c: number, x: number, y: number, z: number) {
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 18), mat(c, 0.6));
  drum.position.set(x, y + h / 2, z); drum.castShadow = true; g.add(drum);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(r * 1.02, r * 0.3, 18), mat(0x4a3f3a, 0.7));
  roof.position.set(x, y + h + r * 0.15, z); roof.castShadow = true; g.add(roof);
}

/**
 * An oil well: three timber derricks on oily scrub, each with a walking beam that nods as the
 * steam pump works it, an engine shed, a row of storage tanks and stacked barrels.
 */
function oilWell(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
  const half = B.sizeOf(ind.kind);
  // Dry scrub, blackened where the oil has been spilt round the derricks.
  const scrub = new THREE.Color(0x948f72), oily = new THREE.Color(0x3a332a), out = new THREE.Color();
  const wells = [[-0.9, -0.7], [0.75, -0.85], [-0.2, 0.9]];
  g.add(drape(hm, ind, half, (u, v) => {
    let k = 0;
    for (const [a, b] of wells) k = Math.max(k, 1 - Math.hypot(u * half - a, v * half - b) / 0.9);
    return out.copy(scrub).lerp(oily, Math.min(1, Math.max(0, k * 1.2 + Math.sin(u * 11 + v * 7) * 0.08)));
  }));
  const at = (u: number, v: number) => groundAt(hm, ind, u, v);
  for (const [i, [wx, wz]] of wells.entries()) {
    const base = at(wx, wz), top = base + 1.35, w = 0.24;
    // The derrick: four legs leaning in to a small crown, braced in two stages.
    const legs = [[-w, -w], [w, -w], [w, w], [-w, w]];
    for (const [a, b] of legs) strut(g, new THREE.Vector3(wx + a, base, wz + b), new THREE.Vector3(wx + a * 0.25, top, wz + b * 0.25), 0.035, TIMBER_DARK);
    for (const f of [0.25, 0.55, 0.8]) {
      const y = base + (top - base) * f, k = 1 - 0.75 * f;
      for (let j = 0; j < 4; j++) {
        const [a0, b0] = legs[j], [a1, b1] = legs[(j + 1) % 4];
        strut(g, new THREE.Vector3(wx + a0 * k, y, wz + b0 * k), new THREE.Vector3(wx + a1 * k, y, wz + b1 * k), 0.02, TIMBER);
      }
    }
    box(g, 0.14, 0.05, 0.14, TIMBER_DARK, wx, top, wz);
    // The walking beam on its post, beside the derrick: it rocks to work the pump.
    const px = wx + 0.42, pz = wz;
    box(g, 0.06, 0.32, 0.06, TIMBER_DARK, px, base, pz);
    const beam = new THREE.Group();
    beam.position.set(px, base + 0.34, pz);
    box(beam, 0.62, 0.05, 0.05, TIMBER, -0.12, -0.025, 0);
    box(beam, 0.04, 0.22, 0.02, 0x3a3d40, -0.42, -0.2, 0); // the rod down into the well
    beam.traverse((o) => (o.castShadow = true));
    g.add(beam);
    const phase = i * 2.1 + rand();
    anims.push((t) => { beam.rotation.z = Math.sin(t * 2.2 + phase) * 0.22; });
  }
  // Engine shed with its stack, the tanks the crude is run into, and barrels by the track side.
  const ex = 0.95, ez = 0.55, ey = at(ex, ez) - 0.04;
  box(g, 0.5, 0.36, 0.42, WOODC, ex, ey, ez);
  gable(g, 0.5, 0.42, 0.36, 0.14, ROOF, ex, ey, ez);
  chimney(g, 0.05, 0.8, ex + 0.15, ey, ez - 0.15, 0x3a3d40);
  for (const [k, tz] of [-0.25, 0.2, 0.65].entries()) tank(g, 0.24, 0.42 + k * 0.04, OIL_TANK, -1.15, at(-1.15, tz), tz - 0.05);
  for (let i = 0; i < 6; i++) {
    const bx = 0.35 + (i % 3) * 0.13, bz = 1.25 + Math.floor(i / 3) * 0.13;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.14, 10), mat(i % 2 ? 0x6b4a2e : 0x5a3d26));
    b.position.set(bx, at(bx, bz) + 0.07, bz); b.castShadow = true; g.add(b);
  }
  box(g, 0.3, 0.012, 0.3, OIL_DARK, -0.6, at(-0.6, 0.1) + 0.006, 0.1); // a slick by the tanks
}

/** An oil refinery: brick still houses with their stacks, tall tanks for crude and lamp oil, and a barrel yard. */
function refinery(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.3, 1.5);
  // Two rows of stills: iron drums over brick fireboxes, each with a stack, piped to a condenser box.
  for (const [k, sx] of [-0.85, -0.35].entries()) {
    box(g, 0.32, 0.2, 0.9, BRICK, sx, y, -0.15);
    for (const dz of [-0.4, -0.15, 0.1]) {
      const still = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.26, 14).rotateX(Math.PI / 2), mat(0x3b3f3c, 0.55));
      still.position.set(sx, y + 0.31, dz); still.castShadow = true; g.add(still);
    }
    chimney(g, 0.05, 0.9 + k * 0.15, sx, y + 0.2, 0.35);
  }
  box(g, 0.18, 0.35, 0.8, 0x6a6e70, 0.05, y, -0.15); // condenser
  strut(g, new THREE.Vector3(-0.3, y + 0.42, -0.15), new THREE.Vector3(0.05, y + 0.3, -0.15), 0.025, 0x3a3d40);
  // Tanks: a big one for crude, two for lamp oil.
  tank(g, 0.34, 0.62, OIL_TANK, 0.65, y, -0.3);
  tank(g, 0.22, 0.5, TANK_GREY, 0.45, y, 0.45);
  tank(g, 0.22, 0.5, TANK_GREY, 0.95, y, 0.4);
  // Barrels of lamp oil waiting for the tank cars.
  for (let i = 0; i < 8; i++) {
    const bx = -0.95 + (i % 4) * 0.12, bz = 0.5 + Math.floor(i / 4) * 0.12;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.13, 10), mat(0x6b4a2e));
    b.position.set(bx, y + 0.065, bz); b.castShadow = true; g.add(b);
  }
  // A lamp at the gate: what it all makes.
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.4, 6), mat(0x2a2a2a));
  lamp.position.set(-0.3, y + 0.2, 0.68); g.add(lamp);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffcf6a, emissiveIntensity: 2 }));
  glow.position.set(-0.3, y + 0.42, 0.68); g.add(glow);
}

const ORE = 0x8a3b24, ORE_DARK = 0x5e2817, IRON_GREY = 0x4a4d50;

/**
 * A mine's aerial tramway: towers carrying two cables from a terminal at the mine down to a
 * loading bin beside its freight stop, buckets running down full on one and back empty on the
 * other. Drawn in world directions (the group is turned back from the mine's own facing).
 */
function tramway(hm: HeightField, ind: Industry, anims: Anim[]): THREE.Group {
  const tram = ind.tram!, tg = new THREE.Group();
  tg.rotation.y = -ind.rot;
  const H = 0.5; // tower height
  const ground = (x: number, z: number) => Math.max(hm.get(ind.x + x, ind.z + z), 0);
  // Ends: the mine's terminal toward the stop, and the bin beside the track.
  const bx = tram.x - ind.x, bz = tram.z - ind.z, L = Math.hypot(bx, bz) || 1, ux = bx / L, uz = bz / L;
  const half = B.sizeOf(ind.kind) * modelScale(ind);
  const ax = ux * (half + 0.15), az = uz * (half + 0.15); // just past the mine's own buildings
  // Towers: both ends, then one wherever the cable would come too near the ground, or a span runs long.
  const top = (t: number) => { const x = ax + (bx - ax) * t, z = az + (bz - az) * t; return new THREE.Vector3(x, ground(x, z) + H, z); };
  const ts = [0, 1];
  for (let pass = 0; pass < 40; pass++) {
    let worst = 0, at = -1, idx = -1;
    for (let i = 0; i + 1 < ts.length; i++) {
      const p0 = top(ts[i]), p1 = top(ts[i + 1]), span = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      if (span > 1.8) { worst = Infinity; at = (ts[i] + ts[i + 1]) / 2; idx = i; break; }
      for (let k = 1; k < 10; k++) {
        const f = k / 10, t = ts[i] + (ts[i + 1] - ts[i]) * f, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const sag = 0.12 * 4 * f * (1 - f) * (span / 1.8);
        const clear = p0.y + (p1.y - p0.y) * f - sag - ground(x, z);
        if (0.2 - clear > worst) { worst = 0.2 - clear; at = t; idx = i; }
      }
    }
    if (at < 0) break;
    ts.splice(idx + 1, 0, at);
  }
  const tops = ts.map(top);
  const px = -uz, pz = ux, OFF = 0.07; // the two cables either side
  const wood = mat(TIMBER_DARK);
  tops.forEach((p, i) => {
    const end = i === 0 || i === tops.length - 1;
    if (end) return;
    const yb = p.y - H;
    // An A-frame tower across the line, with its crossarm.
    for (const s of [-1, 1]) strut(tg, new THREE.Vector3(p.x + px * s * 0.12, yb - 0.05, p.z + pz * s * 0.12), new THREE.Vector3(p.x + px * s * 0.04, p.y, p.z + pz * s * 0.04), 0.018, TIMBER_DARK);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.03), wood);
    arm.position.set(p.x, p.y, p.z); arm.rotation.y = Math.atan2(-pz, px); arm.castShadow = true; tg.add(arm);
  });
  // Terminals: a timber shed at the mine, a bin of ore on legs at the stop.
  const t0 = tops[0], t1 = tops[tops.length - 1], face = Math.atan2(ux, uz);
  const shed = new THREE.Group();
  box(shed, 0.34, 0.36, 0.3, WOODC, 0, -H + 0.02, 0);
  gable(shed, 0.34, 0.3, 0.36, 0.12, ROOF, 0, -H + 0.02, 0);
  shed.position.copy(t0); shed.rotation.y = face; tg.add(shed);
  const bin = new THREE.Group();
  for (const [a, b] of [[-0.15, -0.12], [0.15, -0.12], [0.15, 0.12], [-0.15, 0.12]]) strut(bin, new THREE.Vector3(a, -H, b), new THREE.Vector3(a, -0.12, b), 0.022, TIMBER_DARK);
  box(bin, 0.38, 0.22, 0.32, TIMBER, 0, -0.14, 0);
  box(bin, 0.32, 0.04, 0.26, ORE, 0, 0.06, 0);
  box(bin, 0.1, 0.03, 0.3, TIMBER_DARK, 0, -0.3, 0.25); // the chute down to the cars
  bin.position.copy(t1); bin.rotation.y = face; tg.add(bin);
  // The cables, sagging a little between towers.
  const cable = (s: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i + 1 < tops.length; i++) {
      const p0 = tops[i], p1 = tops[i + 1], span = Math.hypot(p1.x - p0.x, p1.z - p0.z);
      for (let k = 0; k < 8; k++) {
        const f = k / 8;
        pts.push(new THREE.Vector3(p0.x + (p1.x - p0.x) * f + px * s * OFF, p0.y + (p1.y - p0.y) * f - 0.12 * 4 * f * (1 - f) * (span / 1.8), p0.z + (p1.z - p0.z) * f + pz * s * OFF));
      }
    }
    const last = tops[tops.length - 1];
    pts.push(new THREE.Vector3(last.x + px * s * OFF, last.y, last.z + pz * s * OFF));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    tg.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x2a2724 })));
    return pts;
  };
  const down = cable(1), back = cable(-1);
  // Buckets: one every so often, full going down, empty coming back.
  const along = (pts: THREE.Vector3[]) => { const d = [0]; for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + pts[i].distanceTo(pts[i - 1])); return d; };
  const dd = along(down), db = along(back), len = dd[dd.length - 1];
  const n = Math.max(3, Math.round(len * 2.5));
  const buckets: { g: THREE.Group; pts: THREE.Vector3[]; d: number[]; off: number }[] = [];
  for (const [pts, d, full] of [[down, dd, true], [back, db, false]] as const) {
    for (let i = 0; i < n; i++) {
      const b = new THREE.Group();
      box(b, 0.008, 0.05, 0.008, 0x2a2724, 0, -0.05, 0); // the hanger
      box(b, 0.06, 0.05, 0.07, IRON_GREY, 0, -0.1, 0);
      if (full) box(b, 0.05, 0.015, 0.06, ORE, 0, -0.052, 0);
      tg.add(b);
      buckets.push({ g: b, pts: pts as THREE.Vector3[], d: d as number[], off: (i / n) * len });
    }
  }
  const tmp = new THREE.Vector3();
  const run = (t: number) => {
    for (const b of buckets) {
      let s = (b.off + t * 0.12) % len;
      if (b.pts === back) s = len - s;
      let k = 0;
      while (k < b.d.length - 2 && b.d[k + 1] < s) k++;
      const f = (s - b.d[k]) / Math.max(1e-6, b.d[k + 1] - b.d[k]);
      tmp.lerpVectors(b.pts[k], b.pts[k + 1], f);
      b.g.position.copy(tmp);
    }
  };
  run(0); // strung along the cable from the start, even while paused
  anims.push(run);
  return tg;
}

/**
 * An iron mine driven into the mountainside: a timber-framed adit in a cut rock face on the uphill
 * side, a line of tubs running down to a crusher house on stilts, heaps of red ore and grey spoil.
 * It turns to face downhill wherever it stands.
 */
function ironMine(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
  const half = B.sizeOf(ind.kind);
  const at = (u: number, v: number) => groundAt(hm, ind, u, v);
  // Downhill, in the mine's own frame (any way at all on the flat).
  let du = at(-0.5, 0) - at(0.5, 0), dv = at(0, -0.5) - at(0, 0.5);
  const dl = Math.hypot(du, dv);
  if (dl < 1e-3) { du = 0; dv = 1; } else { du /= dl; dv /= dl; }
  const ang = Math.atan2(du, dv), ca = Math.cos(ang), sa = Math.sin(ang);
  // (a, b) in the facing frame, +b downhill: where that is in the mine's frame, and the ground there.
  const uv = (a: number, b: number): [number, number] => [a * ca + b * sa, -a * sa + b * ca];
  const y = (a: number, b: number) => at(...uv(a, b));
  const m = new THREE.Group();
  m.rotation.y = ang;
  g.add(m);
  // Bare rock, red where the ore comes out.
  const rock = new THREE.Color(0x8f877a), red = new THREE.Color(ORE), out = new THREE.Color();
  const [pu, pv] = uv(0, -0.7);
  g.add(drape(hm, ind, half, (u, v) => {
    const d = Math.hypot(u * half - pu, v * half - pv);
    return out.copy(rock).lerp(red, Math.min(1, Math.max(0, 0.9 - d) * 1.5)).offsetHSL(0, 0, Math.sin(u * 13 + v * 9) * 0.02);
  }));
  // The rock face, cut back into the hill, and the adit in it.
  const fy = y(0, -0.75);
  heap(m, 0.6, 0.5, 0x7d756a, 0, y(0, -0.95) - 0.05, -0.95);
  box(m, 0.9, 0.42, 0.18, 0x6f675d, 0, fy - 0.05, -0.72);
  box(m, 0.22, 0.26, 0.05, 0x14110f, 0, fy, -0.62); // the dark mouth
  for (const s2 of [-1, 1]) box(m, 0.04, 0.3, 0.05, TIMBER_DARK, s2 * 0.13, fy, -0.6);
  box(m, 0.34, 0.05, 0.06, TIMBER_DARK, 0, fy + 0.29, -0.6);
  // Tub track out of the adit, down to the crusher.
  const track: THREE.Vector3[] = [];
  for (let k = 0; k <= 8; k++) { const b = -0.58 + k * 0.1; track.push(new THREE.Vector3(0, y(0, b) + 0.01, b)); }
  for (let k = 0; k < 8; k++) {
    const p0 = track[k], p1 = track[k + 1];
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, p0.distanceTo(p1) + 0.005), mat(0x55504a));
    seg.position.copy(p0).add(p1).multiplyScalar(0.5); seg.lookAt(p1); m.add(seg);
  }
  // Crusher house on stilts below, its chute and its engine stack.
  const cx = 0.05, cz = 0.45, cy = y(cx, cz);
  for (const [a, b] of [[-0.2, -0.15], [0.2, -0.15], [0.2, 0.15], [-0.2, 0.15]]) strut(m, new THREE.Vector3(cx + a, cy - 0.05, cz + b), new THREE.Vector3(cx + a, cy + 0.32, cz + b), 0.03, TIMBER_DARK);
  box(m, 0.5, 0.3, 0.4, WOODC, cx, cy + 0.32, cz);
  gable(m, 0.5, 0.4, 0.3, 0.13, ROOF, cx, cy + 0.32, cz);
  strut(m, new THREE.Vector3(cx + 0.25, cy + 0.36, cz + 0.05), new THREE.Vector3(cx + 0.55, cy + 0.08, cz + 0.2), 0.04, TIMBER);
  chimney(m, 0.04, 0.6, cx - 0.32, cy, cz - 0.1, 0x3a3d40);
  // Ore below the chute, spoil off to one side.
  heap(m, 0.34, 0.26, ORE, 0.62, y(0.62, 0.3), 0.3);
  heap(m, 0.3, 0.24, ORE_DARK, 0.5, y(0.5, 0.75), 0.75);
  heap(m, 0.42, 0.3, 0x6e6a62, -0.7, y(-0.7, 0.2), 0.2);
  // A tub runs out of the adit and down to the crusher.
  const tub = new THREE.Group();
  box(tub, 0.12, 0.08, 0.16, IRON_GREY, 0, 0.02, 0);
  box(tub, 0.1, 0.03, 0.12, ORE, 0, 0.09, 0);
  tub.traverse((o) => (o.castShadow = true));
  m.add(tub);
  const phase = rand() * 10;
  anims.push((t) => {
    const f = (0.5 - 0.5 * Math.cos((t + phase) * 0.5)) * 7.99, k = Math.floor(f), r = f - k;
    tub.position.lerpVectors(track[k], track[k + 1], r);
  });
}

/**
 * A steel mill: a tall blast furnace with its hot-blast stoves, a long Bessemer converter shed
 * glowing at its doors, three stacks, and stockpiles of red ore and black coal.
 */
function steelMill(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.4, 1.6);
  // Blast furnace: a tapering brick stack on a square base, banded with iron, a charging bridge up to its top.
  const fx = -0.7, fz = -0.25;
  box(g, 0.5, 0.25, 0.5, BRICK_DARK, fx, y, fz);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.05, 14), mat(BRICK));
  shaft.position.set(fx, y + 0.25 + 0.525, fz); shaft.castShadow = true; g.add(shaft);
  for (const h of [0.45, 0.75, 1.05]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.24 - (h - 0.25) * 0.076, 0.015, 4, 20).rotateX(Math.PI / 2), mat(IRON_GREY, 0.5));
    band.position.set(fx, y + h, fz); g.add(band);
  }
  strut(g, new THREE.Vector3(fx + 0.15, y + 1.25, fz), new THREE.Vector3(fx + 0.85, y + 0.1, fz + 0.55), 0.04, IRON_GREY); // charging bridge
  // Hot-blast stoves: two tall domed cylinders beside it.
  for (const dz of [0.25, 0.55]) {
    const stove = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.85, 12), mat(0x6a6e70, 0.6));
    stove.position.set(fx - 0.05, y + 0.425, fz + dz); stove.castShadow = true; g.add(stove);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x6a6e70, 0.6));
    dome.position.set(fx - 0.05, y + 0.85, fz + dz); g.add(dome);
  }
  // The converter shed: long and tall, three stacks, its doors aglow.
  const sx = 0.45, sz = -0.2;
  box(g, 1.1, 0.55, 0.7, BRICK, sx, y, sz);
  gable(g, 1.1, 0.7, 0.55, 0.2, ROOF, sx, y, sz);
  for (const dx of [-0.35, 0.0, 0.35]) chimney(g, 0.065, 1.35, sx + dx, y + 0.55, sz - 0.2);
  const glowMat = new THREE.MeshStandardMaterial({ color: 0xffb060, emissive: 0xff7a20, emissiveIntensity: 1.6 });
  for (const dx of [-0.3, 0.05, 0.4]) { const door = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.01), glowMat); door.position.set(sx + dx, y + 0.11, sz + 0.355); g.add(door); }
  // Stockpiles: red ore and black coal, and a stack of finished rails.
  heap(g, 0.3, 0.22, ORE, 0.2, y, 0.55);
  heap(g, 0.26, 0.2, COALC, 0.75, y, 0.58);
  for (let i = 0; i < 4; i++) box(g, 0.7, 0.025, 0.035, 0x6e7378, -0.35, y + 0.012 + Math.floor(i / 2) * 0.03, 0.62 + (i % 2) * 0.05);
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

/**
 * A market garden at a town's edge: long beds of greens, beans and turned earth, an orchard of
 * round fruit trees, a glasshouse, a cottage with a cart at the gate.
 */
function marketGarden(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number) {
  const half = B.sizeOf('marketgarden');
  const beds = [0x5f9a3a, 0x7fb24a, 0x8d6a44, 0x4f8a34, 0xa4b84e, 0x6e5238].map((h) => new THREE.Color(h));
  const orchard = new THREE.Color(0x7aa652), path = new THREE.Color(0xb59d76), out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => {
    if (u > 0.25 && v < -0.1) return out.copy(orchard).offsetHSL(0, 0, Math.sin(u * 11 + v * 7) * 0.02); // orchard corner
    if (Math.abs(v - 0.0) < 0.035 || Math.abs(u - 0.25) < 0.03) return out.copy(path); // paths between
    const row = Math.floor((v + 1) * 9);
    const rib = 0.9 + 0.1 * Math.sin(u * 60);
    return out.copy(beds[((row % beds.length) + beds.length) % beds.length]).multiplyScalar(rib);
  }));
  // Fruit trees in rows.
  const leaf = [0x4f7d32, 0x5d8c3a, 0x46722c];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const u = half * (0.38 + i * 0.17), v = -half * (0.25 + j * 0.24);
    const y = groundAt(hm, ind, u, v);
    box(g, 0.04, 0.16, 0.04, 0x6b4a2e, u, y, v);
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), mat(leaf[(i + j) % 3]));
    crown.position.set(u, y + 0.28, v); crown.castShadow = true; g.add(crown);
    if (rand() < 0.7) { const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), mat(rand() < 0.5 ? 0xc8352a : 0xe0a030)); fruit.position.set(u + 0.1, y + 0.24, v + 0.08); g.add(fruit); }
  }
  // The glasshouse: white frame, pale glass, a ridge roof of glass.
  const gx = -half * 0.45, gz = -half * 0.55, gy = groundAt(hm, ind, gx, gz);
  const glass = new THREE.MeshStandardMaterial({ color: 0xcfe6e8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55, flatShading: true });
  const pane = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.32, 0.5), glass);
  pane.position.set(gx, gy + 0.16, gz); g.add(pane);
  const shape = new THREE.Shape([new THREE.Vector2(-0.27, 0), new THREE.Vector2(0.27, 0), new THREE.Vector2(0, 0.2)]);
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 1.12, bevelEnabled: false }).translate(0, 0, -0.56), glass);
  roof.rotation.y = Math.PI / 2; roof.position.set(gx, gy + 0.32, gz); g.add(roof);
  for (let k = 0; k <= 5; k++) box(g, 0.02, 0.34, 0.52, 0xf4f1ea, gx - 0.55 + k * 0.22, gy, gz);
  // Cottage, a cart by the gate, crates of produce.
  const hx = -half * 0.6, hz = half * 0.62;
  house(g, hx, groundAt(hm, ind, hx, hz), hz, 0xe9dcc0, 0x7a4a34);
  const cx = hx + 0.75, cz = hz + 0.1, cy = groundAt(hm, ind, cx, cz);
  box(g, 0.34, 0.1, 0.22, 0x8a6a48, cx, cy + 0.08, cz);
  for (const s2 of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.02, 10), mat(0x5a4030)); w.rotation.x = Math.PI / 2; w.position.set(cx, cy + 0.08, cz + s2 * 0.12); g.add(w); }
  for (let k = 0; k < 3; k++) box(g, 0.08, 0.06, 0.08, [0xd0702a, 0x5a9a3a, 0xc8352a][k], cx - 0.08 + k * 0.08, cy + 0.18, cz);
}

/** A dairy farm: lush pasture, a whitewashed milking barn and dairy house, churns on the stand, black-and-white cows. */
function dairyFarm(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
  const half = B.FARM_SIZE;
  const grass = new THREE.Color(0x79b04e), out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => out.copy(grass).offsetHSL(0.01 * Math.sin(u * 4), 0, Math.sin(u * 7 + v * 9) * 0.03)));
  // A white post-and-rail fence round the yard only.
  const fx = -half * 0.45, fz = -half * 0.5, y = groundAt(hm, ind, fx, fz);
  const b = new THREE.Group();
  box(b, 0.7, 0.4, 1.1, 0xf2efe6, 0, 0, 0);
  gable(b, 0.7, 1.1, 0.4, 0.32, 0x5b6770, 0, 0, 0);
  box(b, 0.26, 0.28, 0.02, 0x7a8a96, 0, 0, 0.56);
  for (const s2 of [-1, 1]) for (const k of [-0.3, 0, 0.3]) box(b, 0.015, 0.08, 0.1, 0x3a4248, s2 * 0.355, 0.24, k);
  const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 8), mat(0x5b6770));
  vent.position.set(0, 0.8, 0); b.add(vent);
  b.position.set(fx, y, fz); g.add(b);
  silo(g, 0.17, 1.1, fx + 0.6, groundAt(hm, ind, fx + 0.6, fz - 0.35), fz - 0.35, 0xd8d2c4);
  // Dairy house with its churn stand by the lane.
  const dx = fx + 0.95, dz = fz + 0.55, dy = groundAt(hm, ind, dx, dz);
  box(g, 0.42, 0.28, 0.34, 0xf2efe6, dx, dy, dz);
  gable(g, 0.42, 0.34, 0.28, 0.16, 0x5b6770, dx, dy, dz);
  box(g, 0.34, 0.12, 0.14, WOODC, dx, dy, dz + 0.32);
  for (let k = 0; k < 4; k++) {
    const churn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.09, 8), mat(0xc9ccc8, 0.4));
    churn.position.set(dx - 0.12 + k * 0.08, dy + 0.165, dz + 0.32); churn.castShadow = true; g.add(churn);
  }
  house(g, fx - 0.2, groundAt(hm, ind, fx - 0.2, fz + 1.0), fz + 1.0);
  herd(hm, ind, g, rand, anims, half, 14, (cow, r) => {
    box(cow, 0.12, 0.09, 0.24, 0xf0ede6, 0, 0.06, 0);
    box(cow, 0.125, 0.07, 0.08, 0x1e1c1b, 0, 0.075, -0.05 + r() * 0.08); // patches
    box(cow, 0.08, 0.08, 0.09, r() < 0.5 ? 0x1e1c1b : 0xf0ede6, 0, 0.1, 0.15);
  });
}

/** A hog farm: low pig sheds opening onto muddy pens, a slatted corn crib, the farmhouse, and pigs rooting about. */
function hogFarm(hm: HeightField, ind: Industry, g: THREE.Group, rand: () => number, anims: Anim[]) {
  const half = B.sizeOf('hogfarm');
  // Three pens side by side, south of the sheds.
  const PV0 = -0.35, PV1 = 1.75, pens: [number, number][] = [[-1.65, -0.58], [-0.52, 0.52], [0.58, 1.65]];
  const grass = new THREE.Color(0x8aa65a), trod = new THREE.Color(0x9a9a5c), mud = new THREE.Color(0x6e5338), out = new THREE.Color();
  g.add(drape(hm, ind, half, (u, v) => {
    const uh = u * half, vh = v * half, n = Math.sin(uh * 11 + vh * 7) * 0.5 + Math.sin(uh * 5 - vh * 13) * 0.5;
    const inPen = vh > PV0 && vh < PV1 && uh > -1.65 && uh < 1.65;
    if (inPen) return out.copy(mud).offsetHSL(0, 0, n * 0.04 + (n > 0.6 ? -0.05 : 0)); // wallows
    const yard = vh > -1.9 && vh < PV0 + 0.1 && Math.abs(uh) < 1.9;
    return out.copy(yard ? trod : grass).offsetHSL(0, 0, n * 0.025);
  }));
  // Plank fences round each pen: posts and one rail, following the ground.
  const fence = (u0: number, v0: number, u1: number, v1: number) => {
    const len = Math.hypot(u1 - u0, v1 - v0), n = Math.max(1, Math.round(len / 0.35));
    for (let i = 0; i <= n; i++) {
      const u = u0 + ((u1 - u0) * i) / n, v = v0 + ((v1 - v0) * i) / n;
      box(g, 0.03, 0.13, 0.03, WOODC, u, groundAt(hm, ind, u, v), v);
      if (i === n) break;
      const ua = u, va = v, ub = u0 + ((u1 - u0) * (i + 1)) / n, vb = v0 + ((v1 - v0) * (i + 1)) / n;
      const ya = groundAt(hm, ind, ua, va) + 0.09, yb = groundAt(hm, ind, ub, vb) + 0.09;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, Math.hypot(ub - ua, vb - va, yb - ya)), mat(0x7a5e42));
      rail.position.set((ua + ub) / 2, (ya + yb) / 2, (va + vb) / 2); rail.lookAt(ub, yb, vb); rail.castShadow = true;
      g.add(rail);
    }
  };
  for (const [u0, u1] of pens) { fence(u0, PV1, u1, PV1); fence(u0, PV0, u0, PV1); fence(u1, PV0, u1, PV1); }
  // Pig sheds along the top of the pens: low and long, weathered boards, doors into each pen.
  for (const [u0, u1] of pens) {
    const cu = (u0 + u1) / 2, w = u1 - u0 - 0.06, sv = PV0 - 0.24, y = groundAt(hm, ind, cu, sv) - 0.03;
    // Built along x in its own frame, ridge down its length, then turned so its doors face the pens.
    const shed = new THREE.Group();
    box(shed, 0.46, 0.22, w, 0x8f7d64, 0, 0, 0);
    gable(shed, 0.46, w, 0.22, 0.12, 0x6a5f57, 0, 0, 0);
    for (const k of [-0.3, 0, 0.3]) box(shed, 0.01, 0.13, 0.1, 0x2e2620, 0.235, 0, k * w);
    shed.position.set(cu, y, sv); shed.rotation.y = -Math.PI / 2;
    g.add(shed);
  }
  // A water trough in each pen.
  for (const [u0, u1] of pens) { const tu = (u0 + u1) / 2 + 0.2, tv = PV0 + 0.35, ty = groundAt(hm, ind, tu, tv); box(g, 0.3, 0.05, 0.08, 0x4e4038, tu, ty, tv); box(g, 0.26, 0.01, 0.05, 0x5d7f8a, tu, ty + 0.045, tv); }
  // Corn crib: narrow, slatted, golden ears showing between the boards.
  const cu = 1.55, cv = -1.4, cy = groundAt(hm, ind, cu, cv) - 0.02;
  box(g, 0.24, 0.5, 0.7, 0xd8a62e, cu, cy, cv);
  for (let k = 0; k < 6; k++) box(g, 0.27, 0.04, 0.73, 0x9a7a50, cu, cy + 0.02 + k * 0.09, cv);
  for (const e of [-0.36, 0.36]) box(g, 0.27, 0.5, 0.03, 0x9a7a50, cu, cy, cv + e);
  gable(g, 0.3, 0.76, 0.5, 0.16, ROOF, cu, cy, cv);
  // Farmhouse and a red barn for the feed and the boar.
  house(g, -1.45, groundAt(hm, ind, -1.45, -1.45), -1.45);
  barn(g, 0.45, groundAt(hm, ind, 0.45, -1.45) - 0.02, -1.45, Math.PI / 2);
  // Pigs: pink, black, or black with a white band, rooting about their pens.
  for (let i = 0; i < 15; i++) {
    const [u0, u1] = pens[i % 3];
    const lo = { u: u0 + 0.12, v: PV0 + 0.12 }, hi = { u: u1 - 0.12, v: PV1 - 0.12 };
    const pig = new THREE.Group();
    const r = rand(), skin = r < 0.6 ? 0xe9b0a2 : 0x2a2422;
    box(pig, 0.085, 0.065, 0.15, skin, 0, 0.035, 0);
    if (r >= 0.6 && r < 0.85) box(pig, 0.09, 0.07, 0.04, 0xeeeae4, 0, 0.033, 0.035); // a white saddle
    box(pig, 0.065, 0.06, 0.05, skin, 0, 0.04, 0.095);
    box(pig, 0.035, 0.03, 0.02, 0xd98f84, 0, 0.045, 0.125); // snout
    for (const [lx, lz] of [[-0.03, -0.05], [0.03, -0.05], [-0.03, 0.05], [0.03, 0.05]]) box(pig, 0.02, 0.035, 0.02, skin, lx, 0, lz);
    const pu = lo.u + rand() * (hi.u - lo.u), pv = lo.v + rand() * (hi.v - lo.v);
    pig.position.set(pu, groundAt(hm, ind, pu, pv), pv);
    pig.rotation.y = rand() * Math.PI * 2;
    g.add(pig);
    const rr = mulberry32(ind.id * 173 + i);
    let tu = pu, tv = pv, wait = rr() * 6;
    anims.push((_t, dt) => {
      if (wait > 0) { wait -= dt; return; }
      const du = tu - pig.position.x, dv = tv - pig.position.z, d = Math.hypot(du, dv);
      if (d < 0.02) {
        wait = 2 + rr() * 7;
        tu = Math.max(lo.u, Math.min(hi.u, pig.position.x + (rr() - 0.5) * 0.8));
        tv = Math.max(lo.v, Math.min(hi.v, pig.position.z + (rr() - 0.5) * 0.8));
        return;
      }
      const step = Math.min(d, 0.07 * dt);
      pig.position.x += (du / d) * step; pig.position.z += (dv / d) * step;
      pig.position.y = groundAt(hm, ind, pig.position.x, pig.position.z);
      let turn = Math.atan2(du, dv) - pig.rotation.y;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      pig.rotation.y += Math.max(-dt * 3, Math.min(dt * 3, turn));
    });
  }
}

/** A creamery: a whitewashed works with a ventilator ridge, a loading dock of churns, a cheese wheel over the door. */
function creamery(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.0, 1.3);
  box(g, 1.2, 0.55, 0.75, 0xf0ece0, -0.25, y, -0.1);
  gable(g, 1.2, 0.75, 0.55, 0.28, 0x5b6770, -0.25, y, -0.1);
  box(g, 0.14, 0.08, 0.5, 0x5b6770, -0.25, y + 0.83, -0.1); // ventilator along the ridge
  for (const k of [-0.75, -0.55, 0.05, 0.25]) box(g, 0.12, 0.16, 0.01, 0x2d3236, k, y + 0.25, 0.28);
  box(g, 0.18, 0.3, 0.01, 0x6b5a48, -0.25, y, 0.28); // door
  // Cheese wheel sign over the door.
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 14), mat(0xe8b640));
  wheel.rotation.x = Math.PI / 2; wheel.position.set(-0.25, y + 0.42, 0.31); g.add(wheel);
  // Cold room and the dock.
  box(g, 0.5, 0.4, 0.5, 0xd8d4c8, 0.7, y, -0.2);
  box(g, 0.6, 0.12, 0.3, 0x8a8178, 0.65, y, 0.3);
  for (let k = 0; k < 6; k++) {
    const churn = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.11, 8), mat(0xc9ccc8, 0.4));
    churn.position.set(0.42 + (k % 3) * 0.1, y + 0.175, 0.24 + Math.floor(k / 3) * 0.1); churn.castShadow = true; g.add(churn);
  }
  // A water tower for washing down.
  const ty = y + 0.9;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(g, 0.03, 0.9, 0.03, WOODC, -0.95 + sx * 0.1, y, -0.5 + sz * 0.1);
  const tank2 = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.25, 12), mat(0x8a6a48));
  tank2.position.set(-0.95, ty + 0.12, -0.5); tank2.castShadow = true; g.add(tank2);
}

/** A cannery: a long brick works with a tall stack, steam retorts alongside, and tins stacked in crates on the dock. */
function cannery(hm: HeightField, ind: Industry, g: THREE.Group) {
  const y = plinth(hm, ind, g, 2.2, 1.4);
  box(g, 1.55, 0.52, 0.72, BRICK, -0.15, y, -0.2);
  gable(g, 1.55, 0.72, 0.52, 0.24, ROOF, -0.15, y, -0.2);
  for (let i = 0; i < 5; i++) box(g, 0.14, 0.18, 0.01, 0x2d3236, -0.8 + i * 0.32, y + 0.22, 0.165);
  chimney(g, 0.09, 1.5, 0.75, y, -0.45);
  // Retorts: squat iron boilers on their sides.
  for (let k = 0; k < 3; k++) {
    const ret = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.4, 12), mat(0x4a4f54, 0.5));
    ret.rotation.z = Math.PI / 2; ret.position.set(-0.75 + k * 0.42, y + 0.13, 0.42); ret.castShadow = true; g.add(ret);
    box(g, 0.04, 0.08, 0.04, 0x3a3d40, -0.75 + k * 0.42, y + 0.24, 0.42);
  }
  // Crates of tins: bright labels.
  const labels = [0xc8352a, 0x2f6fa8, 0xe0a030, 0x3f8a3a];
  for (let k = 0; k < 6; k++) box(g, 0.14, 0.1, 0.14, labels[k % 4], 0.55 + (k % 3) * 0.15, y + Math.floor(k / 3) * 0.1, 0.35);
  // The sign: a giant tin over the door.
  const tin = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 12), mat(0xc9ccc8, 0.3));
  tin.position.set(-0.15, y + 0.62, 0.2); g.add(tin);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.08, 12), mat(0xc8352a));
  band.position.set(-0.15, y + 0.62, 0.2); g.add(band);
}

/** A police station: a stone front with a blue lamp and a flag, and a lock-up with barred windows behind a yard wall. */
function policeStation(hm: HeightField, ind: Industry, g: THREE.Group, anims: Anim[]) {
  const y = plinth(hm, ind, g, 2.0, 1.4);
  const STONE = 0xb8b0a0, STONE_DARK = 0x8f887a, BLUE = 0x2b4a8a;
  // The front: two storeys, a pediment over the door, steps.
  box(g, 1.0, 0.7, 0.55, STONE, -0.2, y, 0.15);
  box(g, 1.06, 0.05, 0.6, STONE_DARK, -0.2, y + 0.7, 0.15);
  const shape = new THREE.Shape([new THREE.Vector2(-0.55, 0), new THREE.Vector2(0.55, 0), new THREE.Vector2(0, 0.2)]);
  const ped = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: false }).translate(0, 0, -0.3), mat(0x5a5652));
  ped.position.set(-0.2, y + 0.75, 0.15); ped.castShadow = true; g.add(ped);
  box(g, 0.2, 0.3, 0.02, BLUE, -0.2, y, 0.43); // door
  box(g, 0.34, 0.04, 0.14, STONE_DARK, -0.2, y, 0.5); // step
  for (const fy of [0.12, 0.45]) for (const sx of [-0.4, -0.05, 0.25]) if (!(fy < 0.3 && Math.abs(sx + 0.2) < 0.2)) box(g, 0.13, 0.15, 0.01, 0x2d3236, sx - 0.05, y + fy, 0.43);
  // The blue lamp over the door, glowing.
  box(g, 0.02, 0.1, 0.02, 0x2a2522, -0.2, y + 0.33, 0.46);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.1, 0.09), new THREE.MeshStandardMaterial({ color: 0x4a7ad8, emissive: 0x2a5ad0, emissiveIntensity: 0.6, flatShading: true }));
  lamp.position.set(-0.2, y + 0.46, 0.5); g.add(lamp);
  anims.push((t) => { (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.45 + 0.25 * Math.sin(t * 1.6); });
  // The lock-up: low, dark, small barred windows.
  box(g, 0.75, 0.42, 0.5, 0x7a746a, 0.35, y, -0.42);
  box(g, 0.8, 0.04, 0.55, 0x4d4a48, 0.35, y + 0.42, -0.42);
  for (let k = 0; k < 3; k++) {
    const wx = 0.13 + k * 0.22;
    box(g, 0.12, 0.1, 0.01, 0x1c1e20, wx, y + 0.24, -0.165);
    for (let b = 0; b < 3; b++) box(g, 0.012, 0.1, 0.012, 0xb0b4b8, wx - 0.04 + b * 0.04, y + 0.24, -0.16);
  }
  // Yard wall and a flagpole.
  box(g, 0.05, 0.22, 0.55, STONE_DARK, 0.78, y, 0.12);
  box(g, 0.5, 0.22, 0.05, STONE_DARK, 0.55, y, 0.4);
  flag(g, BLUE, -0.75, y, 0.35, 1.0, anims, ind.id);
}

/** One farm or plant: its model and its badge. */
export class IndustryView {
  group = new THREE.Group();
  private badge: HTMLDivElement;

  /** Work going on at the site (ploughing, fishing, felling...). */
  private anims: Anim[] = [];
  private clock = 0;

  constructor(hm: HeightField, public ind: Industry) {
    const g = this.group;
    const rand = mulberry32(ind.id * 7919 + 13);
    g.position.set(ind.x, 0, ind.z);
    g.rotation.y = ind.rot;
    const body = new THREE.Group();
    const anims = this.anims;
    if (ind.kind === 'grainfarm') grainFarm(hm, ind, body, rand, anims);
    else if (ind.kind === 'ranch') ranch(hm, ind, body, rand, anims);
    else if (ind.kind === 'fishery') fishery(hm, ind, body, rand, anims);
    else if (ind.kind === 'coalmine') coalMine(hm, ind, body, rand, anims);
    else if (ind.kind === 'logging') loggingCamp(hm, ind, body, rand, anims);
    else if (ind.kind === 'oilwell') oilWell(hm, ind, body, rand, anims);
    else if (ind.kind === 'refinery') refinery(hm, ind, body);
    else if (ind.kind === 'ironmine') ironMine(hm, ind, body, rand, anims);
    else if (ind.kind === 'steelmill') steelMill(hm, ind, body);
    else if (ind.kind === 'mill') mill(hm, ind, body);
    else if (ind.kind === 'gasworks') gasworks(hm, ind, body);
    else if (ind.kind === 'power') powerStation(hm, ind, body);
    else if (ind.kind === 'furniture') furnitureFactory(hm, ind, body);
    else if (ind.kind === 'theatre') theatre(hm, ind, body, anims);
    else if (ind.kind === 'arena') arena(hm, ind, body, rand, anims);
    else if (ind.kind === 'marketgarden') marketGarden(hm, ind, body, rand);
    else if (ind.kind === 'dairy') dairyFarm(hm, ind, body, rand, anims);
    else if (ind.kind === 'hogfarm') hogFarm(hm, ind, body, rand, anims);
    else if (ind.kind === 'creamery') creamery(hm, ind, body);
    else if (ind.kind === 'cannery') cannery(hm, ind, body);
    else if (ind.kind === 'police') policeStation(hm, ind, body, anims);
    else packer(hm, ind, body);
    // Buildings were placed in the industry's own frame: rotate around its centre.
    // Upgraded, the whole site is drawn bigger (its heights were read for that: see groundAt).
    const s = modelScale(ind);
    if (s !== 1) body.scale.setScalar(s);
    g.add(body);
    if (ind.tram) g.add(tramway(hm, ind, anims));
    g.traverse((o) => (o.userData.industryId = ind.id));

    this.badge = document.createElement('div');
    const label = new CSS2DObject(this.badge);
    const top = hm.get(ind.x, ind.z) + (ind.kind === 'coalmine' ? 2.4 : ind.kind === 'power' ? 3.0 : ind.kind === 'theatre' ? 1.9 : ind.kind === 'arena' ? 1.3 : typeOf(ind).makes ? 1.6 : 2.2) * modelScale(ind);
    label.position.set(0, top, 0);
    g.add(label);
    this.refresh();
  }

  /** Step the work going on at the site. */
  update(dt: number) {
    // The first frame's dt can be negative (rAF's timestamp predates performance.now()).
    dt = Math.max(0, dt);
    if (!this.anims.length) return;
    this.clock += dt;
    for (const a of this.anims) a(this.clock, dt);
  }

  /** Its badge: what it is and how it is doing. */
  refresh() {
    const st = status(this.ind);
    this.badge.className = `industry-label ${st.tone}`;
    this.badge.innerHTML = typeOf(this.ind).icon; // an emoji, or an inline SVG icon
    this.badge.title = `${typeOf(this.ind).name}: ${st.label}`;
  }

  dispose() {
    this.badge.remove();
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}
