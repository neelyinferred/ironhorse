import type { Game } from '../game/game';
import type { Endpoint } from '../game/track';

/** Dev helper (?demo=1): lays a line between the two closest towns and starts a train. */
export function buildDemo(game: Game, level = 1, bridge = 'trestle', engine = 'light', minDist = 15) {
  const towns = game.world.towns;
  let best: { a: (typeof towns)[0]; b: (typeof towns)[0]; d: number } | null = null;
  for (const a of towns) for (const b of towns) {
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (a.id < b.id && d > minDist && (!best || d < best.d)) best = { a, b, d };
  }
  if (!best) return;
  const { a, b, d } = best;
  const steps = Math.ceil(d / 8);
  let start: Endpoint = { kind: 'free', x: a.x + 1, z: a.z + 1 };
  const nodes: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const end: Endpoint = { kind: 'free', x: a.x + 1 + (b.x - a.x) * t, z: a.z + 1 + (b.z - a.z) * t };
    const id = game.buildTrack(start, end, game.net.plan(start, end, bridge));
    if (id === null) return;
    if (!nodes.length) nodes.push([...game.net.nodes.keys()][0]);
    nodes.push(id);
    const n = game.net.nodes.get(id)!;
    start = { kind: 'node', nodeId: id, x: n.x, z: n.z };
  }
  const first = game.net.nodes.get(nodes[0])!, last = game.net.nodes.get(nodes[nodes.length - 1])!;
  const s1 = game.buildStation({ kind: 'node', nodeId: first.id, x: first.x, z: first.z });
  const s2 = game.buildStation({ kind: 'node', nodeId: last.id, x: last.x, z: last.z });
  if (!s1 || !s2) return;
  const cars = engine === 'consolidation' ? 6 : engine === 'mogul' ? 4 : 3;
  game.money += 200_000;
  game.buyTrain([s1.id, s2.id], engine, Array(cars).fill('pax'));
  game.money -= 200_000;
  if (level >= 2) {
    // Two trains head-on, with a passing station halfway.
    game.money += 200_000;
    game.books.startCash += 200_000; // a grant, so the books still balance
    const mid = [...game.net.nodes.values()].find((n) => n.edges.length === 2 && !n.stationId);
    if (mid) game.buildStation({ kind: 'node', nodeId: mid.id, x: mid.x, z: mid.z });
    game.buyTrain([s2.id, s1.id]);
  }
}
