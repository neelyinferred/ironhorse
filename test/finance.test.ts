import { describe, it, expect, beforeAll } from 'vitest';
import { addUp, monthsIn } from '../src/game/finance';
import { serialize, restore } from '../src/game/save';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { demoGame, seedRandom } from './helpers';
import * as B from '../src/game/balance';

describe('the books', () => {
  let g: Game;
  const yearMessages: string[] = [];
  beforeAll(() => {
    seedRandom(3);
    g = demoGame(2);
    g.on((e) => { if (e.type === 'message' && /closed with/.test(e.text)) yearMessages.push(e.text); });
    let sold = false;
    while (g.day < 800) {
      g.tick(0.1);
      if (!sold && g.day > 200) { g.sellTrain([...g.trains.values()][0].id); sold = true; }
      if (Math.abs(g.day - 100) < 0.05) { g.borrow(); g.borrow(); }
      if (Math.abs(g.day - 500) < 0.05) g.repay();
    }
  });

  it('balance: starting cash + income − expenses + borrowed − repaid = cash in hand', () => {
    const all = addUp(monthsIn(g.books, 'all'));
    expect(all.borrowed).toBe(2 * B.LOAN_STEP);
    expect(all.repaid).toBe(B.LOAN_STEP);
    expect(all.interest).toBeGreaterThan(0);
    expect(g.books.startCash + all.profit + all.borrowed - all.repaid).toBeCloseTo(g.money, 0);
    expect(g.debt).toBe(B.LOAN_STEP);
  });

  it('fares add up the same by train, by station and by route', () => {
    const all = addUp(monthsIn(g.books, 'all'));
    const sum = (xs: Iterable<number>) => [...xs].reduce((a, b) => a + b, 0);
    expect(all.fares).toBeGreaterThan(0);
    expect(sum([...all.trains.values()].map((t) => t.fares))).toBeCloseTo(all.fares, 0);
    expect(sum(all.stations.values())).toBeCloseTo(all.fares, -1);
    expect(sum(all.routes.values())).toBeCloseTo(all.fares, -1);
    expect(sum([...all.trains.values()].map((t) => t.upkeep))).toBeCloseTo(all.upkeep.engines + all.upkeep.cars, 0);
  });

  it('keeps a page per month, and the periods split them up', () => {
    expect(g.books.months.length).toBe(g.monthIndex());
    const yearSum = addUp(monthsIn(g.books, 'year')).profit + addUp(monthsIn(g.books, 'lastYear')).profit;
    const older = addUp(g.books.months.filter((m) => Math.floor(m.i / 12) < Math.floor(g.books.open.i / 12) - 1)).profit;
    expect(yearSum + older).toBeCloseTo(addUp(monthsIn(g.books, 'all')).profit, 0);
  });

  it('marks a sold train and counts its refund as a sale', () => {
    const sold = Object.values(g.books.trains).filter((t) => t.sold);
    expect(sold).toHaveLength(1);
    expect(addUp(monthsIn(g.books, 'all')).sales).toBeGreaterThan(0);
  });

  it('closes each year with a message', () => {
    expect(yearMessages.length).toBe(Math.floor(g.monthIndex() / 12));
    expect(yearMessages[0]).toMatch(/^1830 closed with a (profit|loss)/);
  });

  it('survives saving and loading unchanged', () => {
    const d = JSON.parse(JSON.stringify(serialize(g, '1')));
    const g2 = new Game(generateWorld(d.config), 'Test Co.');
    restore(g2, d);
    expect(JSON.stringify(g2.books)).toBe(JSON.stringify(g.books));
  });
});
