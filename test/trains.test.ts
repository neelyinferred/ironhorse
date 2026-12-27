import { describe, it, expect, beforeEach } from 'vitest';
import { Game } from '../src/game/game';
import type { Endpoint } from '../src/game/track';
import { demoGame, seedRandom } from './helpers';

describe('refitting a train', () => {
  beforeEach(() => seedRandom(1));

  it('upgrades at the next station, refuses downgrades, refunds removed cars', () => {
    const g = demoGame(1, { money: 1e6 }); // room for the extra train after the demo line's bridges
    const t = [...g.trains.values()][0];
    expect(g.changeConsist(t.id, 'light', Array(5).fill('pax'))).toBe(false); // too many cars for a light engine
    const cost = g.changeCost(t, 'mogul', Array(5).fill('pax'));
    expect(cost).toBeGreaterThan(0);
    const before = g.money;
    expect(g.changeConsist(t.id, 'mogul', Array(5).fill('pax'))).toBe(true);
    expect(before - g.money).toBe(cost);
    for (let i = 0; i < 200; i++) g.tick(0.1);
    expect(t.engine).toBe('mogul');
    expect(t.cars).toBe(5);
    expect(t.pending).toBeNull();
    expect(g.changeConsist(t.id, 'light', ['pax'])).toBe(false); // no downgrades
    const b2 = g.money;
    expect(g.changeConsist(t.id, 'mogul', Array(3).fill('pax'))).toBe(true);
    for (let i = 0; i < 200; i++) g.tick(0.1);
    expect(g.money).toBeGreaterThan(b2); // two cars sold back (and fares meanwhile)
    const [s1, s2] = [...g.stations.values()];
    const heavy = g.buyTrain([s2.id, s1.id], 'consolidation', Array(8).fill('pax'))!;
    expect(heavy.capacity).toBeGreaterThan(t.capacity);
    for (let i = 0; i < 1200; i++) g.tick(0.1);
    for (const x of g.trains.values()) expect(x.earnings).toBeGreaterThan(0);
  });
});

describe('editing a route', () => {
  beforeEach(() => seedRandom(1));

  it('takes effect while running, cleans up bad stops and survives a station being removed', () => {
    const g = demoGame(1, { bridge: 'truss', minDist: 35, money: 1e6 });
    const [s1, s2] = [...g.stations.values()];
    const t = [...g.trains.values()][0];
    const near = (n: { x: number; z: number }) => Math.min(Math.hypot(n.x - s1.x, n.z - s1.z), Math.hypot(n.x - s2.x, n.z - s2.z));
    const mid = [...g.net.nodes.values()].filter((n) => n.edges.length === 2 && !n.stationId).sort((p, q) => near(q) - near(p))[0];
    const s3 = g.buildStation({ kind: 'node', nodeId: mid.id, x: mid.x, z: mid.z } as Endpoint)!;
    for (let i = 0; i < 3; i++) g.tick(1);
    expect(g.setRoute(t.id, [s1.id, s3.id, s2.id, s3.id])).toBe(true);
    const called = new Set<number>();
    for (let i = 0; i < 400; i++) { g.tick(0.1); if (t.state === 'loading' && t.at.station !== null) called.add(t.at.station); }
    expect(called.has(s3.id)).toBe(true); // it calls at the new stop
    expect(Game.cleanStops([s1.id, s1.id, s2.id, s1.id])).toEqual([s1.id, s2.id]);
    expect(g.setRoute(t.id, [s1.id])).toBe(false); // a route needs two stops
    const earned = t.earnings;
    g.removeStation(s3.id);
    expect(t.stops).not.toContain(s3.id);
    for (let i = 0; i < 120; i++) g.tick(0.5);
    expect(t.earnings).toBeGreaterThan(earned);
  });
});

describe('waiting for a full load', () => {
  it('leaves full when told to wait, and earns', () => {
    for (const full of [false, true]) {
      seedRandom(1);
      const g = demoGame(1);
      const t = [...g.trains.values()][0];
      g.setStopMode(t.id, 0, full); g.setStopMode(t.id, 1, full);
      const departures: number[] = [];
      let last = t.state;
      for (let i = 0; i < 1600; i++) {
        g.tick(0.25);
        if (t.state === 'running' && last !== 'running') departures.push(t.pax / t.capacity);
        last = t.state;
      }
      expect(t.earnings).toBeGreaterThan(0);
      // Leaving the first station (empty, before any riders) aside, a waiting train always leaves full.
      if (full) expect(departures.slice(1).every((f) => f > 0.999)).toBe(true);
    }
  });
});
