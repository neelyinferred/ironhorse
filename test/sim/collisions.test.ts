import { describe, it, expect, beforeEach } from 'vitest';
import type { Game } from '../../src/game/game';
import type { Endpoint } from '../../src/game/track';
import { demoGame, doubleAll, longLine, newGame, runChecked, seedRandom } from '../helpers';

/**
 * Busy lines run for 400 days with every train drawn each tick: no two trains may ever pass
 * through one another, and no block may have two owners. Some of these are deliberately
 * overloaded (more trains than platforms) and jam; the jam is caught, not a crash.
 */
type Setup = { line: 'demo' | 'long' | 'longMid'; double: 'all' | 'half' | 'none'; add: (g: Game, st: number[]) => void; earns?: boolean };

const crossovers = (g: Game, every: number) => {
  for (const e of [...g.net.edges.values()]) {
    if (e.len < every) continue;
    const i = Math.floor(e.pts.length / 2);
    g.buildCrossover({ kind: 'edge', edgeId: e.id, index: i, x: e.pts[i].x, z: e.pts[i].z } as Endpoint);
  }
};
const morePlatforms = (g: Game, st: number[], n: number) => { for (const s of st) for (let i = 0; i < n; i++) g.addPlatformTrack(s); };
const pax = (n: number) => Array(n).fill('pax');

const scenarios: [string, Setup][] = [
  ['single track, 2 trains', { line: 'demo', double: 'none', add: () => {} }],
  ['double track, 2 trains', { line: 'demo', double: 'all', add: () => {} }],
  ['double track, 5 trains (overloaded)', { line: 'demo', double: 'all', earns: false, add: (g, st) => { g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); g.buyTrain([st[0], st[2]], 'mogul', pax(4)); } }],
  ['half double, 5 trains (overloaded)', { line: 'demo', double: 'half', earns: false, add: (g, st) => { g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); g.buyTrain([st[0], st[2]], 'mogul', pax(4)); } }],
  ['long double, 4 trains', { line: 'long', double: 'all', add: (g, st) => { g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); g.buyTrain([st[0], st[1]], 'mogul', pax(4)); g.buyTrain([st[1], st[0]], 'consolidation', pax(8)); } }],
  ['long double with crossovers, 5 trains', { line: 'long', double: 'all', add: (g, st) => { crossovers(g, 5); for (let i = 0; i < 5; i++) g.buyTrain(i % 2 ? [st[1], st[0]] : [st[0], st[1]], 'mogul', pax(4)); } }],
  ['long half double, middle station, 4 trains', { line: 'longMid', double: 'half', add: (g, st) => { g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); g.buyTrain([st[0], st[2]]); g.buyTrain([st[1], st[2]]); } }],
  ['long double, middle station, 5 trains, 3 platforms', { line: 'longMid', double: 'all', add: (g, st) => { morePlatforms(g, st, 1); g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); g.buyTrain([st[0], st[2], st[1]], 'mogul', pax(4)); g.buyTrain([st[1], st[2]]); g.buyTrain([st[2], st[0]]); } }],
  ['long double, middle station, 7 trains, 4 platforms', { line: 'longMid', double: 'all', add: (g, st) => { morePlatforms(g, st, 2); for (const r of [[st[0], st[1]], [st[1], st[0]], [st[0], st[2], st[1]], [st[1], st[2]], [st[2], st[0]], [st[0], st[1]], [st[1], st[0]]]) g.buyTrain(r); } }],
  ['short double, 4 trains, 3 platforms', { line: 'demo', double: 'all', add: (g, st) => { morePlatforms(g, st, 1); g.buyTrain([st[0], st[1]]); g.buyTrain([st[1], st[0]]); } }],
  ['short double, 6 trains, 4 platforms', { line: 'demo', double: 'all', add: (g, st) => { morePlatforms(g, st, 2); for (let i = 0; i < 4; i++) g.buyTrain(i % 2 ? [st[0], st[1]] : [st[1], st[0]]); } }],
];

describe('no collisions on busy lines', () => {
  beforeEach(() => seedRandom(1));

  it.each(scenarios)('%s', (_label, s) => {
    let g: Game, st: number[];
    if (s.line === 'demo') { g = demoGame(2, { money: 1e8 }); st = [...g.stations.keys()]; }
    else { g = newGame(undefined, 1e8); st = longLine(g, 35, s.line === 'longMid'); }
    if (s.double !== 'none') {
      const es = [...g.net.edges.values()];
      for (const e of s.double === 'all' ? es : es.slice(0, Math.ceil(es.length / 2))) g.upgradeEdge(e.id);
    }
    s.add(g, st);
    const r = runChecked(g, 400);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(r.blockConflicts).toBe(0);
    if (s.earns !== false) expect(r.earned).toBeGreaterThan(0);
  });
});
