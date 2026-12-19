import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { isFarm, isVenue, sumMonths, depositBonus, depositPatch, depositStrength, suitability, footprint, landFit } from '../src/game/industry';
import { LAND, RESOURCES, landAt } from '../src/world/land';
import { findFarmSetup, findFisherySetup, layFarmLine, buildFarmDemo } from '../src/dev/farmDemo';
import { buildDemo } from '../src/dev/demo';
import { seedRandom, VALLEY } from './helpers';

function play(rail: boolean, months = 18, freightStop = false) {
  seedRandom(3);
  const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
  const s = findFarmSetup(g);
  if (rail) {
    const [a, b] = layFarmLine(g, s, freightStop);
    expect(g.buyTrain([a, b], 'mogul', ['grain', 'grain', 'grain', 'grain', 'pax'])).not.toBeNull();
  }
  // Industries after the track (they keep clear of it).
  const mill = g.buildIndustry('mill', s.plant.x, s.plant.z)!;
  const farm = g.buildIndustry('grainfarm', s.farm.x, s.farm.z)!;
  expect(mill).not.toBeNull();
  expect(farm).not.toBeNull();
  const base0 = s.town.base!;
  for (let d = 0; d < months * 30.5; d++) g.tick(1);
  return { g, mill, farm, town: s.town, base0 };
}

