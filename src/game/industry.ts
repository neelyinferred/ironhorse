import * as B from './balance';
import { LAND, LANDS, landAt, RESOURCES, type Deposit } from '../world/land';
import type { World, Town } from '../world/worldgen';
import type { TEdge } from './track';

/**
 * Farms and the plants that turn their crops and cattle into food. Farms grow grain or raise
 * cattle; mills and packing plants in towns buy them and sell food to the town, which grows
 * when it is well fed. None of it needs the railway: local farmers supply some of every plant,
 * and wagons carry a share of each farm's output by road. A train that serves both ends carries
 * all of it, and the plant thrives.
 */

export interface MonthRecord {
  made: number; // farms: grown; plants: processed
  rail: number; // farms: sent by train; plants: received by train
  road: number; // farms: sent by wagon; plants: received by wagon
  local: number; // farms: sold off locally; plants: bought from local farmers
  /** Plants: food eaten in their own town, sent away by train, and surplus sold off cheaply. */
  eaten?: number;
  shipped?: number;
  glut?: number;
  /** Plants: their other inputs (fish at a packing plant), in their own units: received, and used. */
  side?: Partial<Record<B.Cargo, { rail: number; road: number; used: number }>>;
  /** Venues: travellers who got off at its town's stations, and visitors who came just for the show. */
  arrived?: number;
  shows?: number;
}

export interface Industry {
  id: number;
  kind: B.IndustryKind;
  x: number;
  z: number;
  rot: number;
  /** Plants: the town they stand in. */
  town?: number;
  /** Farms: output a month. Plants: what they can process a month (grows while busy). */
  rate: number;
  /** 2 once upgraded (twice the size), 3 as large works (plants: three times); otherwise left out. */
  level?: number;
  /** Farms: output waiting for a train. Plants: input waiting to be processed. */
  stock: number;
  /** Plants: food their town can't eat, waiting for a food car. */
  out?: number;
  /** Plants: their other inputs in store (fish at a packing plant), in their own units. */
  extra?: Partial<Record<B.Cargo, number>>;
  /** This month so far. */
  month: MonthRecord;
  /** Every closed month since it opened, added up (saves from before it: the months kept). */
  total?: MonthRecord;
  /** How many months make up total. */
  months?: number;
  /** Closed months, most recent last (two years kept). */
  history: MonthRecord[];
  /** Plants: how busy they have been lately (0–1). */
  use: number;
  /** Money in and out this month (for its panel). */
  income: number;
  costs: number;
  /** A fishery up the hill from its wharf: the funicular between, its length along the wharf's line and how high it climbs. */
  lift?: { len: number; rise: number; cost: number };
  /** A mine's aerial tramway down to a freight stop: the stop, the loading terminal beside its track, the length and drop. */
  tram?: Tram;
  /** Last month's. */
  lastIncome?: number;
  lastCosts?: number;
  /** The day it opened (judged on its first month only for the part it was open). */
  opened?: number;
  /** A rival railroad that owns it (its id); unset: the player's. */
  owner?: number;
}

export const typeOf = (ind: Industry) => B.industryById(ind.kind);
export const isFarm = (ind: Industry) => !!typeOf(ind).makes;
/** A theatre or arena: takes no cargo, brings in travellers. */
export const isVenue = (ind: { kind: B.IndustryKind }) => !!B.industryById(ind.kind).venue;
/** A police station: serves its town, takes no cargo and draws no visitors. */
export const isCivic = (ind: { kind: B.IndustryKind }) => !!B.industryById(ind.kind).civic;
/** Takes and makes no freight: a venue or a public building. */
export const noCargo = (ind: { kind: B.IndustryKind }) => isVenue(ind) || isCivic(ind);
/** A venue's pull, doubled once upgraded. */
export const venueOf = (ind: Industry): B.Venue | null => {
  const v = typeOf(ind).venue;
  if (!v) return null;
  const k = B.levelOutput(ind.level);
  return { draw: v.draw * k, trips: v.trips * k, share: v.share, ticket: v.ticket };
};
export const cargoOf = (ind: Industry): B.Cargo => (typeOf(ind).makes ?? typeOf(ind).takes)!;
/** Does it deal in this cargo: make it (farms, fisheries) or take it in (plants)? */
export const handles = (ind: Industry, cargo: B.Cargo) => { const t = typeOf(ind); return t.makes ? t.makes === cargo : t.takes === cargo || t.alsoTakes?.[cargo] !== undefined; };
/** A plant: how much of its main input one unit of this cargo counts as. */
export const inputPer = (ind: Industry, cargo: B.Cargo) => { const t = typeOf(ind); return t.takes === cargo ? 1 : t.alsoTakes?.[cargo] ?? 0; };
export const emptyMonth = (): MonthRecord => ({ made: 0, rail: 0, road: 0, local: 0 });
/** Months added up into one record (the side inputs too). */
export function sumMonths(ms: MonthRecord[]): MonthRecord {
  const out = emptyMonth();
  for (const m of ms) addMonth(out, m);
  return out;
}
/** Add a month into a running total. */
export function addMonth(to: MonthRecord, m: MonthRecord) {
  for (const k of ['made', 'rail', 'road', 'local', 'eaten', 'shipped', 'glut', 'arrived', 'shows'] as const) {
    if (m[k] !== undefined) to[k] = (to[k] ?? 0) + m[k]!;
  }
  for (const [c, sd] of Object.entries(m.side ?? {}) as [B.Cargo, { rail: number; road: number; used: number }][]) {
    const t = ((to.side ??= {})[c] ??= { rail: 0, road: 0, used: 0 });
    t.rail += sd.rail; t.road += sd.road; t.used += sd.used;
  }
}

