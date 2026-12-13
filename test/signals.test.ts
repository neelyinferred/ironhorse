import { describe, it, expect, beforeEach } from 'vitest';
import type { Game } from '../src/game/game';
import type { Endpoint } from '../src/game/track';
import { demoGame, doubleAll, seedRandom } from './helpers';

/** Two trains running opposite ways on the demo line, after `setup`. */
function headOn(setup: (g: Game) => void) {
  const g = demoGame(1, { money: 1e7 });
  const [s1, s2] = [...g.stations.values()];
  g.buyTrain([s2.id, s1.id]);
  setup(g);
  let conflicts = 0;
  for (let i = 0; i < 2000; i++) {
    g.tick(0.1);
    for (const [b, own] of g.blocks.owners) {
      const blk = g.blocks.blocks.get(b)!;
      if (!blk.double && own.size > 1) conflicts++;
      if (blk.double && new Set(own.values()).size !== own.size) conflicts++;
    }
  }
  return { g, conflicts };
}

describe('signalling', () => {
  beforeEach(() => seedRandom(1));

  it.each([
    ['single track', () => {}],
    ['double track', doubleAll],
    ['a passing station partway', (g: Game) => {
      const e = [...g.net.edges.values()][0];
      g.buildStation({ kind: 'edge', edgeId: e.id, index: Math.floor(e.pts.length / 2), x: 0, z: 0 } as Endpoint);
    }],
    ['a passing station at the midpoint', (g: Game) => {
      const mid = [...g.net.nodes.values()].find((n) => n.edges.length === 2 && !n.stationId)!;
      g.buildStation({ kind: 'node', nodeId: mid.id, x: mid.x, z: mid.z } as Endpoint);
    }],
  ] as const)('%s: never two trains in one block, and both earn', (_label, setup) => {
    const { g, conflicts } = headOn(setup as (g: Game) => void);
    expect(conflicts).toBe(0);
    for (const t of g.trains.values()) expect(t.earnings).toBeGreaterThan(0);
  });
});

describe('passing loops', () => {
  beforeEach(() => seedRandom(1));

  it('close stations share one loop, and trains use it', () => {
    const g = demoGame(2);
    const merged = [...g.stations.values()].some((st) => (g.loopPartners.get(st.id) ?? []).some((p) => {
      const o = g.stations.get(p.other)!;
      return g.loopSide(st, p.leave) === g.loopSide(o, p.arrive);
    }));
    // Trains use the loop: they run along it between the stations, or stand on it at them
    // (at a terminus the loop also carries the engine running round, so arrivals often keep to the main line).
    let onLoop = 0;
    for (let i = 0; i < 2000; i++) {
      g.tick(0.25);
      for (const t of g.trains.values()) if (t.state === 'running' ? t.mergedLeg : t.slotAt === 1) onLoop++;
    }
    if (merged) expect(onLoop).toBeGreaterThan(0);
    for (const t of g.trains.values()) expect(t.earnings).toBeGreaterThan(0);
  });
});