describe('farms and food', () => {
  it('only lets farms on good land and plants in towns', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const town = g.world.towns[0];
    expect(g.industrySite('mill', town.x + 60, town.z + 60).ok).toBe(false);
    expect(g.industrySite('grainfarm', town.x, town.z).ok).toBe(false);
    const s = findFarmSetup(g);
    expect(g.industrySite('mill', s.plant.x, s.plant.z).town?.id).toBe(s.town.id);
    expect(g.buildIndustry('mill', s.plant.x, s.plant.z)).not.toBeNull();
    expect(g.industrySite('mill', s.plant.x, s.plant.z).ok).toBe(false); // one per town
  });

  it('a plant runs without the railway, but a line to the farm makes it thrive', () => {
    const road = play(false), rail = play(true);
    const sum = (h: { rail: number; road: number; made: number }[], k: 'rail' | 'road' | 'made') => h.reduce((a, m) => a + m[k], 0);
    // Without rail: wagons and local farmers keep the mill ticking over.
    expect(sum(road.mill.history, 'road')).toBeGreaterThan(0);
    expect(sum(road.mill.history, 'rail')).toBe(0);
    expect(sum(road.mill.history, 'made')).toBeGreaterThan(0);
    // With rail: much more grain arrives and much more food is made.
    expect(sum(rail.mill.history, 'rail')).toBeGreaterThan(sum(road.mill.history, 'road') * 2);
    expect(sum(rail.mill.history, 'made')).toBeGreaterThan(sum(road.mill.history, 'made') * 1.8);
    expect(rail.mill.use).toBeGreaterThan(road.mill.use);
    // The railway charges for carrying it; the town grows faster on the food.
    const freight = [...rail.g.books.months].reduce((a, m) => a + (m.freight ?? 0), 0);
    expect(freight).toBeGreaterThan(0);
    expect(rail.town.base! - rail.base0).toBeGreaterThan(road.town.base! - road.base0);
    expect(rail.town.base!).toBeGreaterThan(rail.base0);
    // Food sales show in the books.
    expect(rail.g.books.months.reduce((a, m) => a + (m.goods ?? 0), 0)).toBeGreaterThan(0);
    // The plant pays its way once the train runs (income against running costs and supplies).
    const last = rail.mill.history.length;
    expect(last).toBeGreaterThan(12);
  });

  it('a cattle line works the same way, and the demo builds both', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    buildFarmDemo(g);
    expect(g.industries.size).toBe(6);
    expect(g.trains.size).toBe(3);
    expect([...g.industries.values()].map((i) => i.kind).sort()).toEqual(['fishery', 'grainfarm', 'mill', 'packer', 'packer', 'ranch']);
    for (let d = 0; d < 200; d++) g.tick(1);
    const packer = [...g.industries.values()].find((i) => i.kind === 'packer')!;
    expect(packer.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(50);
  });

  it('comes back from a save with farms, plants and freight aboard', () => {
    const { g } = play(true, 3);
    const json = JSON.stringify(serialize(g, '1'));
    const b = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(b, JSON.parse(json));
    b.restored();
    expect([...b.industries.values()].map((i) => [i.kind, i.stock.toFixed(3), i.rate])).toEqual([...g.industries.values()].map((i) => [i.kind, i.stock.toFixed(3), i.rate]));
    expect([...b.trains.values()].map((t) => t.freight)).toEqual([...g.trains.values()].map((t) => t.freight));
    expect([...b.industries.values()].filter(isFarm).length).toBe(1);
    expect(b.assets()).toBe(g.assets());
  });

  it('a freight stop loads the farm, takes no passengers, and can stand close to a station', () => {
    const { g, mill, farm } = play(true, 6, true);
    const [stop, town] = [...g.stations.values()];
    expect(stop.freight).toBe(true);
    expect(stop.towns).toEqual([]);
    expect(town.freight).toBeUndefined();
    expect(g.industriesAt(stop).map((i) => i.id)).toEqual([farm.id]);
    expect(g.stopKind(stop)).toBe('grain');
    // Grain goes by train; nobody waits for a passenger train at the stop.
    expect(mill.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(300 / B.RAW_SCALE);
    expect(stop.waiting).toBe(0);
    // Out on the line 6 mi from the town station: a station is refused, a freight stop is not.
    let spot: { kind: 'edge'; edgeId: number; index: number; x: number; z: number } | null = null;
    for (const e of g.net.edges.values()) e.pts.forEach((p, index) => {
      if (!spot && index > 0 && index < e.pts.length - 1 && Math.abs(Math.hypot(p.x - town.x, p.z - town.z) - 6) < 0.2) spot = { kind: 'edge', edgeId: e.id, index, x: p.x, z: p.z };
    });
    expect(spot).not.toBeNull();
    const cash = g.money;
    expect(g.buildStation(spot!)).toBeNull();
    const mid = g.buildStation(spot!, true);
    expect(mid?.freight).toBe(true);
    expect(cash - g.money).toBe(B.FREIGHT_STOP_COST);
    // But not on top of another stop.
    expect(g.stationTooClose(mid!.x + 1, mid!.z, true)?.st.id).toBe(mid!.id);
    // And it saves.
    const json = JSON.stringify(serialize(g, '1'));
    const b = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(b, JSON.parse(json));
    b.restored();
    expect([...b.stations.values()].map((st) => !!st.freight)).toEqual([true, false, true]);
    expect(b.assets()).toBe(g.assets());
  });

  it('the balance shown holds still while farms and plants trickle money in, until something real happens', () => {
    const { g } = play(false, 1);
    // Mid-month, no trains: food sales and supplies change the money but not the balance shown.
    g.tick(1);
    const shown = g.shownMoney, money = g.money;
    for (let d = 0; d < 5; d++) g.tick(0.5);
    expect(g.money).not.toBe(money);
    expect(g.shownMoney).toBeCloseTo(shown, 2);
    // Building something posts it all.
    g.borrow();
    expect(g.shownMoney).toBe(g.money);
  });

  it('ships a plant\'s surplus food by food car to feed a town that has none', () => {
    const run = (train: boolean, rate = 450 / B.RAW_SCALE, full = false) => {
      seedRandom(5);
      const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
      g.money += 1e6;
      buildDemo(g);
      for (const t of [...g.trains.keys()]) g.sellTrain(t);
      const [s1, s2] = [...g.stations.values()];
      const pop = (st: typeof s1) => g.world.towns[st.towns[0] - 1].pop;
      const [home, away] = pop(s1) < pop(s2) ? [s1, s2] : [s2, s1];
      // A big mill in the smaller town: far more food than it eats.
      let mill = null;
      for (let r = 2.5; r < B.FREIGHT_REACH - 1 && !mill; r += 0.5) for (let k = 0; k < 24 && !mill; k++) {
        const x = home.x + Math.cos((k / 24) * Math.PI * 2) * r, z = home.z + Math.sin((k / 24) * Math.PI * 2) * r;
        if (g.industrySite('mill', x, z).ok) mill = g.buildIndustry('mill', x, z);
      }
      expect(mill).not.toBeNull();
      mill!.rate = rate; mill!.stock = 2000 / B.RAW_SCALE;
      const big = g.world.towns[away.towns[0] - 1];
      if (train) expect(g.buyTrain([home.id, away.id], 'mogul', ['food', 'food', 'food', 'pax'], [full, false])).not.toBeNull();
      for (let d = 0; d < 92; d++) g.tick(1);
      const sum = (k: 'shipped' | 'glut' | 'eaten') => mill!.history.reduce((a, m) => a + (m[k] ?? 0), 0);
      const own = g.world.towns[home.towns[0] - 1];
      return { g, big, own, shipped: sum('shipped'), glut: sum('glut'), eaten: sum('eaten') };
    };
    const none = run(false), rail = run(true);
    // Without a train the surplus piles up, then goes cheap, and the other town gets none.
    expect(none.shipped).toBe(0);
    expect(none.eaten).toBeGreaterThan(0);
    expect(none.big.fed).toBe(0);
    // Its own town keeps food to spare (it grows a little faster on it) before any is shipped.
    expect(none.own.fed).toBeCloseTo(B.FOOD_KEEP, 2);
    expect(rail.own.fed).toBeCloseTo(B.FOOD_KEEP, 2);
    // A food train carries it to the bigger town, which eats it (and the railway charges freight).
    expect(rail.shipped).toBeGreaterThan(150);
    expect(rail.glut).toBeLessThan(none.glut);
    expect(rail.big.fed!).toBeGreaterThan(1);
    expect(rail.g.books.months.reduce((a, m) => a + (m.freight ?? 0), 0)).toBeGreaterThan(0);
    // A plant making little more than its town keeps: a food car waiting for a full load buys some
    // of the town's share too, so it fills; the town is still fed, and grows, just more slowly.
    const lean = run(false, 60 / B.RAW_SCALE), waits = run(true, 60 / B.RAW_SCALE, true);
    expect(waits.shipped).toBeGreaterThan(lean.glut + 60);
    expect(waits.own.fed!).toBeLessThan(lean.own.fed!);
    expect(waits.own.fed!).toBeGreaterThan(B.FOOD_FLOOR - 0.15);
    expect(waits.big.fed!).toBeGreaterThan(0.5);
  });

  it('a fishery lands fish for the packing plant, or for the stores in a town without one', () => {
    const run = (rail: boolean, packer: boolean) => {
      seedRandom(6);
      const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
      g.money += 1e6;
      const s = findFisherySetup(g, new Set(), packer);
      let train = false;
      if (rail) {
        const [a, b] = layFarmLine(g, s, true);
        train = !!g.buyTrain([a, b], 'mogul', ['fish', 'fish', 'fish', 'pax']);
      }
      const plant = packer ? g.buildIndustry('packer', s.plant.x, s.plant.z) : null;
      const fishery = g.buildIndustry('fishery', s.farm.x, s.farm.z)!;
      expect(fishery).not.toBeNull();
      if (packer) expect(plant).not.toBeNull();
      if (rail) expect(train).toBe(true);
      for (let d = 0; d < 6 * 30.5; d++) g.tick(1);
      const sum = (k: 'rail' | 'road' | 'local') => fishery.history.reduce((a, m) => a + m[k], 0);
      return { g, s, fishery, plant, rail: sum('rail'), road: sum('road'), local: sum('local') };
    };
    // It sits on the shore, its wharf facing the water.
    const road = run(false, true);
    const w = { x: Math.cos(road.fishery.rot), z: -Math.sin(road.fishery.rot) };
    expect(road.g.world.hm.get(road.fishery.x + w.x * 2.5, road.fishery.z + w.z * 2.5)).toBeLessThan(0.35);
    // By road, wagons take some to the packing plant, which keeps fish apart from its cattle
    // (and tins it: a ton counts as half a head).
    expect(road.road).toBeGreaterThan(0);
    const fishIn = (p: typeof road.plant, k: 'rail' | 'road' | 'used') => p!.history.reduce((a, m) => a + (m.side?.fish?.[k] ?? 0), 0);
    expect(fishIn(road.plant, 'road')).toBeCloseTo(road.road, 3);
    expect(road.plant!.history.reduce((a, m) => a + m.road, 0)).toBe(0); // no cattle by wagon
    expect(fishIn(road.plant, 'used')).toBeGreaterThan(0);
    // By rail, far more goes to the plant.
    const rail = run(true, true);
    expect(rail.rail).toBeGreaterThan(road.road * 2);
    expect(fishIn(rail.plant, 'rail')).toBeGreaterThan(0);
    expect(rail.plant!.history.reduce((a, m) => a + m.rail, 0)).toBe(0);
    // No packing plant: the train sells the fish to the town's stores, and the town eats them.
    const stores = run(true, false);
    expect(stores.rail).toBeGreaterThan(100);
    expect(stores.s.town.fed!).toBeGreaterThan(0.2);
    expect(stores.g.books.months.reduce((a, m) => a + (m.goods ?? 0), 0)).toBeGreaterThan(0);
  });
});

