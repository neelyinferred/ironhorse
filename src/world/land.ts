import { Heightmap, SEA, TileGrid } from './heightmap';
import { makeNoise2D, fbm } from '../core/noise';
import { mulberry32, type Rand } from '../core/rng';
import type { MapConfig } from './regions';

/**
 * What the land is like, cell by cell: it sets the ground's colour, how thick the trees grow,
 * what track costs to lay, and where the raw materials are. Worked out from the heights alone
 * (plus its own random stream), so it never changes the shape of a map or where its towns are.
 */

export const LAND = {
  water: 0,
  beach: 1,
  plains: 2, // flat, dry, treeless: grain
  pasture: 3, // green rolling grass: livestock
  bottomland: 4, // rich flats along rivers and lakes
  forest: 5, // close-packed trees: timber
  coal: 6, // dark foothills: coal
  rock: 7, // bare rocky highland: ore
  marsh: 8, // wet lowland: costly to cross, no use
  scrub: 9, // dry rough land: oil, later
  alpine: 10, // high bare peaks
} as const;
export type LandKey = keyof typeof LAND;
export type LandId = (typeof LAND)[LandKey];

export interface LandInfo {
  key: LandKey;
  name: string;
  /** Ground colour. */
  color: number;
  /** Multiplies the cost of laying plain track across it. */
  trackCost: number;
  /** Trees per cell, roughly. */
  trees: number;
  /** What it is good for. */
  use: string;
}

export const LANDS: LandInfo[] = [
  { key: 'water', name: 'Water', color: 0x3f7fae, trackCost: 1, trees: 0, use: 'Fish in open water; harbours on the shore' },
  { key: 'beach', name: 'Shore', color: 0xd6c594, trackCost: 1.1, trees: 0, use: 'Sand and shingle along the water' },
  { key: 'plains', name: 'Plains', color: 0xc4a65e, trackCost: 1, trees: 0.01, use: 'Flat open farmland: grain' },
  { key: 'pasture', name: 'Pasture', color: 0x86ad52, trackCost: 1, trees: 0.03, use: 'Rolling grassland: cattle and sheep' },
  { key: 'bottomland', name: 'River bottomland', color: 0x6a8c3c, trackCost: 1.15, trees: 0.06, use: 'The richest farmland, along rivers and lakes' },
  { key: 'forest', name: 'Forest', color: 0x48683a, trackCost: 1.6, trees: 1.25, use: 'Thick woods: timber. Clearing for track costs more' },
  { key: 'coal', name: 'Coal country', color: 0x5f574a, trackCost: 1.3, trees: 0.12, use: 'Dark foothills with coal seams' },
  { key: 'rock', name: 'Rocky highland', color: 0x8f877a, trackCost: 1.8, trees: 0.08, use: 'Bare rock with ore: iron and copper. Cuttings cost more' },
  { key: 'marsh', name: 'Marsh', color: 0x6e7c4f, trackCost: 2, trees: 0.1, use: 'Soft wet ground: slow and costly to build across' },
  { key: 'scrub', name: 'Scrubland', color: 0x948f72, trackCost: 1, trees: 0.03, use: 'Dry, rough and poor. Oil may lie beneath' },
  { key: 'alpine', name: 'Mountain peaks', color: 0xd9d8d0, trackCost: 2.2, trees: 0, use: 'High bare peaks: tunnel or go round' },
];
export const landInfo = (id: number) => LANDS[id] ?? LANDS[LAND.pasture];

// ------------------------------------------------------------------ resources

export const RESOURCES = {
  timber: { name: 'Timber', land: 'forest', icon: '🌲' },
  grain: { name: 'Grain', land: 'plains', icon: '🌾' },
  livestock: { name: 'Livestock', land: 'pasture', icon: '🐄' },
  ore: { name: 'Iron ore', land: 'rock', icon: '⛏️' },
  coal: { name: 'Coal', land: 'coal', icon: '⚫' },
  fish: { name: 'Fishing grounds', land: 'water', icon: '🐟' },
  oil: { name: 'Oil', land: 'scrub', icon: '🛢️' },
} as const;
export type ResourceKey = keyof typeof RESOURCES;

