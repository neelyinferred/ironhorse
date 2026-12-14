import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import { LAND, LANDS, RESOURCES, landAt, type ResourceKey } from '../src/world/land';
import { REGIONS } from '../src/world/regions';
import * as B from '../src/game/balance';
import type { Endpoint } from '../src/game/track';

const free = (x: number, z: number) => ({ kind: 'free', x, z }) as Endpoint;

describe('land', () => {
  it('every map has a mix of land, and raw materials on the right ground', () => {
    for (const r of REGIONS) {
      const w = generateWorld({ kind: 'region', regionId: r.id, seed: 11 });
      const kinds = new Set(w.land.tiles.get(0, 0)!.cells);
      expect(kinds.size).toBeGreaterThanOrEqual(7);
      for (const k of ['plains', 'pasture', 'forest', 'coal'] as const) expect(kinds.has(LAND[k])).toBe(true);
      for (const kind of ['timber', 'grain', 'livestock', 'coal', 'oil'] as ResourceKey[]) expect(w.deposits.some((d) => d.kind === kind)).toBe(true);
      for (const d of w.deposits) expect(landAt(w.land, d.x - 0.5, d.z - 0.5)).toBe(LAND[RESOURCES[d.kind].land]);
      // Nothing sits in a town.
      for (const d of w.deposits) for (const t of w.towns) expect(Math.hypot(d.x - t.x, d.z - t.z)).toBeGreaterThan(t.radius);
    }
  });

  it('the same seed gives the same land, and the land leaves heights alone', () => {
    const a = generateWorld({ kind: 'region', regionId: 'valley', seed: 3 });
    const b = generateWorld({ kind: 'region', regionId: 'valley', seed: 3 });
    expect([...a.land.tiles.get(0, 0)!.cells]).toEqual([...b.land.tiles.get(0, 0)!.cells]);
    expect(a.deposits).toEqual(b.deposits);
    // Forests are thick, plains nearly bare.
    const per = (k: number) => {
      const cells = [...a.land.tiles.get(0, 0)!.cells].filter((c) => c === k).length;
      return a.trees.filter((t) => landAt(a.land, t.x, t.z) === k).length / Math.max(1, cells);
    };
    expect(per(LAND.forest)).toBeGreaterThan(0.8);
    expect(per(LAND.plains)).toBeLessThan(0.1);
  });

  it('track costs more through forest than across open plains', () => {
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    const m = g.world.land.tiles.get(0, 0)!, n = m.n;
    // Find a straight, flattish run of 8 wholly in one kind of land.
    const run = (k: number) => {
      for (let z = 10; z < n - 10; z += 2) for (let x = 10; x < n - 20; x += 2) {
        let ok = true;
        for (let t = 0; t <= 8 && ok; t += 0.5) ok = landAt(m, x + t, z) === k;
        if (!ok) continue;
        const p = g.net.plan(free(x, z), free(x + 8, z), 'trestle');
        if (p.valid && p.bridgeLen === 0) return p;
      }
      return null;
    };
    const forest = run(LAND.forest)!, plains = run(LAND.plains)!;
    expect(forest && plains).toBeTruthy();
    expect(plains.landExtra).toBe(0);
    expect(forest.landExtra).toBeGreaterThan(0);
    expect(forest.landWhy).toBe('Forest');
    expect(forest.cost / forest.len).toBeGreaterThan(plains.cost / plains.len * 1.3);
    expect(LANDS[LAND.marsh].trackCost).toBeGreaterThan(LANDS[LAND.plains].trackCost);
  });
});