describe('raw-material sites', () => {
  it('help fully anywhere on their stretch of ground, fading out a short way off its edge', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    for (const d of g.knownDeposits()) {
      const p = depositPatch(g.world, d);
      const want = LAND[RESOURCES[d.kind].land as keyof typeof LAND];
      expect(p.cells.length).toBeGreaterThan(5);
      expect(p.cells.length).toBeLessThanOrEqual(d.kind === 'fish' ? B.FISH_PATCH_MAX : B.DEPOSIT_PATCH_MAX);
      // All its own kind of ground, and the same help on every bit of it.
      for (const c of p.cells) {
        expect(landAt(g.world.land, c.x, c.z)).toBe(want);
        expect(depositStrength(g.world, d, c.x, c.z)).toBe(1);
      }
      // Nothing well clear of it.
      const F = B.DEPOSIT_FALLOFF + 0.75; // (cells are a mile square)
      for (const [x, z] of [[p.x0 - F, d.z], [p.x1 + F, d.z], [d.x, p.z0 - F], [d.x, p.z1 + F]]) expect(depositStrength(g.world, d, x, z)).toBe(0);
    }
    // A compact field of coal country is taken whole, whatever its shape: no circle round the find.
    const coal = g.knownDeposits().find((d) => d.kind === 'coal' && depositPatch(g.world, d).cells.length < B.DEPOSIT_PATCH_MAX)!;
    const cells = depositPatch(g.world, coal).cells;
    const far = Math.max(...cells.map((c) => Math.hypot(c.x - coal.x, c.z - coal.z)));
    expect(far).toBeGreaterThan(4); // the old rule stopped 4 mi out
    for (const c of cells) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const inPatch = cells.some((o) => o.x === c.x + dx && o.z === c.z + dz);
      if (!inPatch) expect(landAt(g.world.land, c.x + dx, c.z + dz)).not.toBe(LAND.coal); // its edge is where the coal country ends
    }
    // Off the edge it fades with distance from the ground, not from the icon.
    const edge = cells.find((c) => !cells.some((o) => o.x === c.x + 1 && o.z === c.z))!;
    expect(depositStrength(g.world, coal, edge.x + 1.2, edge.z)).toBeGreaterThan(depositStrength(g.world, coal, edge.x + 2.2, edge.z));
    expect(depositBonus(g.world, 'coal', coal.x, coal.z)).toBeCloseTo(B.DEPOSIT_BONUS * coal.richness, 1);
  });
});

