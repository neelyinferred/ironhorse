import * as THREE from 'three';
import { Heightmap, SEA, TILE, type Terrain } from '../world/heightmap';
import { smoothstep } from '../core/util';
import { LANDS, LAND, type LandMap, type WorldLand } from '../world/land';

const col = (hex: number) => new THREE.Color(hex);
const DEEP = col(0x5d5440), SAND = col(0xd6c594), GRASS_LO = col(0x6f9b45), GRASS_MID = col(0x87a556);
const GRASS_HI = col(0x7b8a55), ROCK = col(0x8d867b), SNOW = col(0xf4f4f0);
const BASE_DEPTH = -5;

/**
 * The ground's material: vertex colours, and where an open cut has laid the rock bare (the `strata`
 * attribute), its steep faces banded in layers of sandstone, shale, ochre and clay by height.
 */
function groundMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float strata;\nvarying float vStrata;\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStrata = strata;\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vStrata;
varying vec3 vWP;
vec3 strataColour(vec3 p) {
  // Layers dip and wander a little, as real beds do.
  float y = p.y + 0.14 * sin(p.x * 0.37 + p.z * 0.23) + 0.05 * sin(p.x * 1.7 - p.z * 1.1);
  float b = floor(y / 0.3), f = fract(y / 0.3);
  float r = fract(sin(b * 12.9898) * 43758.5453);
  vec3 c = r < 0.2 ? vec3(0.66, 0.47, 0.28) : r < 0.38 ? vec3(0.55, 0.24, 0.13) : r < 0.56 ? vec3(0.34, 0.33, 0.33)
         : r < 0.72 ? vec3(0.72, 0.48, 0.15) : r < 0.86 ? vec3(0.27, 0.18, 0.12) : vec3(0.78, 0.66, 0.45);
  c *= 0.93 + 0.07 * sin(p.x * 3.1 + p.z * 2.3 + b);       // grain along the bed
  c *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.07, f));      // a dark seam at the base of each layer
  return c;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 fn = normalize(cross(dFdx(vWP), dFdy(vWP)));
  float face = vStrata * (1.0 - smoothstep(0.78, 0.93, abs(fn.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, strataColour(vWP), smoothstep(0.2, 0.5, face));
}`);
  };
  return m;
}

let GROUND: THREE.MeshStandardMaterial | null = null;

function hash(x: number, z: number) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** One tile's ground and water, placed at its offset in the world. */
function buildSurface(hm: Heightmap, land: LandMap | undefined, ox: number, oz: number): THREE.Group {
  const n = hm.n, g = new THREE.Group();
  const pos = new Float32Array(n * n * 3), colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  // Each land's colour, softened across its edges (the average of the cell and its neighbours).
  const landCol = LANDS.map((l) => col(l.color));
  const landColour = (x: number, z: number, out: THREE.Color) => {
    out.setRGB(0, 0, 0);
    let w = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(n - 1, Math.max(0, x + dx)), zz = Math.min(n - 1, Math.max(0, z + dz));
      const k = land!.cells[zz * n + xx];
      if (k === LAND.water) continue;
      const wt = dx === 0 && dz === 0 ? 4 : 1;
      out.r += landCol[k].r * wt; out.g += landCol[k].g * wt; out.b += landCol[k].b * wt; w += wt;
    }
    if (w) out.multiplyScalar(1 / w); else out.copy(SAND);
    // Farmland is a patchwork of fields: each block a slightly different crop or stubble.
    const k = land!.cells[z * n + x];
    if (k === LAND.plains || k === LAND.bottomland) {
      const f = hash(Math.floor((x + ox) / 4) * 7.3, Math.floor((z + oz) / 3) * 3.1);
      out.offsetHSL((f - 0.5) * 0.04, (f - 0.5) * 0.12, (f - 0.5) * 0.1);
    }
    return out;
  };
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x, h = hm.h[i];
      pos[i * 3] = x + ox; pos[i * 3 + 1] = h; pos[i * 3 + 2] = z + oz;
      if (h < SEA - 0.05) c.copy(SAND).lerp(DEEP, Math.min(1, (SEA - h) / 1.5));
      else if (h < 0.45) c.copy(SAND);
      else {
        if (land) landColour(x, z, c);
        else {
          const t = Math.min(1, (h - 0.45) / 7);
          if (t < 0.5) c.copy(GRASS_LO).lerp(GRASS_MID, t * 2); else c.copy(GRASS_MID).lerp(GRASS_HI, (t - 0.5) * 2);
        }
        c.offsetHSL(0, 0, (hash(x + ox, z + oz) - 0.5) * 0.04);
        c.lerp(ROCK, smoothstep(0.55, 1.15, hm.slope(x, z)));
        c.lerp(ROCK, smoothstep(9, 13, h) * 0.6);
        c.lerp(SNOW, smoothstep(14, 17, h));
      }
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let z = 0; z < n - 1; z++) {
    for (let x = 0; x < n - 1; x++) {
      const a = z * n + x, b = a + 1, cc = a + n, d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(idx);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const strata = new Float32Array(n * n);
  if (hm.strata) for (let i = 0; i < n * n; i++) strata[i] = hm.strata[i];
  geo.setAttribute('strata', new THREE.BufferAttribute(strata, 1));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, (GROUND ??= groundMaterial()));
  ground.receiveShadow = true;
  g.add(ground);

  // Water.
  const size = n - 1;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(ox + size / 2, SEA, oz + size / 2),
    new THREE.MeshStandardMaterial({ color: 0x3f7fae, roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.8 }),
  );
  water.receiveShadow = true;
  water.renderOrder = 1;
  g.add(water);
  return g;
}

/** The whole map: each tile's surface, and the cut-away sides and table base round the outline. */
export class TerrainView {
  group = new THREE.Group();
  private skirt = new THREE.Group();
  private earthMat = new THREE.MeshStandardMaterial({ color: 0x6b5038, roughness: 1, side: THREE.DoubleSide });
  private wetMat = new THREE.MeshStandardMaterial({ color: 0x2f6a94, roughness: 0.3, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  private tableMat = new THREE.MeshStandardMaterial({ color: 0x4a3526, roughness: 0.8 });

  /** Each tile's surface, to rebuild when the ground there is reshaped. */
  private surfaces = new Map<string, THREE.Group>();

  constructor(private terrain: Terrain, private land: WorldLand) {
    for (const t of terrain.tiles.list) this.addSurface(t.tx, t.tz);
    this.group.add(this.skirt);
    this.rebuildSkirt();
  }

  /** A newly bought tile. */
  addTile(tx: number, tz: number) {
    if (!this.terrain.tiles.get(tx, tz)) return;
    this.addSurface(tx, tz);
    this.rebuildSkirt();
  }

  private addSurface(tx: number, tz: number) {
    const hm = this.terrain.tiles.get(tx, tz);
    if (!hm) return;
    const key = `${tx},${tz}`, old = this.surfaces.get(key);
    if (old) {
      this.group.remove(old);
      old.traverse((m) => { if (m instanceof THREE.Mesh) m.geometry.dispose(); });
    }
    const g = buildSurface(hm, this.land.tiles.get(tx, tz), tx * TILE, tz * TILE);
    this.surfaces.set(key, g);
    this.group.add(g);
  }

  /** The ground in this area was reshaped: rebuild the tiles it touches. */
  reshaped(x0: number, z0: number, x1: number, z1: number) {
    for (let tx = Math.floor((x0 - 1) / TILE); tx <= Math.floor((x1 + 1) / TILE); tx++) {
      for (let tz = Math.floor((z0 - 1) / TILE); tz <= Math.floor((z1 + 1) / TILE); tz++) this.addSurface(tx, tz);
    }
  }

  private rebuildSkirt() {
    for (const o of [...this.skirt.children]) { this.skirt.remove(o); if (o instanceof THREE.Mesh) o.geometry.dispose(); }
    const T = this.terrain.tiles;
    const earth: number[] = [], wet: number[] = [];
    for (const { tx, tz, item: hm } of T.list) {
      const n = hm.n, ox = tx * TILE, oz = tz * TILE;
      // Only the edges with no tile beyond them.
      const sides: [number, number][][] = [];
      const line = (f: (i: number) => [number, number]) => { const l: [number, number][] = []; for (let i = 0; i < n; i++) l.push(f(i)); return l; };
      if (!T.has(tx, tz - 1)) sides.push(line((i) => [i, 0]));
      if (!T.has(tx + 1, tz)) sides.push(line((i) => [n - 1, i]));
      if (!T.has(tx, tz + 1)) sides.push(line((i) => [n - 1 - i, n - 1]));
      if (!T.has(tx - 1, tz)) sides.push(line((i) => [0, n - 1 - i]));
      for (const l of sides) {
        for (let i = 0; i < l.length - 1; i++) {
          const [x0, z0] = l[i], [x1, z1] = l[i + 1];
          const h0 = hm.at(x0, z0), h1 = hm.at(x1, z1);
          const X0 = x0 + ox, Z0 = z0 + oz, X1 = x1 + ox, Z1 = z1 + oz;
          earth.push(X0, h0, Z0, X0, BASE_DEPTH, Z0, X1, h1, Z1, X1, h1, Z1, X0, BASE_DEPTH, Z0, X1, BASE_DEPTH, Z1);
          const w0 = Math.min(h0, SEA), w1 = Math.min(h1, SEA);
          if (h0 < SEA || h1 < SEA) wet.push(X0, SEA, Z0, X0, w0, Z0, X1, SEA, Z1, X1, SEA, Z1, X0, w0, Z0, X1, w1, Z1);
        }
      }
      const size = n - 1;
      const table = new THREE.Mesh(new THREE.BoxGeometry(size + 4, 1.2, size + 4), this.tableMat);
      table.position.set(ox + size / 2, BASE_DEPTH - 0.6, oz + size / 2);
      table.receiveShadow = true;
      this.skirt.add(table);
    }
    const strip = (v: number[], mat: THREE.Material) => {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      sg.computeVertexNormals();
      return new THREE.Mesh(sg, mat);
    };
    this.skirt.add(strip(earth, this.earthMat));
    if (wet.length) this.skirt.add(strip(wet, this.wetMat));
  }
}
