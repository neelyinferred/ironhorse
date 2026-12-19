import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { serialize, restore } from '../src/game/save';
import { buildFarmDemo, findFarmSetup } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

describe('raw goods in big lots', () => {
  it('a farm, ranch or fishery holds about a three-car load, opens with it, and takes ~2.5 months to refill', () => {
    for (const kind of ['grainfarm', 'ranch'] as const) {
      seedRandom(2);
      const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
      g.money += 1e6;
      const s = findFarmSetup(g, kind);
      const f = g.buildIndustry(kind, s.farm.x, s.farm.z)!;
      const cap = f.rate * B.FARM_STORE_MONTHS;
      // Opens full.
      expect(f.stock).toBeCloseTo(cap, 6);
      // Good land holds two to five carloads (about three on average ground).
      const car = B.carFor(B.industryById(kind).makes!).capacity;
      expect(cap / car).toBeGreaterThan(1.5);
      expect(cap / car).toBeLessThan(6);
      // At ideal land the stock is about three cars.
      expect((B.industryById(kind).rate * B.FARM_STORE_MONTHS) / car).toBeGreaterThan(2.5);
      expect((B.industryById(kind).rate * B.FARM_STORE_MONTHS) / car).toBeLessThan(4);
      // Emptied by a train, it takes a couple of months to fill again.
      f.stock = 0;
      for (let d = 0; d < 45; d++) g.tick(1);
      expect(f.stock).toBeLessThan(cap * 0.75);
      for (let d = 0; d < 45; d++) g.tick(1);
      expect(f.stock).toBeGreaterThan(cap * 0.8);
    }
  });

  it('each lot is worth as much as the old smaller units it replaced', () => {
    expect(B.CARGO.livestock.price).toBe(80 * B.RAW_SCALE);
    expect(B.CARGO.grain.freight).toBe(1.0 * B.RAW_SCALE);
    // A mill still bakes 150 crates of food a month, from a quarter the grain.
    const mill = B.industryById('mill');
    expect(mill.rate * mill.yield!).toBeCloseTo(150, 6);
  });

  it('an older save scales its farms, plants and loads to the new lots', () => {
    seedRandom(3);
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    buildFarmDemo(g);
    for (let d = 0; d < 40; d++) g.tick(1);
    const d = JSON.parse(JSON.stringify(serialize(g, '1')));
    // As an old save would have it: no units, raw quantities four times larger.
    delete d.units;
    for (const i of d.industries) {
      const ty = B.industryById(i.kind), input = ty.makes ?? ty.takes;
      if (input && B.RAW.includes(input)) { i.rate *= B.RAW_SCALE; i.stock *= B.RAW_SCALE; }
    }
    for (const t of d.trains) for (const l of t.freight) if (B.RAW.includes(l.cargo)) l.n *= B.RAW_SCALE;
    const h = new Game(generateWorld(d.config), 'T', 'fortune');
    restore(h, d); h.restored();
    for (const [id, i] of g.industries) {
      expect(h.industries.get(id)!.rate).toBeCloseTo(i.rate, 6);
      expect(h.industries.get(id)!.stock).toBeCloseTo(i.stock, 6);
    }
    for (const [id, t] of g.trains) expect(h.trains.get(id)!.freight.map((l) => l.n)).toEqual(t.freight.map((l) => expect.closeTo(l.n, 6)));
  });
});
