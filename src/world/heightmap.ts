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
