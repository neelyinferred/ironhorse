import { Heightmap, SEA, TILE } from './heightmap';
import { MAP_N, carveRiver, distTo } from './regions';
import { makeNoise2D, fbm, ridged } from '../core/noise';
import { mulberry32, shuffle, type Rand } from '../core/rng';
import { smoothstep } from '../core/util';
import { NAMES } from './names';
import { generateLand, regionBias, LAND, type Bias } from './land';
import { placeTowns, dressTile, type World, type Town } from './worldgen';

/**
 * Buying land: the map grows a tile at a time off its edges. Each new tile has a character
 * (coast, highlands, prairie...) picked to fill what the map is short of, and is blended into
 * its neighbours so hills, rivers and the sea carry on across the join.
 */

export type TileKind = 'coast' | 'highlands' | 'plains' | 'forest' | 'lakes' | 'metro';

export interface TileKindInfo {
  name: string;
  /** What a survey of the land says. */
  blurb: string;
  lean: Bias;
  towns: number;
  names: string[];
}

export const TILE_KINDS: Record<TileKind, TileKindInfo> = {
  coast: { name: 'Coastline', blurb: 'Open sea and a ragged shore: harbour towns and fishing grounds.', lean: { moist: 0.05, coal: -0.15, ore: -0.15 }, towns: 4, names: NAMES.coast },
  highlands: { name: 'Highlands', blurb: 'High, broken country with ore in the rock and coal in the hillsides. Few towns, costly grades.', lean: { moist: -0.05, coal: 0.2, ore: 0.3 }, towns: 2, names: NAMES.ridge },
  plains: { name: 'Prairie', blurb: 'Flat, open farmland: grain and cattle, cheap to build across.', lean: { moist: -0.32, coal: -0.2, ore: -0.25 }, towns: 4, names: NAMES.valley },
  forest: { name: 'Timberland', blurb: 'Thick forest over rolling hills: timber in plenty, slow going for track.', lean: { moist: 0.42, coal: 0, ore: -0.1 }, towns: 3, names: NAMES.lakes },
  lakes: { name: 'Lake district', blurb: 'Lakes, marsh and small towns, with fish in the bigger waters.', lean: { moist: 0.15, coal: -0.05, ore: -0.1 }, towns: 5, names: NAMES.lakes },
  metro: { name: 'City', blurb: 'A large city on a river, with smaller towns round it: a rich source of passengers.', lean: { moist: -0.05, coal: -0.1, ore: -0.15 }, towns: 4, names: NAMES.custom },
};

/** How many tiles across the map may grow, each way. */
export const MAX_SPAN = 3;
/** Cells over which a new tile eases from its neighbour's edge into its own country. */
const BLEND = 28;

const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/** A random stream of its own for every tile. */
export function tileSalt(tx: number, tz: number): number {
  return (Math.imul(tx + 37, 73856093) ^ Math.imul(tz + 59, 19349663)) >>> 0 || 1;
}

/** Can this tile be bought: next to the map along a side, and within the size limit? */
export function canBuy(world: World, tx: number, tz: number): boolean {
  const t = world.hm.tiles;
  if (t.has(tx, tz)) return false;
  if (!SIDES.some(([dx, dz]) => t.has(tx + dx, tz + dz))) return false;
  const x0 = Math.min(t.x0 / TILE, tx), x1 = Math.max(t.x1 / TILE - 1, tx);
  const z0 = Math.min(t.z0 / TILE, tz), z1 = Math.max(t.z1 / TILE - 1, tz);
  return x1 - x0 + 1 <= MAX_SPAN && z1 - z0 + 1 <= MAX_SPAN;
}

