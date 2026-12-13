import { describe, it, expect, beforeEach } from 'vitest';
import * as B from '../src/game/balance';
import { serialize, restore } from '../src/game/save';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { demoGame, seedRandom } from './helpers';

describe('loans and net worth', () => {
  beforeEach(() => seedRandom(2));

  it('net worth is cash plus what the company owns, less debt', () => {
    const g = demoGame(1);
    const before = g.netWorth();
    expect(g.assets()).toBeGreaterThan(0);
    expect(before).toBeCloseTo(g.money + g.assets() - g.debt, 6);
    // Borrowing moves money, not worth.
    g.borrow();
    expect(g.netWorth()).toBeCloseTo(before, 6);
    // Buying a train swaps cash for a train.
    const ids = [...g.stations.keys()];
    g.buyTrain([ids[0], ids[1]]);
    expect(g.netWorth()).toBeCloseTo(before, 6);
  });

  it('the bank lends up to its limit, dearer the more is owed', () => {
    const g = demoGame(1);
    const limit = g.creditLimit();
    expect(limit).toBeGreaterThanOrEqual(B.CREDIT_MIN);
    const r0 = g.interestRate();
    let n = 0;
    while (g.borrow()) n++;
    expect(n).toBe(Math.floor(limit / B.LOAN_STEP));
    expect(g.debt).toBeLessThanOrEqual(limit);
    expect(g.interestRate()).toBeGreaterThan(r0);
    expect(g.interestRate()).toBeLessThanOrEqual(B.RATE_MAX);
  });

  it('charges interest monthly, and repaying needs the cash', () => {
    const g = demoGame(1);
    g.borrow(); g.borrow();
    const rate = g.interestRate();
    while (g.books.months.length < 1) g.tick(0.25);
    expect(g.books.months[0].interest).toBe(Math.round((2 * B.LOAN_STEP * rate) / 12));
    g.money = 10;
    expect(g.repay()).toBe(false);
    expect(g.debt).toBe(2 * B.LOAN_STEP);
    g.money = 1e6;
    expect(g.repay()).toBe(true);
    expect(g.repay()).toBe(true);
    expect(g.repay()).toBe(false); // nothing left to repay
    expect(g.debt).toBe(0);
  });

  it('debt survives saving and loading', () => {
    const g = demoGame(1);
    g.borrow();
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
    restore(h, JSON.parse(json));
    h.restored();
    expect(h.debt).toBe(B.LOAN_STEP);
    expect(h.netWorth()).toBeCloseTo(g.netWorth(), 0);
  });
});
