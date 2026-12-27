import { describe, it, expect } from 'vitest';
import { serialize, restore } from '../src/game/save';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import type { Endpoint } from '../src/game/track';
import { newGame, seedRandom } from './helpers';
import * as THREE from 'three';

/** A fresh game with one rival founded. */
function withRival(money = 5e6) {
  seedRandom(3);
  const g = newGame(undefined, money);
  const r = g.rivals.add()!;
  return { g, r };
}

const days = (g: Game, n: number) => { for (let i = 0; i < n * 4; i++) g.tick(0.25); };

describe('rival railroads', () => {
  it('founds a line between two towns and runs trains that earn', () => {
    const { g, r } = withRival();
    expect(r.lines.length).toBe(1);
    expect(r.stations.size).toBe(2);
    expect(r.trains.size).toBe(1);
    expect(r.net.edges.size).toBeGreaterThan(0);
    const after = r.cash;
    days(g, 120);
    const t = [...r.trains.values()][0];
    expect(t.earned).toBeGreaterThan(0);
    expect(r.history.length).toBeGreaterThanOrEqual(3);
    expect(r.history.reduce((a, m) => a + m.fares, 0)).toBeGreaterThan(0);
    expect(r.cash).not.toBe(after);
  });

  it('stops at most MAX_RIVALS', () => {
    seedRandom(3);
    const g = newGame(undefined, 5e6);
    for (let i = 0; i < B.MAX_RIVALS + 2; i++) g.rivals.add();
    expect(g.rivals.list.length).toBe(B.MAX_RIVALS);
    expect(new Set(g.rivals.list.map((r) => r.name)).size).toBe(B.MAX_RIVALS);
  });

  it('splits a shared town\u2019s travellers by service, and a fare cut wins some back', () => {
    const { g, r } = withRival();
    const rst = [...r.stations.values()][0];
    const town = rst.towns[0];
    // A player station in the same town with a train calling.
    const other = [...r.stations.values()][1];
    const a = buildLine(g, rst, other);
    expect(a).not.toBeNull();
    days(g, 5);
    g.rivals.recomputeShares();
    const before = g.rivals.share(town);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(1);
    const c = g.rivals.contest(town)!;
    expect(c.player + c.rivals.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 5);
    g.setFare(a![0], 2);
    expect(g.rivals.share(town)).toBeGreaterThan(before);
  });

  it('pays the owner of a farm for goods a rival hauls from it', () => {
    const { g, r } = withRival();
    // A farm in open country, and a stop beside it (rivals' stations are in towns).
    let farm: ReturnType<Game['buildIndustry']> = null;
    const hm = g.world.hm;
    for (let x = 20; x < 200 && !farm; x += 9) for (let z = 20; z < 200 && !farm; z += 9) if (hm.get(x, z) > 0.5) farm = g.buildIndustry('grainfarm', x, z);
    expect(farm).toBeTruthy();
    if (!farm) return;
    const st = { id: -5, nodeId: -5, name: 'Stop', x: farm.x + 1.5, y: 0, z: farm.z, dir: new THREE.Vector2(1, 0), towns: [], waiting: 0, freight: true };
    farm.stock = 20;
    const money = g.money, cash = r.cash;
    const got = g.takeFreight(st as never, 'grain', 10, r.id);
    expect(got).toBeGreaterThan(0);
    expect(g.money - money).toBeCloseTo(got * B.CARGO.grain.price, 3);
    expect(cash - r.cash).toBeCloseTo(got * B.CARGO.grain.price, 3);
  });

  it('refuses player track through a rival station or along its line, but lets it cross and lifts the rival line over it', () => {
    const { g, r } = withRival();
    const st = [...r.stations.values()][0];
    const through = g.net.plan({ kind: 'free', x: st.x - 3, z: st.z }, { kind: 'free', x: st.x + 3, z: st.z }, 'truss');
    expect(g.rivals.checkPlayerPlan(through).valid).toBe(false);
    // Along: a parallel copy right on top of a stretch of its line.
    const e = [...r.net.edges.values()].sort((a, b) => b.pts.length - a.pts.length)[0];
    const i = Math.floor(e.pts.length / 2), p = e.pts[i - 12], q = e.pts[i + 12];
    const along = g.net.plan({ kind: 'free', x: p.x, z: p.z }, { kind: 'free', x: q.x, z: q.z }, 'truss');
    if (along.valid) expect(g.rivals.checkPlayerPlan(along).valid).toBe(false);
    // Across, in the middle of its longest stretch.
    let crossed = false;
    for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const k = Math.round(e.pts.length * f), m = e.pts[k], n = e.pts[k + 1];
      const dx = n.x - m.x, dz = n.z - m.z, l = Math.hypot(dx, dz);
      const A: Endpoint = { kind: 'free', x: m.x - (dz / l) * 6, z: m.z + (dx / l) * 6 };
      const Bp: Endpoint = { kind: 'free', x: m.x + (dz / l) * 6, z: m.z - (dx / l) * 6 };
      const plan = g.net.plan(A, Bp, 'truss');
      if (!g.rivals.checkPlayerPlan(plan).valid) continue;
      const y0 = m.y;
      expect(g.buildTrack(A, Bp, plan)).not.toBeNull();
      expect(e.pts[k].y).toBeGreaterThan(y0 + B.OVERPASS_CLEAR * 0.8);
      expect(e.bridges.some((b) => b.type === 'truss' && b.from <= k && b.to >= k)).toBe(true);
      crossed = true;
      break;
    }
    expect(crossed).toBe(true);
  });

  it('comes back the same after a save and load, and runs on', () => {
    const { g, r } = withRival();
    days(g, 40.3);
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
    restore(h, JSON.parse(json));
    h.restored();
    const s = h.rivals.list[0];
    expect(s.name).toBe(r.name);
    expect(Math.round(s.cash)).toBe(Math.round(r.cash));
    expect([...s.stations.keys()]).toEqual([...r.stations.keys()]);
    expect([...s.trains.values()].map((t) => [t.state, t.d.toFixed(2), t.idx])).toEqual([...r.trains.values()].map((t) => [t.state, t.d.toFixed(2), t.idx]));
    expect(s.net.edges.size).toBe(r.net.edges.size);
    const earned = [...s.trains.values()][0].earned;
    days(h, 30);
    expect([...s.trains.values()][0].earned).toBeGreaterThan(earned);
  });

  it('goes bust deep in debt, is offered cheap, and is torn up if nobody buys it', () => {
    const { g, r } = withRival();
    const price = g.rivals.buyoutPrice(r);
    r.cash = -1e6;
    days(g, 31 * B.BUST_MONTHS + 5);
    expect(r.bust).toBeDefined();
    expect(g.rivals.buyoutPrice(r)).toBeLessThan(price);
    days(g, 31 * B.SALE_MONTHS + 5);
    expect(g.rivals.list).not.toContain(r);
    expect([...g.industries.values()].some((i) => i.owner === r.id)).toBe(false);
  });

  it('can be bought out: its track, stations and trains become the player\u2019s', () => {
    const { g, r } = withRival(1e8);
    days(g, 20);
    const edges = g.net.edges.size, stations = g.stations.size, trains = g.trains.size;
    const price = g.rivals.buyoutPrice(r);
    const money = g.money;
    expect(g.rivals.buyout(r.id)).toBe(true);
    expect(g.rivals.list.length).toBe(0);
    expect(g.money).toBeCloseTo(money - price, 0);
    expect(g.net.edges.size).toBe(edges + r.net.edges.size);
    expect(g.stations.size).toBe(stations + r.stations.size);
    expect(g.trains.size).toBe(trains + r.trains.size);
    days(g, 30);
    expect([...g.trains.values()].some((t) => t.earnings > 0)).toBe(true);
  });

  it('is pushier on harder levels', () => {
    expect(B.rivalStyle('tycoon').target).toBeGreaterThan(B.rivalStyle('easy').target);
    expect(B.rivalStyle('tycoon').think).toBeLessThan(B.rivalStyle('easy').think);
    expect(B.rivalStyle('tycoon').war).toBeGreaterThan(B.rivalStyle('easy').war);
  });
});

