import { Heightmap, SEA } from './heightmap';
import { generateHeightmap, regionById, type MapConfig } from './regions';
import { makeNoise2D, fbm } from '../core/noise';
import { mulberry32, shuffle } from '../core/rng';
import { NAMES } from './names';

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

  // --- Trees: forest patches on dry, not-too-steep land away from towns.
  const fnoise = makeNoise2D(rand);
  const trees: Tree[] = [];
  for (let i = 0; i < 16000 && trees.length < 6000; i++) {
    const x = 1 + rand() * (n - 3), z = 1 + rand() * (n - 3);
    const h = hm.get(x, z);
    if (h < 0.5 || h > 10.5 || hm.slope(x, z) > 0.95) continue;
    if (fbm(fnoise, x / 22, z / 22, 3) + (rand() - 0.5) * 0.25 < 0.05) continue;
    if (towns.some((t) => Math.hypot(t.x - x, t.z - z) < t.radius + 1.5)) continue;
    trees.push({ x, z, s: 0.6 + rand() * 0.6, conifer: h > 4.5 ? rand() < 0.85 : rand() < 0.25 });
  }

  const name = region ? region.name : 'Fictional Territory';
  return { config, name, hm, towns, trees };
}
