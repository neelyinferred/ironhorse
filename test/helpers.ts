import * as THREE from 'three';
import { generateWorld } from '../src/world/worldgen';
import type { MapConfig } from '../src/world/regions';
import { RAIL_SCALE } from '../src/game/balance';
import { Game } from '../src/game/game';
import { buildDemo } from '../src/dev/demo';
import { TrainView } from '../src/render/trainView';
import { mulberry32 } from '../src/core/rng';
import type { Endpoint } from '../src/game/track';

export const VALLEY: MapConfig = { kind: 'region', regionId: 'valley', seed: 42 };

/**
 * Make the game's own randomness (town drift, passengers) repeatable. Call it at the start of
 * each test: a run then gives the same numbers every time.
 */
export function seedRandom(seed = 1) {
  Math.random = mulberry32(seed);
}

export function newGame(cfg: MapConfig = VALLEY, money?: number): Game {
  const g = new Game(generateWorld(cfg), 'Test Co.');
  if (money !== undefined) g.money = money;
  return g;
}

/** A game with the dev demo line (see src/dev/demo.ts). */
export function demoGame(level = 1, opts: { engine?: string; bridge?: string; minDist?: number; money?: number } = {}): Game {
  const g = newGame();
  buildDemo(g, level, opts.bridge ?? 'trestle', opts.engine ?? 'light', opts.minDist ?? 15);
  if (opts.money !== undefined) g.money = opts.money;
  return g;
}

export const doubleAll = (g: Game) => { for (const e of [...g.net.edges.values()]) g.upgradeEdge(e.id); };
export const stationIds = (g: Game) => [...g.stations.keys()];

/**
 * Build a long straight-ish line between the closest pair of towns at least `minD` apart that
 * can be laid in 8-unit pieces, with a station at each end (and one in the middle if asked).
 * Returns the station ids, ends first.
 */
export function longLine(g: Game, minD: number, mid: boolean): number[] {
  const towns = g.world.towns;
  const pairs: { a: (typeof towns)[0]; b: (typeof towns)[0]; d: number }[] = [];
  for (const a of towns) for (const b of towns) {
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (a.id < b.id && d > minD) pairs.push({ a, b, d });
  }
  pairs.sort((p, q) => p.d - q.d);
  const free = (x: number, z: number): Endpoint => ({ kind: 'free', x, z }) as Endpoint;
  const at = (a: { x: number; z: number }, b: { x: number; z: number }, t: number) => free(a.x + 1 + (b.x - a.x) * t, a.z + 1 + (b.z - a.z) * t);
  const ok = pairs.find(({ a, b, d }) => {
    const steps = Math.ceil(d / 8);
    for (let i = 0; i < steps; i++) if (!g.net.plan(at(a, b, i / steps), at(a, b, (i + 1) / steps), 'truss').valid) return false;
    return true;
  });
  if (!ok) throw new Error('no buildable line');
  const { a, b, d } = ok;
  const steps = Math.ceil(d / 8);
  let start = at(a, b, 0);
  const nodes: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const end = at(a, b, i / steps);
    const id = g.buildTrack(start, end, g.net.plan(start, end, 'truss'));
    if (id === null) throw new Error('track');
    if (!nodes.length) nodes.push([...g.net.nodes.keys()][0]);
    nodes.push(id);
    const n = g.net.nodes.get(id)!;
    start = { kind: 'node', nodeId: id, x: n.x, z: n.z } as Endpoint;
  }
  const byNode = (id: number) => { const n = g.net.nodes.get(id)!; return g.buildStation({ kind: 'node', nodeId: n.id, x: n.x, z: n.z } as Endpoint)!.id; };
  const ids = [byNode(nodes[0]), byNode(nodes[nodes.length - 1])];
  if (mid) ids.push(byNode(nodes[Math.floor(nodes.length / 2)]));
  return ids;
}

