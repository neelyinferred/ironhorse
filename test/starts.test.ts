import { describe, it, expect } from 'vitest';
import * as B from '../src/game/balance';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import { VALLEY, seedRandom } from './helpers';
import type { Endpoint } from '../src/game/track';

// Valley, variation 1: the nearest towns have no river between them.
const fresh = (start: string) => { seedRandom(4); return new Game(generateWorld({ ...VALLEY, seed: 1 } as typeof VALLEY), 'Test Co.', start); };

/** The nearest two towns at least 15 apart, joined by track in 8-unit pieces, two stations and a light engine with one car. */
function smallLine(g: Game): boolean {
  const towns = g.world.towns;
  let best: { a: (typeof towns)[0]; b: (typeof towns)[0]; d: number } | null = null;
  for (const a of towns) for (const b of towns) {
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (a.id < b.id && d > 15 && (!best || d < best.d)) best = { a, b, d };
  }
  if (!best) return false;
  const { a, b, d } = best;
  const steps = Math.ceil(d / 8);
  let start: Endpoint = { kind: 'free', x: a.x + 1, z: a.z + 1 } as Endpoint;
  const nodes: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const end = { kind: 'free', x: a.x + 1 + (b.x - a.x) * (i / steps), z: a.z + 1 + (b.z - a.z) * (i / steps) } as Endpoint;
    const id = g.buildTrack(start, end, g.net.plan(start, end, 'trestle'));
    if (id === null) return false;
    if (!nodes.length) nodes.push([...g.net.nodes.keys()][0]);
    nodes.push(id);
    const n = g.net.nodes.get(id)!;
    start = { kind: 'node', nodeId: id, x: n.x, z: n.z } as Endpoint;
  }
  const [s1, s2] = [nodes[0], nodes[nodes.length - 1]].map((id) => { const n = g.net.nodes.get(id)!; return g.buildStation({ kind: 'node', nodeId: n.id, x: n.x, z: n.z } as Endpoint); });
  if (!s1 || !s2) return false;
  return !!g.buyTrain([s1.id, s2.id], 'light', ['pax']);
}

const firstTrain = (g: Game) => [...g.trains.values()][0];

describe('difficulty', () => {
  it('every level starts with the same cash, and the books begin there', () => {
    for (const s of B.STARTS) {
      const g = fresh(s.id);
      expect(g.money).toBe(B.START_CASH);
      expect(g.books.startCash).toBe(B.START_CASH);
      expect(g.start).toBe(s.id);
    }
  });

  it('harder levels cost more to run and to borrow, in order', () => {
    const costs = B.STARTS.map((s) => s.costs), rates = B.STARTS.map((s) => s.rate);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
    expect(rates).toEqual([...rates].sort((a, b) => a - b));
    expect(B.startById('normal')!.costs).toBe(1);
    const easy = fresh('easy'), hard = fresh('tycoon');
    expect(easy.costScale()).toBeLessThan(1);
    expect(hard.costScale()).toBeGreaterThan(1);
    expect(hard.interestRate()).toBeGreaterThan(fresh('normal').interestRate());
    expect(easy.interestRate()).toBeLessThan(fresh('normal').interestRate());
  });

  it('the same train costs more to run on a harder level', () => {
    const run = (id: string) => { const g = fresh(id); expect(smallLine(g)).toBe(true); const c = g.trainCosts(firstTrain(g), 30); return c.eng + c.cars; };
    const [e, n, t] = [run('easy'), run('normal'), run('tycoon')];
    expect(e).toBeLessThan(n);
    expect(t).toBeGreaterThan(n);
    expect(t / n).toBeCloseTo(B.startById('tycoon')!.costs, 1);
  });

  it('the level is saved', () => {
    const g = fresh('hard');
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
    restore(h, JSON.parse(json));
    expect(h.start).toBe('hard');
    expect(h.costScale()).toBe(g.costScale());
  });
});