/** How a plant is doing, from how busy it has been. */
export function status(ind: Industry): { label: string; tone: 'bad' | 'warn' | 'ok' | 'good' } {
  if (isFarm(ind)) {
    const h = ind.history[ind.history.length - 1];
    if (!h) return { label: 'Just started', tone: 'ok' };
    const sold = h.rail + h.road, wasted = h.local;
    return sold >= wasted * 2 ? { label: 'Thriving', tone: 'good' } : sold > 0 ? { label: 'Steady', tone: 'ok' } : { label: 'Selling locally', tone: 'warn' };
  }
  const u = ind.use;
  if (isVenue(ind)) {
    if (!ind.history.length) return { label: 'Opening season', tone: 'ok' };
    return u >= 0.8 ? { label: 'Sold out', tone: 'good' } : u >= 0.4 ? { label: 'Good houses', tone: 'ok' } : u >= 0.1 ? { label: 'Thin crowds', tone: 'warn' } : { label: 'Empty seats', tone: 'bad' };
  }
  return u >= B.PLANT_BUSY ? { label: 'Thriving', tone: 'good' } : u >= 0.45 ? { label: 'Steady', tone: 'ok' } : u >= 0.25 ? { label: 'Short of supplies', tone: 'warn' } : { label: 'Struggling', tone: 'bad' };
}

/** A plant's base size: what it takes a month when new, doubled once upgraded. */
export const baseRate = (i: Industry) => typeOf(i).rate * B.levelOutput(i.level);
/** Its running costs a month. */
export interface Tram { stationId: number; x: number; z: number; len: number; drop: number; cost: number }
export const upkeepOf = (i: Industry) => typeOf(i).upkeep * B.levelUpkeep(i.level) + (i.lift ? Math.round(i.lift.len * B.LIFT_UPKEEP) : 0) + (i.tram ? Math.round(i.tram.len * B.TRAM_UPKEEP) : 0);
/** How big its buildings stand (1, or bigger once upgraded). */
export const scaleOf = (i: { level?: number }) => B.levelScale(i.level);
/** How big its model is drawn: its level's size, and in a town TOWN_SCALE of that (models are made at full size). */
export const modelScale = (i: { kind: B.IndustryKind; level?: number }) => scaleOf(i) * (B.industryById(i.kind).makes ? 1 : B.TOWN_SCALE);
/** What it cost all told: its first cost and its upgrades. */
export const builtCost = (i: Industry) => typeOf(i).cost * B.levelCost(i.level);

export interface Site {
  ok: boolean;
  why?: string;
  /** Farms: how good the land is (0–1.2), and any raw-material site helping. */
  suit?: number;
  bonus?: number;
  /** Output (farms) or capacity (plants) a month if built here. */
  rate?: number;
  town?: Town;
  /** A fishery up the hill: the funicular it needs down to its wharf. */
  lift?: { len: number; rise: number; cost: number };
}

/**
 * Can this kind of industry go here, and how well would it do? Farms want the right land,
 * clear of towns; plants want to be in a town (one of each kind per town).
 */
