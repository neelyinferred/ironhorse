import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { findFarmSetup, layFarmLine } from '../src/dev/farmDemo';
import { STEP, type Endpoint } from '../src/game/track';
import * as B from '../src/game/balance';
import { VALLEY, runChecked, seedRandom } from './helpers';

describe('moving a freight stop', () => {
  it('goes a short way along its track, keeps its trains, and they carry on', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e7;
    const s = findFarmSetup(g, 'grainfarm');
    const [stop, town] = layFarmLine(g, s, true, () => { g.buildIndustry('mill', s.plant.x, s.plant.z); g.buildIndustry('grainfarm', s.farm.x, s.farm.z); });
    const t = g.buyTrain([stop, town], 'mogul', ['grain', 'grain', 'grain'])!;
    expect(t).not.toBeNull();
    for (let d = 0; d < 20; d++) g.tick(1);
    const st = g.stations.get(stop)!, was = { x: st.x, z: st.z, node: st.nodeId, name: st.name };
    // A spot 1.5 mi down the track from it, and one far off on the line.
    const node = g.net.nodes.get(st.nodeId)!, e = g.net.edges.get(node.edges[0])!;
    const k = Math.round(1.5 / STEP), index = e.a === node.id ? k : e.pts.length - 1 - k;
    const near: Endpoint = { kind: 'edge', edgeId: e.id, index, x: e.pts[index].x, z: e.pts[index].z } as Endpoint;
    const fi = e.a === node.id ? e.pts.length - 2 : 1;
    const far: Endpoint = { kind: 'edge', edgeId: e.id, index: fi, x: e.pts[fi].x, z: e.pts[fi].z } as Endpoint;
    expect('why' in g.stopMoveCheck(stop, far)).toBe(true);
    const check = g.stopMoveCheck(stop, near);
    expect('dist' in check && check.dist).toBeCloseTo(1.5, 0);
    // A train may be passing the spot: try again a little later, as a player would.
    const money = g.money;
    let moved = false;
    for (let i = 0; i < 40 && !moved; i++) { moved = g.moveStation(stop, near); if (!moved) g.tick(0.5); }
    expect(moved).toBe(true);
    expect(g.money).toBeLessThan(money);
    expect(Math.hypot(st.x - was.x, st.z - was.z)).toBeGreaterThan(1);
    expect(st.name).toBe(was.name);
    expect(g.net.nodes.get(was.node)!.stationId).toBeUndefined();
    expect(g.net.nodes.get(st.nodeId)!.stationId).toBe(stop);
    expect(t.stops).toContain(stop);
    // The line carries on: no train through another, grain still comes in by rail.
    const farm = [...g.industries.values()].find((i) => i.kind === 'grainfarm')!;
    const railBefore = farm.history.reduce((a, m) => a + m.rail, 0);
    const r = runChecked(g, g.day + 120);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(farm.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(railBefore);
    expect(t.state === 'blocked' && t.status).toBeFalsy();
  });

  it('is only for freight stops, and not past STOP_MOVE_MAX', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e7;
    const s = findFarmSetup(g, 'grainfarm');
    const [, town] = layFarmLine(g, s, true);
    const n = g.net.nodes.get(g.stations.get(town)!.nodeId)!, e = g.net.edges.get(n.edges[0])!;
    const i = e.a === n.id ? 4 : e.pts.length - 5;
    expect(g.stopMoveCheck(town, { kind: 'edge', edgeId: e.id, index: i, x: e.pts[i].x, z: e.pts[i].z } as Endpoint)).toEqual({ why: 'Only freight stops can be moved' });
    expect(B.STOP_MOVE_MAX).toBeLessThan(B.FREIGHT_STOP_GAP);
  });
});
