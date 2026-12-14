import * as B from './balance';
import { LAND, LANDS, landAt, RESOURCES } from '../world/land';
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
  /** Farms: output waiting for a train. Plants: input waiting to be processed. */
  stock: number;
  /** Plants: food their town can't eat, waiting for a food car. */
  out?: number;
  /** Plants: their other inputs in store (fish at a packing plant), in their own units. */
  extra?: Partial<Record<B.Cargo, number>>;
  /** This month so far. */
  month: MonthRecord;
  /** Closed months, most recent last (two years kept). */
  history: MonthRecord[];
  /** Plants: how busy they have been lately (0–1). */
  use: number;
  /** Money in and out this month (for its panel). */
  income: number;
  costs: number;
  /** Last month's. */
  lastIncome?: number;
  lastCosts?: number;
}

export const typeOf = (ind: Industry) => B.industryById(ind.kind);
export const isFarm = (ind: Industry) => !!typeOf(ind).makes;
export const cargoOf = (ind: Industry): B.Cargo => (typeOf(ind).makes ?? typeOf(ind).takes)!;
/** Does it deal in this cargo: make it (farms, fisheries) or take it in (plants)? */
export const handles = (ind: Industry, cargo: B.Cargo) => { const t = typeOf(ind); return t.makes ? t.makes === cargo : t.takes === cargo || t.alsoTakes?.[cargo] !== undefined; };
/** A plant: how much of its main input one unit of this cargo counts as. */
export const inputPer = (ind: Industry, cargo: B.Cargo) => { const t = typeOf(ind); return t.takes === cargo ? 1 : t.alsoTakes?.[cargo] ?? 0; };
export const emptyMonth = (): MonthRecord => ({ made: 0, rail: 0, road: 0, local: 0 });

/** How a plant is doing, from how busy it has been. */
export function status(ind: Industry): { label: string; tone: 'bad' | 'warn' | 'ok' | 'good' } {
  if (isFarm(ind)) {
    const h = ind.history[ind.history.length - 1];
    if (!h) return { label: 'Just started', tone: 'ok' };
    const sold = h.rail + h.road, wasted = h.local;
    return sold >= wasted * 2 ? { label: 'Thriving', tone: 'good' } : sold > 0 ? { label: 'Steady', tone: 'ok' } : { label: 'Selling locally', tone: 'warn' };
  }
  const u = ind.use;
  return u >= B.PLANT_BUSY ? { label: 'Thriving', tone: 'good' } : u >= 0.45 ? { label: 'Steady', tone: 'ok' } : u >= 0.25 ? { label: 'Short of supplies', tone: 'warn' } : { label: 'Struggling', tone: 'bad' };
}

export interface Site {
  ok: boolean;
  why?: string;
  /** Farms: how good the land is (0–1.2), and any raw-material site helping. */
  suit?: number;
  bonus?: number;
  /** Output (farms) or capacity (plants) a month if built here. */
  rate?: number;
  town?: Town;
}

/**
 * Can this kind of industry go here, and how well would it do? Farms want the right land,
 * clear of towns; plants want to be in a town (one of each kind per town).
 */
