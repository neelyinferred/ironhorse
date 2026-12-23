import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { buildSteelDemo } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

const inYear = (g: Game, year: number) => { g.day = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

function steel() {
  seedRandom(4);
  const g = new Game(generateWorld(VALLEY), 'T');
  inYear(g, 1860);
  buildSteelDemo(g);
  g.money += 1e6;
  for (let d = 0; d < 60; d++) g.tick(1);
  const mill = [...g.industries.values()].find((i) => i.kind === 'steelmill')!;
  const mine = [...g.industries.values()].find((i) => i.kind === 'ironmine')!;
  return { g, mill, mine, town: g.world.towns[mill.town! - 1] };
}

/** A spot in the town where a steel mill could go, other than where it stands. */
function newSpot(g: Game, ind: ReturnType<typeof steel>['mill'], upgrade = false) {
  const t = g.world.towns[ind.town! - 1];
  for (let r = 1; r < t.radius + 2.5; r += 0.5) for (let a = 0; a < 24; a++) {
    const x = t.x + Math.cos(a / 24 * Math.PI * 2) * r, z = t.z + Math.sin(a / 24 * Math.PI * 2) * r;
    if (Math.hypot(x - ind.x, z - ind.z) < 2) continue;
    if (g.moveSite(ind, x, z, 0, upgrade).ok) return { x, z };
  }
  return null;
}

describe('moving farms and plants', () => {
  it('a plant moves with its stock, record and grown size, for a share of its cost', () => {
    const { g, mill } = steel();
    const spot = newSpot(g, mill)!;
    expect(spot).toBeTruthy();
    const before = { stock: mill.stock, out: mill.out, history: mill.history.length, rate: mill.rate, money: g.money, town: mill.town };
    expect(g.moveIndustry(mill.id, spot.x, spot.z, 0)).toBe(true);
    expect([mill.x, mill.z]).toEqual([spot.x, spot.z]);
    expect(mill.stock).toBe(before.stock);
    expect(mill.history.length).toBe(before.history);
    expect(mill.rate).toBe(before.rate);
    expect(mill.town).toBe(before.town);
    expect(before.money - g.money).toBe(Math.round(B.industryById('steelmill').cost * B.MOVE_COST));
  });

  it('it can go where it would fit, but not on top of itself being counted as in the way', () => {
    const { g, mill } = steel();
    // Its own spot is fine for a move (it isn't in its own way).
    expect(g.moveSite(mill, mill.x, mill.z, mill.rot).ok).toBe(true);
    // Not onto track.
    const e = [...g.net.edges.values()][0], p = e.pts[Math.floor(e.pts.length / 2)];
    expect(g.moveSite(mill, p.x, p.z, 0).why).toMatch(/Track|close|town/);
  });

  it('a mine moved to other land digs what that land gives', () => {
    const { g, mine } = steel();
    const d = g.world.deposits.find((x) => x.kind === 'ore')!;
    let moved = false;
    for (let r = 2; r < 14 && !moved; r += 0.5) for (let a = 0; a < 16 && !moved; a++) {
      const x = d.x + Math.cos(a) * r, z = d.z + Math.sin(a) * r;
      const s = g.moveSite(mine, x, z, 0);
      if (s.ok && Math.hypot(x - mine.x, z - mine.z) > 3) { expect(g.moveIndustry(mine.id, x, z, 0)).toBe(true); expect(mine.rate).toBeCloseTo(s.rate!); moved = true; }
    }
    expect(moved).toBe(true);
  });

  it('move and upgrade: rebuilt at the bigger size somewhere with room, for both costs', () => {
    const { g, mill } = steel();
    const spot = newSpot(g, mill, true)!;
    expect(spot).toBeTruthy();
    const rate = mill.rate, money = g.money;
    expect(g.moveIndustry(mill.id, spot.x, spot.z, 0, true)).toBe(true);
    expect(mill.level).toBe(2);
    expect(mill.rate).toBeCloseTo(rate * B.PLANT_UPGRADE_FACTOR);
    expect(money - g.money).toBe(Math.round(B.industryById('steelmill').cost * B.MOVE_COST) + B.industryById('steelmill').cost);
    // Where it now stands it has the room an upgraded plant needs (for a later move, at its size).
    expect(g.moveSite(mill, mill.x, mill.z, mill.rot).ok).toBe(true);
  });

  it('a plant stays in a town, one of a kind per town', () => {
    const { g, mill } = steel();
    expect(g.moveSite(mill, 2, 2, 0).ok).toBe(false);
  });
});
