import { describe, it, expect } from 'vitest';
import { newGame } from './helpers';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import { GRADE_DISPLAY, underground, type Endpoint, type Plan, type TEdge } from '../src/game/track';
import { BED_HALF } from '../src/game/grading';

const RIDGE = { kind: 'region' as const, regionId: 'ridge', seed: 42 };
const FIVE = 5 / GRADE_DISPLAY;

/** A stretch of rough ground: track laid plainly climbs steeper than 5% somewhere, but easing to 5% can be built. */
function roughStretch(g: Game): { a: Endpoint; b: Endpoint; plain: Plan; eased: Plan } {
  for (let x = 20; x < 140; x += 7) for (let z = 20; z < 140; z += 7) {
    const a: Endpoint = { kind: 'free', x, z }, b: Endpoint = { kind: 'free', x: x + 14, z: z + 5 };
    const plain = g.net.plan(a, b);
    if (!plain.valid || plain.maxSlope < FIVE * 1.4 || plain.bridgeLen > 0) continue;
    const eased = g.net.plan(a, b, 'trestle', false, undefined, FIVE);
    if (eased.valid && eased.bridgeLen === 0) return { a, b, plain, eased };
  }
  throw new Error('no rough ground found');
}

describe('grading', () => {
  it('eases a jagged stretch to the grade asked, for the cost of the earth moved', () => {
    const g = newGame(RIDGE, 1e8);
    const { plain, eased } = roughStretch(g);
    expect(eased.maxSlope).toBeLessThan(plain.maxSlope);
    expect(eased.maxSlope).toBeLessThanOrEqual(FIVE * 1.1);
    expect(eased.earth!.cost).toBeGreaterThan(0);
    expect(eased.earth!.cut + eased.earth!.fill).toBeGreaterThan(0);
    expect(eased.cost).toBeGreaterThan(plain.cost);
    expect(plain.earth).toBeUndefined();
  });

  it('reshapes the ground to the bed when built, books the earthworks, and keeps it across a save', () => {
    const g = newGame(RIDGE, 1e8);
    const { a, b, eased } = roughStretch(g);
    const before = g.money;
    expect(g.buildTrack(a, b, eased)).not.toBeNull();
    expect(g.money).toBeCloseTo(before - eased.cost, 0);
    expect(g.books.open.build.earthworks).toBeCloseTo(eased.earth!.cost, 0);
    const edge = [...g.net.edges.values()][0];
    expect(edge.graded).toBe(true);
    // Under the bed the ground now lies just below the track, not poking through it or far beneath.
    const hm = g.world.hm;
    let worst = 0;
    for (const p of edge.pts.filter((_, k) => k % 4 === 0)) worst = Math.max(worst, Math.abs(hm.get(p.x, p.z) - (p.y - 0.07)));
    expect(worst).toBeLessThan(0.2);
    // Across a save the land is made again from its seed, and cut again (saves round the track a little).
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(h, JSON.parse(json));
    h.restored();
    expect([...h.net.edges.values()][0].graded).toBe(true);
    for (const p of edge.pts.filter((_, k) => k % 8 === 0)) {
      for (const [dx, dz] of [[0, 0], [BED_HALF, 0], [0, BED_HALF], [3, 3]]) expect(h.world.hm.get(p.x + dx, p.z + dz)).toBeCloseTo(hm.get(p.x + dx, p.z + dz), 3);
    }
  });

  it('leaves the ground alone for track that follows it', () => {
    const g = newGame(RIDGE, 1e8);
    const { a, b, plain } = roughStretch(g);
    const p = plain.pts[Math.floor(plain.pts.length / 2)].clone(), h0 = g.world.hm.get(p.x, p.z);
    expect(g.buildTrack(a, b, plain)).not.toBeNull();
    expect(g.world.hm.get(p.x, p.z)).toBe(h0);
    expect([...g.net.edges.values()][0].graded).toBeUndefined();
  });

  it('digs an open cut through a shallow hill for half what a tunnel costs, and tunnels the deep ones', () => {
    const g = newGame(RIDGE, 1e8);
    const B = { cut: 0, deep: 0 };
    let found: { a: Endpoint; b: Endpoint; bored: Plan; cut: Plan } | null = null;
    for (let x = 15; x < 145 && !found; x += 5) for (let z = 15; z < 145 && !found; z += 5) for (const [dx, dz] of [[16, 0], [0, 16], [12, 10]]) {
      const a: Endpoint = { kind: 'free', x, z }, b: Endpoint = { kind: 'free', x: x + dx, z: z + dz };
      const bored = g.net.plan(a, b, 'trestle', true);
      if (!bored.valid || bored.tunnelLen === 0 || bored.bridgeLen > 0) continue;
      const cut = g.net.plan(a, b, 'trestle', 'cut');
      if (!cut.valid || !cut.cutLen) { B.deep++; continue; }
      B.cut++;
      found = { a, b, bored, cut };
      break;
    }
    expect(found, JSON.stringify(B)).not.toBeNull();
    const { a, b, bored, cut } = found!;
    // The same line, through the same hill: cheaper dug than bored.
    expect(cut.tunnelLen).toBeLessThan(bored.tunnelLen);
    expect(cut.cost).toBeLessThan(bored.cost);
    expect(cut.cutCost).toBeCloseTo(cut.cutLen! * 7_000, -3);
    expect(cut.sections!.some((s) => s.what === 'Open cut')).toBe(true);
    // Built, the hill is dug down to the bed and the cut booked as earthworks.
    expect(g.buildTrack(a, b, cut)).not.toBeNull();
    const edge = [...g.net.edges.values()][0];
    expect(edge.graded).toBe(true);
    expect(g.books.open.build.earthworks).toBeGreaterThanOrEqual(cut.cutCost! - 1);
    const { from, to } = cut.cuts![0];
    let worst = 0;
    for (let k = from + 2; k < to - 1; k++) { const p = edge.pts[k]; worst = Math.max(worst, g.world.hm.get(p.x, p.z) - (p.y - 0.07)); }
    expect(worst).toBeLessThan(0.15);
    // Narrow and steep: a few miles out to the side the hill is untouched, and the faces show their strata.
    const fresh = generateWorld(g.world.config).hm;
    let marked = 0, moved = 0, far = 0;
    for (let k = from + 2; k < to - 1; k += 2) {
      const p = edge.pts[k], q = edge.pts[k + 1], dx = q.x - p.x, dz = q.z - p.z, L = Math.hypot(dx, dz);
      const sx = -dz / L, sz = dx / L;
      for (const side of [-1, 1]) {
        const ix = Math.round(p.x + sx * side * 1.9), iz = Math.round(p.z + sz * side * 1.9);
        const t = g.world.hm.tiles.locate(ix, iz);
        if (t.item.strata?.[t.lz * t.item.n + t.lx]) marked++;
        const fx = p.x + sx * side * 4.5, fz = p.z + sz * side * 4.5;
        far++; if (Math.abs(g.world.hm.get(fx, fz) - fresh.get(fx, fz)) > 0.05) moved++;
      }
    }
    expect(marked).toBeGreaterThan(0);
    expect(moved / far).toBeLessThan(0.15);
  });

  it('never buries track already there under the cuttings and embankments of a new line beside it', () => {
    // Deepest track a point of `e` lies under (tunnels and bridges aside).
    const buried = (h: Game, e: TEdge) => Math.max(0, ...e.pts.map((p, k) =>
      underground(e, k) || e.bridges.some((br) => k >= br.from && k <= br.to) ? 0 : h.world.hm.get(p.x, p.z) - p.y));
    const g = newGame(RIDGE, 1e9);
    const a: Endpoint = { kind: 'free', x: 20, z: 31 }, b: Endpoint = { kind: 'free', x: 36, z: 31 };
    g.buildTrack(a, b, g.net.plan(a, b));
    const old = [...g.net.edges.values()][0];
    // Three units over, eased to 5%: its earthworks used to bury the first line over two units deep.
    const c: Endpoint = { kind: 'free', x: 18, z: 34 }, d: Endpoint = { kind: 'free', x: 38, z: 34 };
    const eased = g.net.plan(c, d, 'trestle', false, undefined, FIVE);
    expect(eased.earth).toBeDefined();
    expect(g.buildTrack(c, d, eased)).not.toBeNull();
    const fresh = [...g.net.edges.values()].find((e) => e.graded)!;
    expect(buried(g, old)).toBeLessThan(0.05);
    expect(buried(g, fresh)).toBeLessThan(0.05);
    // A reload digs again in building order, with the same care.
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(h, JSON.parse(json));
    h.restored();
    expect(buried(h, h.net.edges.get(old.id)!)).toBeLessThan(0.05);
    expect(buried(h, h.net.edges.get(fresh.id)!)).toBeLessThan(0.05);
  });
});
