import { Heightmap } from './heightmap';
import { makeNoise2D, fbm, ridged, type Noise2D } from '../core/noise';
import { mulberry32, type Rand } from '../core/rng';
import { smoothstep } from '../core/util';
import { NAMES } from './names';

/** Grid vertices per side; the playable world is MAP_N-1 units across. */
export const MAP_N = 161;

export type MapConfig =
  | { kind: 'region'; regionId: string; seed: number }
  | { kind: 'custom'; seed: number; hilliness: number; water: number; towns: number };

interface GenCtx {
  n: number;
  rand: Rand;
  noise: Noise2D;
  noise2: Noise2D;
  noise3: Noise2D;
  /** Set by a region with a far side to settle (beyond a ridge): is (x, z) out there, clear of its slopes? */
  farSide?: (x: number, z: number) => boolean;
}

export interface RegionDef {
  id: string;
  name: string;
  blurb: string;
  towns: number;
  /** Of `towns`, how many to settle on the far side (see GenCtx.farSide). */
  farTowns?: number;
  names: string[];
  build(ctx: GenCtx): (x: number, z: number) => number;
}

type Pt = [number, number];

/** A wandering line (river, ridge) through jittered control points. */
function meander(ctx: GenCtx, ctrl: Pt[], jitter: number, wiggle: number): Pt[] {
  const c = ctrl.map(([x, z]) => [x + (ctx.rand() - 0.5) * jitter, z + (ctx.rand() - 0.5) * jitter] as Pt);
  const out: Pt[] = [];
  for (let i = 0; i < c.length - 1; i++) {
    const p0 = c[Math.max(0, i - 1)], p1 = c[i], p2 = c[i + 1], p3 = c[Math.min(c.length - 1, i + 2)];
    const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 1.5);
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, cc: number, d: number) =>
        0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(c[c.length - 1]);
  // Perpendicular wiggle for a natural look.
  const seed = ctx.rand() * 100;
  return out.map((p, i) => {
    const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const w = ctx.noise2(i * 0.06, seed) * wiggle;
    return [p[0] - (dz / l) * w, p[1] + (dx / l) * w] as Pt;
  });
}