export function site(world: World, kind: B.IndustryKind, x: number, z: number, others: Industry[], edges: Iterable<TEdge>, keepOut: { x: number; z: number; r: number; what: string }[] = [], rot = 0, scale = 1): Site {
  const t = B.industryById(kind), hm = world.hm;
  const farm = !!t.makes, fishery = kind === 'fishery';
  const half = B.sizeOf(kind) * scale; // scale: an upgraded one's bigger site
  if (!hm.inside(x, z, half + 1)) return { ok: false, why: 'Too near the edge of the map' };
  // Dry, and not too steep, across the footprint (a fishery's buildings only: its wharf runs out over the water).
  let steep = 0, wet = false;
  const reach = fishery ? 0.6 : half;
  const c = Math.cos(rot), s = Math.sin(rot);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const u = dx * reach, v = dz * reach;
    const px = x + u * c + v * s, pz = z - u * s + v * c;
    if (hm.get(px, pz) < 0.35) wet = true;
    steep += hm.slope(px, pz);
  }
  if (wet) return { ok: false, why: 'Needs dry ground' };
  const rough = kind === 'coalmine' || kind === 'logging'; // hill country
  // An iron mine is driven into the mountainside: it goes where nothing else can stand.
  if (steep / 9 > (kind === 'ironmine' ? 1.1 : rough ? 0.6 : farm ? 0.45 : 0.4)) return { ok: false, why: 'Too steep here' };
  for (const o of others) {
    const r = B.sizeOf(o.kind) * scaleOf(o) + half + 0.8;
    if (Math.hypot(o.x - x, o.z - z) < r) return { ok: false, why: `Too close to the ${typeOf(o).name.toLowerCase()}` };
  }
  for (const k of keepOut) if (Math.hypot(k.x - x, k.z - z) < k.r + half) return { ok: false, why: `Too close to ${k.what}` };
  // Track across the footprint (the square itself, turned as it will stand, and a little round it).
  const lim = half + 0.6, far = lim * Math.SQRT2;
  for (const e of edges) {
    for (const p of e.pts) {
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > far || Math.abs(dz) > far) continue;
      if (Math.abs(dx * c - dz * s) < lim && Math.abs(dx * s + dz * c) < lim) return { ok: false, why: 'Track runs through here' };
    }
  }

  if (!farm) {
    const town = world.towns
      .map((tw) => ({ tw, d: Math.hypot(tw.x - x, tw.z - z) }))
      .filter((o) => o.d <= o.tw.radius + 2.5)
      .sort((a, b) => a.d - b.d)[0]?.tw;
    if (!town) return { ok: false, why: `${t.name}s are built in a town` };
    if (others.some((o) => o.kind === kind && o.town === town.id)) return { ok: false, why: `${town.name} already has a ${t.name.toLowerCase()}` };
    return { ok: true, rate: t.rate, town };
  }

  if (fishery) {
    // The wharf runs out along the fishery's facing (local +X) to the water: on the shore, or up
    // the hill above it with a funicular to haul the fish up.
    const dx = c, dz = -s;
    let shore = -1;
    for (let u = 0.5; u <= B.LIFT_MAX; u += 0.25) if (hm.get(x + dx * u, z + dz * u) < 0.35) { shore = u; break; }
    if (shore < 0) return { ok: false, why: waterShare(world, x, z, B.LIFT_MAX) > 0 ? 'The wharf must face the water: turn it with [ ]' : 'Build it on the shore, or on the hill just above it' };
    let lift: Site['lift'];
    if (shore > B.FISH_SHORE) {
      const rise = hm.get(x, z), len = shore;
      // Nothing in the funicular's way: no track across its line.
      for (const e of edges) for (const p of e.pts) {
        const px = p.x - x, pz = p.z - z, along = px * dx + pz * dz;
        if (along > half && along < len && Math.abs(px * dz - pz * dx) < 0.7) return { ok: false, why: 'Track runs where the funicular would go' };
      }
      lift = { len: Math.round(len * 100) / 100, rise: Math.round(rise * 100) / 100, cost: B.liftCost(len, rise) };
    }
    // Open water around the wharf for the boats.
    const wx = x + dx * shore, wz = z + dz * shore;
    const water = waterShare(world, wx, wz, B.FARM_RADIUS);
    if (water < B.FISH_MIN_WATER) return { ok: false, why: 'Too little water here: look for a bigger lake or the sea', suit: water };
    const suit = Math.min(1.2, water / B.FISH_GOOD_WATER);
    const bonus = depositBonus(world, 'fish', wx, wz);
    return { ok: true, suit, bonus, rate: Math.round(t.rate * suit * (1 + bonus)), lift };
  }
  for (const tw of world.towns) if (Math.hypot(tw.x - x, tw.z - z) < tw.radius + half + 0.5) return { ok: false, why: `Too close to ${tw.name}: ${t.nearTown ? `${t.name.toLowerCase()}s go just outside the town` : kind === 'coalmine' ? 'mines' : kind === 'logging' ? 'logging camps' : 'farms'}${t.nearTown ? '' : ' go in open country'}` };
  let near: Town | undefined;
  if (t.nearTown) {
    // At the edge of a town: its carts take the harvest to market.
    near = world.towns.map((tw) => ({ tw, gap: Math.hypot(tw.x - x, tw.z - z) - tw.radius - half })).filter((o) => o.gap <= t.nearTown!).sort((a, b) => a.gap - b.gap)[0]?.tw;
    if (!near) return { ok: false, why: `${t.name}s are built at the edge of a town` };
  }
  const suit = suitability(world, kind, x, z, rot);
  if (suit < B.FARM_MIN_SUIT) {
    const best = Object.entries(t.land!).sort((a, b) => b[1] - a[1])[0][0];
    return { ok: false, why: `Poor land for a ${t.name.toLowerCase()}: look for ${LANDS.find((l) => l.key === best)!.name.toLowerCase()}`, suit };
  }
  const bonus = footprintBonus(world, kind, x, z, rot);
  return { ok: true, suit, bonus, rate: Math.round(t.rate * suit * (1 + bonus)), town: near };
}

