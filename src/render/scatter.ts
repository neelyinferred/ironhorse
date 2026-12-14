import * as THREE from 'three';
import type { HeightField } from '../world/heightmap';
import type { World } from '../world/worldgen';
import { mulberry32 } from '../core/rng';
import { hipRoof } from './geom';

interface Item {
  x: number;
  z: number;
  parts: { mesh: THREE.InstancedMesh; index: number }[];
  gone: boolean;
}

/** Instanced decorations (trees, houses) that can be cleared where track goes. */
export class Scatter {
  group = new THREE.Group();
  private items: Item[] = [];
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  add(item: Item) { this.items.push(item); }

  /** Take in another scatter's things (new land's trees or towns). */
  absorb(other: Scatter) {
    this.items.push(...other.items);
    for (const c of [...other.group.children]) this.group.add(c);
  }

  clearNear(pts: THREE.Vector3[], r: number) {
    if (!pts.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const dirty = new Set<THREE.InstancedMesh>();
    for (const it of this.items) {
      if (it.gone || it.x < minX - r || it.x > maxX + r || it.z < minZ - r || it.z > maxZ + r) continue;
      if (!pts.some((p) => (p.x - it.x) ** 2 + (p.z - it.z) ** 2 < r * r)) continue;
      it.gone = true;
      for (const part of it.parts) { part.mesh.setMatrixAt(part.index, this.zero); dirty.add(part.mesh); }
    }
    for (const m of dirty) m.instanceMatrix.needsUpdate = true;
  }
}

const tmp = new THREE.Object3D();
function place(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, rot: number, sx: number, sy: number, sz: number) {
  tmp.position.set(x, y, z);
  tmp.rotation.set(0, rot, 0);
  tmp.scale.set(sx, sy, sz);
  tmp.updateMatrix();
  mesh.setMatrixAt(i, tmp.matrix);
}

export function buildForest(world: World, trees = world.trees, salt = 0): Scatter {
  const sc = new Scatter();
  const hm = world.hm;
  const rand = mulberry32(world.config.seed + 17 + salt);
  const mat = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true });
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.07, 0.35, 5).translate(0, 0.17, 0), mat(0x5b4129), trees.length);
  const nCon = trees.filter((t) => t.conifer).length;
  const conifers = new THREE.InstancedMesh(new THREE.ConeGeometry(0.32, 1.0, 7).translate(0, 0.78, 0), mat(0xffffff), Math.max(1, nCon));
  const broad = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.38, 0).translate(0, 0.62, 0), mat(0xffffff), Math.max(1, trees.length - nCon));
  conifers.count = nCon; broad.count = trees.length - nCon;
  const c = new THREE.Color();
  let ci = 0, bi = 0;
  trees.forEach((t, i) => {
    const y = hm.get(t.x, t.z), rot = rand() * Math.PI * 2;
    place(trunks, i, t.x, y, t.z, rot, t.s, t.s, t.s);
    if (t.conifer) {
      place(conifers, ci, t.x, y, t.z, rot, t.s, t.s * (0.9 + rand() * 0.4), t.s);
      conifers.setColorAt(ci, c.setHex(0x2e5631).offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.06));
      sc.add({ x: t.x, z: t.z, gone: false, parts: [{ mesh: trunks, index: i }, { mesh: conifers, index: ci++ }] });
    } else {
      place(broad, bi, t.x, y, t.z, rot, t.s, t.s, t.s);
      broad.setColorAt(bi, c.setHex(rand() < 0.08 ? 0x9a8a3a : 0x4f7f34).offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.08));
      sc.add({ x: t.x, z: t.z, gone: false, parts: [{ mesh: trunks, index: i }, { mesh: broad, index: bi++ }] });
    }
  });
  for (const m of [trunks, conifers, broad]) { m.castShadow = true; m.receiveShadow = true; sc.group.add(m); }
  return sc;
}

const WALLS = [0xe8dcc0, 0xd9c3a0, 0xc98f6b, 0xb5654a, 0xe2e2d8, 0xa8836a, 0xcfb08a];
const ROOFS = [0x7a3b2e, 0x5b4a42, 0x8a5a3c, 0x4d5560, 0x6b3a30];

export function buildTowns(world: World, hm: HeightField, towns = world.towns): Scatter {
  const sc = new Scatter();
  type House = { x: number; z: number; y: number; rot: number; w: number; d: number; h: number; roof: number; wall: number; roofC: number; spire?: boolean };
  const houses: House[] = [];
  for (const town of towns) {
    const rand = mulberry32(world.config.seed * 31 + town.id);
    const grid = rand() * Math.PI;
    const count = Math.max(4, Math.min(town.pop > 12000 ? 150 : 70, Math.round(town.pop / 160)));
    const placed: House[] = [];
    if (town.pop > 3000) {
      placed.push({ x: town.x, z: town.z, y: hm.get(town.x, town.z), rot: grid, w: 0.42, d: 0.42, h: 1.25, roof: 0.7, wall: 0xd8d0c0, roofC: 0x4d5560, spire: true });
    }
    for (let tries = 0; placed.length < count && tries < count * 25; tries++) {
      const ang = rand() * Math.PI * 2, r = town.radius * Math.sqrt(rand());
      const x = town.x + Math.cos(ang) * r, z = town.z + Math.sin(ang) * r;
      const y = hm.get(x, z);
      if (y < 0.3 || hm.slope(x, z) > 0.6) continue;
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 0.55)) continue;
      const central = 1 - r / town.radius;
      const tall = town.pop > 4000 && central > 0.55 ? 1.8 : 1;
      placed.push({
        x, z, y, rot: grid + Math.floor(rand() * 4) * (Math.PI / 2) + (rand() - 0.5) * 0.15,
        w: 0.32 + rand() * 0.22, d: 0.28 + rand() * 0.2, h: (0.26 + rand() * 0.16) * tall, roof: 0.2 + rand() * 0.08,
        wall: WALLS[Math.floor(rand() * WALLS.length)], roofC: ROOFS[Math.floor(rand() * ROOFS.length)],
      });
    }
    houses.push(...placed);
  }
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat, houses.length);
  const roofs = new THREE.InstancedMesh(hipRoof(), mat, houses.length);
  const c = new THREE.Color();
  houses.forEach((h, i) => {
    place(walls, i, h.x, h.y - 0.05, h.z, h.rot, h.w, h.h + 0.05, h.d);
    walls.setColorAt(i, c.setHex(h.wall));
    place(roofs, i, h.x, h.y + h.h, h.z, h.rot, h.w * 1.12, h.roof, h.d * 1.12);
    roofs.setColorAt(i, c.setHex(h.roofC));
    sc.add({ x: h.x, z: h.z, gone: false, parts: [{ mesh: walls, index: i }, { mesh: roofs, index: i }] });
  });
  for (const m of [walls, roofs]) { m.castShadow = true; m.receiveShadow = true; sc.group.add(m); }
  return sc;
}