/** A place rich in one raw material, where an industry can work it (endless, for now). */
export interface Deposit {
  id: number;
  kind: ResourceKey;
  x: number;
  z: number;
  richness: number; // about 0.6-1.4
  /** Not known until this year (oil). */
  foundYear?: number;
}

/** How each map leans: wetter or drier, more or less coal and ore. */
export interface Bias { moist: number; coal: number; ore: number }
const BIAS: Record<string, Bias> = {
  valley: { moist: 0, coal: -0.04, ore: -0.1 },
  ridge: { moist: -0.05, coal: 0.1, ore: 0.15 },
  coast: { moist: 0.08, coal: -0.08, ore: -0.05 },
  lakes: { moist: 0.06, coal: -0.05, ore: 0 },
};

/** Cells to the nearest water, up to `cap` (breadth-first over the grid). */
function waterDistance(hm: Heightmap, cap: number): Float32Array {
  const n = hm.n, d = new Float32Array(n * n).fill(cap);
  const q: number[] = [];
  for (let i = 0; i < n * n; i++) if (hm.h[i] < SEA) { d[i] = 0; q.push(i); }
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % n, z = (i - x) / n, nd = d[i] + 1;
    if (nd >= cap) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, zz = z + dz;
      if (xx < 0 || zz < 0 || xx >= n || zz >= n) continue;
      const j = zz * n + xx;
      if (d[j] > nd) { d[j] = nd; q.push(j); }
    }
  }
  return d;
}

export interface LandMap {
  n: number;
  cells: Uint8Array;
  /** Cells to the nearest water (capped). */
  wet: Float32Array;
  /** Cells to the nearest land, for water cells (capped): open water vs a river. */
  open: Float32Array;
}

/** The land of the whole map: one LandMap per tile, read in world coordinates. */
export class WorldLand {
  tiles = new TileGrid<LandMap>();
  at(x: number, z: number): number {
    const { item, lx, lz } = this.tiles.locate(Math.round(x), Math.round(z));
    return item.cells[lz * item.n + lx];
  }
}

/** The land at a spot: world coordinates for the whole map, or a tile's own coordinates for one tile. */
export function landAt(m: LandMap | WorldLand, x: number, z: number): number {
  if (m instanceof WorldLand) return m.at(x, z);
  const ix = Math.max(0, Math.min(m.n - 1, Math.round(x))), iz = Math.max(0, Math.min(m.n - 1, Math.round(z)));
  return m.cells[iz * m.n + ix];
}

/** How the first map leans. */
export function regionBias(config: MapConfig): Bias {
  return (config.kind === 'region' ? BIAS[config.regionId] : undefined) ?? { moist: 0, coal: 0, ore: 0 };
}