/** Points across an industry's footprint (its square, turned by rot), about `step` apart: world x, z. */
export function footprint(kind: B.IndustryKind, x: number, z: number, rot = 0, step = 0.5): { x: number; z: number; u: number; v: number }[] {
  const half = B.sizeOf(kind), n = Math.max(2, Math.round((half * 2) / step));
  const c = Math.cos(rot), s = Math.sin(rot), out: { x: number; z: number; u: number; v: number }[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = -half + (i + 0.5) * (half * 2) / n, v = -half + (j + 0.5) * (half * 2) / n;
    out.push({ x: x + u * c + v * s, z: z - u * s + v * c, u, v });
  }
  return out;
}

/** How good the land at a spot is for this kind of farm, mine or camp (its fit for that ground). */
export function landFit(world: World, kind: B.IndustryKind, x: number, z: number): number {
  return B.industryById(kind).land?.[LANDS[landAt(world.land, x, z)].key] ?? 0;
}

/** A raw-material site's help at one spot, for what this kind makes: the best of them there. */
export function spotBonus(world: World, kind: B.IndustryKind, x: number, z: number): number {
  const makes = B.industryById(kind).makes;
  return makes ? depositBonus(world, B.siteOf(makes), x, z) : 0;
}

/** Raw-material sites' help across the footprint: the more of it on a site's ground, the more. */
export function footprintBonus(world: World, kind: B.IndustryKind, x: number, z: number, rot = 0): number {
  const pts = footprint(kind, x, z, rot, 0.8);
  const sum = pts.reduce((a, p) => a + spotBonus(world, kind, p.x, p.z), 0);
  return Math.round((sum / pts.length) * 100) / 100;
}

/** How good the land under the footprint is for this kind of farm, mine or camp, on average. */
export function suitability(world: World, kind: B.IndustryKind, x: number, z: number, rot = 0): number {
  const pts = footprint(kind, x, z, rot);
  return pts.reduce((a, p) => a + landFit(world, kind, p.x, p.z), 0) / pts.length;
}

/** Share of water within r of a spot. */
export function waterShare(world: World, x: number, z: number, r: number): number {
  let w = 0, n = 0;
  for (let dz = -r; dz <= r; dz += 0.5) for (let dx = -r; dx <= r; dx += 0.5) {
    if (dx * dx + dz * dz > r * r) continue;
    n++; if (world.hm.get(x + dx, z + dz) < 0.35 || landAt(world.land, x + dx, z + dz) === LAND.water) w++;
  }
  return n ? w / n : 0;
}

/** Which way the water lies from a spot (unit vector), for a fishery's wharf. */
export function towardWater(world: World, x: number, z: number): { x: number; z: number } {
  // Out to a funicular's reach, the nearest water counting most.
  let sx = 0, sz = 0;
  const R = B.LIFT_MAX;
  for (let dz = -R; dz <= R; dz += 0.5) for (let dx = -R; dx <= R; dx += 0.5) {
    if (dx * dx + dz * dz > R * R || (dx === 0 && dz === 0)) continue;
    if (world.hm.get(x + dx, z + dz) < 0.35) { const d = Math.hypot(dx, dz); sx += dx / (d * d * d); sz += dz / (d * d * d); }
  }
  const l = Math.hypot(sx, sz) || 1;
  return { x: sx / l, z: sz / l };
}

