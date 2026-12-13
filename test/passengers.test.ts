import { describe, it, expect, beforeEach } from 'vitest';
import type { Station, Train } from '../src/game/game';
import type { Endpoint } from '../src/game/track';
import { demoGame, newGame, seedRandom } from './helpers';

describe('where passengers want to go', () => {
  beforeEach(() => seedRandom(1));

  it('follows town size, not route order, and favours a growing town', () => {
    const g = newGame();
    const towns = [...g.world.towns].sort((a, b) => a.pop - b.pop);
    const pick = [towns[0], towns[towns.length - 1], towns[Math.floor(towns.length / 2)]]; // small, big, middling
    const fake = pick.map((t, i) => ({ id: 100 + i, nodeId: 0, name: t.name, x: t.x, y: 0, z: t.z, dir: null, towns: [t.id], waiting: 0 }) as unknown as Station);
    const home = { ...fake[0], id: 99, name: 'Home', towns: [towns[1].id] } as Station;
    for (const s of [home, ...fake]) g.stations.set(s.id, s);
    const train = { stops: [99, 100, 101, 102], next: 1, at: { station: 99 } } as unknown as Train;
    const share = () => Object.fromEntries(g.destinations(train).map((d) => [d.station, d.share]));
    const before = share();
    expect(before[101]).toBeGreaterThan(before[102]); // the big town draws most
    expect(before[102]).toBeGreaterThan(before[100]); // then the middling one
    // The small town grows 20% over a year: it draws more than it did.
    const small = g.world.towns[pick[0].id - 1];
    small.history = [small.pop];
    for (let m = 1; m <= 12; m++) small.history.push(Math.round(small.pop * (1 + (0.2 * m) / 12)));
    small.pop = small.history[12];
    expect(g.stationGrowth(fake[0]).rate).toBeGreaterThan(0.15);
    expect(share()[100]).toBeGreaterThan(before[100]);
  });

  it('riders get off where they were going, and pay', () => {
    const g = demoGame(1, { bridge: 'truss', minDist: 35 });
    const [p, q] = [...g.stations.values()];
    const near = (n: { x: number; z: number }) => Math.min(Math.hypot(n.x - p.x, n.z - p.z), Math.hypot(n.x - q.x, n.z - q.z));
    const mid = [...g.net.nodes.values()].filter((n) => n.edges.length === 2 && !n.stationId).sort((x, y) => near(y) - near(x))[0];
    g.money += 2e6;
    const c = g.buildStation({ kind: 'node', nodeId: mid.id, x: mid.x, z: mid.z } as Endpoint)!;
    for (const t of [...g.trains.values()]) g.sellTrain(t.id);
    const t = g.buyTrain([p.id, c.id, q.id, c.id], 'mogul', Array(5).fill('pax'))!;
    let arrivals = 0, last = t.state;
    for (let i = 0; i < 4 * 140; i++) {
      g.tick(0.25);
      if (t.state === 'loading' && last === 'running') {
        arrivals++;
        // Nobody still aboard is bound for the station they are standing at.
        expect(t.riders.every((r) => r.to !== t.at.station)).toBe(true);
      }
      last = t.state;
      for (const r of t.riders) expect(t.stops).toContain(r.to);
    }
    expect(arrivals).toBeGreaterThan(4);
    expect(t.earnings).toBeGreaterThan(0);
  });
});
