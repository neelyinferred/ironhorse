import { Heightmap, Terrain, SEA, TILE } from './heightmap';
import { generateTerrain, regionById, type MapConfig } from './regions';
import { makeNoise2D, fbm } from '../core/noise';
import { mulberry32, shuffle } from '../core/rng';
import { NAMES } from './names';
import { generateLand, placeDeposits, landInfo, landAt, LAND, WorldLand, type LandMap, type Deposit } from './land';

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
  /** Last month: food its plants made, against what it eats (1 = fully fed). */
  fed?: number;
  /** Food eaten so far this month (from its own plants and brought in by train). */
  eaten?: number;
  /** Other goods taken in so far this month: gas and power used, coal, timber and furniture bought. */
  got?: Partial<Record<TownGood, number>>;
  /** Goods supplied so far this month beyond what it wanted (sold off cheaper: it's a glut). */
  extra?: Partial<Record<Market, number>>;
  /** Last month: what it was supplied of each good, against what it wanted (1 = just enough). */
  supply?: Partial<Record<Market, number>>;
  /** Last month: the share of its energy needs met by gas, by power and by lamp oil. */
  energy?: { gas: number; power: number; lamp?: number };
  /** Food brought in by train so far this month. */
  railFood?: number;
  /** People who have come for jobs at its plants and nearby farms, all told. */
  hired?: number;
  /** Crime (0–1): it follows hunger and idle hands, and costs you at its stations. */
  crime?: number;
  /** Earnings lost to crime at its stations: this month so far, and last month. */
  lost?: number;
  lostLast?: number;
  /** The day it was last warned of its crime. */
  crimeWarned?: number;
  /** The day it last had a notice about what holds it back. */
  advised?: number;
  /** Last month: jobs at its plants and nearby farms (by how busy they were). */
  jobs?: number;
  /** Why it grew, each month alongside history[1..] (null where no record was kept: old saves). */
  why?: (Growth | null)[];
}

/** One month's change in a town's population, split by cause (people), with what drove it. */
export interface Growth {
  /** From being fed (its own plants and food brought in). */
  food: number;
  /** From food to spare. */
  spare: number;
  /** From gas and power. */
  energy: number;
  /** Workers who came for jobs at its plants and nearby farms. */
  jobs?: number;
  /** From steel to build with. */
  build?: number;
  /** Settlers drawn by its theatres and arenas. */
  shows?: number;
  /** People moving in and out: the town's wander about its settled size. */
  moved: number;
  /** How well fed it was (1 = fully). */
  fed: number;
  /** The share of its food that came by train. */
  rail: number;
  /** The share of its energy needs met by gas and power. */
  lit: number;
}

export type TownGood = 'gas' | 'power' | 'coal' | 'timber' | 'furniture' | 'lampoil' | 'steel';
/** Goods a town buys at a price that slides with how well supplied it is. */
export type Market = 'food' | 'coal' | 'timber' | 'furniture' | 'lampoil' | 'steel';
export const MARKETS: Market[] = ['food', 'coal', 'timber', 'furniture', 'lampoil', 'steel'];
/** Goods that make a town grow (food feeds it, lamp oil lights it, steel builds it); the rest just sell in its shops. */
export const GROWTH_GOODS: Market[] = ['food', 'lampoil', 'steel'];

export interface Tree {
  x: number;
  z: number;
  s: number;
  conifer: boolean;
}

export interface World {
  config: MapConfig;
  name: string;
  /** The ground, tile by tile (the first tile is the map the game began with). */
  hm: Terrain;
  towns: Town[];
  trees: Tree[];
  land: WorldLand;
  deposits: Deposit[];
  /** Land bought since: in the order it was bought. */
  bought: { tx: number; tz: number; kind: string }[];
}

export function townRadius(pop: number) {
  return 1.2 + Math.sqrt(pop) / 30;
}

export function generateWorld(config: MapConfig): World {
  const { hm: tile, farSide } = generateTerrain(config);
  const rand = mulberry32(config.seed ^ 0x9e3779b9);
  const region = config.kind === 'region' ? regionById(config.regionId) : null;
  const townCount = region ? region.towns : config.kind === 'custom' ? config.towns : 0;
  const names = shuffle(rand, region ? region.names : NAMES.custom);
  const towns = placeTowns(tile, rand, townCount, names, [], 0, 0, () => false, 1, farSide && region?.farTowns ? { test: farSide, count: region.farTowns } : undefined);

  const hm = new Terrain();
  hm.tiles.add(0, 0, tile);
  const world: World = { config, name: region ? region.name : 'Fictional Territory', hm, towns, trees: [], land: new WorldLand(), deposits: [], bought: [] };
  dressTile(world, 0, 0, tile, generateLand(tile, config), towns, 0);
  return world;
}

/**
 * Towns for one tile: flat, dry, preferably near water, spread apart (from each other and from
 * towns already on the map). `big` decides which of them start large. Coordinates come back in
 * world units. Ids follow on from `firstId`.
 */