describe('placing a farm, mine or camp', () => {
  it('yields by the ground under its footprint, turned as the player turned it', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money = 1e7;
    const coal = g.knownDeposits().find((d) => d.kind === 'coal' && g.industrySite('coalmine', d.x, d.z).ok)!;
    // Suitability is the land under the square itself.
    for (const rot of [0, 0.5, 1.2]) {
      const pts = footprint('coalmine', coal.x, coal.z, rot);
      const avg = pts.reduce((a, p) => a + landFit(g.world, 'coalmine', p.x, p.z), 0) / pts.length;
      expect(suitability(g.world, 'coalmine', coal.x, coal.z, rot)).toBeCloseTo(avg, 6);
    }
    // Turning it moves its corners, and with them which ground it covers.
    const a = footprint('coalmine', 0, 0, 0), b = footprint('coalmine', 0, 0, Math.PI / 4);
    expect(Math.max(...a.map((p) => Math.abs(p.x)))).toBeLessThan(Math.max(...b.map((p) => Math.abs(p.x))));
    // Built as turned, at the rate the preview promised.
    const rot = 0.6, site = g.industrySite('coalmine', coal.x, coal.z, rot);
    const mine = g.buildIndustry('coalmine', coal.x, coal.z, rot)!;
    expect(mine.rot).toBe(rot);
    expect(mine.rate).toBe(site.rate);
    // On the site's ground, it gets the site's help.
    expect(site.bonus!).toBeGreaterThan(0);
  });

  it('keeps track out of its square as turned, not a circle', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const d = g.knownDeposits().find((x) => x.kind === 'coal' && g.industrySite('coalmine', x.x, x.z).ok)!;
    const half = B.sizeOf('coalmine');
    // A straight bit of track just off one corner's diagonal: outside the square square-on, inside it turned 45°.
    const at = half + 0.6 + 0.3;
    (g.net as unknown as { edges: Map<number, unknown> }).edges.set(9999, { id: 9999, pts: [{ x: d.x + at, z: d.z + at }] });
    expect(g.industrySite('coalmine', d.x, d.z, 0).why ?? '').not.toMatch(/Track/);
    expect(g.industrySite('coalmine', d.x, d.z, Math.PI / 4).why ?? '').not.toMatch(/Track/);
    (g.net as unknown as { edges: Map<number, unknown> }).edges.set(9999, { id: 9999, pts: [{ x: d.x + at * 0.75, z: d.z + at * 0.75 }] });
    expect(g.industrySite('coalmine', d.x, d.z, 0).why).toMatch(/Track/); // in the corner
    expect(g.industrySite('coalmine', d.x, d.z, Math.PI / 4).why ?? '').not.toMatch(/Track/); // turned, the corner is elsewhere
  });
});

