import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { buildSteelDemo } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

const inYear = (g: Game, year: number) => { g.day = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

describe('iron and steel', () => {
  it('iron mines and steel mills come in 1856', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T');
    const d = g.world.deposits.find((x) => x.kind === 'ore')!;
    expect(g.industrySite('ironmine', d.x, d.z).why).toMatch(/1856/);
    const t = g.world.towns[0];
    expect(g.industrySite('steelmill', t.x, t.z).why).toMatch(/1856/);
  });

  it('gondolas carry ore to the steel mill; its town buys steel and the rest waits for a train', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1860);
    buildSteelDemo(g);
    const mine = [...g.industries.values()].find((i) => i.kind === 'ironmine');
    const mill = [...g.industries.values()].find((i) => i.kind === 'steelmill');
    expect(mine && mill).toBeTruthy();
    for (let d = 0; d < 120; d++) g.tick(1);
    const sum = (i: typeof mine, k: 'rail' | 'made' | 'eaten') => i!.history.reduce((a, m) => a + (m[k] ?? 0), 0);
    expect(sum(mine, 'rail')).toBeGreaterThan(0);
    expect(sum(mill, 'rail')).toBeGreaterThan(0);
    expect(sum(mill, 'made')).toBeGreaterThan(0);
    expect(sum(mill, 'eaten')).toBeGreaterThan(0); // its town bought steel
    expect(mill!.out ?? 0).toBeGreaterThan(0); // and some waits for a gondola
    const town = g.world.towns[mill!.town! - 1];
    expect(g.townWant(town, 'steel')).toBeCloseTo(town.pop * B.STEEL_PER_POP);
  });

  it('a gondola takes ore out and steel back', () => {
    const gon = B.carById('gondola');
    expect(B.carCap(gon, 'ore')).toBeGreaterThan(0);
    expect(B.carCap(gon, 'steel')).toBeGreaterThan(0);
    expect(B.carFor('steel').id).toBe('gondola');
  });
});

describe('what trains bring', () => {
  it("a station lists what each train drops off there: the ore train brings ore to the mill's town", () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1860);
    buildSteelDemo(g);
    for (let d = 0; d < 90; d++) g.tick(1);
    const t = [...g.trains.values()].find((x) => x.consist.includes('coal'))!;
    const mill = [...g.industries.values()].find((i) => i.kind === 'steelmill')!;
    const town = [...g.stations.values()].find((s) => s.towns.includes(mill.town!) && t.stops.includes(s.id))!;
    expect(g.trainBrings(t, town)).toContain('ore');
    // Long ago doesn't count.
    g.day += B.DROP_RECENT + 60;
    t.freight = []; t.riders = [];
    expect(g.trainBrings(t, town)).toEqual([]);
  });
});
