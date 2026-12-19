export const SEA = 0;

/**
 * Square grid of heights. World x/z coordinates map 1:1 to grid indices,
 * so the world spans 0..n-1 on both axes. Interpolation matches the
 * triangulation used by the terrain mesh, so things placed with get()
 * sit exactly on the rendered surface.
 */
export class Heightmap {
  readonly n: number;
  readonly h: Float32Array;
  /** Grid points dug out by an open cut, where the rock strata show. */
  strata?: Uint8Array;

  constructor(n: number) {
    this.n = n;
    this.h = new Float32Array(n * n);
  }

  at(ix: number, iz: number): number {
    const n = this.n;
    ix = ix < 0 ? 0 : ix >= n ? n - 1 : ix;
    iz = iz < 0 ? 0 : iz >= n ? n - 1 : iz;
    return this.h[iz * n + ix];
  }

  get(x: number, z: number): number {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const a = this.at(x0, z0), b = this.at(x0 + 1, z0);
    const c = this.at(x0, z0 + 1), d = this.at(x0 + 1, z0 + 1);
    // Triangles (a,c,b) and (b,c,d), split along the b-c diagonal.
    if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }

  slope(x: number, z: number): number {
    const e = 0.75;
    const dx = (this.get(x + e, z) - this.get(x - e, z)) / (2 * e);
    const dz = (this.get(x, z + e) - this.get(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  inside(x: number, z: number, margin = 0): boolean {
    return x >= margin && z >= margin && x <= this.n - 1 - margin && z <= this.n - 1 - margin;
  }

  blur(passes = 1) {
    const n = this.n;
    for (let p = 0; p < passes; p++) {
      const src = this.h.slice();
      for (let z = 0; z < n; z++) {
        for (let x = 0; x < n; x++) {
          let s = 0, c = 0;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx, zz = z + dz;
              if (xx < 0 || zz < 0 || xx >= n || zz >= n) continue;
              const w = dx === 0 && dz === 0 ? 4 : 1;
              s += src[zz * n + xx] * w; c += w;
            }
          }
          this.h[z * n + x] = s / c;
        }
      }
    }
  }
}

/** What the game asks of the ground: heights, slopes, and whether a spot is on the map. */
export interface HeightField {
  get(x: number, z: number): number;
  at(ix: number, iz: number): number;
  slope(x: number, z: number): number;
  inside(x: number, z: number, margin?: number): boolean;
}

/** World units across one tile of land (its heightmap has TILE + 1 points a side). */
export const TILE = 160;
/** Tiles reach at most this far from the first one in any direction. */
const REACH = 8;
const SIDE = 2 * REACH + 1;

/** Per-tile things on a grid of tiles, the first at (0, 0), each TILE units across. */
export class TileGrid<T> {
  private slots: (T | undefined)[] = new Array(SIDE * SIDE);
  /** In the order they were added. */
  list: { tx: number; tz: number; item: T }[] = [];
  /** World extent of all tiles. */
  x0 = 0; z0 = 0; x1 = 0; z1 = 0;

  private key(tx: number, tz: number) {
    return Math.abs(tx) > REACH || Math.abs(tz) > REACH ? -1 : (tz + REACH) * SIDE + tx + REACH;
  }
  get(tx: number, tz: number): T | undefined { const k = this.key(tx, tz); return k < 0 ? undefined : this.slots[k]; }
  has(tx: number, tz: number) { return this.get(tx, tz) !== undefined; }
  add(tx: number, tz: number, item: T) {
    const k = this.key(tx, tz);
    if (k < 0) throw new Error('tile out of reach');
    this.slots[k] = item;
    this.list.push({ tx, tz, item });
    const first = this.list.length === 1;
    this.x0 = first ? tx * TILE : Math.min(this.x0, tx * TILE);
    this.z0 = first ? tz * TILE : Math.min(this.z0, tz * TILE);
    this.x1 = first ? (tx + 1) * TILE : Math.max(this.x1, (tx + 1) * TILE);
    this.z1 = first ? (tz + 1) * TILE : Math.max(this.z1, (tz + 1) * TILE);
  }

