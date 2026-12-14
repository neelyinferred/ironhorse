import type { Game } from '../game/game';
import type { Endpoint } from '../game/track';
import * as B from '../game/balance';
import type { Town } from '../world/worldgen';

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
export function findFarmSetup(g: Game, farmKind: B.IndustryKind = 'grainfarm', skip: Set<number> = new Set()): FarmSetup {
  const plantKind: B.IndustryKind = farmKind === 'ranch' ? 'packer' : 'mill';
  const towns = [...g.world.towns].filter((t) => !skip.has(t.id)).sort((a, b) => b.pop - a.pop);
  for (const town of towns) {
    for (let d = 18; d <= 34; d += 4) for (let a = 0; a < 24; a++) for (const side of [1, -1]) {
      // The line runs out from town to a0; the farm lies beside its end (not beyond it, where the turntable goes).
      const ux = Math.cos((a / 24) * Math.PI * 2), uz = Math.sin((a / 24) * Math.PI * 2);
      const a0 = { x: town.x + ux * d, z: town.z + uz * d };
      const off = B.FARM_SIZE + 3.8;
      const fx = a0.x - uz * side * off, fz = a0.z + ux * side * off;
      const s = g.industrySite(farmKind, fx, fz);
      if (!s.ok || s.suit! < 0.6) continue;
      const b0 = { x: town.x + ux * 3, z: town.z + uz * 3 };
      const len = Math.hypot(a0.x - b0.x, a0.z - b0.z);
      if (len < B.MIN_STATION_GAP + 1) continue;
      // The plant: in town, within reach of the town's station, clear of the line, the platform and the turntable past its end.
      const stubs = [2, B.STUB_STRAIGHT + B.STUB_CONVERGE].map((k) => ({ x: b0.x - ux * k, z: b0.z - uz * k }));
      let plant: { x: number; z: number } | null = null;
      for (let r = 3.8; r <= B.FREIGHT_REACH - 1 && !plant; r += 0.5) for (let k = 0; k < 16 && !plant; k++) {
        const x = b0.x + Math.cos((k / 16) * Math.PI * 2) * r, z = b0.z + Math.sin((k / 16) * Math.PI * 2) * r;
        const along = (x - b0.x) * ux + (z - b0.z) * uz; // toward a0
        const offLine = Math.abs((x - b0.x) * -uz + (z - b0.z) * ux);
        if (along > -0.5 && along < len + 0.5 && offLine < B.PLANT_SIZE + 1.2) continue;
        if (stubs.some((p) => Math.hypot(x - p.x, z - p.z) < B.PLANT_SIZE + B.TURNTABLE_R + 1.2)) continue;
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
  g.money = cash; // the demo is on the house
}