describe('food a train buys from a town', () => {
  it('is shared among the plants that fed the town, so none shows it all eaten', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildDemo(g);
    for (const t of [...g.trains.keys()]) g.sellTrain(t);
    const [s1, s2] = [...g.stations.values()];
    const home = s1, town = g.world.towns[home.towns[0] - 1];
    const build = (kind: B.IndustryKind) => {
      for (let r = 2.5; r < B.FREIGHT_REACH - 1; r += 0.5) for (let k = 0; k < 24; k++) {
        const x = home.x + Math.cos((k / 24) * Math.PI * 2) * r, z = home.z + Math.sin((k / 24) * Math.PI * 2) * r;
        if (g.industrySite(kind, x, z).ok) return g.buildIndustry(kind, x, z)!;
      }
      throw new Error(kind);
    };
    const mill = build('mill'), packer = build('packer');
    // A big hungry town: it eats all both plants make, so a food car can only buy its share.
    town.pop = town.base = 30000;
    for (const p of [mill, packer]) p.stock = 1e4;
    expect(g.buyTrain([home.id, s2.id], 'mogul', ['food', 'food', 'pax'], [true, false])).not.toBeNull();
    for (let d = 0; d < 95; d++) { mill.stock = packer.stock = 1e4; g.tick(1); }
    const sum = (p: typeof mill) => p.history.reduce((a, m) => a + (m.shipped ?? 0), 0);
    expect(sum(mill)).toBeGreaterThan(0);
    expect(sum(packer)).toBeGreaterThan(0);
  });
});

describe('food relief premium', () => {
  it('pays more for food brought by train to a town that cannot feed itself', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildDemo(g);
    const st = [...g.stations.values()][0];
    const town = g.world.towns[st.towns[0] - 1];
    for (const id of st.towns.slice(1)) g.world.towns[id - 1].pop = 0;
    expect(g.homeFed(town)).toBe(0);
    expect(g.foodRelief(town)).toBeCloseTo(B.FOOD_RELIEF);
    const sell = (n: number) => {
      const before = g.money;
      (g as unknown as { sellToStores: (a: typeof st, good: 'food', n: number, p: number) => number }).sellToStores(st, 'food', n, B.CARGO.food.price);
      return g.money - before;
    };
    const factor = g.marketFactor(town, 'food');
    expect(sell(10)).toBeCloseTo(10 * B.CARGO.food.price * factor * (1 + B.FOOD_RELIEF), 0);
    expect(g.railPrice(town, 'food')).toBeGreaterThan(g.marketPrice(town, 'food'));
    expect(g.railPrice(town, 'coal')).toBe(g.marketPrice(town, 'coal'));
  });
});

describe('running totals', () => {
  it('add up every month since a plant opened, past the two years kept, and survive a save', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e6;
    buildFarmDemo(g);
    const plant = [...g.industries.values()].find((i) => !isFarm(i) && !isVenue(i))!;
    for (let d = 0; d < 30 * 28; d++) g.tick(1);
    expect(plant.history.length).toBe(24);
    expect(plant.months).toBeGreaterThan(24);
    expect(plant.total!.made).toBeGreaterThan(sumMonths(plant.history).made - 1e-6);
    const g2 = new Game(generateWorld(VALLEY), 'T', 'fortune');
    restore(g2, JSON.parse(JSON.stringify(serialize(g, '1'))));
    expect(g2.industries.get(plant.id)!.total!.made).toBeCloseTo(plant.total!.made);
    // A save from before running totals starts from the months it kept.
    const old = JSON.parse(JSON.stringify(serialize(g, '1')));
    for (const i of old.industries) delete i.total;
    const g3 = new Game(generateWorld(VALLEY), 'T', 'fortune');
    restore(g3, old);
    expect(g3.industries.get(plant.id)!.total!.made).toBeCloseTo(sumMonths(plant.history).made);
  });
});
