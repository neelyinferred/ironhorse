import { describe, it, expect, beforeEach } from 'vitest';
import { generateWorld } from '../src/world/worldgen';
import { REGIONS, type MapConfig } from '../src/world/regions';
import type { Endpoint } from '../src/game/track';
import { newGame, seedRandom } from './helpers';

const configs: MapConfig[] = [
  ...REGIONS.map((r) => ({ kind: 'region' as const, regionId: r.id, seed: 42 })),
  { kind: 'custom', seed: 7, hilliness: 0.5, water: 0.3, towns: 12 } as MapConfig,
];

describe('world generation', () => {
  it.each(configs.map((c) => [c.kind === 'region' ? c.regionId : 'custom', c] as const))('%s has land, water, towns and trees', (_name, cfg) => {
    const w = generateWorld(cfg);
    const water = Array.from(w.hm.tiles.get(0, 0)!.h).filter((h) => h < 0).length / w.hm.tiles.get(0, 0)!.h.length;
    expect(w.towns.length).toBeGreaterThan(3);
    expect(w.trees.length).toBeGreaterThan(100);
    expect(water).toBeGreaterThan(0);
    expect(water).toBeLessThan(0.8);
  });

  it('is the same every time for the same seed', () => {
    const a = generateWorld(configs[0]), b = generateWorld(configs[0]);
    expect(a.towns.map((t) => [t.name, t.x, t.z, t.pop])).toEqual(b.towns.map((t) => [t.name, t.x, t.z, t.pop]));
    expect(Array.from(a.hm.tiles.get(0, 0)!.h.slice(0, 500))).toEqual(Array.from(b.hm.tiles.get(0, 0)!.h.slice(0, 500)));
  });
});

describe('a first line', () => {
  beforeEach(() => seedRandom(1));

  it('connects two towns, runs a train and earns money', () => {
    const g = newGame();
    const w = g.world;
    let best: { a: (typeof w.towns)[0]; b: (typeof w.towns)[0]; d: number } | null = null;
    for (const a of w.towns) for (const b of w.towns) if (a.id < b.id) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d > 15 && (!best || d < best.d)) best = { a, b, d };
    }
    expect(best).not.toBeNull();
    const { a, b, d } = best!;
    const steps = Math.ceil(d / 10);
    let start = { kind: 'free', x: a.x + 1, z: a.z + 1 } as Endpoint;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const end = { kind: 'free', x: a.x + 1 + (b.x - a.x) * t, z: a.z + 1 + (b.z - a.z) * t } as Endpoint;
      const plan = g.net.plan(start, end);
      expect(plan.valid, plan.reason).toBe(true);
      const node = g.buildTrack(start, end, plan)!;
      expect(node).not.toBeNull();
      const n = g.net.nodes.get(node)!;
      start = { kind: 'node', nodeId: node, x: n.x, z: n.z } as Endpoint;
    }
    const ends = [...g.net.nodes.values()].filter((n) => n.edges.length === 1);
    expect(ends).toHaveLength(2);
    const e0 = g.net.edges.get(ends[0].edges[0])!;
    const s1 = g.buildStation({ kind: 'edge', edgeId: e0.id, index: 6, x: 0, z: 0 } as Endpoint)!;
    const s2 = g.buildStation({ kind: 'node', nodeId: ends[1].id, x: ends[1].x, z: ends[1].z } as Endpoint)!;
    expect(s1.towns.length + s2.towns.length).toBeGreaterThan(0);
    const tr = g.buyTrain([s1.id, s2.id])!;
    expect(tr).not.toBeNull();
    for (let day = 0; day < 120; day++) g.tick(1);
    expect(tr.earnings).toBeGreaterThan(0);

    // Branching off mid-line is allowed; crossing straight over the line is not.
    const mid = [...g.net.edges.values()][2];
    const k = Math.floor(mid.pts.length / 2);
    const p = mid.pts[k], q = mid.pts[k + 4];
    const dx = q.x - p.x, dz = q.z - p.z;
    const branch = g.net.plan({ kind: 'edge', edgeId: mid.id, index: k, x: p.x, z: p.z } as Endpoint, { kind: 'free', x: p.x + dx * 8 - dz * 10, z: p.z + dz * 8 + dx * 10 } as Endpoint);
    expect(branch.valid, branch.reason).toBe(true);
    const cross = g.net.plan({ kind: 'free', x: p.x - dz * 12, z: p.z + dx * 12 } as Endpoint, { kind: 'free', x: p.x + dz * 12, z: p.z - dx * 12 } as Endpoint);
    expect(cross.valid).toBe(false);
  });
});