export function site(world: World, kind: B.IndustryKind, x: number, z: number, others: Industry[], edges: Iterable<TEdge>, keepOut: { x: number; z: number; r: number; what: string }[] = []): Site {
  const t = B.industryById(kind), hm = world.hm;
  const farm = !!t.makes, fishery = kind === 'fishery';
  const half = B.sizeOf(kind);
  if (!hm.inside(x, z, half + 1)) return { ok: false, why: 'Too near the edge of the map' };
  // Dry, and not too steep, across the footprint (a fishery's buildings only: its wharf runs out over the water).
  let steep = 0, wet = false;
  const reach = fishery ? 0.6 : half;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const px = x + dx * reach, pz = z + dz * reach;
    if (hm.get(px, pz) < 0.35) wet = true;
    steep += hm.slope(px, pz);
  }
  if (wet) return { ok: false, why: 'Needs dry ground' };
  const rough = kind === 'coalmine' || kind === 'logging'; // hill country
  if (steep / 9 > (rough ? 0.6 : farm ? 0.45 : 0.4)) return { ok: false, why: 'Too steep here' };
  for (const o of others) {
    const r = B.sizeOf(o.kind) + half + 0.8;
    if (Math.hypot(o.x - x, o.z - z) < r) return { ok: false, why: `Too close to the ${typeOf(o).name.toLowerCase()}` };
  }
  for (const k of keepOut) if (Math.hypot(k.x - x, k.z - z) < k.r + half) return { ok: false, why: `Too close to ${k.what}` };
  for (const e of edges) {
    for (const p of e.pts) if (Math.abs(p.x - x) < half + 0.6 && Math.abs(p.z - z) < half + 0.6 && Math.hypot(p.x - x, p.z - z) < half + 0.6) return { ok: false, why: 'Track runs through here' };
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
    // On the shore: water close by for the wharf, and open water around for the boats.
    const water = waterShare(world, x, z, B.FARM_RADIUS);
    if (waterShare(world, x, z, 2.5) <= 0) return { ok: false, why: 'Build it on the shore, beside the water' };
    if (water < B.FISH_MIN_WATER) return { ok: false, why: 'Too little water here: look for a bigger lake or the sea', suit: water };
    const suit = Math.min(1.2, water / B.FISH_GOOD_WATER);
    const bonus = depositBonus(world, 'fish', x, z, B.FISH_REACH);
    return { ok: true, suit, bonus, rate: Math.round(t.rate * suit * (1 + bonus)) };
  }
  for (const tw of world.towns) if (Math.hypot(tw.x - x, tw.z - z) < tw.radius + half + 0.5) return { ok: false, why: `Too close to ${tw.name}: ${kind === 'coalmine' ? 'mines' : kind === 'logging' ? 'logging camps' : 'farms'} go in open country` };
  const suit = suitability(world, kind, x, z);
  if (suit < B.FARM_MIN_SUIT) {
    const best = Object.entries(t.land!).sort((a, b) => b[1] - a[1])[0][0];
    return { ok: false, why: `Poor land for a ${t.name.toLowerCase()}: look for ${LANDS.find((l) => l.key === best)!.name.toLowerCase()}`, suit };
  }
  const bonus = depositBonus(world, t.makes!, x, z);
  return { ok: true, suit, bonus, rate: Math.round(t.rate * suit * (1 + bonus)) };
}

/** Share of good land around a spot for this kind of farm, weighted by how good. */
export function suitability(world: World, kind: B.IndustryKind, x: number, z: number): number {
  const fit = B.industryById(kind).land ?? {};
  let sum = 0, n = 0;
  const r = B.FARM_RADIUS;
  for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (dx * dx + dz * dz > r * r) continue;
    const k = landAt(world.land, x + dx, z + dz);
    sum += fit[LANDS[k].key] ?? 0; n++;
  }
  return n ? sum / n : 0;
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
  let sx = 0, sz = 0;
  for (let dz = -4; dz <= 4; dz += 0.5) for (let dx = -4; dx <= 4; dx += 0.5) {
    if (dx * dx + dz * dz > 16 || (dx === 0 && dz === 0)) continue;
    if (world.hm.get(x + dx, z + dz) < 0.35) { const d = Math.hypot(dx, dz); sx += dx / d; sz += dz / d; }
  }
  const l = Math.hypot(sx, sz) || 1;
  return { x: sx / l, z: sz / l };
}

/** A known site of the right raw material nearby makes a farm, mine or camp do better. */
export function depositBonus(world: World, cargo: B.Cargo, x: number, z: number, reach = B.DEPOSIT_REACH): number {
  let best = 0;
  for (const d of world.deposits) {
    if (d.kind !== cargo || RESOURCES[d.kind] === undefined) continue;
    const dist = Math.hypot(d.x - x, d.z - z);
    if (dist < reach) best = Math.max(best, B.DEPOSIT_BONUS * d.richness * (1 - dist / reach));
  }
  return Math.round(best * 100) / 100;
}

/** Share of a farm's output wagons take to a plant this far away by road. */
export function roadShare(dist: number): number {
  if (dist > B.ROAD_RANGE) return 0;
  return B.ROAD_SHARE + (B.ROAD_SHARE_FAR - B.ROAD_SHARE) * (dist / B.ROAD_RANGE);
}