describe('tunnels', () => {
  // On Granite Ridge (variation 7) the ridge here is far too steep to climb.
  const A = free(20, 48), Z = free(42, 48);
  const ridge = () => new Game(generateWorld({ kind: 'region', regionId: 'ridge', seed: 7 }), 'T', 'fortune');

  it('go through a hill that is too steep to climb', () => {
    const g = ridge();
    const over = g.net.plan(A, Z, 'truss', false), thru = g.net.plan(A, Z, 'truss', true);
    expect(over.valid).toBe(false);
    expect(over.reason).toMatch(/steep/i);
    expect(thru.valid).toBe(true);
    expect(thru.tunnels.length).toBeGreaterThan(0);
    expect(thru.tunnelLen).toBeGreaterThan(3);
    expect(thru.cost).toBeGreaterThan(thru.tunnelLen * B.TUNNEL_PER_UNIT);
    // Inside, the track runs under the ground.
    const t = thru.tunnels[0];
    const cover = thru.pts.slice(t.from, t.to + 1).map((p) => g.world.hm.get(p.x, p.z) - p.y);
    expect(Math.max(...cover)).toBeGreaterThan(B.TUNNEL_MIN_COVER);
    expect(Math.min(...cover)).toBeGreaterThan(-0.2); // portals where the track meets the hillside
  });

  it('a flat crossing needs no tunnel even when they are allowed', () => {
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    const towns = g.world.towns;
    const p = g.net.plan(free(towns[0].x + 3, towns[0].z), free(towns[0].x + 11, towns[0].z), 'truss', true);
    expect(p.tunnels.length).toBe(0);
  });

  it('are paid for and kept up as tunnels, split with their track, and saved', () => {
    const g = ridge();
    const plan = g.net.plan(A, Z, 'truss', true);
    expect(g.buildTrack(A, Z, plan)).not.toBeNull();
    expect(g.books.open.build.tunnels).toBe(Math.round(plan.tunnelLen * B.TUNNEL_PER_UNIT));
    expect(g.tunnelUpkeep()).toBeCloseTo(plan.tunnelLen * B.TUNNEL_UPKEEP, 0);
    const e = [...g.net.edges.values()][0];
    const t = e.tunnels[0];
    // Split the track just before the tunnel: the tunnel moves to the second piece intact.
    const { e1, e2 } = g.net.splitEdge(e.id, Math.max(2, t.from - 2));
    const len = (x: typeof e1) => x.tunnels.reduce((s, q) => s + q.to - q.from, 0);
    expect(len(e1) + len(e2)).toBe(t.to - t.from);
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(h, JSON.parse(json));
    h.restored();
    const sum = (x: Game) => [...x.net.edges.values()].reduce((s, q) => s + q.tunnels.reduce((a, b) => a + b.to - b.from, 0), 0);
    expect(sum(h)).toBe(sum(g));
  });
});

describe('oil', () => {
  it('is unknown until its year, then struck with a message', () => {
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    const oil = g.world.deposits.filter((d) => d.kind === 'oil');
    expect(oil.length).toBeGreaterThan(0);
    expect(g.knownDeposits().some((d) => d.kind === 'oil')).toBe(false);
    const first = Math.min(...oil.map((d) => d.foundYear!));
    const said: string[] = [];
    g.on((e) => { if (e.type === 'message') said.push(e.text); });
    g.money = 1e9;
    while (g.date().getUTCFullYear() < first) g.tick(5);
    expect(g.knownDeposits().some((d) => d.kind === 'oil')).toBe(true);
    expect(said.some((t) => /Oil struck near/.test(t))).toBe(true);
  });
  it('a track plan breaks its cost down by the ground it crosses, and marks the steep stretches', () => {
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    const p = g.net.plan(free(76.5, 44.5), free(78.8, 26.7));
    expect(p.valid).toBe(true);
    const secs = p.sections!;
    expect(secs.length).toBeGreaterThan(1);
    expect(new Set(secs.map((s) => s.what)).size).toBe(secs.length); // neighbours differ
    expect(Math.abs(secs.reduce((a, s) => a + s.cost, 0) - p.cost)).toBeLessThan(100); // the parts add up
    for (let k = 1; k < secs.length; k++) expect(secs[k].from).toBe(secs[k - 1].to);
    expect(p.steep!.length).toBeGreaterThan(0);
    expect(Math.max(...p.steep!.map((r) => r.slope))).toBeCloseTo(p.maxSlope, 2);
  });
});
