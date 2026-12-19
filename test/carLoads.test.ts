import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { buildFarmDemo } from '../src/dev/farmDemo';
import { seedRandom } from './helpers';

describe('what each car carries', () => {
  it('adds up to what is aboard, fills freight cars front to back, and spreads passengers over the coaches', () => {
    seedRandom(4);
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    buildFarmDemo(g);
    let checked = 0;
    for (let d = 0; d < 120; d++) {
      g.tick(0.5);
      for (const t of g.trains.values()) {
        const cars = g.carLoads(t);
        expect(cars.length).toBe(t.consist.length);
        for (const c of cars) { expect(c.n).toBeGreaterThanOrEqual(0); expect(c.n).toBeLessThanOrEqual(c.cap + 1e-6); }
        const pax = cars.filter((c) => c.cargo === 'pax');
        if (pax.length) expect(pax.reduce((a, c) => a + c.n, 0)).toBeCloseTo(t.pax, 6);
        for (const cargo of B.CARGOS) {
          const mine = cars.filter((c) => c.cargo === cargo);
          expect(mine.reduce((a, c) => a + c.n, 0)).toBeCloseTo(Math.min(g.aboard(t, cargo), mine.reduce((a, c) => a + c.cap, 0)), 6);
          // Front to back: no car has a load while one ahead of it has room.
          for (let i = 1; i < mine.length; i++) if (mine[i].n > 1e-6) expect(mine[i - 1].n).toBeCloseTo(mine[i - 1].cap, 6);
          if (mine.some((c) => c.n > 0)) checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
