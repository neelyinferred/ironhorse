import type { Game } from '../game/game';
import type { Endpoint } from '../game/track';
import * as B from '../game/balance';
import type { Town } from '../world/worldgen';
import { towardWater } from '../game/industry';

const free = (x: number, z: number) => ({ kind: 'free', x, z }) as Endpoint;

export interface FarmSetup {
  town: Town;
  plant: { x: number; z: number };
  farm: { x: number; z: number };
  line: { steps: number; at: (t: number) => Endpoint };
}

/**
 * A plant in a town and a farm out in the country that a straight line can join: the farm's
 * station within reach of the farm, the town's within reach of the plant. Biggest towns first.
 */
const PLANT_FOR: Partial<Record<B.IndustryKind, B.IndustryKind>> = { grainfarm: 'mill', ranch: 'packer', hogfarm: 'packer', coalmine: 'gasworks', logging: 'furniture', oilwell: 'refinery', ironmine: 'steelmill' };

export function findFarmSetup(g: Game, farmKind: B.IndustryKind = 'grainfarm', skip: Set<number> = new Set(), plantKind: B.IndustryKind = PLANT_FOR[farmKind]!, minSuit = 0.6): FarmSetup {
  const towns = [...g.world.towns].filter((t) => !skip.has(t.id)).sort((a, b) => b.pop - a.pop);
  for (const town of towns) {
    for (let d = 18; d <= 34; d += 4) for (let a = 0; a < 24; a++) for (const side of [1, -1]) {
      // The line runs out from town to a0; the farm lies beside its end (not beyond it, past the buffers).
      const ux = Math.cos((a / 24) * Math.PI * 2), uz = Math.sin((a / 24) * Math.PI * 2);
      const a0 = { x: town.x + ux * d, z: town.z + uz * d };
      const off = B.sizeOf(farmKind) + 3.8;
      const fx = a0.x - uz * side * off, fz = a0.z + ux * side * off;
      const s = g.industrySite(farmKind, fx, fz);
      if (!s.ok || s.suit! < minSuit) continue;
      const b0 = { x: town.x + ux * 3, z: town.z + uz * 3 };
      const len = Math.hypot(a0.x - b0.x, a0.z - b0.z);
      if (len < B.MIN_STATION_GAP + 1) continue;
      // The plant: in town, within reach of the town's station, clear of the line, the platform and the ground past its end (kept as it was when turntables stood there, so the demo is unchanged).
      const stubs = [2, 3.75].map((k) => ({ x: b0.x - ux * k, z: b0.z - uz * k }));
      let plant: { x: number; z: number } | null = null;
      for (let r = 3.8; r <= B.FREIGHT_REACH - 1 && !plant; r += 0.5) for (let k = 0; k < 16 && !plant; k++) {
        const x = b0.x + Math.cos((k / 16) * Math.PI * 2) * r, z = b0.z + Math.sin((k / 16) * Math.PI * 2) * r;
        const along = (x - b0.x) * ux + (z - b0.z) * uz; // toward a0
        const offLine = Math.abs((x - b0.x) * -uz + (z - b0.z) * ux);
        if (along > -0.5 && along < len + 0.5 && offLine < B.PLANT_SIZE + 1.2) continue;
        if (stubs.some((p) => Math.hypot(x - p.x, z - p.z) < B.PLANT_SIZE + 2.35)) continue;
        if (g.industrySite(plantKind, x, z).ok) plant = { x, z };
      }
      if (!plant) continue;
      if ([...g.stations.values()].some((st) => Math.hypot(st.x - a0.x, st.z - a0.z) < B.MIN_STATION_GAP || Math.hypot(st.x - b0.x, st.z - b0.z) < B.MIN_STATION_GAP)) continue;
      const steps = Math.ceil(len / 8);
      const at = (t: number) => free(a0.x + (b0.x - a0.x) * t, a0.z + (b0.z - a0.z) * t); // farm end first
      let ok = true;
      for (let i = 0; i < steps && ok; i++) ok = g.net.plan(at(i / steps), at((i + 1) / steps), 'truss').valid;
      if (ok) return { town, plant, farm: { x: fx, z: fz }, line: { steps, at } };
    }
  }
  throw new Error('no farm setup found');
}

/**
 * A fishery on a shore near a town, with a line from just inland of it into town and a packing
 * plant there: like findFarmSetup, for fish. Biggest towns first.
 */
