import { describe, it, expect } from 'vitest';
import { serialize, restore } from '../src/game/save';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { demoGame, doubleAll, seedRandom } from './helpers';
import type { Endpoint } from '../src/game/track';

/** What should come back identical after a save and load (and stay identical as both run on). */
const state = (g: Game) => ({
  money: Math.round(g.money),
  day: g.day.toFixed(2),
  trains: [...g.trains.values()].map((t) => ({
    state: t.state, d: t.d.toFixed(2), onTime: t.onTime.toFixed(3), pax: t.pax.toFixed(1), earnings: t.earnings, next: t.next, full: t.waitFull,
    holds: t.holds.map((h) => `${h.kind}${h.station}/${h.slot}`).join(','),
  })),
  owners: [...g.blocks.owners.values()].map((m) => [...m.keys()].sort().join(',')).filter(Boolean).sort(),
  waiting: [...g.stations.values()].map((s) => s.waiting.toFixed(2)),
  towns: g.world.towns.slice(0, 3).map((t) => `${t.pop}/${t.history!.length}`),
  tracks: [...g.stations.values()].map((s) => g.stationTracks(s)),
});

function roundTrip(build: () => Game) {
  seedRandom(5);
  const a = build();
  const [t1] = [...a.trains.values()];
  a.setStopMode(t1.id, 1, true);
  for (let i = 0; i < 37 * 4 + 1; i++) a.tick(0.25 + 0.013); // stop mid-trip at an odd time
  const json = JSON.stringify(serialize(a, '1'));
  const b = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
  restore(b, JSON.parse(json));
  b.restored();
  expect(state(b)).toEqual(state(a));
  // Both carry on the same way.
  for (const g of [a, b]) {
    seedRandom(7);
    for (let i = 0; i < 800; i++) g.tick(0.25);
  }
  expect(state(b)).toEqual(state(a));
}

const busyDouble = (platforms: boolean) => () => {
  const a = demoGame(1, { bridge: 'truss', minDist: 35 });
  a.money += 1e7;
  doubleAll(a);
  const far = (e: { pts: { x: number; z: number }[] }) => { const m = e.pts[e.pts.length >> 1]; return Math.min(...[...a.stations.values()].map((s) => Math.hypot(s.x - m.x, s.z - m.z))); };
  const e = [...a.net.edges.values()].sort((x, y) => far(y) - far(x))[0];
  const i = e.pts.length >> 1;
  expect(a.buildCrossover({ kind: 'edge', edgeId: e.id, index: i, x: e.pts[i].x, z: e.pts[i].z } as Endpoint)).toBe(true);
  const ids = [...a.stations.keys()];
  if (platforms) for (const s of ids) a.addPlatformTrack(s);
  a.buyTrain([ids[1], ids[0]]);
  a.buyTrain([ids[0], ids[1]], 'consolidation', Array(8).fill('pax'));
  a.buyTrain([ids[1], ids[0]], 'mogul', ['pax', 'pax', 'pax']);
  return a;
};

describe('save and load', () => {
  it("every train has a colour, the company's first included, and a save that lost one gets one back", () => {
    const g = demoGame(2);
    for (const t of g.trains.values()) expect(typeof t.livery).toBe('number');
    const first = [...g.trains.values()].sort((a, b) => a.id - b.id)[0];
    const data = JSON.parse(JSON.stringify(serialize(g, '1')));
    for (const t of data.trains) delete t.livery; // as the bug left them: undefined does not survive JSON
    const h = new Game(generateWorld(data.config), 'T');
    restore(h, data);
    for (const t of h.trains.values()) expect(typeof t.livery).toBe('number');
    expect(h.trains.get(first.id)).toBeDefined();
  });

  it('single track, two trains, a full-load stop', () => roundTrip(() => demoGame(2)));
  it('double track with a crossover and three trains', () => roundTrip(busyDouble(false)));
  it('double track with extra platform tracks', () => roundTrip(busyDouble(true)));
  it('a train keeps the name it was given, and a new one', () => {
    const g = demoGame(1);
    const [a, b] = [...g.stations.keys()];
    g.money += 1e6;
    const t = g.buyTrain([a, b], 'light', ['pax'], [], '  The   Night  Mail ')!;
    expect(t.name).toBe('The Night Mail');
    expect(g.books.trains[t.id].name).toBe('The Night Mail');
    const unnamed = g.buyTrain([a, b], 'light', ['pax'])!;
    expect(unnamed.name).toMatch(/^Engine No\. \d+$/);
    expect(g.renameTrain(t.id, '   ')).toBe(false); // blank keeps the name
    expect(g.renameTrain(t.id, 'Valley Flyer')).toBe(true);
    expect(g.books.trains[t.id].name).toBe('Valley Flyer');
    const json = JSON.stringify(serialize(g, '1'));
    const g2 = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(g2, JSON.parse(json));
    expect(g2.trains.get(t.id)!.name).toBe('Valley Flyer');
    expect(g2.books.trains[t.id].name).toBe('Valley Flyer');
  });
});