export function placeTowns(tile: Heightmap, rand: () => number, count: number, names: string[], others: Town[], ox: number, oz: number,
  big: (i: number) => boolean | number, firstId = 1, far?: { test: (x: number, z: number) => boolean; count: number }): Town[] {
  const n = tile.n;
  const candidates: { x: number; z: number; score: number }[] = [];
  for (let i = 0; i < 3000; i++) {
    const x = 8 + rand() * (n - 17), z = 8 + rand() * (n - 17);
    const h = tile.get(x, z), s = tile.slope(x, z);
    if (h < 0.35 || s > 0.35) continue;
    let nearWater = false;
    for (let a = 0; a < 8 && !nearWater; a++) {
      const ang = (a / 8) * Math.PI * 2;
      if (tile.get(x + Math.cos(ang) * 6, z + Math.sin(ang) * 6) < SEA) nearWater = true;
    }
    candidates.push({ x, z, score: -s * 4 - h * 0.15 + (nearWater ? 1.5 : 0) + rand() * 1.2 });
  }
  candidates.sort((a, b) => b.score - a.score);
  // Where they go: the far side's share first, then the rest anywhere.
  const spots: { x: number; z: number; far: boolean }[] = [];
  const pick = (want: number, ok: (c: { x: number; z: number }) => boolean, isFar: boolean) => {
    for (const minD of [16, 12, 9]) {
      for (const c of candidates) {
        if (spots.length >= want) return;
        const wx = c.x + ox, wz = c.z + oz;
        if (!ok(c)) continue;
        if (spots.some((t) => Math.hypot(t.x - wx, t.z - wz) < minD)) continue;
        if (others.some((t) => Math.hypot(t.x - wx, t.z - wz) < minD)) continue;
        spots.push({ x: wx, z: wz, far: isFar });
      }
    }
  };
  if (far) pick(Math.min(count, far.count), (c) => far.test(c.x, c.z), true);
  pick(count, () => true, false);
  // One of the two that start large is out on the far side, to draw the line across.
  if (far) {
    const f = spots.findIndex((s) => s.far), nf = spots.findIndex((s) => !s.far);
    if (f >= 0 && nf >= 0) {
      const a = spots[f], b = spots[nf];
      spots.splice(Math.max(f, nf), 1); spots.splice(Math.min(f, nf), 1);
      spots.unshift(a, b);
    }
  }
  return spots.map(({ x, z }, k) => {
    const b = big(k);
    // The first two of the original map start large; later tiles say which (and how large).
    const isBig = ox === 0 && oz === 0 && firstId === 1 ? k < 2 : !!b;
    const pop = typeof b === 'number' && b > 1
      ? Math.round(b / 10) * 10
      : Math.round((isBig ? 4500 + rand() * 5000 : 400 + Math.pow(rand(), 2.2) * 6000) / 10) * 10;
    return { id: firstId + k, name: names[k % names.length], x, z, pop, radius: townRadius(pop) };
  });
}

/**
 * Add one tile's land to the world, then its harbours, trees and raw materials. `towns` are the
 * tile's own (already in world.towns or about to be). `salt` gives each tile its own random stream.
 */
export function dressTile(world: World, tx: number, tz: number, tile: Heightmap, land: LandMap, towns: Town[], salt: number) {
  const n = tile.n, ox = tx * TILE, oz = tz * TILE, config = world.config;
  world.land.tiles.add(tx, tz, land);
  const trand = mulberry32((config.seed ^ 0x7a1e5 ^ salt) >>> 0);
  for (const t of towns) {
    // A harbour town sits by open water.
    let port = false;
    for (let dz = -6; dz <= 6 && !port; dz++) for (let dx = -6; dx <= 6 && !port; dx++) {
      const x = Math.round(t.x - ox) + dx, z = Math.round(t.z - oz) + dz;
      if (x >= 0 && z >= 0 && x < n && z < n && land.open[z * n + x] >= 5) port = true;
    }
    if (port) t.port = true;
  }
  // Towns to keep trees and raw materials clear of: this tile's and any just over its edges (local coordinates).
  const near = [...towns, ...world.towns.filter((t) => !towns.includes(t))]
    .map((t) => ({ x: t.x - ox, z: t.z - oz, r: t.radius }))
    .filter((t) => t.x > -20 && t.z > -20 && t.x < n + 20 && t.z < n + 20);

  // --- Trees: as thick as the land grows them, clear of towns. A tile leaves its outer rows bare;
  // where it meets a neighbour it plants the join, its own side and the neighbour's bare row too.
  const T = world.hm.tiles;
  const hasW = T.has(tx - 1, tz), hasE = T.has(tx + 1, tz), hasN = T.has(tx, tz - 1), hasS = T.has(tx, tz + 1);
  const fnoise = makeNoise2D(trand);
  for (let z = hasN ? -1 : 1; z < (hasS ? n : n - 2); z++) {
    for (let x = hasW ? -1 : 1; x < (hasE ? n : n - 2); x++) {
      const k = x >= 0 && z >= 0 && x < n && z < n ? land.cells[z * n + x] : landAt(world.land, x + ox, z + oz);
      let per = landInfo(k).trees;
      if (!per) continue;
      if (k !== LAND.forest) per *= 0.4 + 1.6 * Math.max(0, fbm(fnoise, (x + ox) / 9, (z + oz) / 9, 2) + 0.3); // hedgerows and copses
      let count = Math.floor(per) + (trand() < per % 1 ? 1 : 0);
      while (count-- > 0) {
        const tx2 = x + trand() - 0.5, tz2 = z + trand() - 0.5;
        const h = world.hm.get(tx2 + ox, tz2 + oz);
        if (h < 0.5 || world.hm.slope(tx2 + ox, tz2 + oz) > 1.1) continue;
        if (near.some((t) => Math.hypot(t.x - tx2, t.z - tz2) < t.r + 1.5)) continue;
        const conifer = k === LAND.forest ? (h > 4 ? trand() < 0.85 : trand() < 0.35) : k === LAND.rock || k === LAND.coal ? trand() < 0.8 : trand() < 0.15;
        world.trees.push({ x: tx2 + ox, z: tz2 + oz, s: (k === LAND.forest ? 0.7 : 0.6) + trand() * 0.6, conifer });
      }
    }
  }
  const found = placeDeposits(land, config, near, salt, world.deposits.length + 1);
  for (const d of found) world.deposits.push({ ...d, x: d.x + ox, z: d.z + oz });
}