export function findFisherySetup(g: Game, skip: Set<number> = new Set(), packer = true): FarmSetup {
  const towns = [...g.world.towns].filter((t) => !skip.has(t.id)).sort((a, b) => b.pop - a.pop);
  for (const town of towns) {
    for (let d = 12; d <= 34; d += 2) for (let a = 0; a < 48; a++) {
      const fx = town.x + Math.cos((a / 48) * Math.PI * 2) * d, fz = town.z + Math.sin((a / 48) * Math.PI * 2) * d;
      const s = g.industrySite('fishery', fx, fz);
      if (!s.ok || s.suit! < 0.5) continue;
      const w = towardWater(g.world, fx, fz);
      // The line ends inland of the fishery, beside it, and runs into town.
      const a0 = { x: fx - w.x * 3 + w.z * 3.5, z: fz - w.z * 3 - w.x * 3.5 };
      if (g.world.hm.get(a0.x, a0.z) < 0.5) continue;
      const ux0 = town.x - a0.x, uz0 = town.z - a0.z, l0 = Math.hypot(ux0, uz0);
      const ux = -ux0 / l0, uz = -uz0 / l0; // from town toward a0
      const b0 = { x: town.x + ux * 3, z: town.z + uz * 3 };
      const len = Math.hypot(a0.x - b0.x, a0.z - b0.z);
      if (len < B.FREIGHT_STOP_GAP + 4) continue;
      const steps = Math.ceil(len / 8);
      const at = (t: number) => free(a0.x + (b0.x - a0.x) * t, a0.z + (b0.z - a0.z) * t);
      let ok = true;
      for (let i = 0; i < steps && ok; i++) ok = g.net.plan(at(i / steps), at((i + 1) / steps), 'truss').valid;
      // The track mustn't cross the fishery itself.
      for (let i = 0; i <= 20 && ok; i++) { const p = at(i / 20); if (Math.hypot(p.x - fx, p.z - fz) < B.sizeOf('fishery') + 1) ok = false; }
      if (!ok) continue;
      let plant: { x: number; z: number } | null = null;
      if (packer) {
        const stubs = [2, 3.75].map((k) => ({ x: b0.x - ux * k, z: b0.z - uz * k }));
        for (let r = 3.8; r <= B.FREIGHT_REACH - 1 && !plant; r += 0.5) for (let k = 0; k < 16 && !plant; k++) {
          const x = b0.x + Math.cos((k / 16) * Math.PI * 2) * r, z = b0.z + Math.sin((k / 16) * Math.PI * 2) * r;
          const along = (x - b0.x) * ux + (z - b0.z) * uz, offLine = Math.abs((x - b0.x) * -uz + (z - b0.z) * ux);
          if (along > -0.5 && along < len + 0.5 && offLine < B.PLANT_SIZE + 1.2) continue;
          if (stubs.some((p) => Math.hypot(x - p.x, z - p.z) < B.PLANT_SIZE + 2.35)) continue;
          if (g.industrySite('packer', x, z).ok) plant = { x, z };
        }
        if (!plant) continue;
      }
      if ([...g.stations.values()].some((st) => Math.hypot(st.x - b0.x, st.z - b0.z) < B.MIN_STATION_GAP || Math.hypot(st.x - a0.x, st.z - a0.z) < B.FREIGHT_STOP_GAP)) continue;
      return { town, plant: plant ?? { x: NaN, z: NaN }, farm: { x: fx, z: fz }, line: { steps, at } };
    }
  }
  throw new Error('no fishery setup found');
}

/** Lay the setup's line with a station at each end (a freight stop at the farm, if asked). Returns the two ids (farm end first). */
export function layFarmLine(g: Game, s: FarmSetup, freight = false, beforeStations?: () => void): [number, number] {
  let start = s.line.at(0);
  let first: number | null = null, last = 0;
  for (let i = 1; i <= s.line.steps; i++) {
    const end = s.line.at(i / s.line.steps);
    const before = new Set(g.net.nodes.keys());
    const id = g.buildTrack(start, end, g.net.plan(start, end, 'truss'));
    if (id === null) throw new Error('track');
    if (first === null) first = [...g.net.nodes.keys()].find((k) => !before.has(k) && k !== id) ?? [...g.net.nodes.keys()][0];
    last = id;
    const n = g.net.nodes.get(id)!;
    start = { kind: 'node', nodeId: id, x: n.x, z: n.z } as Endpoint;
  }
  beforeStations?.(); // e.g. the farm, so the stop faces it
  const st = (id: number, freight = false) => { const n = g.net.nodes.get(id)!; return g.buildStation({ kind: 'node', nodeId: id, x: n.x, z: n.z } as Endpoint, freight)!.id; };
  return [st(first!, freight), st(last)];
}

/** Dev helper (?farms=1): a grain line and a cattle line, each with its farm, plant and train. */
export function buildFarmDemo(g: Game) {
  const cash = g.money;
  g.money = 1e7;
  const used = new Set<number>();
  for (const [farm, plant, car] of [['grainfarm', 'mill', 'grain'], ['ranch', 'packer', 'cattle']] as const) {
    const s = findFarmSetup(g, farm, used);
    used.add(s.town.id);
    const [a, b] = layFarmLine(g, s, true, () => {
      g.buildIndustry(plant, s.plant.x, s.plant.z);
      g.buildIndustry(farm, s.farm.x, s.farm.z);
    });
    g.buyTrain([a, b], 'mogul', [car, car, car, 'pax']);
  }
  // And a fishery, its fish to a packing plant (or the stores) in town.
  try {
    const s = findFisherySetup(g, used);
    const [a, b] = layFarmLine(g, s, true, () => {
      if (!g.industries.size || ![...g.industries.values()].some((i) => i.kind === 'packer' && i.town === s.town.id)) g.buildIndustry('packer', s.plant.x, s.plant.z);
      g.buildIndustry('fishery', s.farm.x, s.farm.z);
    });
    g.buyTrain([a, b], 'mogul', ['fish', 'fish', 'fish', 'pax']);
  } catch { /* no shore near enough */ }
  g.money = cash; // the demo is on the house
}