/** Track views for every train, placed each tick as the game draws them. */
export class Views {
  views = new Map<number, TrainView>();
  update(g: Game, dt = 0) {
    for (const t of g.trains.values()) {
      let v = this.views.get(t.id);
      if (!v) { v = new TrainView(t); this.views.set(t.id, v); }
      v.update(t, dt);
    }
  }
  vehicles(id: number): THREE.Object3D[] {
    return ((this.views.get(id) as unknown as { vehicles: { obj: THREE.Object3D }[] }).vehicles).map((v) => v.obj);
  }
  visible(id: number) { return this.views.get(id)!.group.visible; }
}

/**
 * Run a game for `days`, drawing the trains each tick, and count ticks where two trains'
 * vehicles come within `gap` of each other (passing through one another) and ticks where the
 * signalling rules are broken (see signalConflicts).
 */
/**
 * Signalling rules broken right now: two trains coming opposite ways into one single-track block,
 * or two trains in one section.
 */
export function signalConflicts(g: Game): number {
  let n = 0;
  for (const [b, own] of g.blocks.owners) {
    const blk = g.blocks.blocks.get(b)!;
    if (!blk.double && new Set(own.values()).size > 1) n++;
  }
  for (const h of g.blocks.secOwners.values()) if (h.size > 1) n++;
  return n;
}

export function runChecked(g: Game, days: number, dt = 0.1, gap = 0.45 * RAIL_SCALE) {
  const views = new Views();
  let collisions = 0, blockConflicts = 0;
  const first: string[] = [];
  while (g.day < days) {
    g.tick(dt);
    views.update(g);
    blockConflicts += signalConflicts(g);
    const ts = [...g.trains.values()].filter((t) => t.leg);
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const A = views.vehicles(ts[i].id).map((o) => o.position), Bv = views.vehicles(ts[j].id).map((o) => o.position);
      let min = Infinity;
      for (const a of A) for (const b of Bv) min = Math.min(min, Math.hypot(a.x - b.x, a.z - b.z));
      if (min < gap) {
        collisions++;
        if (first.length < 3) first.push(`day ${g.day.toFixed(1)}: ${ts[i].name} (${ts[i].status}) and ${ts[j].name} (${ts[j].status}) ${min.toFixed(2)} apart`);
      }
    }
  }
  return { collisions, blockConflicts, first, earned: [...g.trains.values()].reduce((a, t) => a + t.earnings, 0) };
}

/**
 * Run a game for `days`, drawing the trains each tick, and record the biggest distance any
 * car (and any engine or tender) moves in one tick: a jump shows up as a step far bigger than
 * the train's speed allows.
 */
export function largestSteps(g: Game, days: number, dt = 0.05) {
  const views = new Views();
  const last = new Map<THREE.Object3D, THREE.Vector3>();
  const worst = { car: 0, engine: 0, carAt: '', engineAt: '' };
  const turns: Record<string, number> = {};
  const was = new Map<number, string>();
  while (g.day < days) {
    g.tick(dt);
    for (const t of g.trains.values()) {
      if (was.get(t.id) === 'running' && t.state === 'loading') { const k = t.turn?.mode ?? 'none'; turns[k] = (turns[k] ?? 0) + 1; }
      was.set(t.id, t.state);
      const tv = views.views.get(t.id) ?? (views.views.set(t.id, new TrainView(t)), views.views.get(t.id)!);
      tv.update(t, dt);
      views.vehicles(t.id).forEach((o, i) => {
        const p = o.position.clone(), q = last.get(o);
        if (q && tv.group.visible && o.visible) {
          const m = p.distanceTo(q);
          const where = `${t.name} ${t.state} day ${g.day.toFixed(2)}`;
          if (i < 2 && m > worst.engine) { worst.engine = m; worst.engineAt = where; }
          if (i >= 2 && m > worst.car) { worst.car = m; worst.carAt = where; }
        }
        last.set(o, p);
      });
    }
  }
  return { ...worst, turns };
}