/** A known site of the right raw material nearby makes a farm, mine, camp or fishery do better. */
export function depositBonus(world: World, cargo: B.Cargo, x: number, z: number): number {
  let best = 0;
  for (const d of world.deposits) {
    if (d.kind !== cargo || RESOURCES[d.kind] === undefined) continue;
    best = Math.max(best, B.DEPOSIT_BONUS * d.richness * depositStrength(world, d, x, z));
  }
  return Math.round(best * 100) / 100;
}

/** The ground a raw-material site lies in, a mile square at a time, and the box around it. */
export interface DepositPatch { cells: { x: number; z: number }[]; x0: number; z0: number; x1: number; z1: number }

const patches = new WeakMap<World, Map<number, DepositPatch>>();
/**
 * The ground a site lies in: the cells of its own kind of land (open water for fishing grounds)
 * joined to where it was found, nearest first, up to DEPOSIT_PATCH_MAX of them (FISH_PATCH_MAX
 * for fish). Worked out once per site.
 */
export function depositPatch(world: World, d: Deposit): DepositPatch {
  let byId = patches.get(world);
  if (!byId) patches.set(world, (byId = new Map()));
  const had = byId.get(d.id);
  if (had) return had;
  const want = LAND[RESOURCES[d.kind].land as keyof typeof LAND];
  const max = d.kind === 'fish' ? B.FISH_PATCH_MAX : d.kind === 'oil' ? B.OIL_PATCH_MAX : B.DEPOSIT_PATCH_MAX;
  const t = world.land.tiles;
  const ok = (x: number, z: number) => x >= t.x0 && x <= t.x1 && z >= t.z0 && z <= t.z1 && landAt(world.land, x, z) === want;
  const cx = Math.round(d.x), cz = Math.round(d.z);
  // Start where it was found, or the nearest cell of its ground if that's just off it.
  const seeds: { x: number; z: number }[] = [];
  for (let r = 0; r <= 2 && !seeds.length; r++) {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r && ok(cx + dx, cz + dz)) seeds.push({ x: cx + dx, z: cz + dz });
  }
  if (!seeds.length) seeds.push({ x: cx, z: cz });
  // Spread across the ground from there, a ring at a time.
  const seen = new Set(seeds.map((c) => `${c.x},${c.z}`)), cells = [...seeds];
  for (let head = 0; head < cells.length && cells.length < max; head++) {
    const c = cells[head];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, z = c.z + dz, k = `${x},${z}`;
      if (seen.has(k) || !ok(x, z)) continue;
      seen.add(k); cells.push({ x, z });
      if (cells.length >= max) break;
    }
  }
  const p: DepositPatch = {
    cells,
    x0: Math.min(...cells.map((c) => c.x)) - 0.5, x1: Math.max(...cells.map((c) => c.x)) + 0.5,
    z0: Math.min(...cells.map((c) => c.z)) - 0.5, z1: Math.max(...cells.map((c) => c.z)) + 0.5,
  };
  byId.set(d.id, p);
  return p;
}

/** How much a site helps at a spot (0-1): fully anywhere on its patch, fading to nothing DEPOSIT_FALLOFF off it. */
export function depositStrength(world: World, d: Deposit, x: number, z: number): number {
  const p = depositPatch(world, d), F = B.DEPOSIT_FALLOFF;
  if (x < p.x0 - F || x > p.x1 + F || z < p.z0 - F || z > p.z1 + F) return 0;
  // Distance to the nearest cell of the patch (each cell a mile square).
  let off = Infinity;
  for (const c of p.cells) {
    const ex = Math.max(0, Math.abs(x - c.x) - 0.5), ez = Math.max(0, Math.abs(z - c.z) - 0.5);
    off = Math.min(off, Math.hypot(ex, ez));
    if (off === 0) break;
  }
  return off >= F ? 0 : 1 - off / F;
}

/** Share of a farm's output wagons take to a plant this far away by road. */
export function roadShare(dist: number): number {
  if (dist > B.ROAD_RANGE) return 0;
  return B.ROAD_SHARE + (B.ROAD_SHARE_FAR - B.ROAD_SHARE) * (dist / B.ROAD_RANGE);
}
