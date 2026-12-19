import * as THREE from 'three';
import type { HeightField } from '../world/heightmap';
import type { World } from '../world/worldgen';
import { mulberry32 } from '../core/rng';

export interface Item {
  x: number;
  z: number;
  parts: { mesh: THREE.InstancedMesh; index: number }[];
  gone: boolean;
  /** Houses: the town it belongs to, and how to stand it somewhere else. */
  town?: { x: number; z: number; radius: number };
  put?: (x: number, z: number) => void;
}

/** Ground that has been cleared (track, stations, plants), kept in a coarse grid. */
class Cleared {
  private cells = new Map<string, { x: number; z: number; r: number }[]>();
  add(x: number, z: number, r: number) {
    for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++) for (let j = Math.floor(z - r); j <= Math.floor(z + r); j++) {
      const k = `${i},${j}`;
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push({ x, z, r });
    }
  }
  has(x: number, z: number, pad: number): boolean {
    const c = this.cells.get(`${Math.floor(x)},${Math.floor(z)}`);
    return !!c && c.some((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + pad) ** 2);
  }
}

/** Instanced decorations (trees, houses) that can be cleared where track goes. */
export class Scatter {
  group = new THREE.Group();
  private items: Item[] = [];
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private cleared = new Cleared();
  private rand = mulberry32(7);
  /** Where a house may stand (dry, not too steep); set for towns. */
  canStand?: (x: number, z: number) => boolean;

  add(item: Item) { this.items.push(item); }

  /** Whether ground near here has been cleared (for track, stations or plants). */
  isCleared(x: number, z: number, pad: number): boolean { return this.cleared.has(x, z, pad); }

  /** Take in another scatter's things (new land's trees or towns). */
  absorb(other: Scatter) {
    this.items.push(...other.items);
    this.canStand ??= other.canStand;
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
    // Remember the cleared ground, then move the houses that stood there elsewhere in their town.
    if (this.canStand) for (const p of pts) this.cleared.add(p.x, p.z, r);
    for (const it of this.items) {
      if (!it.gone || !it.put || !it.town || !this.canStand) continue;
      if (!pts.some((p) => (p.x - it.x) ** 2 + (p.z - it.z) ** 2 < r * r)) continue;
      const spot = this.newSpot(it.town);
      if (!spot) continue;
      it.x = spot.x; it.z = spot.z; it.gone = false;
      it.put(spot.x, spot.z);
      for (const part of it.parts) dirty.add(part.mesh);
    }
    for (const m of dirty) m.instanceMatrix.needsUpdate = true;
  }

  /** An open spot in a town for a house: not on cleared ground, clear of the other houses. */
  private newSpot(town: { x: number; z: number; radius: number }): { x: number; z: number } | null {
    for (const reach of [1, 1.2, 1.45]) {
      for (let k = 0; k < 60; k++) {
        const ang = this.rand() * Math.PI * 2, r = town.radius * reach * Math.sqrt(this.rand());
        const x = town.x + Math.cos(ang) * r, z = town.z + Math.sin(ang) * r;
        if (!this.canStand!(x, z) || this.cleared.has(x, z, 0.25)) continue;
        if (this.items.some((o) => !o.gone && o.put && (o.x - x) ** 2 + (o.z - z) ** 2 < 0.55 * 0.55)) continue;
        return { x, z };
      }
    }
    return null;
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
