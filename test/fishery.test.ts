import { describe, it, expect } from 'vitest';
import { newGame } from './helpers';
import { towardWater, upkeepOf } from '../src/game/industry';
import * as B from '../src/game/balance';

const LAKES = { kind: 'region' as const, regionId: 'lakes', seed: 42 };
const facing = (g: ReturnType<typeof newGame>, x: number, z: number) => { const w = towardWater(g.world, x, z); return Math.atan2(-w.z, w.x); };

describe('fisheries', () => {
  it('stand on the shore, or up the hill with a funicular down to the wharf, for more', () => {
    const g = newGame(LAKES, 1e8);
    let shore = 0, hill: { x: number; z: number; rot: number } | null = null, hills = 0;
    for (let x = 6; x < 154; x += 2) for (let z = 6; z < 154; z += 2) {
      const rot = facing(g, x, z), s = g.industrySite('fishery', x, z, rot);
      if (!s.ok) continue;
      if (s.lift) { hills++; if (!hill || s.lift.rise > 1) hill = { x, z, rot }; } else shore++;
    }
    expect(shore).toBeGreaterThan(0);
    expect(hills).toBeGreaterThan(0);
    const { x, z, rot } = hill!;
    const site = g.industrySite('fishery', x, z, rot);
    expect(site.lift!.len).toBeGreaterThan(B.FISH_SHORE);
    expect(site.lift!.len).toBeLessThanOrEqual(B.LIFT_MAX);
    expect(site.lift!.cost).toBe(B.liftCost(site.lift!.len, site.lift!.rise));
    const money = g.money;
    const ind = g.buildIndustry('fishery', x, z, rot)!;
    expect(ind.lift).toEqual(site.lift);
    expect(money - g.money).toBe(35_000 + site.lift!.cost);
    expect(upkeepOf(ind)).toBe(650 + Math.round(site.lift!.len * B.LIFT_UPKEEP));
  });

  it('turn with [ and ], so long as the wharf still faces the water', () => {
    const g = newGame(LAKES, 1e8);
    let spot: { x: number; z: number; rot: number } | null = null;
    for (let x = 6; x < 154 && !spot; x += 2) for (let z = 6; z < 154 && !spot; z += 2) {
      const rot = facing(g, x, z);
      if (g.industrySite('fishery', x, z, rot).ok && g.industrySite('fishery', x, z, rot + 0.26).ok) spot = { x, z, rot };
    }
    expect(spot).not.toBeNull();
    const back = g.industrySite('fishery', spot!.x, spot!.z, spot!.rot + Math.PI);
    expect(back.ok).toBe(false);
    const ind = g.buildIndustry('fishery', spot!.x, spot!.z, spot!.rot + 0.26)!;
    expect(ind.rot).toBeCloseTo(spot!.rot + 0.26, 6);
  });
});