/** Every tile that could be bought now. */
export function buyable(world: World): { tx: number; tz: number }[] {
  const out: { tx: number; tz: number }[] = [];
  const seen = new Set<string>();
  for (const { tx, tz } of world.hm.tiles.list) {
    for (const [dx, dz] of SIDES) {
      const k = `${tx + dx},${tz + dz}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (canBuy(world, tx + dx, tz + dz)) out.push({ tx: tx + dx, tz: tz + dz });
    }
  }
  return out;
}

/** The side of the new tile facing away from the map (where the sea goes on a coast). */
function outward(world: World, tx: number, tz: number): [number, number] {
  const t = world.hm.tiles;
  let ox = 0, oz = 0;
  for (const [dx, dz] of SIDES) if (t.has(tx + dx, tz + dz)) { ox -= dx; oz -= dz; }
  if (ox || oz) return Math.abs(ox) >= Math.abs(oz) ? [Math.sign(ox), 0] : [0, Math.sign(oz)];
  // Hemmed in on opposite sides: the first open side.
  for (const [dx, dz] of SIDES) if (!t.has(tx + dx, tz + dz)) return [dx, dz];
  return [1, 0];
}

/** Water along the shared sides of a would-be tile, as a share of their length. */
function waterOnSides(world: World, tx: number, tz: number): number {
  let wet = 0, all = 0;
  for (const e of seams(world, tx, tz)) for (const v of e.h) { all++; if (v < SEA) wet++; }
  return all ? wet / all : 0;
}

/**
 * What the land over there will be. Chosen to round the map out (ore if there's little rock,
 * a coast if there are no harbours, a city if there's no big one), with some luck, so the
 * same purchase always finds the same country.
 */
export function surveyTile(world: World, tx: number, tz: number): TileKind {
  const counts = new Map<number, number>();
  let land = 0;
  for (const { item } of world.land.tiles.list) {
    for (const c of item.cells) if (c !== LAND.water) { counts.set(c, (counts.get(c) ?? 0) + 1); land++; }
  }
  const share = (...ks: number[]) => ks.reduce((s, k) => s + (counts.get(k) ?? 0), 0) / Math.max(1, land);
  const ports = world.towns.filter((t) => t.port).length;
  const biggest = Math.max(0, ...world.towns.map((t) => t.pop));
  const had = (k: TileKind) => world.bought.filter((b) => b.kind === k).length;
  const sea = waterOnSides(world, tx, tz);

  const score: Record<TileKind, number> = {
    coast: 0.6 + (ports < 2 ? 2.2 : 0) + sea * 6,
    highlands: 0.8 + (share(LAND.rock, LAND.coal) < 0.1 ? 2 : 0),
    plains: 0.8 + (share(LAND.plains, LAND.pasture) < 0.3 ? 1.6 : 0),
    forest: 0.8 + (share(LAND.forest) < 0.22 ? 1.4 : 0),
    lakes: 0.7,
    metro: 0.5 + (biggest < 12000 ? 1.8 : 0),
  };
  const kinds = Object.keys(score) as TileKind[];
  // Variety: each kind already bought counts against itself.
  for (const k of kinds) score[k] /= 1 + 1.5 * had(k);
  const rand = mulberry32(tileSalt(tx, tz) ^ world.config.seed ^ (world.bought.length * 0x9e37));
  let r = rand() * kinds.reduce((s, k) => s + score[k], 0);
  for (const k of kinds) { r -= score[k]; if (r <= 0) return k; }
  return kinds[kinds.length - 1];
}

/** A shared side: which side of the new tile, and the neighbour's heights along it. */
interface Seam { side: number; h: Float32Array }

function seams(world: World, tx: number, tz: number): Seam[] {
  const n = MAP_N, out: Seam[] = [];
  SIDES.forEach(([dx, dz], side) => {
    const nb = world.hm.tiles.get(tx + dx, tz + dz);
    if (!nb) return;
    const h = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // The neighbour's far side is our near side.
      const [x, z] = side === 0 ? [i, n - 1] : side === 1 ? [0, i] : side === 2 ? [i, 0] : [n - 1, i];
      h[i] = nb.h[z * n + x];
    }
    out.push({ side, h });
  });
  return out;
}

/** Distance from a cell to a side of the tile, and how far along that side it is. */
function sideCoords(side: number, x: number, z: number, n: number): [number, number] {
  return side === 0 ? [z, x] : side === 1 ? [n - 1 - x, z] : side === 2 ? [n - 1 - z, x] : [x, z];
}
function sidePoint(side: number, along: number, inward: number, n: number): [number, number] {
  return side === 0 ? [along, inward] : side === 1 ? [n - 1 - inward, along] : side === 2 ? [along, n - 1 - inward] : [inward, along];
}

type Pt = [number, number];

/** A river from a to b that wanders in between but meets both ends square. */
function riverPath(rand: Rand, a: Pt, b: Pt, wiggle: number): Pt[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = -(b[1] - a[1]) / (len || 1), nz = (b[0] - a[0]) / (len || 1);
  const ph1 = rand() * 6.28, ph2 = rand() * 6.28, a1 = (rand() - 0.5) * 2 * wiggle, a2 = (rand() - 0.5) * wiggle;
  const out: Pt[] = [];
  const steps = Math.ceil(len / 1.2);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps, env = Math.sin(Math.PI * t);
    const off = env * (a1 * Math.sin(Math.PI * t + ph1 * 0.1) + a2 * Math.sin(3 * Math.PI * t + ph2));
    out.push([a[0] + (b[0] - a[0]) * t + nx * off, a[1] + (b[1] - a[1]) * t + nz * off]);
  }
  return out;
}

/** Make one tile's heights: its own country, eased into its neighbours, with rivers carried through. */
export function tileHeights(world: World, tx: number, tz: number, kind: TileKind): Heightmap {
  const n = MAP_N, salt = tileSalt(tx, tz);
  const rand = mulberry32((world.config.seed ^ salt ^ 0x51ab) >>> 0);
  const noise = makeNoise2D(rand), noise2 = makeNoise2D(rand), noise3 = makeNoise2D(rand);
  const ox = tx * TILE, oz = tz * TILE;
  const [outX, outZ] = outward(world, tx, tz);
  const sm = seams(world, tx, tz);
  const free = SIDES.map((_, s) => !sm.some((e) => e.side === s));

  // --- This kind of country.
  const lakes: { x: number; z: number; r: number }[] = [];
  if (kind === 'lakes') for (let i = 0; i < 7; i++) lakes.push({ x: 22 + rand() * 116, z: 22 + rand() * 116, r: 6 + rand() * 10 });
  const coastAt = 0.55 * n + (rand() - 0.5) * 16; // how far in from the landward side the shore runs
  const raw = (x: number, z: number): number => {
    const wx = x + ox, wz = z + oz;
    switch (kind) {
      case 'plains':
        return 1.3 + fbm(noise, wx / 70, wz / 70, 3) * 1.1 + fbm(noise3, wx / 20, wz / 20, 2) * 0.25;
      case 'metro':
        return 1.8 + fbm(noise, wx / 55, wz / 55, 3) * 1.6 + Math.pow(ridged(noise2, wx / 60, wz / 60, 3), 2) * 1.5;
      case 'forest':
        return 2.8 + fbm(noise, wx / 42, wz / 42) * 3.2 + Math.pow(ridged(noise2, wx / 50, wz / 50, 4), 2) * 3.5;
      case 'highlands': {
        const r = ridged(noise2, wx / 32, wz / 32, 5);
        return 3.2 + fbm(noise, wx / 45, wz / 45) * 2.4 + Math.pow(r, 2.2) * 11 * (0.6 + 0.4 * smoothstep(-0.3, 0.4, fbm(noise3, wx / 70, wz / 70, 2)));
      }
      case 'lakes': {
        let h = 2.6 + fbm(noise, wx / 38, wz / 38) * 3.2 + Math.pow(ridged(noise2, wx / 50, wz / 50, 4), 2) * 3.5;
        const w = fbm(noise3, wx / 15, wz / 15, 2) * 3;
        for (const L of lakes) {
          const t = smoothstep(L.r * 0.7, L.r * 1.6, Math.hypot(x - L.x, z - L.z) + w);
          h = h * t + -1.4 * (1 - t);
        }
        return h;
      }
      case 'coast': {
        // Distance in from the landward side, along the way out to sea.
        const d = outX > 0 ? x : outX < 0 ? n - 1 - x : outZ > 0 ? z : n - 1 - z;
        const along = outX ? z : x;
        const shoreline = coastAt + fbm(noise3, along / 30, 7.7, 4) * 26;
        const inland = shoreline - d;
        let h = 0.7 + Math.max(0, inland) / shoreline * 6 + fbm(noise, wx / 30, wz / 30) * 1.4;
        h += Math.pow(ridged(noise2, wx / 40, wz / 40, 4), 2) * 3.5 * smoothstep(20, 60, inland);
        const shore = smoothstep(-5, 7, inland);
        return h * shore + (-2.5 - Math.max(0, -inland) * 0.03) * (1 - shore);
      }
    }
  };

  const hm = new Heightmap(n);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) hm.h[z * n + x] = raw(x, z);

  // --- Ease into each neighbour: near a shared side the ground takes the neighbour's heights.
  if (sm.length) {
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        let wsum = 0, tsum = 0, pull = 0;
        for (const e of sm) {
          const [d, along] = sideCoords(e.side, x, z, n);
          const a = 1 - smoothstep(0, BLEND, d);
          if (a <= 0) continue;
          const w = a / (d + 0.5);
          wsum += w; tsum += w * e.h[along]; pull = Math.max(pull, a);
        }
        if (wsum > 0) {
          const i = z * n + x;
          hm.h[i] = hm.h[i] * (1 - pull) + (tsum / wsum) * pull;
        }
      }
    }
  }

  // --- Rivers: carry on any that reach a shared side, and give some kinds one of their own.
  const paths: Pt[][] = [];
  const mouths: { side: number; at: number; width: number }[] = [];
  for (const e of sm) {
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const wet = i < n && e.h[i] < SEA;
      if (wet && start < 0) start = i;
      if (!wet && start >= 0) {
        const w = i - start;
        // A narrow run is a river; a wide one is sea or a lake, and the easing already carries it on.
        if (w >= 1 && w <= 14 && start > 3 && i < n - 3) mouths.push({ side: e.side, at: (start + i - 1) / 2, width: Math.max(2.2, w * 0.55) });
        start = -1;
      }
    }
  }
  const freeSides = SIDES.map((_, s) => s).filter((s) => free[s]);
  const seaSide = SIDES.findIndex(([dx, dz]) => dx === outX && dz === outZ);
  const endFor = (from: number): Pt => {
    if (kind === 'coast') {
      // Run down to the sea.
      return sidePoint(seaSide, 30 + rand() * (n - 60), 0, n);
    }
    const opts = freeSides.filter((s) => s !== from);
    const s = opts.length ? opts[Math.floor(rand() * opts.length)] : (from + 2) % 4;
    return sidePoint(s, 30 + rand() * (n - 60), 0, n);
  };
  const used = new Set<number>();
  mouths.forEach((m, i) => {
    if (used.has(i)) return;
    used.add(i);
    const a = sidePoint(m.side, m.at, 0, n);
    // Two rivers coming in join up; otherwise it flows on out (or to the sea).
    const j = mouths.findIndex((o, k) => !used.has(k) && o.side !== m.side);
    let b: Pt;
    if (j >= 0 && kind !== 'coast') { used.add(j); b = sidePoint(mouths[j].side, mouths[j].at, 0, n); }
    else b = endFor(m.side);
    paths.push(riverPath(rand, a, b, 22));
  });
  if (!paths.length && (kind === 'metro' || kind === 'plains' || (kind === 'forest' && rand() < 0.6)) && freeSides.length >= 2) {
    const s1 = freeSides[Math.floor(rand() * freeSides.length)];
    const s2 = freeSides.filter((s) => s !== s1)[Math.floor(rand() * (freeSides.length - 1))];
    paths.push(riverPath(rand, sidePoint(s1, 35 + rand() * (n - 70), 0, n), sidePoint(s2, 35 + rand() * (n - 70), 0, n), 24));
  }
  const width = mouths.length ? Math.max(...mouths.map((m) => m.width)) : 2.6;
  if (paths.length) {
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const d = Math.min(...paths.map((p) => distTo(p, x, z)));
      if (d < 30) hm.h[z * n + x] = carveRiver(hm.h[z * n + x], d, 20, width);
    }
  }

  hm.blur(1);

  // A corner shared only with a tile across the diagonal.
  for (const [cx, cz] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]]) {
    // Corners on a shared side are set with that side.
    if (sm.some((e) => sideCoords(e.side, cx, cz, n)[0] === 0)) continue;
    const wx = ox + cx, wz = oz + cz;
    const touching = world.hm.tiles.list.find((t) => wx >= t.tx * TILE && wx <= (t.tx + 1) * TILE && wz >= t.tz * TILE && wz <= (t.tz + 1) * TILE);
    if (!touching) continue;
    const target = world.hm.at(wx, wz), delta = target - hm.h[cz * n + cx];
    if (Math.abs(delta) < 1e-6) continue;
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d < 12) hm.h[z * n + x] += delta * (1 - smoothstep(0, 12, d));
    }
  }
  // --- The joins must match exactly: put the neighbours' sides back, easing the first rows.
  for (const e of sm) {
    for (let i = 0; i < n; i++) {
      for (let d = 1; d < 4; d++) {
        const [x, z] = sidePoint(e.side, i, d, n);
        const k = z * n + x, f = d / 4;
        hm.h[k] = e.h[i] * (1 - f) + hm.h[k] * f;
      }
    }
  }
  // The sides themselves last, so easing one side never disturbs another's edge.
  for (const e of sm) {
    for (let i = 0; i < n; i++) {
      const [x, z] = sidePoint(e.side, i, 0, n);
      hm.h[z * n + x] = e.h[i];
    }
  }
  return hm;
}

/** Names nobody on the map has yet, the tile's own kind first. */
function freshNames(world: World, kind: TileKind, rand: Rand): string[] {
  const taken = new Set(world.towns.map((t) => t.name));
  const pick = shuffle(rand, TILE_KINDS[kind].names).filter((s) => !taken.has(s));
  const rest = shuffle(rand, NAMES.custom).filter((s) => !taken.has(s) && !pick.includes(s));
  const all = [...pick, ...rest];
  // Run out entirely and the old names come round again with a "New".
  return all.length >= 8 ? all : [...all, ...shuffle(rand, NAMES.custom).map((s) => `New ${s}`).filter((s) => !taken.has(s))];
}

/**
 * Add a tile to the world: ground, land, towns, trees and raw materials. Returns the new towns.
 * Deterministic for a given world, tile and kind (saves replay purchases in order).
 */
export function addTile(world: World, tx: number, tz: number, kind: TileKind): Town[] {
  const salt = tileSalt(tx, tz);
  const tile = tileHeights(world, tx, tz, kind);
  const info = TILE_KINDS[kind];
  const rand = mulberry32((world.config.seed ^ salt ^ 0x70e5) >>> 0);
  const names = freshNames(world, kind, rand);
  const firstId = Math.max(0, ...world.towns.map((t) => t.id)) + 1;
  const big = (i: number): boolean | number =>
    kind === 'metro' ? (i === 0 ? 14000 + rand() * 8000 : i === 1 ? 3000 + rand() * 3000 : false)
    : kind === 'coast' || kind === 'plains' ? i === 0 && rand() < 0.6
    : false;
  const towns = placeTowns(tile, rand, info.towns, names, world.towns, tx * TILE, tz * TILE, big, firstId);
  world.hm.tiles.add(tx, tz, tile);
  // The same noise as the rest of the map (salt 0) so woods and fields run on across the joins;
  // the lean eases from each neighbour's into this tile's own.
  const leanOf = (ax: number, az: number): Bias => {
    if (ax === 0 && az === 0) return regionBias(world.config);
    const b = world.bought.find((o) => o.tx === ax && o.tz === az);
    return b ? TILE_KINDS[b.kind as TileKind].lean : info.lean;
  };
  const sides = SIDES.map(([dx, dz], side) => ({ side, has: world.hm.tiles.has(tx + dx, tz + dz), lean: leanOf(tx + dx, tz + dz) })).filter((o) => o.has);
  const lean = (x: number, z: number): Bias => {
    let wsum = 1, m = info.lean.moist, c = info.lean.coal, o = info.lean.ore;
    for (const sd of sides) {
      const d = sideCoords(sd.side, x, z, MAP_N)[0];
      const w = (1 - smoothstep(0, 40, d)) * 3;
      if (w <= 0) continue;
      wsum += w; m += sd.lean.moist * w; c += sd.lean.coal * w; o += sd.lean.ore * w;
    }
    return { moist: m / wsum, coal: c / wsum, ore: o / wsum };
  };
  const land = generateLand(tile, world.config, 0, lean, tx * TILE, tz * TILE);
  dressTile(world, tx, tz, tile, land, towns, salt);
  world.towns.push(...towns);
  world.bought.push({ tx, tz, kind });
  return towns;
}
