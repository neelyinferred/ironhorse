import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { addUp, monthsIn } from '../src/game/finance';
import * as B from '../src/game/balance';
import { buildEnergyDemo } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

type Inside = { updateOrders(): void };

/** The energy demo: a coal line from a mine to a gasworks town, and a timber line. */
function demo() {
  seedRandom(5);
  const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
  buildEnergyDemo(g);
  const coal = [...g.trains.values()].find((x) => x.consist.includes('coal'))!;
  const town = coal.stops.map((id) => g.stations.get(id)!).find((s) => s.towns.length)!;
  return { g, coal, townId: town.towns[0] };
}

describe('town orders', () => {
  it('a served town orders something you make, sized by what you make', () => {
    const { g } = demo();
    const rnd = Math.random;
    Math.random = () => 0; // post one now, the first choice
    try { (g as unknown as Inside).updateOrders(); } finally { Math.random = rnd; }
    expect(g.orders.length).toBe(1);
    const o = g.orders[0];
    const served = [...g.stations.values()].filter((s) => !s.freight).flatMap((s) => s.towns);
    expect(served).toContain(o.town);
    expect(g.orderable(g.world.towns[o.town - 1]).map((x) => x.good)).toContain(o.good);
    expect(o.want).toBeGreaterThanOrEqual(40);
    expect(o.bonus).toBeGreaterThan(B.ORDER_BASE);
    expect(o.due - o.posted).toBeGreaterThanOrEqual(B.ORDER_MONTHS[0] * 30);
  });

  it('coal delivered by train fills an order, and the bonus is paid', () => {
    const { g, townId } = demo();
    g.orders.push({ id: 999, town: townId, good: 'coal', want: 60, got: 0, bonus: 12_000, posted: g.day, due: g.day + 300 });
    const before = g.money;
    let filled = false;
    for (let d = 0; d < 200 && !filled; d++) { g.tick(1); filled = !g.orders.some((o) => o.id === 999); }
    expect(filled).toBe(true);
    const tot = addUp(monthsIn(g.books, 'all'));
    expect(tot.bonuses).toBe(12_000);
    expect(g.money).toBeGreaterThan(before);
    expect(tot.income).toBeGreaterThanOrEqual(tot.bonuses);
  });

  it('an order not filled in time lapses quietly', () => {
    const { g, townId } = demo();
    g.orders.push({ id: 998, town: townId, good: 'furniture', want: 5000, got: 0, bonus: 50_000, posted: g.day, due: g.day + 40 });
    for (let d = 0; d < 75; d++) g.tick(1);
    expect(g.orders.some((o) => o.id === 998)).toBe(false);
    expect(addUp(monthsIn(g.books, 'all')).bonuses).toBe(0);
  });
});
