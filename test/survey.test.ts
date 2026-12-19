import { describe, it, expect } from 'vitest';
import { newGame, demoGame } from './helpers';
import { replay, surveyRoutes, MAX_ROUTES } from '../src/game/survey';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import { bridgeLength, type Endpoint } from '../src/game/track';
import * as B from '../src/game/balance';

/** Is there track from near a to near b? */
function joined(g: Game, a: { x: number; z: number }, b: { x: number; z: number }): boolean {
  const na = g.net.nearestNode(a.x, a.z, 0.5), nb = g.net.nearestNode(b.x, b.z, 0.5);
  if (!na || !nb) return false;
  const seen = new Set([na.id]), todo = [na.id];
  while (todo.length) {
    const n = g.net.nodes.get(todo.pop()!)!;
    for (const id of n.edges) {
      const e = g.net.edges.get(id)!;
      for (const m of [e.a, e.b]) if (!seen.has(m)) { seen.add(m); todo.push(m); }
    }
  }
  return seen.has(nb.id);
}

/** Wait out the survey party. */
function await_(g: Game) {
  for (let i = 0; i < 400 && !g.surveyDone(); i++) g.tick(0.25);
}

describe('surveys', () => {
  it('lays the pieces so the grade carries on smoothly through each flag: no step or peak at the joins', () => {
    for (const [ta, tb] of [['Wexley', 'Oakvale'], ['Millbrook', 'Oakvale'], ['Pembrook', 'Ashford']]) {
      const g0 = newGame(undefined, 1e8);
      const a = g0.world.towns.find((t) => t.name === ta)!, b = g0.world.towns.find((t) => t.name === tb)!;
      for (let pick = 0; pick < MAX_ROUTES; pick++) {
        const g = newGame(undefined, 1e8);
        expect(g.commissionSurvey({ kind: 'free', x: a.x + 3, z: a.z }, { kind: 'free', x: b.x + 3, z: b.z })).toBe(true);
        await_(g);
        if (pick >= g.survey!.routes.length) break;
        g.pickSurveyRoute(pick);
        expect(g.hireBuilder()).toBe(true);
        for (const e of g.net.edges.values()) for (let k = 1; k < e.pts.length; k++) expect(Math.abs(e.pts[k].y - e.pts[k - 1].y)).toBeLessThan(0.3);
        for (const n of g.net.nodes.values()) {
          if (n.edges.length !== 2) continue;
          // The rise over the first stretch each way: equal and opposite when the grade carries straight on.
          const [u, v] = n.edges.map((id) => { const e = g.net.edges.get(id)!, p = e.a === n.id ? e.pts : [...e.pts].reverse(); return p[4].y - p[0].y; });
          expect(Math.abs(u + v), `${ta}-${tb} route ${pick}, joint at ${n.x.toFixed(1)},${n.z.toFixed(1)}`).toBeLessThan(0.45);
        }
      }
    }
  }, 60000);

  it('finds buildable routes between two towns, and a contract builder lays them as flagged', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = [g.world.towns.find((t) => t.name === 'Wexley')!, g.world.towns.find((t) => t.name === 'Millbrook')!];
    const start: Endpoint = { kind: 'free', x: a.x + 3, z: a.z }, end: Endpoint = { kind: 'free', x: b.x + 3, z: b.z };
    const money = g.money;
    expect(g.commissionSurvey(start, end)).toBe(true);
    const sv = g.survey!;
    expect(g.money).toBe(money - g.surveyCost(start, end).fee);
    expect(sv.routes.length).toBeGreaterThan(0);
    expect(g.surveyDone()).toBe(false);
    // Every route can be laid flag to flag, within the grade limit.
    for (const r of sv.routes) {
      const rp = replay(g.net, start, r, end);
      expect(rp.why).toBeUndefined();
      expect(rp.plans.length).toBe(r.steps.length);
      expect(r.maxSlope).toBeLessThanOrEqual(0.5);
    }
    // Several to choose from, each under its own name, the cheapest first.
    expect(sv.routes.length).toBeGreaterThanOrEqual(2);
    expect(sv.routes.length).toBeLessThanOrEqual(MAX_ROUTES);
    expect(new Set(sv.routes.map((r) => r.name)).size).toBe(sv.routes.length);
    expect(sv.routes[0].name).toBe('Cheapest');
    expect(sv.routes.every((r) => r.cost >= sv.routes[0].cost)).toBe(true);
    expect(sv.ready - sv.began).toBe(B.SURVEY_DAYS);
    await_(g);
    expect(g.surveyDone()).toBe(true);
    const q = g.builderQuote();
    expect(q.why).toBeUndefined();
    expect(q.cost).toBe(sv.routes[sv.pick].cost);
    const before = g.money;
    expect(g.hireBuilder()).toBe(true);
    expect(g.money).toBeCloseTo(before - q.cost - q.fee, 0);
    expect(g.survey).toBeNull();
    expect(joined(g, start, end)).toBe(true);
  });

  it('crosses a river, with a sturdier bridge where a trestle would be too long, and the builder lays it', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = [g.world.towns.find((t) => t.name === 'Pembrook')!, g.world.towns.find((t) => t.name === 'Harrowgate')!];
    const start: Endpoint = { kind: 'free', x: a.x + 3, z: a.z }, end: Endpoint = { kind: 'free', x: b.x + 3, z: b.z };
    expect(g.commissionSurvey(start, end)).toBe(true);
    const sv = g.survey!;
    expect(sv.routes.every((r) => r.bridgeLen > 0)).toBe(true);
    // Every span fits its bridge style, and the long one isn't a trestle.
    let long = -1;
    sv.routes.forEach((r, i) => {
      const plans = replay(g.net, start, r, end).plans;
      for (const p of plans) for (const br of p.bridges) {
        expect(bridgeLength(br)).toBeLessThanOrEqual(B.bridgeById(br.type).maxLen);
        if (bridgeLength(br) > B.bridgeById('trestle').maxLen) { expect(br.type).not.toBe('trestle'); long = i; }
      }
    });
    expect(long).toBeGreaterThanOrEqual(0);
    g.pickSurveyRoute(long);
    await_(g);
    expect(g.hireBuilder()).toBe(true);
    const spans = [...g.net.edges.values()].flatMap((e) => e.bridges);
    expect(spans.some((br) => br.type !== 'trestle' && bridgeLength(br) > B.bridgeById('trestle').maxLen)).toBe(true);
    expect(joined(g, start, end)).toBe(true);
  });

  it('builds every bridge at least as sturdy as the style picked in the report', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = [g.world.towns.find((t) => t.name === 'Pembrook')!, g.world.towns.find((t) => t.name === 'Harrowgate')!];
    const start: Endpoint = { kind: 'free', x: a.x + 3, z: a.z }, end: Endpoint = { kind: 'free', x: b.x + 3, z: b.z };
    expect(g.commissionSurvey(start, end)).toBe(true);
    await_(g);
    const cheap = g.builderQuote();
    const base = g.surveyRouteStats(g.survey!.pick, null);
    expect(base.types).toContain('trestle');
    g.setSurveyBridge('truss');
    const truss = g.surveyRouteStats(g.survey!.pick, 'truss');
    expect(truss.types).toEqual(['truss']);
    expect(truss.cost).toBeGreaterThan(base.cost);
    expect(truss.days).toBeLessThan(base.days);
    expect(g.builderQuote().cost).toBe(truss.cost);
    expect(g.builderQuote().cost).toBeGreaterThan(cheap.cost);
    expect(g.hireBuilder()).toBe(true);
    const spans = [...g.net.edges.values()].flatMap((e) => e.bridges);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.every((br) => br.type === 'truss')).toBe(true);
  });

  it('leaves from the end of an existing line, carrying straight on from it', () => {
    const g = demoGame(1, { money: 1e8 });
    const st = [...g.stations.values()][1];
    const node = g.net.nodes.get(st.nodeId)!;
    // A town some way off, to survey toward.
    const far = g.world.towns
      .map((t) => ({ t, d: Math.hypot(t.x - node.x, t.z - node.z) }))
      .filter(({ t, d }) => d > 30 && d < 70 && !st.towns.includes(t.id))
      .sort((p, q) => p.d - q.d)[0].t;
    const start: Endpoint = { kind: 'node', nodeId: node.id, x: node.x, z: node.z };
    const end: Endpoint = { kind: 'free', x: far.x + 3, z: far.z };
    expect(g.commissionSurvey(start, end)).toBe(true);
    await_(g);
    expect(g.hireBuilder()).toBe(true);
    expect(joined(g, node, end)).toBe(true);
    expect(g.net.nodes.get(node.id)!.edges.length).toBe(2);
  });

  it('goes through a mountain where there is no way over it', () => {
    const g = newGame({ kind: 'region', regionId: 'ridge', seed: 42 }, 1e9);
    const hm = g.world.hm;
    let top = { x: 0, z: 0, h: -1 };
    for (let x = 10; x < 150; x += 2) for (let z = 10; z < 150; z += 2) { const h = hm.get(x, z); if (h > top.h) top = { x, z, h }; }
    // Straight across the summit, whichever way stays on the map.
    let start: Endpoint | null = null, end: Endpoint | null = null, dig;
    for (const [dx, dz] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]]) {
      const a: Endpoint = { kind: 'free', x: top.x - dx * 25, z: top.z - dz * 25 }, b: Endpoint = { kind: 'free', x: top.x + dx * 25, z: top.z + dz * 25 };
      if (!hm.inside(a.x, a.z, 3) || !hm.inside(b.x, b.z, 3)) continue;
      const t0 = performance.now();
      const routes = surveyRoutes(g.net, a, b, []);
      expect(performance.now() - t0).toBeLessThan(3000);
      dig = routes.find((r) => r.kind === 'tunnel');
      if (dig) { start = a; end = b; break; }
    }
    if (!start || !end) throw new Error('no way through the summit');
    expect(dig).toBeDefined();
    expect(dig!.tunnelLen).toBeGreaterThan(5);
    expect(dig!.steps.some((s) => s.tunnels)).toBe(true);
    expect(g.commissionSurvey(start, end)).toBe(true);
    g.pickSurveyRoute(g.survey!.routes.findIndex((r) => r.kind === 'tunnel'));
    await_(g);
    expect(g.hireBuilder()).toBe(true);
    expect([...g.net.edges.values()].some((e) => (e.tunnels ?? []).length > 0)).toBe(true);
    expect(joined(g, start, end)).toBe(true);
  });

  it('keeps a survey across a save, and the builder can lay it after loading', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = [g.world.towns.find((t) => t.name === 'Wexley')!, g.world.towns.find((t) => t.name === 'Millbrook')!];
    const start: Endpoint = { kind: 'free', x: a.x + 3, z: a.z }, end: Endpoint = { kind: 'free', x: b.x + 3, z: b.z };
    expect(g.commissionSurvey(start, end)).toBe(true);
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(h, JSON.parse(json));
    h.restored();
    expect(h.survey?.routes).toEqual(g.survey!.routes);
    expect(h.surveyDone()).toBe(false);
    await_(h);
    expect(h.hireBuilder()).toBe(true);
    expect(joined(h, start, end)).toBe(true);
  });

  it('turns down a survey too short to need one, or that nobody can afford', () => {
    const g = newGame(undefined, 1e8);
    const t = g.world.towns[0];
    expect(g.commissionSurvey({ kind: 'free', x: t.x, z: t.z }, { kind: 'free', x: t.x + 3, z: t.z })).toBe(false);
    g.money = 100;
    expect(g.commissionSurvey({ kind: 'free', x: t.x, z: t.z }, { kind: 'free', x: t.x + 40, z: t.z })).toBe(false);
    expect(g.survey).toBeNull();
  });
});
