import { describe, it, expect } from 'vitest';
import { generateWorld } from '../src/world/worldgen';
import { townRadius } from '../src/world/worldgen';
import { Scatter } from '../src/render/scatter';
import { TownHouses, housesFor, storeysFor } from '../src/render/townHouses';

describe('town buildings', () => {
  it('a bigger town has more houses, and taller ones in the middle', () => {
    expect(housesFor(2000)).toBeLessThan(housesFor(8000));
    expect(storeysFor(2000, 1, 0.99)).toBe(1);
    expect(storeysFor(10000, 1, 0)).toBeGreaterThanOrEqual(3);
    expect(storeysFor(10000, 0, 0)).toBe(1);
    expect(storeysFor(1e6, 1, 0.99)).toBeLessThanOrEqual(5);
  });

  it('builds new houses and storeys as a town grows, never fewer', () => {
    const w = generateWorld({ kind: 'region', regionId: 'valley', seed: 42 });
    const sc = new Scatter();
    const th = new TownHouses(w, w.hm, sc);
    const t = w.towns[0];
    const count = () => sc.group.children.reduce((a, m) => a + (m as unknown as { count: number }).count, 0) / 2;
    const before = count();
    t.pop *= 2; t.radius = townRadius(t.pop);
    th.update();
    for (let i = 0; i < 100; i++) th.frame(0.1);
    const after = count();
    expect(after - before).toBeGreaterThan(housesFor(t.pop) - housesFor(t.pop / 2) - 3);
    t.pop /= 2;
    th.update();
    expect(count()).toBe(after);
  });
});
