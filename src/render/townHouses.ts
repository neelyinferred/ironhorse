import * as THREE from 'three';
import type { HeightField } from '../world/heightmap';
import type { World, Town } from '../world/worldgen';
import { mulberry32 } from '../core/rng';
import { hipRoof } from './geom';
import type { Scatter, Item } from './scatter';

/**
 * The buildings of the towns. A town's house count follows its population: as it grows, new
 * houses go up (mostly round the edge, as the town spreads), and houses near the middle gain
 * storeys: a town of a few thousand is cottages, a big one has a centre of three- and
 * four-storey blocks. Each storey shows a row of windows. Houses only ever go up: a town that
 * shrinks a little keeps its buildings.
 */

const WALLS = [0xe8dcc0, 0xd9c3a0, 0xc98f6b, 0xb5654a, 0xe2e2d8, 0xa8836a, 0xcfb08a];
const ROOFS = [0x7a3b2e, 0x5b4a42, 0x8a5a3c, 0x4d5560, 0x6b3a30];
/** A town's buildings: one per this many people (and at least a hamlet's worth). */
const PEOPLE_PER_HOUSE = 160;
const MIN_HOUSES = 4, MAX_HOUSES = 240;
/** Height of a storey, and of the plinth under the first. */
const STOREY = 0.2, PLINTH = 0.06;
const MAX_STOREYS = 5;
/** Seconds a new house (or a new storey) takes to rise. */
const RISE = 1.6;
const SPACING = 0.55;
const CHUNK = 1024;

export const housesFor = (pop: number) => Math.max(MIN_HOUSES, Math.min(MAX_HOUSES, Math.round(pop / PEOPLE_PER_HOUSE)));

/**
 * How many storeys a building wants, by town size and how near the middle it stands (central:
 * 1 at the centre, 0 at the edge), with its own bent (j in [0, 1)) so streets aren't uniform.
 */
export function storeysFor(pop: number, central: number, j: number): number {
  const level = Math.max(0, Math.min(3, Math.log2(pop / 2500))); // 2,500 → 0, 5,000 → 1, 10,000 → 2, 20,000 → 3
  const s = 1 + Math.floor(level * Math.max(0, central) ** 0.8 + j * 0.9);
  return Math.max(1, Math.min(MAX_STOREYS, s, 1 + Math.ceil(level)));
}

interface House {
  town: Town;
  x: number; z: number; y: number; rot: number;
  w: number; d: number;
  storeys: number;
  /** Its own bent towards height. */
  j: number;
  wall: number; roofC: number;
  church?: boolean;
  /** Where it is drawn. */
  chunk: Chunk; i: number;
  /** Height drawn now, rising to the full height. */
  shown: number;
  /** Its place in the scatter: gone while cleared off for track. */
  item?: Item;
}

const wallsHeight = (h: House) => (h.church ? 1.25 : PLINTH + h.storeys * STOREY);
const roofHeight = (h: House) => (h.church ? 0.7 : h.storeys >= 3 ? 0.1 : 0.2 + h.j * 0.08);

/** One batch of instanced walls and roofs; another is added when it fills. */
class Chunk {
  walls: THREE.InstancedMesh;
  roofs: THREE.InstancedMesh;
  /** Per building: storeys and window columns along its width and depth (0 storeys: no windows). */
  win: THREE.InstancedBufferAttribute;
  used = 0;
  constructor(wallMat: THREE.Material, roofMat: THREE.Material) {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.win = new THREE.InstancedBufferAttribute(new Float32Array(CHUNK * 3), 3);
    box.setAttribute('aWin', this.win);
    this.walls = new THREE.InstancedMesh(box, wallMat, CHUNK);
    this.roofs = new THREE.InstancedMesh(hipRoof(), roofMat, CHUNK);
    const c = new THREE.Color(1, 1, 1);
    for (const m of [this.walls, this.roofs]) {
      m.count = 0;
      m.castShadow = true; m.receiveShadow = true;
      m.setColorAt(0, c); // make the colour buffer
      m.frustumCulled = false; // instances spread over the whole map
    }
  }
}