/** Land for one tile. `salt` gives later tiles their own random stream; `lean` overrides the map's bias. */
export function generateLand(hm: Heightmap, config: MapConfig, salt = 0, lean?: Bias | ((x: number, z: number) => Bias), ox = 0, oz = 0): LandMap {
  const n = hm.n;
  const rand: Rand = mulberry32((config.seed ^ 0x5eed1a4d ^ salt) >>> 0);
  const moistN = makeNoise2D(rand), oreN = makeNoise2D(rand), coalN = makeNoise2D(rand), fieldN = makeNoise2D(rand);
  const fixed = typeof lean === 'function' ? null : lean ?? regionBias(config);
  const biasAt = typeof lean === 'function' ? lean : () => fixed!;
  const wet = waterDistance(hm, 24);
  // Open water: how far a water cell is from land.
  const open = new Float32Array(n * n);
  {
    const land = new Heightmap(n);
    for (let i = 0; i < n * n; i++) land.h[i] = hm.h[i] < SEA ? 1 : -1; // flip: land counts as "water"
    open.set(waterDistance(land, 12));
  }
  const cells = new Uint8Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x, h = hm.h[i];
      if (h < SEA) { cells[i] = LAND.water; continue; }
      const s = hm.slope(x, z), w = wet[i];
      const wx = x + ox, wz = z + oz, bias = biasAt(x, z);
      const moist = fbm(moistN, wx / 34, wz / 34, 3) + bias.moist + (w < 5 ? 0.12 : 0) - (h > 9 ? 0.15 : 0);
      const ore = fbm(oreN, wx / 20, wz / 20, 3) + bias.ore;
      const coal = fbm(coalN, wx / 26, wz / 26, 3) + bias.coal;
      const field = fbm(fieldN, wx / 16, wz / 16, 2);
      let k: number;
      if (h < 0.45) k = LAND.beach;
      else if (h > 13) k = LAND.alpine;
      else if (h < 1.7 && s < 0.16 && w < 9 && moist > -0.1) k = LAND.marsh;
      else if ((h > 8.5 && s > 0.3) || s > 0.95 || (h > 5.5 && ore > 0.3)) k = LAND.rock;
      else if (h > 2.8 && h < 10 && s > 0.1 && coal > 0.3) k = LAND.coal;
      else if (w < 11 && h < 2.4 && s < 0.25) k = moist > 0.35 ? LAND.forest : LAND.bottomland;
      else if (moist > 0.12 || (h > 6 && moist > -0.15)) k = LAND.forest;
      else if (moist < -0.38 && s > 0.08) k = LAND.scrub;
      else if (s < 0.2 && field < 0.25) k = LAND.plains;
      else k = LAND.pasture;
      cells[i] = k;
    }
  }
  // Tidy speckles: a lone cell takes its neighbours' land.
  const out = cells.slice();
  for (let z = 1; z < n - 1; z++) {
    for (let x = 1; x < n - 1; x++) {
      const i = z * n + x;
      if (cells[i] === LAND.water) continue;
      const count = new Map<number, number>();
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const k = cells[(z + dz) * n + x + dx];
        if (k !== LAND.water) count.set(k, (count.get(k) ?? 0) + 1);
      }
      if ((count.get(cells[i]) ?? 0) <= 2) out[i] = [...count].sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  return { n, cells: out, wet, open };
}

/** Pick spread-out places in the heart of each kind of land for its raw material. */
export function placeDeposits(m: LandMap, config: MapConfig, avoid: { x: number; z: number; r: number }[], salt = 0, firstId = 1): Deposit[] {
  const rand: Rand = mulberry32((config.seed ^ 0x0de9051 ^ salt) >>> 0);
  const n = m.n, out: Deposit[] = [];
  const core = (x: number, z: number, k: number, r: number) => {
    let c = 0, t = 0;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, zz = z + dz;
      if (xx < 0 || zz < 0 || xx >= n || zz >= n) continue;
      t++; if (m.cells[zz * n + xx] === k) c++;
    }
    return c / t;
  };
  const want: Record<ResourceKey, number> = { timber: 6, grain: 6, livestock: 5, ore: 4, coal: 4, fish: 4, oil: 3 };
  for (const kind of Object.keys(RESOURCES) as ResourceKey[]) {
    const k = LAND[RESOURCES[kind].land];
    const cands: { x: number; z: number; score: number }[] = [];
    for (let a = 0; a < 4000; a++) {
      const x = 6 + Math.floor(rand() * (n - 12)), z = 6 + Math.floor(rand() * (n - 12));
      const i = z * n + x;
      if (m.cells[i] !== k) continue;
      if (kind === 'fish' && (m.open[i] < 3 || m.open[i] > 9)) continue; // open water, near a shore
      if (avoid.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 2)) continue;
      const c = core(x, z, k, 3);
      if (c < (kind === 'fish' ? 0.8 : 0.6)) continue;
      cands.push({ x, z, score: c + rand() * 0.3 });
    }
    cands.sort((a, b) => b.score - a.score);
    const mine: Deposit[] = [];
    for (const c of cands) {
      if (mine.length >= want[kind]) break;
      if (out.concat(mine).some((d) => Math.hypot(d.x - c.x, d.z - c.z) < (d.kind === kind ? 22 : 7))) continue;
      mine.push({ id: firstId + out.length + mine.length, kind, x: c.x + 0.5, z: c.z + 0.5, richness: Math.round((0.6 + rand() * 0.8) * 100) / 100, ...(kind === 'oil' ? { foundYear: 1855 + Math.floor(rand() * 45) } : {}) });
    }
    out.push(...mine);
  }
  return out;
}