export function distTo(path: Pt[], x: number, z: number): number {
  let best = Infinity;
  for (const p of path) {
    const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Lower land toward a river and cut a channel below sea level. */
export function carveRiver(h: number, d: number, valley = 28, width = 2.6): number {
  const vf = smoothstep(2, valley, d);
  h = 0.6 + (h - 0.6) * (0.3 + 0.7 * vf);
  const ch = smoothstep(width * 0.45, width * 1.25, d);
  return h * ch + -1.3 * (1 - ch);
}

export const REGIONS: RegionDef[] = [
  {
    id: 'valley',
    name: 'Twin Rivers Valley',
    blurb: 'Two rivers meet in a broad farming valley ringed by wooded hills. Easy grades along the water, harder country in between.',
    towns: 12,
    names: NAMES.valley,
    build(ctx) {
      const n = ctx.n;
      const r1 = meander(ctx, [[25, -12], [40, 40], [70, 80], [86, 112], [80, 175]], 16, 5);
      const conf = r1[Math.floor(r1.length * 0.7)];
      const r2 = meander(ctx, [[175, 30], [135, 55], [105, 85], [conf[0], conf[1]]], 14, 5);
      return (x, z) => {
        const d = Math.min(distTo(r1, x, z), distTo(r2, x, z));
        let h = 2.4 + fbm(ctx.noise, x / 45, z / 45) * 3.5;
        h += Math.pow(ridged(ctx.noise2, x / 60, z / 60, 4), 2) * 6 * smoothstep(10, 50, d);
        h += (1 - z / n) * 2.5;
        return carveRiver(h, d);
      };
    },
  },
  {
    id: 'ridge',
    name: 'Granite Ridge',
    blurb: 'A high granite spine splits fertile lowlands. Two mountain passes offer the only sensible crossings, unless you pay for the climb.',
    // Towns crowd the river lowlands; settle the north-east side too, so the range is worth crossing.
    towns: 14,
    farTowns: 6,
    names: NAMES.ridge,
    build(ctx) {
      const ridge = meander(ctx, [[-12, 35], [50, 62], [110, 95], [175, 122]], 14, 8);
      // North-east of the spine (smaller z than the ridge line at that x), well down off its slopes.
      ctx.farSide = (x, z) => {
        let best = Infinity, rz = 0;
        for (const p of ridge) { const d = Math.abs(p[0] - x); if (d < best) { best = d; rz = p[1]; } }
        return z < rz && distTo(ridge, x, z) > 16;
      };
      const passes = [0.28 + ctx.rand() * 0.12, 0.62 + ctx.rand() * 0.12].map((f) => ridge[Math.floor(ridge.length * f)]);
      const river = meander(ctx, [[-12, 142], [50, 128], [100, 150], [175, 138]], 10, 4);
      return (x, z) => {
        const d = distTo(ridge, x, z);
        let pass = 1;
        for (const p of passes) pass = Math.min(pass, 0.22 + 0.78 * smoothstep(4, 17, Math.hypot(x - p[0], z - p[1])));
        let h = 1.6 + fbm(ctx.noise, x / 40, z / 40) * 2.2;
        h += Math.exp(-((d / 13) ** 2)) * (7 + ridged(ctx.noise2, x / 28, z / 28) * 8) * pass;
        h += Math.exp(-((d / 32) ** 2)) * 3 * pass;
        return carveRiver(h, distTo(river, x, z), 18);
      };
    },
  },
  {
    id: 'coast',
    name: 'Saltwater Coast',
    blurb: 'A ragged shoreline of bays and harbor towns, backed by rising hills inland. Busy along the coast; heading west costs money.',
    towns: 12,
    names: NAMES.coast,
    build(ctx) {
      const base = ctx.n * 0.66 + (ctx.rand() - 0.5) * 10;
      const river = meander(ctx, [[-12, 40 + ctx.rand() * 30], [50, 75], [base, 95 + ctx.rand() * 20]], 10, 5);
      return (x, z) => {
        const cx = base + fbm(ctx.noise3, z / 32, 3.3, 4) * 24;
        const inland = cx - x;
        let h = 0.6 + (Math.max(0, inland) / cx) * 9 * (0.6 + 0.4 * (fbm(ctx.noise, x / 50, z / 50, 3) * 0.5 + 0.5));
        h += fbm(ctx.noise, x / 28, z / 28) * 1.6;
        h += Math.pow(ridged(ctx.noise2, x / 40, z / 40, 4), 2) * 5 * smoothstep(20, 70, inland);
        const shore = smoothstep(-5, 7, inland);
        h = h * shore + (-2.5 - Math.max(0, -inland) * 0.04) * (1 - shore);
        return carveRiver(h, distTo(river, x, z), 16);
      };
    },
  },
  {
    id: 'lakes',
    name: 'Lake Country',
    blurb: 'Rolling hills dotted with lakes and lots of small towns. Plenty of ways around the water, and bridges if you are impatient.',
    towns: 14,
    names: NAMES.lakes,
    build(ctx) {
      const lakes: { x: number; z: number; r: number }[] = [];
      for (let i = 0; i < 6; i++) lakes.push({ x: 18 + ctx.rand() * 124, z: 18 + ctx.rand() * 124, r: 6 + ctx.rand() * 9 });
      return (x, z) => {
        let h = 2.6 + fbm(ctx.noise, x / 38, z / 38) * 3.4 + Math.pow(ridged(ctx.noise2, x / 50, z / 50, 4), 2) * 4;
        const w = fbm(ctx.noise3, x / 15, z / 15, 2) * 3;
        for (const L of lakes) {
          const t = smoothstep(L.r * 0.7, L.r * 1.6, Math.hypot(x - L.x, z - L.z) + w);
          h = h * t + -1.4 * (1 - t);
        }
        return h;
      };
    },
  },
];

export function regionById(id: string): RegionDef {
  return REGIONS.find((r) => r.id === id) ?? REGIONS[0];
}

export function generateHeightmap(cfg: MapConfig): Heightmap {
  return generateTerrain(cfg).hm;
}

/** The ground, and for a region with a far side to settle, which ground that is. */
export function generateTerrain(cfg: MapConfig): { hm: Heightmap; farSide?: (x: number, z: number) => boolean } {
  const rand = mulberry32(cfg.seed);
  const ctx: GenCtx = { n: MAP_N, rand, noise: makeNoise2D(rand), noise2: makeNoise2D(rand), noise3: makeNoise2D(rand) };
  const hm = new Heightmap(MAP_N);
  const n = MAP_N;

  if (cfg.kind === 'region') {
    const f = regionById(cfg.regionId).build(ctx);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) hm.h[z * n + x] = f(x, z);
  } else {
    const hill = cfg.hilliness, amp = 4 + 10 * hill;
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const wx = x + fbm(ctx.noise2, x / 70, z / 70, 3) * 25;
        const wz = z + fbm(ctx.noise3, x / 70 + 9.1, z / 70, 3) * 25;
        const e = fbm(ctx.noise, wx / 75, wz / 75, 6) * 0.5 + 0.5;
        const r = ridged(ctx.noise2, wx / 50, wz / 50, 5);
        hm.h[z * n + x] = e + Math.pow(r, 3) * hill * 0.8;
      }
    }
    // Pick the sea level so the requested share of the map is water.
    const sorted = Array.from(hm.h).sort((a, b) => a - b);
    const q = sorted[Math.floor((0.02 + cfg.water * 0.45) * (sorted.length - 1))];
    const lo = sorted[0], hi = sorted[sorted.length - 1];
    for (let i = 0; i < hm.h.length; i++) {
      const v = hm.h[i];
      hm.h[i] = v < q ? -0.3 - ((q - v) / (q - lo + 1e-6)) * 2.5 : 0.3 + Math.pow((v - q) / (hi - q + 1e-6), 1.4) * amp;
    }
  }
  hm.blur(1);
  return { hm, farSide: ctx.farSide };
}
