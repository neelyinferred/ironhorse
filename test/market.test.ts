import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld, type Town, type Market } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { seedRandom, VALLEY } from './helpers';

type Inside = { townTake(t: Town, g: Market, n: number): void; townSurplus(t: Town, g: Market, n: number): void };

describe('prices slide with supply', () => {
  it('a premium when short, a falling price past 100%, never below the floor', () => {
    expect(B.priceFactor(0)).toBeCloseTo(1 + B.PRICE_SCARCE, 6);
    expect(B.priceFactor(1)).toBeCloseTo(1, 6);
    expect(B.priceFactor(1.5)).toBeCloseTo(1 - B.PRICE_GLUT_SLOPE * 0.5, 6);
    expect(B.priceFactor(5)).toBe(B.PRICE_FLOOR);
    for (let r = 0; r < 3; r += 0.1) expect(B.priceFactor(r + 0.1)).toBeLessThanOrEqual(B.priceFactor(r) + 1e-9);
  });

  it('a town flooded with coal pays less for it, and remembers into next month', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const town = g.world.towns[0];
    const want = g.townWant(town, 'coal');
    const fresh = g.marketPrice(town, 'coal');
    expect(fresh).toBeGreaterThan(B.COAL_STORE_PRICE); // none yet: scarce
    // Half way through a month it has had twice what it wants all month.
    while (g.monthFrac() < 0.5) g.tick(0.25);
    const inside = g as unknown as Inside;
    inside.townTake(town, 'coal', want);
    inside.townSurplus(town, 'coal', want);
    expect(g.supplyRatio(town, 'coal')).toBeGreaterThan(1.5);
    expect(g.marketPrice(town, 'coal')).toBeLessThan(B.COAL_STORE_PRICE * 0.7);
    // Into the next month: last month's glut still weighs on the price at first.
    const m = g.date().getUTCMonth();
    while (g.date().getUTCMonth() === m) g.tick(0.25);
    expect(town.supply?.coal).toBeCloseTo(2, 1);
    expect(g.marketPrice(town, 'coal')).toBeLessThan(B.COAL_STORE_PRICE);
    // A month with none: scarce again, so it pays more.
    const m2 = g.date().getUTCMonth();
    while (g.date().getUTCMonth() === m2) g.tick(0.25);
    expect(town.supply?.coal).toBe(0);
    expect(g.marketPrice(town, 'coal')).toBeGreaterThan(B.COAL_STORE_PRICE);
  });
});