/**
 * A player passenger line beside a rival's stations: a station near each, joined by track, with a train.
 * Returns the two station ids, or null if it couldn't be built here.
 */
function buildLine(g: Game, a: { x: number; z: number }, b: { x: number; z: number }): number[] | null {
  const off = (p: { x: number; z: number }, k: number) => ({ x: p.x + k, z: p.z + 3.4 });
  for (const k of [0, 2, -2, 4]) {
    const pa = off(a, k), pb = off(b, k);
    const plan = g.rivals.checkPlayerPlan(g.net.plan({ kind: 'free', ...pa }, { kind: 'free', ...pb }, 'truss'));
    if (!plan.valid) continue;
    const end = g.buildTrack({ kind: 'free', ...pa }, { kind: 'free', ...pb }, plan);
    if (end === null) continue;
    const nodes = [...g.net.nodes.values()];
    const near = (p: { x: number; z: number }) => nodes.sort((m, n) => Math.hypot(m.x - p.x, m.z - p.z) - Math.hypot(n.x - p.x, n.z - p.z))[0];
    const na = near(pa), nb = near(pb);
    const s1 = g.buildStation({ kind: 'node', nodeId: na.id, x: na.x, z: na.z }, false);
    const s2 = g.buildStation({ kind: 'node', nodeId: nb.id, x: nb.x, z: nb.z }, false);
    if (!s1 || !s2) continue;
    const t = g.buyTrain([s1.id, s2.id], B.ENGINES[0].id, ['pax', 'pax'], [], '');
    if (!t) continue;
    return [s1.id, s2.id];
  }
  return null;
}
