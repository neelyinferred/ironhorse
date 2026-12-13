import { Heightmap, SEA } from './heightmap';
import { generateHeightmap, regionById, type MapConfig } from './regions';
import { makeNoise2D, fbm } from '../core/noise';
import { mulberry32, shuffle } from '../core/rng';
import { NAMES } from './names';
import { generateLand, placeDeposits, landInfo, LAND, type LandMap, type Deposit } from './land';

export interface Town {
  id: number;
  name: string;
  x: number;
  z: number;
  pop: number;
  radius: number;
  /** Size the town settles around. Industries will raise it; without them it stays put. */
  base?: number;
  /** Current wander away from base, as a fraction (a few percent at most). */
  drift?: number;
  /** Population at the end of each month, starting with the founding size. */
  history?: number[];
  /** On open water: a harbour town. */
  port?: boolean;
}

export interface Tree {
  x: number;
  z: number;
  s: number;
  conifer: boolean;
}

export interface World {
  config: MapConfig;
  name: string;
  hm: Heightmap;
  towns: Town[];
  trees: Tree[];
  land: LandMap;
  deposits: Deposit[];
}

export function townRadius(pop: number) {
  return 1.2 + Math.sqrt(pop) / 30;
}

export function generateWorld(config: MapConfig): World {
  const hm = generateHeightmap(config);
  const rand = mulberry32(config.seed ^ 0x9e3779b9);
  const n = hm.n;
  const region = config.kind === 'region' ? regionById(config.regionId) : null;
  const townCount = config.kind === 'region' ? regionById(config.regionId).towns : config.towns;
  const names = shuffle(rand, region ? region.names : NAMES.custom);

  // --- Towns: flat, dry, preferably near water, spread apart.
  const candidates: { x: number; z: number; score: number }[] = [];
  for (let i = 0; i < 3000; i++) {
    const x = 8 + rand() * (n - 17), z = 8 + rand() * (n - 17);
    const h = hm.get(x, z), s = hm.slope(x, z);
    if (h < 0.35 || s > 0.35) continue;
    let nearWater = false;
    for (let a = 0; a < 8 && !nearWater; a++) {
      const ang = (a / 8) * Math.PI * 2;
      if (hm.get(x + Math.cos(ang) * 6, z + Math.sin(ang) * 6) < SEA) nearWater = true;
    }
    candidates.push({ x, z, score: -s * 4 - h * 0.15 + (nearWater ? 1.5 : 0) + rand() * 1.2 });
  }
  candidates.sort((a, b) => b.score - a.score);
  const towns: Town[] = [];
  for (const minD of [16, 12, 9]) {
    for (const c of candidates) {
      if (towns.length >= townCount) break;
      if (towns.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < minD)) continue;
      const big = towns.length < 2;
      const pop = Math.round((big ? 4500 + rand() * 5000 : 400 + Math.pow(rand(), 2.2) * 6000) / 10) * 10;
      towns.push({ id: towns.length + 1, name: names[towns.length % names.length], x: c.x, z: c.z, pop, radius: townRadius(pop) });
    }
  }

  // --- Land: what each patch of ground is like (its own random stream: heights and towns are untouched).
  const land = generateLand(hm, config);
  const trand = mulberry32((config.seed ^ 0x7a1e5) >>> 0);
  for (const t of towns) {
    // A harbour town sits by open water.
    let port = false;
    for (let dz = -6; dz <= 6 && !port; dz++) for (let dx = -6; dx <= 6 && !port; dx++) {
      const x = Math.round(t.x) + dx, z = Math.round(t.z) + dz;
      if (x >= 0 && z >= 0 && x < n && z < n && land.open[z * n + x] >= 5) port = true;
    }
    if (port) t.port = true;
  }

  // --- Trees: as thick as the land grows them, clear of towns.
  const fnoise = makeNoise2D(trand);
  const trees: Tree[] = [];
  for (let z = 1; z < n - 2; z++) {
    for (let x = 1; x < n - 2; x++) {
      const k = land.cells[z * n + x];
      let per = landInfo(k).trees;
      if (!per) continue;
      if (k !== LAND.forest) per *= 0.4 + 1.6 * Math.max(0, fbm(fnoise, x / 9, z / 9, 2) + 0.3); // hedgerows and copses
      let count = Math.floor(per) + (trand() < per % 1 ? 1 : 0);
      while (count-- > 0) {
        const tx = x + trand() - 0.5, tz = z + trand() - 0.5;
        const h = hm.get(tx, tz);
        if (h < 0.5 || hm.slope(tx, tz) > 1.1) continue;
        if (towns.some((t) => Math.hypot(t.x - tx, t.z - tz) < t.radius + 1.5)) continue;
        const conifer = k === LAND.forest ? (h > 4 ? trand() < 0.85 : trand() < 0.35) : k === LAND.rock || k === LAND.coal ? trand() < 0.8 : trand() < 0.15;
        trees.push({ x: tx, z: tz, s: (k === LAND.forest ? 0.7 : 0.6) + trand() * 0.6, conifer });
      }
    }
  }
  const deposits = placeDeposits(land, config, towns.map((t) => ({ x: t.x, z: t.z, r: t.radius })));

  const name = region ? region.name : 'Fictional Territory';
  return { config, name, hm, towns, trees, land, deposits };
}