  /**
   * The tile holding grid point (ix, iz) and the point's place in it. Points on a shared edge
   * belong to either tile (their values match). Off the map, the nearest tile's nearest point.
   */
  locate(ix: number, iz: number): { item: T; lx: number; lz: number } {
    let tx = Math.floor(ix / TILE), tz = Math.floor(iz / TILE);
    let item = this.get(tx, tz);
    if (!item) {
      // On an edge shared with the tile before? Else the nearest tile.
      if (ix % TILE === 0 && this.get(tx - 1, tz)) item = this.get(--tx, tz);
      else if (iz % TILE === 0 && this.get(tx, tz - 1)) item = this.get(tx, --tz);
      else if (ix % TILE === 0 && iz % TILE === 0 && this.get(tx - 1, tz - 1)) item = this.get(--tx, --tz);
      else {
        let best = Infinity;
        for (const t of this.list) {
          const dx = Math.max(t.tx * TILE - ix, 0, ix - (t.tx + 1) * TILE), dz = Math.max(t.tz * TILE - iz, 0, iz - (t.tz + 1) * TILE);
          const d = dx * dx + dz * dz;
          if (d < best) { best = d; tx = t.tx; tz = t.tz; item = t.item; }
        }
      }
    }
    const lx = Math.min(TILE, Math.max(0, ix - tx * TILE)), lz = Math.min(TILE, Math.max(0, iz - tz * TILE));
    return { item: item!, lx, lz };
  }

  /** Is the spot on a tile? */
  covers(x: number, z: number): boolean {
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
    if (this.has(tx, tz)) return true;
    // Exactly on the far edge of a tile.
    return (x % TILE === 0 && this.has(tx - 1, tz)) || (z % TILE === 0 && this.has(tx, tz - 1)) || (x % TILE === 0 && z % TILE === 0 && this.has(tx - 1, tz - 1));
  }
}

/** The whole map's ground: one heightmap per tile, read in world coordinates. */
export class Terrain implements HeightField {
  tiles = new TileGrid<Heightmap>();

  /** Set the ground at grid point (ix, iz): in every tile sharing it, so seams stay closed. */
  set(ix: number, iz: number, h: number) {
    const T = this.tiles;
    for (const tx of ix % TILE === 0 ? [ix / TILE - 1, ix / TILE] : [Math.floor(ix / TILE)]) {
      for (const tz of iz % TILE === 0 ? [iz / TILE - 1, iz / TILE] : [Math.floor(iz / TILE)]) {
        const t = T.get(tx, tz);
        if (t) t.h[(iz - tz * TILE) * t.n + (ix - tx * TILE)] = h;
      }
    }
  }

  /** Mark grid point (ix, iz) as bare rock, cut open: in every tile sharing it. */
  markStrata(ix: number, iz: number) {
    const T = this.tiles;
    for (const tx of ix % TILE === 0 ? [ix / TILE - 1, ix / TILE] : [Math.floor(ix / TILE)]) {
      for (const tz of iz % TILE === 0 ? [iz / TILE - 1, iz / TILE] : [Math.floor(iz / TILE)]) {
        const t = T.get(tx, tz);
        if (t) (t.strata ??= new Uint8Array(t.n * t.n))[(iz - tz * TILE) * t.n + (ix - tx * TILE)] = 1;
      }
    }
  }

  at(ix: number, iz: number): number {
    const { item, lx, lz } = this.tiles.locate(ix, iz);
    return item.h[lz * item.n + lx];
  }

  get(x: number, z: number): number {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const a = this.at(x0, z0), b = this.at(x0 + 1, z0);
    const c = this.at(x0, z0 + 1), d = this.at(x0 + 1, z0 + 1);
    if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }

  slope(x: number, z: number): number {
    const e = 0.75;
    const dx = (this.get(x + e, z) - this.get(x - e, z)) / (2 * e);
    const dz = (this.get(x, z + e) - this.get(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  /** On the map, at least `margin` from its outer edge (seams between tiles don't count). */
  inside(x: number, z: number, margin = 0): boolean {
    const t = this.tiles;
    if (!t.covers(x, z)) return false;
    if (!margin) return true;
    for (const [dx, dz] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin], [margin, margin], [-margin, -margin], [margin, -margin], [-margin, margin]]) {
      if (!t.covers(x + dx, z + dz)) return false;
    }
    return true;
  }
}