describe('running costs', () => {
  it('a train pays by the mile as well as by the month', () => {
    const g = fresh('normal');
    expect(smallLine(g)).toBe(true);
    const t = firstTrain(g), e = B.engineById(t.engine);
    const idle = g.trainCosts(t, 0), busy = g.trainCosts(t, 30);
    expect(idle.eng).toBe(e.upkeep);
    expect(busy.eng - idle.eng).toBe(e.perMile * 30);
    expect(busy.cars - idle.cars).toBe(B.CAR_PER_MILE * 30 * t.consist.length);
  });

  it('the month closes on the miles actually run', () => {
    const g = fresh('normal');
    expect(smallLine(g)).toBe(true);
    for (let d = 0; d < 40; d++) g.tick(1);
    const t = firstTrain(g);
    expect(t.lastRun).toBeDefined();
    expect(t.lastRun!.miles).toBeGreaterThan(0);
  });

  it('engines cost more as they age, until an overhaul makes them as good as new', () => {
    const g = fresh('normal');
    expect(smallLine(g)).toBe(true);
    const t = firstTrain(g);
    const fresh30 = g.trainCosts(t, 30).eng;
    g.day += 12 * B.DAYS_PER_YEAR;
    expect(g.engineAge(t)).toBeCloseTo(12, 5);
    expect(g.trainCosts(t, 30).eng).toBeGreaterThan(fresh30 * 1.3);
    expect(B.breakdownChance(12)).toBeGreaterThan(0);
    expect(B.breakdownChance(3)).toBe(0);
    g.money = 1_000_000;
    const before = g.money, cost = g.overhaulCost(t);
    expect(g.overhaulEngine(t.id)).toBe(true);
    expect(g.money).toBe(before - cost);
    // A moving train is booked for its next station; one standing at a station goes in now.
    if (t.overhaul) { for (let d = 0; d < 60 && !t.shop; d++) g.tick(1); }
    expect(t.shop?.why).toBe('overhaul');
    expect(g.engineAge(t)).toBeLessThan(0.2);
    expect(g.trainCosts(t, 30).eng).toBe(fresh30);
    expect(g.overhaulEngine(t.id)).toBe(false); // already in the shops
  });

  it('old engines break down now and then, young ones never do', () => {
    expect(B.breakdownChance(B.BREAKDOWN_FROM)).toBe(0);
    expect(B.breakdownChance(100)).toBe(B.BREAKDOWN_MAX);
    expect(B.engineWear(100)).toBe(B.WEAR_MAX);
  });

  it('old track costs more to keep up, and relaying it brings the cost back down', () => {
    const g = fresh('normal');
    expect(smallLine(g)).toBe(true);
    const newCost = g.trackUpkeep();
    expect(g.relayQuote().miles).toBe(0);
    expect(g.relayTrack()).toBe(false);
    g.day += 15 * B.DAYS_PER_YEAR;
    const q = g.relayQuote();
    expect(q.miles).toBeGreaterThan(0);
    expect(q.extra).toBeCloseTo((15 - B.TRACK_WEAR_FROM) * B.TRACK_WEAR, 5);
    expect(g.trackUpkeep()).toBeGreaterThan(newCost * 1.1);
    g.money = 1_000_000;
    expect(g.relayTrack()).toBe(true);
    expect(g.money).toBe(1_000_000 - q.cost);
    expect(g.relayQuote().miles).toBe(0);
    expect(g.trackUpkeep()).toBeCloseTo(newCost, 5);
  });

  it('track age survives a save', () => {
    const g = fresh('normal');
    expect(smallLine(g)).toBe(true);
    g.trackUpkeep(); // stamps the laying date
    g.day += 12 * B.DAYS_PER_YEAR;
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
    restore(h, JSON.parse(json));
    expect(h.relayQuote().miles).toBeCloseTo(g.relayQuote().miles, 5);
  });
});