/** Walls with a row of windows to each storey, and a line between storeys. */
function wallMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aWin;\nvarying vec3 vWin;\nvarying vec3 vBox;\nvarying vec3 vBoxN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWin = aWin; vBox = position; vBoxN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWin;\nvarying vec3 vBox;\nvarying vec3 vBoxN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vWin.x > 0.5 && abs(vBoxN.y) < 0.5) {
          // Height within the walls, in storeys above the plinth.
          float top = ${PLINTH.toFixed(3)} + vWin.x * ${STOREY.toFixed(3)};
          float sy = (vBox.y * (top + 0.05) - 0.05 - ${PLINTH.toFixed(3)}) / ${STOREY.toFixed(3)};
          bool sideX = abs(vBoxN.x) > 0.5;
          float along = (sideX ? vBox.z : vBox.x) + 0.5;
          float cols = sideX ? vWin.z : vWin.y;
          float fx = fract(along * cols), fy = fract(sy);
          if (sy > 0.0 && sy < vWin.x) {
            if (fy > 0.34 && fy < 0.8 && fx > 0.3 && fx < 0.7) diffuseColor.rgb = vec3(0.13, 0.15, 0.19);
            else if (fy < 0.07 && sy > 1.0) diffuseColor.rgb *= 0.78;
          }
        }`);
  };
  return mat;
}

export class TownHouses {
  private chunks: Chunk[] = [];
  private byTown = new Map<number, House[]>();
  private rising = new Set<House>();
  private wallMat = wallMaterial();
  private roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  private tmp = new THREE.Object3D();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private col = new THREE.Color();
  private canStand: (x: number, z: number) => boolean;

  constructor(private world: World, private hm: HeightField, private scatter: Scatter) {
    this.canStand = (x, z) => hm.get(x, z) >= 0.3 && hm.slope(x, z) <= 0.6;
    scatter.canStand ??= this.canStand;
    this.add(world.towns);
  }

  /** Build the towns as they stand now (at the start, or new land's). */
  add(towns: Town[]) {
    for (const t of towns) {
      if (this.byTown.has(t.id)) continue;
      this.byTown.set(t.id, []);
      this.grow(t, false);
    }
  }

  /** After a month: new houses for the towns that grew, and more storeys in the middle. */
  update() {
    for (const t of this.world.towns) if (this.byTown.has(t.id)) this.grow(t, true);
  }

  /** Houses being built rise out of the ground. */
  frame(dt: number) {
    if (!this.rising.size) return;
    const dirty = new Set<Chunk>();
    for (const h of this.rising) {
      if (h.item?.gone) { this.rising.delete(h); continue; }
      const full = wallsHeight(h);
      h.shown = Math.min(full, h.shown + (dt / RISE) * Math.max(full, 0.3));
      this.draw(h);
      dirty.add(h.chunk);
      if (h.shown >= full) this.rising.delete(h);
    }
    for (const c of dirty) { c.walls.instanceMatrix.needsUpdate = true; c.roofs.instanceMatrix.needsUpdate = true; }
  }

  /** Bring a town's buildings up to its size. Animated: new ones rise. */
  private grow(t: Town, animate: boolean) {
    const list = this.byTown.get(t.id)!;
    const rand = mulberry32(this.world.config.seed * 31 + t.id * 7919 + list.length);
    const grid = mulberry32(this.world.config.seed * 31 + t.id)() * Math.PI;
    const dirty = new Set<Chunk>();
    // A church in the middle once it's a proper town.
    if (t.pop > 3000 && !list.some((h) => h.church)) {
      const h = this.make(t, { x: t.x, z: t.z, rot: grid, w: 0.42, d: 0.42, storeys: 0, j: 0, wall: 0xd8d0c0, roofC: 0x4d5560, church: true }, animate);
      list.push(h); dirty.add(h.chunk);
    }
    const want = housesFor(t.pop) + (list.some((h) => h.church) ? 1 : 0);
    const radius = t.radius;
    for (let tries = 0; list.length < want && tries < (want - list.length) * 40; tries++) {
      const ang = rand() * Math.PI * 2, r = radius * Math.sqrt(rand());
      const x = t.x + Math.cos(ang) * r, z = t.z + Math.sin(ang) * r;
      if (!this.canStand(x, z) || this.scatter.isCleared(x, z, 0.25)) continue;
      if (list.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < SPACING * SPACING)) continue;
      const central = 1 - r / radius, j = rand();
      const storeys = storeysFor(t.pop, central, j);
      const h = this.make(t, {
        x, z, rot: grid + Math.floor(rand() * 4) * (Math.PI / 2) + (rand() - 0.5) * 0.15,
        // Bigger buildings take a little more ground.
        w: 0.32 + rand() * 0.2 + (storeys - 1) * 0.03, d: 0.28 + rand() * 0.18 + (storeys - 1) * 0.03,
        storeys, j, wall: WALLS[Math.floor(rand() * WALLS.length)], roofC: ROOFS[Math.floor(rand() * ROOFS.length)],
      }, animate);
      list.push(h); dirty.add(h.chunk);
    }
    // Houses in a bigger town build upward.
    for (const h of list) {
      if (h.church) continue;
      const s = storeysFor(t.pop, 1 - Math.hypot(h.x - t.x, h.z - t.z) / radius, h.j);
      if (s <= h.storeys || h.item?.gone) continue;
      h.storeys = s;
      this.setWindows(h);
      if (animate) this.rising.add(h); else h.shown = wallsHeight(h);
      this.draw(h); dirty.add(h.chunk);
    }
    for (const c of dirty) {
      for (const m of [c.walls, c.roofs]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      c.win.needsUpdate = true;
    }
  }

  private make(t: Town, p: Omit<House, 'town' | 'y' | 'chunk' | 'i' | 'shown'>, animate: boolean): House {
    let chunk = this.chunks[this.chunks.length - 1];
    if (!chunk || chunk.used >= CHUNK) {
      chunk = new Chunk(this.wallMat, this.roofMat);
      this.chunks.push(chunk);
      this.scatter.group.add(chunk.walls, chunk.roofs);
    }
    const i = chunk.used++;
    chunk.walls.count = chunk.roofs.count = chunk.used;
    const h: House = { ...p, town: t, item: undefined, y: this.hm.get(p.x, p.z), chunk, i, shown: 0 };
    h.shown = animate ? 0 : wallsHeight(h);
    if (animate) this.rising.add(h);
    chunk.walls.setColorAt(i, this.col.setHex(h.wall));
    chunk.roofs.setColorAt(i, this.col.setHex(h.roofC));
    this.setWindows(h);
    this.draw(h);
    // Cleared for track like any other house: rebuilt elsewhere in its town.
    const put = (x: number, z: number) => {
      h.x = x; h.z = z; h.y = this.hm.get(x, z);
      if (!h.church) {
        const s = storeysFor(t.pop, 1 - Math.hypot(x - t.x, z - t.z) / t.radius, h.j);
        if (s < h.storeys) { h.storeys = s; this.setWindows(h); h.chunk.win.needsUpdate = true; }
      }
      h.shown = wallsHeight(h);
      this.rising.delete(h);
      this.draw(h);
    };
    h.item = { x: h.x, z: h.z, gone: false, town: t, put, parts: [{ mesh: chunk.walls, index: i }, { mesh: chunk.roofs, index: i }] };
    this.scatter.add(h.item);
    return h;
  }

  private setWindows(h: House) {
    const a = h.chunk.win.array as Float32Array;
    a[h.i * 3] = h.church ? 0 : h.storeys;
    a[h.i * 3 + 1] = Math.max(1, Math.round(h.w / 0.14));
    a[h.i * 3 + 2] = Math.max(1, Math.round(h.d / 0.14));
  }

  private draw(h: House) {
    const { walls, roofs } = h.chunk, o = this.tmp;
    if (h.shown <= 0.001) { walls.setMatrixAt(h.i, this.zero); roofs.setMatrixAt(h.i, this.zero); return; }
    o.rotation.set(0, h.rot, 0);
    o.position.set(h.x, h.y - 0.05, h.z);
    o.scale.set(h.w, h.shown + 0.05, h.d);
    o.updateMatrix(); walls.setMatrixAt(h.i, o.matrix);
    o.position.set(h.x, h.y + h.shown, h.z);
    o.scale.set(h.w * 1.12, roofHeight(h), h.d * 1.12);
    o.updateMatrix(); roofs.setMatrixAt(h.i, o.matrix);
  }
}
