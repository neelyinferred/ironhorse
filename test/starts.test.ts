import { describe, it, expect } from 'vitest';
import * as B from '../src/game/balance';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld } from '../src/world/worldgen';
import { VALLEY, seedRandom } from './helpers';
import type { Endpoint } from '../src/game/track';

// Valley, variation 1: the nearest towns have no river between them.
const fresh = (start: string) => { seedRandom(4); return new Game(generateWorld({ ...VALLEY, seed: 1 } as typeof VALLEY), 'Test Co.', start); };

/** The nearest two towns at least 15 apart, joined by track in 8-unit pieces, two stations and a light engine with one car. */
function smallLine(g: Game): boolean {
  const towns = g.world.towns;
  let best: { a: (typeof towns)[0]; b: (typeof towns)[0]; d: number } | null = null;
  for (const a of towns) for (const b of towns) {
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (a.id < b.id && d > 15 && (!best || d < best.d)) best = { a, b, d };
  }
  if (!best) return false;
  const { a, b, d } = best;
  const steps = Math.ceil(d / 8);
  let start: Endpoint = { kind: 'free', x: a.x + 1, z: a.z + 1 } as Endpoint;
  const nodes: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const end = { kind: 'free', x: a.x + 1 + (b.x - a.x) * (i / steps), z: a.z + 1 + (b.z - a.z) * (i / steps) } as Endpoint;
    const id = g.buildTrack(start, end, g.net.plan(start, end, 'trestle'));
    if (id === null) return false;
    if (!nodes.length) nodes.push([...g.net.nodes.keys()][0]);
    nodes.push(id);
    const n = g.net.nodes.get(id)!;
    start = { kind: 'node', nodeId: id, x: n.x, z: n.z } as Endpoint;
  }
  const [s1, s2] = [nodes[0], nodes[nodes.length - 1]].map((id) => { const n = g.net.nodes.get(id)!; return g.buildStation({ kind: 'node', nodeId: n.id, x: n.x, z: n.z } as Endpoint); });
  if (!s1 || !s2) return false;
  return !!g.buyTrain([s1.id, s2.id], 'light', ['pax']);
}

describe('how a company starts', () => {
  it('each start sets the opening cash, and the books begin there', () => {
    for (const s of B.STARTS) {
      const g = fresh(s.id);
      expect(g.money).toBe(s.cash);
      expect(g.books.startCash).toBe(s.cash);
      expect(g.start).toBe(s.id);
    }
    expect(B.STARTS.map((s) => s.cash)).toEqual([...B.STARTS.map((s) => s.cash)].sort((a, b) => b - a));
  });

  it('a shoestring start can just afford a short line, two stations and a light train', () => {
    const g = fresh('shoestring');
    expect(smallLine(g)).toBe(true);
    expect(g.money).toBeGreaterThanOrEqual(0);
    expect(g.money).toBeLessThan(40_000); // not much to spare
  });

  it('a start in debt must borrow, and then can build', () => {
    const g = fresh('debt');
    expect(g.money).toBeLessThan(0);
    expect(smallLine(g)).toBe(false); // nothing gets built on no money
    const h = fresh('debt');
    while (h.borrow()) { /* take all the bank offers */ }
    expect(h.debt).toBe(B.CREDIT_MIN);
    expect(smallLine(h)).toBe(true);
  });

  it('the start is saved', () => {
    const g = fresh('debt');
    const json = JSON.stringify(serialize(g, '1'));
    const h = new Game(generateWorld(JSON.parse(json).config), 'Test Co.');
    restore(h, JSON.parse(json));
    expect(h.start).toBe('debt');
    expect(h.money).toBe(g.money);
  });
});
