import { describe, it, expect, beforeAll } from 'vitest';
import { isFarm } from '../src/game/industry';
import { addUp, monthsIn } from '../src/game/finance';
import { serialize, restore } from '../src/game/save';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { demoGame, seedRandom } from './helpers';
import { buildFarmDemo, buildEnergyDemo } from '../src/dev/farmDemo';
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

describe('a train split by what it carries', () => {
  it('each kind of car its fares and its share of the costs, adding up to the train', () => {
    seedRandom(5);
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'normal');
    buildFarmDemo(g);
    // A mixed train on the grain line: people and grain.
    const grain = [...g.trains.values()].find((t) => t.consist.includes('grain'))!;
    g.money += 1e6;
    const t = g.buyTrain(grain.stops.slice(), 'mogul', ['pax', 'pax', 'grain', 'grain'])!;
    for (let d = 0; d < 150; d++) g.tick(1);
    const all = addUp(monthsIn(g.books, 'all'));
    const row = all.trains.get(t.id)!;
    expect([...row.by.keys()].sort()).toEqual(['grain', 'pax']);
    // (The passenger cars show up even having earned nothing: their costs are booked.)
    const sum = (k: 'fares' | 'upkeep') => [...row.by.values()].reduce((a, b) => a + b[k], 0);
    expect(sum('fares')).toBeCloseTo(row.fares, -1);
    expect(sum('upkeep')).toBeCloseTo(row.upkeep, 0);
    expect(row.by.get('grain')!.fares).toBeGreaterThan(0);
    // The line runs from a freight stop to one town: no one to carry, so the passenger cars only cost.
    expect(row.by.get('pax')!.fares).toBe(0);
    expect(row.by.get('pax')!.profit).toBeLessThan(0);
    // Engine shared by car, so two cars each; passenger cars cost a little more to keep than grain cars.
    const pax = row.by.get('pax')!.upkeep, grainUp = row.by.get('grain')!.upkeep;
    expect(pax).toBeGreaterThan(grainUp);
    expect(pax / row.upkeep).toBeGreaterThan(0.5);
    expect(pax / row.upkeep).toBeLessThan(0.6);
  });
});

describe('empty miles', () => {
  it('a coal train runs loaded one way and empty back, and says so', () => {
    seedRandom(5);
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'normal');
    buildEnergyDemo(g);
    const t = [...g.trains.values()].find((x) => x.consist.includes('coal'))!;
    for (let d = 0; d < 200; d++) g.tick(1);
    const row = addUp(monthsIn(g.books, 'all')).trains.get(t.id)!;
    expect(row.miles).toBeGreaterThan(0);
    const loaded = row.full / row.miles;
    expect(loaded).toBeGreaterThan(0.05); // a mine on poor ground fills little of three hoppers
    expect(loaded).toBeLessThan(0.6);
    // The leg back from town to the mine: hoppers empty.
    const empty = g.emptyLegs(t);
    expect(empty.some((e) => e.car === 'coal' && e.fill < 0.05)).toBe(true);
  });
});

describe('farms, plants and venues in the books', () => {
  it('each is listed by name with what it sold and cost, adding up to the statement', () => {
    seedRandom(5);
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T');
    g.money = 1e8;
    buildEnergyDemo(g);
    buildFarmDemo(g);
    while (g.day < 150) g.tick(0.25);
    const all = addUp(monthsIn(g.books, 'all'));
    expect(g.industries.size).toBeGreaterThan(0);
    expect(all.industries.size).toBe(g.industries.size);
    for (const id of all.industries.keys()) expect(g.books.industries?.[id]?.name).toMatch(/, /);
    let income = 0, costs = 0;
    for (const v of all.industries.values()) { income += v.income; costs += v.costs; }
    expect(all.own).toBeGreaterThan(0);
    expect(all.own).toBeLessThanOrEqual(all.goods + 1e-6);
    expect(income).toBeCloseTo(all.own + all.tickets, 4);
    expect(costs).toBeCloseTo(all.upkeep.industries + all.upkeep.supplies, 4);
    // Raw goods your farms sent your plants: a sale for each farm, a cost for each plant, cancelling out.
    let sold = 0, bought = 0, profit = 0;
    for (const v of all.industries.values()) { sold += v.sold; bought += v.bought; profit += v.profit; }
    expect(sold).toBeGreaterThan(0);
    expect(sold).toBeCloseTo(bought, 4);
    expect(profit).toBeCloseTo(income - costs, 4);
    for (const [id, v] of all.industries) {
      const ind = g.industries.get(id);
      if (ind && isFarm(ind)) expect(v.bought).toBe(0);
      if (ind && !isFarm(ind)) expect(v.sold).toBe(0);
    }
    // A farm that ships to your plants now shows a profit on it.
    expect([...all.industries].some(([id, v]) => isFarm(g.industries.get(id)!) && v.sold > 0 && v.profit > 0)).toBe(true);
    // Demolished: still in the books, marked gone.
    const id = [...g.industries.keys()][0];
    g.removeIndustry(id);
    expect(g.books.industries?.[id]?.gone).toBe(true);
  });
});
