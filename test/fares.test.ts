import { describe, it, expect, beforeEach } from 'vitest';
import { Game, type Train } from '../src/game/game';
import * as B from '../src/game/balance';
import { demoGame, newGame, longLine, doubleAll, seedRandom } from './helpers';
import type { Endpoint } from '../src/game/track';

const run = (g: Game, days: number) => { const end = g.day + days; while (g.day < end) g.tick(0.25); };

describe('fares', () => {
  beforeEach(() => seedRandom(1));

  it('faster engines charge more: the fastest about 30% over the slowest', () => {
    const f = B.ENGINES.map((e) => B.speedFare(e.id));
    const fastest = Math.max(...f), slowest = Math.min(...f);
    expect(fastest / slowest).toBeGreaterThan(1.25);
    expect(fastest / slowest).toBeLessThan(1.35);
    // Ordered by top speed.
    const byVmax = [...B.ENGINES].sort((a, b) => a.vmax - b.vmax).map((e) => B.speedFare(e.id));
    expect(byVmax).toEqual([...byVmax].sort((a, b) => a - b));
  });

  it('a late train charges less, down to a floor', () => {
    const t = { engine: 'mogul', onTime: 1 } as Train;
    const onTime = Game.fareFactor(t);
    expect(Game.fareFactor({ ...t, onTime: 0.5 })).toBeCloseTo(onTime * 0.5);
    expect(Game.fareFactor({ ...t, onTime: 0.1 })).toBeCloseTo(onTime * B.ON_TIME_MIN);
  });

  it('each stop sat through takes a little off, so an express pays more', () => {
    expect(Game.stopFare(0)).toBe(1);
    expect(Game.stopFare(1)).toBeCloseTo(1 - B.STOP_DISCOUNT);
    expect(Game.stopFare(3)).toBeLessThan(0.9); // an all-stops ride is ~10–15% cheaper
    expect(Game.stopFare(3)).toBeGreaterThanOrEqual(B.STOP_FARE_MIN);
    expect(Game.stopFare(50)).toBe(B.STOP_FARE_MIN);
  });

  it('riders count the stops they sit through', () => {
    const g = demoGame(1, { bridge: 'truss', minDist: 35 });
    const [p, q] = [...g.stations.values()];
    const near = (n: { x: number; z: number }) => Math.min(Math.hypot(n.x - p.x, n.z - p.z), Math.hypot(n.x - q.x, n.z - q.z));
    const mid = [...g.net.nodes.values()].filter((n) => n.edges.length === 2 && !n.stationId).sort((x, y) => near(y) - near(x))[0];
    g.money += 2e6;
    const c = g.buildStation({ kind: 'node', nodeId: mid.id, x: mid.x, z: mid.z } as Endpoint)!;
    for (const t of [...g.trains.values()]) g.sellTrain(t.id);
    const t = g.buyTrain([p.id, c.id, q.id, c.id], 'mogul', Array(5).fill('pax'))!;
    let through = 0;
    for (let i = 0; i < 4 * 140; i++) {
      g.tick(0.25);
      for (const r of t.riders) if ((r.stops ?? 0) > 0) { through++; expect(r.from).not.toBe(t.at.station); }
    }
    expect(through).toBeGreaterThan(0);
  });

  it('a train with the line to itself runs on time', () => {
    const g = demoGame(1);
    run(g, 300);
    for (const t of g.trains.values()) expect(t.onTime).toBeGreaterThan(0.97);
  });

  it('trains held up by each other run late, and double track wins it back', () => {
    const g = newGame(undefined, 1e7);
    const [a, b] = longLine(g, 35, false);
    g.buyTrain([a, b]);
    g.buyTrain([b, a]);
    run(g, 300);
    const trains = [...g.trains.values()];
    for (const t of trains) expect(t.onTime).toBeLessThan(0.85);
    doubleAll(g);
    run(g, 400);
    for (const t of trains) expect(t.onTime).toBeGreaterThan(0.9);
  });
});

describe('dining car', () => {
  it('puts every fare on its train up by DINER_FARE', () => {
    const fares = (fourth: string) => {
      seedRandom(1);
      const g = demoGame(1, { engine: 'mogul' });
      const t = [...g.trains.values()][0];
      // Same length either way (so the same speed and trips): a car that carries nothing on this line, or a diner.
      t.consist = ['pax', 'pax', 'pax', fourth];
      run(g, 240);
      return g.books.months.reduce((a, m) => a + m.fares, 0) + g.books.open.fares;
    };
    const plain = fares('grain'), diner = fares('diner');
    expect(plain).toBeGreaterThan(0);
    expect(diner / plain).toBeCloseTo(1 + B.DINER_FARE, 1);
  });

  it('earns less than a full coach behind three full coaches, and more behind four or more', () => {
    const coach = B.carById('pax'), diner = B.carById('diner');
    // A full coach's fares a month, on a modest line: what each does for the train's profit.
    for (const F of [1_000, 3_000, 8_000]) {
      const gain = (n: number) => B.DINER_FARE * n * F - diner.upkeep;
      expect(gain(3)).toBeLessThan(F - coach.upkeep);
      expect(gain(4)).toBeGreaterThan(F - coach.upkeep);
    }
    expect(B.isPaxCar(diner)).toBe(false);
    expect(B.dinerFare(['pax', 'diner', 'diner'])).toBe(1 + B.DINER_FARE); // one is enough
  });
});
