import { describe, it, expect } from 'vitest';
import { demoGame, doubleAll, longLine, newGame, seedRandom } from '../helpers';

describe('deadlocks', () => {
  it('are flagged, and selling a train clears one', () => {
    seedRandom(1);
    const g = demoGame(1, { money: 1e8 });
    doubleAll(g);
    const st = [...g.stations.keys()];
    // More trains than two short double-track stations can pass: bought as platforms free up.
    let i = 0;
    while (g.day < 40) {
      if (g.trains.size < 6) g.buyTrain(i++ % 2 ? [st[0], st[1]] : [st[1], st[0]]);
      g.tick(0.25);
    }
    const stuck = [...g.trains.values()].filter((t) => t.deadlock);
    expect(stuck.length).toBeGreaterThan(1);
    const earned = () => [...g.trains.values()].reduce((a, t) => a + t.earnings, 0);
    g.sellTrain(stuck[0].id);
    const e0 = earned();
    while (g.day < 200) g.tick(0.25);
    expect(earned() - e0).toBeGreaterThan(1000);
    expect([...g.trains.values()].filter((t) => t.deadlock)).toHaveLength(0);
  });

  it.each([[false, 4], [true, 4], [true, 5]] as const)('with enough platforms, busy lines keep moving (middle station: %s, %i trains)', (mid, n) => {
    const routes = (st: number[]) => (mid ? [[st[0], st[1]], [st[1], st[0]], [st[0], st[2], st[1]], [st[1], st[2]], [st[2], st[0]], [st[0], st[1]]] : [[st[0], st[1]], [st[1], st[0]]]);
    for (let seed = 1; seed <= 4; seed++) {
      seedRandom(seed);
      const g = newGame(undefined, 1e8);
      const st = longLine(g, 35, mid);
      doubleAll(g);
      for (const s of st) g.addPlatformTrack(s);
      const rs = routes(st);
      for (let i = 0; i < n; i++) g.buyTrain(rs[i % rs.length]);
      let at400 = 0;
      while (g.day < 600) { g.tick(0.25); if (Math.abs(g.day - 400) < 0.13) at400 = [...g.trains.values()].reduce((a, t) => a + t.earnings, 0); }
      const at600 = [...g.trains.values()].reduce((a, t) => a + t.earnings, 0);
      expect(at600 - at400, `seed ${seed} jammed`).toBeGreaterThan(1000);
    }
  });
  it('a double-track freight stop takes extra platform tracks, and trains use them', () => {
    seedRandom(2);
    const g = newGame(undefined, 1e8);
    const st = longLine(g, 35, false);
    doubleAll(g);
    const stop = g.stations.get(st[0])!;
    stop.freight = true; // a freight stop at one end
    expect(g.addPlatformTrack(stop.id)).toBe(true);
    expect(g.stationTracks(stop)).toBe(3);
    g.addPlatformTrack(st[1]);
    for (let i = 0; i < 6; i++) g.buyTrain(i % 2 ? [st[0], st[1]] : [st[1], st[0]], 'light', ['grain']);
    let third = false;
    while (g.day < 300) { g.tick(0.25); if ([...g.trains.values()].some((t) => t.state !== 'running' && t.at.station === stop.id && t.slotAt === 2)) third = true; }
    expect(third).toBe(true);
    expect([...g.trains.values()].filter((t) => t.deadlock)).toHaveLength(0);
  });
});
