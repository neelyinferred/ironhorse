import { describe, it, expect } from 'vitest';
import { Game, type Train } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { addUp, monthsIn } from '../src/game/finance';
import * as B from '../src/game/balance';
import { carLoads } from '../src/game/cars';
import { buildEnergyDemo, buildFarmDemo } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

/** A bare train with these cars and this freight aboard (no route: just the cars). */
function cars(g: Game, consist: string[], freight: [B.Cargo, number][]): Train {
  const t = { consist, pax: 0, riders: [], freight: freight.map(([cargo, n]) => ({ cargo, n, to: 0, ride: 0, from: 0 })) } as unknown as Train;
  g.syncCars(t);
  return t;
}

describe('boxcars and gondolas', () => {
  it('a cargo fills the cars built for it first, then general cars, freeing them when unloaded', () => {
    seedRandom(1);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const box = B.carById('boxcar').carries!;
    // 40 tons of grain: the grain car's 30, then a boxcar for the rest; the other boxcar is free.
    const t = cars(g, ['boxcar', 'grain', 'boxcar'], [['grain', 40]]);
    expect(t.carLoad!.filter((c) => c === 'grain').length).toBe(1);
    expect(g.freightCap(t, 'grain', false)).toBe(30 + box.grain!);
    expect(g.freightCap(t, 'grain')).toBe(30 + 2 * box.grain!);
    expect(g.freightCap(t, 'furniture')).toBe(box.furniture);
    expect(g.freightCap(t, 'coal')).toBe(0);
    // Furniture comes aboard: the free boxcar takes it.
    t.freight.push({ cargo: 'furniture', n: 20, to: 0, ride: 0, from: 0 });
    g.syncCars(t);
    expect(t.carLoad!.filter((c) => c === 'furniture').length).toBe(1);
    expect(g.freightCap(t, 'grain')).toBe(30 + box.grain!); // no free boxcar left
    // Most of the grain comes off: the grain car holds what's left, its boxcar is free again.
    t.freight[0].n = 12;
    g.syncCars(t);
    expect(t.carLoad!.filter((c) => c === 'grain').length).toBe(0);
    expect(g.freightCap(t, 'grain')).toBe(30 + box.grain!);
    // Each car's load, as drawn: grain car 12/30, a boxcar with 20 furniture, one empty.
    const loads = carLoads(t);
    expect(loads[1]).toEqual({ load: 'grain', n: 12, cap: 30 });
    expect(loads.filter((c) => c.load === 'furniture')[0].n).toBe(20);
    expect(loads.filter((c) => c.load === null).length).toBe(1);
  });

  it('gondolas haul coal from the mine, and their costs go down to coal', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    buildEnergyDemo(g);
    const coal = [...g.trains.values()].find((x) => x.consist.includes('coal'))!;
    g.money += 1e6;
    const t = g.buyTrain(coal.stops.slice(), 'mogul', ['gondola', 'gondola', 'gondola'])!;
    let sawSet = false;
    for (let d = 0; d < 180; d++) { g.tick(1); if (t.carLoad?.some((c) => c === 'coal')) sawSet = true; }
    expect(sawSet).toBe(true);
    const row = addUp(monthsIn(g.books, 'all')).trains.get(t.id)!;
    expect(row.by.get('coal')!.fares).toBeGreaterThan(0);
    // Months it only ran back empty still go down to coal: that's what the trip was for.
    expect(row.by.has('empty')).toBe(false);
    // The upkeep all accounted for, by what the cars carried.
    expect([...row.by.values()].reduce((a, b) => a + b.upkeep, 0)).toBeCloseTo(row.upkeep, 0);
  });

  it('boxcars carry grain from a farm, a little less than grain cars would', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    buildFarmDemo(g);
    const grain = [...g.trains.values()].find((x) => x.consist.includes('grain'))!;
    g.money += 1e6;
    const t = g.buyTrain(grain.stops.slice(), 'mogul', ['boxcar', 'boxcar'])!;
    let most = 0;
    for (let d = 0; d < 150; d++) { g.tick(1); most = Math.max(most, g.aboard(t, 'grain')); }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(2 * B.carById('boxcar').carries!.grain! + 1e-6);
  });
});