/**
 * Dev helper (?energy=1): a coal line from a mine to a gasworks (a power station with &year=1882
 * or later), and a timber line from a logging camp to a furniture factory, each with its train.
 */
export function buildEnergyDemo(g: Game) {
  const cash = g.money;
  g.money = 1e7;
  const used = new Set<number>();
  const power = g.year() >= B.industryById('power').year!;
  for (const [src, plant, car] of [['coalmine', power ? 'power' : 'gasworks', 'coal'], ['logging', 'furniture', 'logs']] as const) {
    let s: FarmSetup | null = null;
    for (const suit of [0.6, 0.45, 0.3]) { try { s = findFarmSetup(g, src, used, plant, suit); break; } catch { /* try poorer ground */ } }
    if (!s) continue;
    const setup = s;
    used.add(setup.town.id);
    const [a, b] = layFarmLine(g, setup, true, () => {
      g.buildIndustry(plant, setup.plant.x, setup.plant.z);
      g.buildIndustry(src, setup.farm.x, setup.farm.z);
    });
    g.buyTrain([a, b], 'mogul', [car, car, car]);
  }
  g.money = cash;
}

/**
 * Dev helper (?oil=1, with &year=1862 or later): an oil well on an oil field, a line to a town with
 * a refinery, and a train of tank cars. Every oil field counts as found, so there's one to drill.
 */
export function buildOilDemo(g: Game) {
  if (g.year() < B.industryById('refinery').year!) return;
  const cash = g.money;
  g.money = 1e7;
  for (const d of g.world.deposits) if (d.kind === 'oil') d.foundYear = undefined;
  let s: FarmSetup | null = null;
  for (const suit of [0.6, 0.4, 0.25]) { try { s = findFarmSetup(g, 'oilwell', new Set(), 'refinery', suit); break; } catch { /* poorer ground */ } }
  if (s) {
    const setup = s;
    const [a, b] = layFarmLine(g, setup, true, () => {
      g.buildIndustry('refinery', setup.plant.x, setup.plant.z);
      g.buildIndustry('oilwell', setup.farm.x, setup.farm.z);
    });
    g.buyTrain([a, b], 'mogul', ['tank', 'tank', 'tank']);
  }
  g.money = cash;
}

/** Dev helper (?steel=1, with &year=1856 or later): an iron mine, a line to a town with a steel mill, and a train of gondolas. */
export function buildSteelDemo(g: Game) {
  if (g.year() < B.industryById('steelmill').year!) return;
  const cash = g.money;
  g.money = 1e7;
  let s: FarmSetup | null = null;
  for (const suit of [0.6, 0.4, 0.25]) { try { s = findFarmSetup(g, 'ironmine', new Set(), 'steelmill', suit); break; } catch { /* poorer ground */ } }
  if (s) {
    const setup = s;
    const [a, b] = layFarmLine(g, setup, true, () => {
      g.buildIndustry('steelmill', setup.plant.x, setup.plant.z);
      g.buildIndustry('ironmine', setup.farm.x, setup.farm.z);
    });
    g.buyTrain([a, b], 'mogul', ['coal', 'coal', 'gondola']); // hoppers for ore; the gondola brings steel back
  }
  g.money = cash;
}

/** A spot for a building in a town: the nearest good site to its centre, spiralling out. */
export function findTownSite(g: Game, kind: B.IndustryKind, town: Town): { x: number; z: number } | null {
  for (let r = 0.5; r <= town.radius + 2.5; r += 0.25) {
    for (let a = 0; a < Math.PI * 2; a += 0.25 / Math.max(0.5, r)) {
      const x = town.x + Math.cos(a) * r, z = town.z + Math.sin(a) * r;
      if (g.industrySite(kind, x, z).ok) return { x, z };
    }
  }
  return null;
}

/**
 * Dev helper (?venues=1): a theatre in the town of the first station on the map and (from 1888,
 * with &year=1888 or later) a sports arena in the second's.
 */
export function buildVenueDemo(g: Game) {
  const cash = g.money;
  g.money = 1e7;
  const towns = [...g.stations.values()].filter((s) => !s.freight && s.towns.length).map((s) => g.world.towns[s.towns[0] - 1]);
  for (const [kind, town] of [['theatre', towns[0]], ['arena', towns[1]]] as const) {
    if (!town || (B.industryById(kind).year ?? 0) > g.year()) continue;
    const at = findTownSite(g, kind, town);
    if (at) g.buildIndustry(kind, at.x, at.z);
  }
  g.money = cash;
}
