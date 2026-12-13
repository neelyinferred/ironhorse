import { describe, it, expect, beforeEach } from 'vitest';
import type { Game } from '../src/game/game';
import { demoGame, doubleAll, largestSteps, longLine, newGame, seedRandom } from './helpers';

/**
 * Trains are drawn every tick; nothing may jump. At 0.05 days a tick, a car on the fastest
 * engine moves at most ~0.15, and an engine running round its train on its own ~0.45.
 */
const CAR = 0.17, ENGINE = 0.5;

const scenarios: [string, () => Game][] = [
  ['single track, end-of-line turntables', () => demoGame(1, { minDist: 35 })],
  ['double track, a heavy train too', () => {
    const g = demoGame(1, { minDist: 35, money: 1e8 }); doubleAll(g);
    const s = [...g.stations.keys()];
    g.buyTrain([s[1], s[0]], 'consolidation', Array(5).fill('pax'));
    return g;
  }],
  ['double track, more trains than run-round room', () => {
    const g = demoGame(1, { minDist: 35, money: 1e8 }); doubleAll(g);
    const s = [...g.stations.keys()];
    g.buyTrain([s[1], s[0]]); g.buyTrain([s[0], s[1]]);
    return g;
  }],
  ['through stops at a middle station (single track)', () => {
    const g = newGame(undefined, 1e8);
    const [a, b, m] = longLine(g, 30, true);
    g.buyTrain([a, m, b, m]); g.buyTrain([b, m, a, m]);
    return g;
  }],
  ['through stops at a middle station (double track)', () => {
    const g = newGame(undefined, 1e8);
    const [a, b, m] = longLine(g, 30, true);
    doubleAll(g);
    g.buyTrain([a, m, b, m]); g.buyTrain([b, m, a, m], 'mogul', Array(4).fill('pax'));
    return g;
  }],
];

describe('trains move smoothly', () => {
  beforeEach(() => seedRandom(1));

  it.each(scenarios)('%s', (_label, build) => {
    const r = largestSteps(build(), 300);
    expect(r.car, `car jumped: ${r.carAt}`).toBeLessThan(CAR);
    expect(r.engine, `engine jumped: ${r.engineAt}`).toBeLessThan(ENGINE);
    expect((r.turns.table ?? 0) + (r.turns.swap ?? 0) + (r.turns.none ?? 0)).toBeGreaterThan(5);
  });
});
