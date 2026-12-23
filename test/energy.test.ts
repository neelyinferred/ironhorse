import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { findFarmSetup, layFarmLine, buildEnergyDemo } from '../src/dev/farmDemo';
import { buildDemo } from '../src/dev/demo';
import { seedRandom, VALLEY } from './helpers';

/** A plant of this kind near a station's town (first spot that will take it). */
function plantNear(g: Game, kind: B.IndustryKind, st: { x: number; z: number }) {
  for (let r = 2.5; r < B.FREIGHT_REACH - 1; r += 0.5) for (let k = 0; k < 24; k++) {
    const x = st.x + Math.cos((k / 24) * Math.PI * 2) * r, z = st.z + Math.sin((k / 24) * Math.PI * 2) * r;
    if (g.industrySite(kind, x, z).ok) return g.buildIndustry(kind, x, z)!;
  }
  throw new Error(`no room for a ${kind}`);
}

/** Move the calendar on to the first of January of a year. */
const toYear = (g: Game, y: number) => { g.day = (Date.UTC(y, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

describe('coal, timber and energy', () => {
  it('the power station waits for 1882; the gasworks does not', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const st = g.world.towns[0];
    const spot = (kind: B.IndustryKind) => {
      for (let r = 0.5; r < st.radius + 2; r += 0.5) for (let k = 0; k < 16; k++) {
        const x = st.x + Math.cos(k / 2.5) * r, z = st.z + Math.sin(k / 2.5) * r;
        const s = g.industrySite(kind, x, z);
        if (s.ok || !s.why?.startsWith('Too')) return s;
      }
      return null;
    };
    expect(spot('gasworks')?.ok).toBe(true);
    expect(spot('power')?.why).toMatch(/1882/);
    toYear(g, 1882);
    expect(spot('power')?.ok).toBe(true);
  });

  it('a coal line to a gasworks lights a town and helps it grow; gas meets only part of its needs', () => {
    const run = (train: boolean) => {
      seedRandom(4);
      const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
      const s = findFarmSetup(g, 'coalmine', new Set(), 'gasworks', 0.3);
      if (train) {
        const [a, b] = layFarmLine(g, s, true);
        expect(g.buyTrain([a, b], 'mogul', ['coal', 'coal', 'coal'])).not.toBeNull();
      }
      const works = g.buildIndustry('gasworks', s.plant.x, s.plant.z)!;
      const mine = g.buildIndustry('coalmine', s.farm.x, s.farm.z)!;
      expect(works).not.toBeNull();
      expect(mine).not.toBeNull();
      if (train) expect(g.stopKind([...g.stations.values()].find((x) => x.freight)!)).toBe('coal');
      const base0 = s.town.base!;
      for (let d = 0; d < 12 * 30.5; d++) g.tick(1);
      return { g, works, mine, town: s.town, base0, rail: mine.history.reduce((a, m) => a + m.rail, 0) };
    };
    const road = run(false), rail = run(true);
    // Coal goes by train, and the town gets gas from it (this mine is on poor ground, so coal is the limit).
    expect(rail.rail).toBeGreaterThan(300 / B.RAW_SCALE);
    expect(rail.town.energy!.gas).toBeGreaterThan(0.15);
    expect(rail.town.energy!.power).toBe(0);
    // Without the line, local pits and wagons still bring some coal, but the town is lit less.
    expect(rail.town.energy!.gas).toBeGreaterThan(road.town.energy!.gas * 1.3);
    // A lit town grows, even unfed.
    expect(rail.town.base!).toBeGreaterThan(rail.base0);
    // It never burns more coal than the town uses.
    const need = rail.g.energyNeed(rail.town) * B.GAS_SHARE / B.industryById('gasworks').yield!;
    expect(rail.works.history[rail.works.history.length - 1].made).toBeLessThan(need * 1.1);
  });

  it('a power station meets all of a town\'s energy, and the gasworks makes up any shortfall', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    toYear(g, 1890);
    buildDemo(g);
    const st = [...g.stations.values()][0];
    const town = g.world.towns[st.towns[0] - 1];
    const power = plantNear(g, 'power', st), gas = plantNear(g, 'gasworks', st);
    power.stock = 1000; gas.stock = 1000;
    for (let d = 0; d < 62; d++) g.tick(1);
    // Plenty of coal at both: power meets it all, the gasworks has nothing left to do.
    expect(town.energy!.power).toBeGreaterThan(0.95);
    expect(town.energy!.gas).toBeLessThan(0.02);
    // Power out of coal: the gasworks lights what it can.
    power.stock = 0; power.rate = 0.001;
    for (let d = 0; d < 62; d++) g.tick(1);
    expect(town.energy!.gas).toBeGreaterThan(0.4);
    expect(town.energy!.gas).toBeLessThanOrEqual(B.GAS_SHARE + 1e-6); // gas lights half, no more
    expect(town.energy!.power).toBeLessThan(0.05);
  });

  it('a logging line feeds a furniture factory; its town buys some and boxcars take the rest', () => {
    seedRandom(6);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildDemo(g);
    for (const t of [...g.trains.keys()]) g.sellTrain(t);
    const [s1, s2] = [...g.stations.values()];
    const f = plantNear(g, 'furniture', s1);
    f.stock = 2000 / B.RAW_SCALE; f.rate = 200 / B.RAW_SCALE;
    const before = g.money;
    expect(g.buyTrain([s1.id, s2.id], 'mogul', ['boxcar', 'boxcar', 'boxcar'])).not.toBeNull();
    for (let d = 0; d < 92; d++) g.tick(1);
    const sum = (k: 'shipped' | 'glut' | 'eaten') => f.history.reduce((a, m) => a + (m[k] ?? 0), 0);
    expect(sum('eaten')).toBeGreaterThan(0); // sold in its own town
    expect(sum('shipped')).toBeGreaterThan(50); // and by boxcar to the other
    expect(g.money).toBeGreaterThan(before - 1e5);
  });

  it('a factory too small for its town still keeps half its furniture for boxcars; with no train, the town buys it all', () => {
    const run = (boxcars: boolean) => {
      seedRandom(6);
      const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
      g.money += 1e6;
      buildDemo(g);
      for (const t of [...g.trains.keys()]) g.sellTrain(t);
      const [s1, s2] = [...g.stations.values()];
      const f = plantNear(g, 'furniture', s1);
      const town = g.world.towns[f.town! - 1];
      town.pop = town.base = Math.max(town.pop, 9300); // wants ~93 a month: twice what the factory makes
      f.stock = 5000 / B.RAW_SCALE;
      if (boxcars) expect(g.buyTrain([s1.id, s2.id], 'mogul', ['boxcar', 'boxcar'])).not.toBeNull();
      for (let d = 0; d < 150; d++) g.tick(1);
      const sum = (k: 'shipped' | 'glut' | 'eaten' | 'made') => f.history.reduce((a, m) => a + ((m as unknown as Record<string, number>)[k] ?? 0), 0);
      return { eaten: sum('eaten'), shipped: sum('shipped'), glut: sum('glut'), made: sum('made') * B.industryById('furniture').yield!, out: f.out ?? 0 };
    };
    const rail = run(true), none = run(false);
    // With boxcars: about half sold at home, the rest carried away.
    expect(rail.shipped).toBeGreaterThan(rail.made * 0.3);
    expect(rail.eaten).toBeLessThan(rail.made * 0.65);
    // With none: the store fills, then the town buys the rest at full price (nothing sold off cheap).
    expect(none.shipped).toBe(0);
    expect(none.glut).toBe(0);
    expect(Math.abs(none.eaten + none.out - none.made) / none.made).toBeLessThan(0.1); // (the history leaves out the month under way)
  });

  it('a plant can be upgraded: twice the capacity and room to grow, for its cost again', () => {
    seedRandom(6);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildDemo(g);
    const [s1] = [...g.stations.values()];
    const f = plantNear(g, 'furniture', s1);
    const ty = B.industryById('furniture');
    const before = g.money, rate = f.rate, worth = g.assets();
    expect(g.upgradeBlocked(f)).toBeNull();
    expect(g.upgradeIndustry(f.id)).toBe(true);
    expect(g.money).toBeCloseTo(before - ty.cost, 0);
    expect(f.rate).toBeCloseTo(rate * 2, 6);
    expect(f.level).toBe(2);
    expect(g.assets()).toBeCloseTo(worth + ty.cost, 0);
    // Next: large works, for one and a half times its first cost.
    expect(B.maxLevel('furniture')).toBe(3);
    expect(g.upgradePrice(f)).toBe(ty.cost * 1.5);
    // Busy, it grows towards three times its new, doubled size.
    f.stock = 1e5;
    for (let d = 0; d < 30 * 14; d++) { f.stock = 1e5; g.tick(1); }
    expect(f.rate).toBeGreaterThan(ty.rate * 2 * 1.4);
    expect(f.rate).toBeLessThanOrEqual(ty.rate * 2 * B.PLANT_MAX_GROWTH + 1e-6);
    // It survives a save.
    const json = JSON.stringify(serialize(g, '1'));
    const g2 = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(g2, JSON.parse(json));
    expect(g2.industries.get(f.id)!.level).toBe(2);
  });

  it('a logging camp can be upgraded too: twice the timber, and twice the store', () => {
    seedRandom(7);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const s = findFarmSetup(g, 'logging', new Set(), 'furniture', 0.3);
    const camp = g.buildIndustry('logging', s.farm.x, s.farm.z)!;
    g.money += 1e6;
    const rate = camp.rate;
    // Track right by it leaves no room for the bigger yard.
    const why = g.upgradeBlocked(camp);
    if (why) expect(why).toMatch(/No room/);
    else {
      expect(g.upgradeIndustry(camp.id)).toBe(true);
      expect(camp.rate).toBeCloseTo(rate * 2, 6);
      g.tick(1); // into the month
      camp.month.made = 0;
      for (let d = 0; d < 10; d++) g.tick(1);
      expect(camp.month.made).toBeCloseTo((rate * 2 / 30) * 10, 0);
    }
    expect(why).toBeNull();
  });

  it('timber with no factory to take it sells to the stores in town', () => {
    seedRandom(7);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const s = findFarmSetup(g, 'logging', new Set(), 'furniture', 0.3);
    const [a, b] = layFarmLine(g, s, true);
    const camp = g.buildIndustry('logging', s.farm.x, s.farm.z)!;
    expect(camp).not.toBeNull();
    expect(g.stopKind(g.stations.get(a)!)).toBe('timber');
    expect(g.buyTrain([a, b], 'mogul', ['logs', 'logs'])).not.toBeNull();
    for (let d = 0; d < 120; d++) g.tick(1);
    expect(camp.history.reduce((x, m) => x + m.rail, 0)).toBeGreaterThan(0);
    // The town bought what it burns (it's tallied through the month, then cleared).
    const town = s.town;
    for (let d = 0; d < 20; d++) g.tick(1);
    expect(g.townHas(town, 'timber')).toBeGreaterThan(0);
    expect(g.townHas(town, 'timber')).toBeLessThanOrEqual(g.townWant(town, 'timber') + 1e-6);
  });

  it('coal goes by train even with no gasworks: the town buys some for its stoves', () => {
    seedRandom(8);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const s = findFarmSetup(g, 'coalmine', new Set(), 'gasworks', 0.3);
    const [a, b] = layFarmLine(g, s, true);
    const mine = g.buildIndustry('coalmine', s.farm.x, s.farm.z)!;
    const t = g.buyTrain([a, b], 'mogul', ['coal', 'coal', 'coal'])!;
    expect(g.routeTakes(t, 'coal')).toBe(true);
    for (let d = 0; d < 75; d++) g.tick(1);
    expect(mine.history.reduce((x, m) => x + m.rail, 0)).toBeGreaterThan(50);
    expect(g.books.months.reduce((x, m) => x + (m.freight ?? 0), 0)).toBeGreaterThan(0);
  });

  it('the energy demo builds both lines, and they survive a save', () => {
    seedRandom(2);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    buildEnergyDemo(g);
    expect([...g.industries.values()].map((i) => i.kind).sort()).toEqual(['coalmine', 'furniture', 'gasworks', 'logging']);
    expect(g.trains.size).toBe(2);
    for (let d = 0; d < 45; d++) g.tick(1);
    const town = g.world.towns.find((t) => t.energy && t.energy.gas > 0)!;
    expect(town).toBeDefined();
    const json = JSON.stringify(serialize(g, '1'));
    const g2 = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(g2, JSON.parse(json));
    g2.restored();
    expect(g2.world.towns[town.id - 1].energy).toEqual(town.energy);
    expect([...g2.industries.values()].length).toBe(4);
  });

  it('a coal train shares its load between the gasworks towns ahead, and is empty before it is back at the mine', () => {
    seedRandom(2);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildDemo(g);
    buildEnergyDemo(g);
    const sts = [...g.stations.values()];
    const coalStop = sts.find((x) => x.freight && g.stopKind(x) === 'coal')!;
    const works1 = [...g.industries.values()].find((i) => i.kind === 'gasworks')!;
    const town1 = sts.find((x) => !x.freight && g.industriesAt(x, 'coal', false).includes(works1))!;
    const town2 = sts.find((x) => !x.freight && x !== town1 && x.towns.length && !x.towns.some((id) => town1.towns.includes(id)))!;
    const works2 = plantNear(g, 'gasworks', town2);
    works1.stock = 0; works2.stock = 0;
    const t = [...g.trains.values()].find((x) => x.consist.includes('coal'))!;
    t.stops = [coalStop.id, town1.id, town2.id];
    t.freight = [{ cargo: 'coal', to: town1.id, n: 140, ride: 0, from: coalStop.id }];
    const unload = (at: typeof town1, next: number) => {
      t.next = next;
      return (g as unknown as { unloadFreight: (...a: unknown[]) => number }).unloadFreight(t, at, 10, new Set(t.stops));
    };
    // First town: its share comes off, the rest rides on to the second.
    expect(unload(town1, 2)).toBeGreaterThan(0);
    const got1 = works1.stock;
    expect(got1).toBeGreaterThan(20);
    expect(t.freight.length).toBe(1);
    expect(t.freight[0].to).toBe(town2.id);
    expect(t.freight[0].n).toBeGreaterThan(20);
    // Second (last) town before the mine: everything comes off.
    expect(unload(town2, 0)).toBeGreaterThan(0);
    expect(works2.stock).toBeGreaterThan(20);
    expect(t.freight.length).toBe(0);
  });
});
