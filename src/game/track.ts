import * as THREE from 'three';
import { SEA, type HeightField } from '../world/heightmap';
import * as B from './balance';
import { landAt, landInfo, type LandMap, type WorldLand } from '../world/land';

export const STEP = 0.25; // spacing of points along track
export const DECK = SEA + 0.55; // bridge deck height over water
export const MIN_RADIUS = 2.5;
export const GRADE_DISPLAY = 20; // slope -> displayed percent
export const MAX_SLOPE = 0.5; // 10% displayed
export const MAX_LEN = 45;

export interface TNode {
  id: number;
  x: number;
  y: number;
  z: number;
  edges: number[];
  stationId?: number;
  /** A crossover between the two tracks of double track: splits it into signalled sections. */
  crossover?: boolean;
}

export interface TEdge {
  id: number;
  a: number;
  b: number;
  pts: THREE.Vector3[];
  len: number;
  maxSlope: number;
  cost: number;
  double: boolean;
  bridges: Bridge[];
  /** Tunnels through hills, over point indices [from, to]. */
  tunnels: Tunnel[];
  /** Built on cuttings and embankments: the ground was reshaped to its bed. */
  graded?: boolean;
  /** Open cuts: shallow hills dug out from the top, over point indices [from, to]. */
  cuts?: Tunnel[];
  /** When it was laid, in building order (its id then; a split keeps its parent's): earthworks leave older track's ground alone. */
  built?: number;
  /** The day it was laid (or last relaid): old track costs more to keep up. */
  laid?: number;
}

/** A bridge over point indices [from, to] of an edge. */
export interface Bridge {
  from: number;
  to: number;
  type: string;
}

export const bridgeLength = (b: Bridge) => (b.to - b.from) * STEP;

/** A tunnel over point indices [from, to] of an edge. */
export interface Tunnel {
  from: number;
  to: number;
}
export const tunnelLength = (t: Tunnel) => (t.to - t.from) * STEP;
/** Is point `i` of the edge underground (well inside a tunnel, away from its portals)? */
export const underground = (e: { tunnels?: Tunnel[] }, i: number) => (e.tunnels ?? []).some((t) => i > t.from + 2 && i < t.to - 2);
/** The edge's points out in the open (not underground). */
/** How to get through a hill: climb it, tunnel it, or tunnel only where it is deep and dig an open cut where it is shallow. */
export type Bore = boolean | 'cut';
export const openPts = (e: { pts: THREE.Vector3[]; tunnels?: Tunnel[] }) => e.pts.filter((_, i) => !underground(e, i));

export type Endpoint =
  | { kind: 'node'; nodeId: number; x: number; z: number }
  | { kind: 'edge'; edgeId: number; index: number; x: number; z: number }
  | { kind: 'free'; x: number; z: number };

export interface Plan {
  pts: THREE.Vector3[];
  len: number;
  maxSlope: number;
  bridgeLen: number;
  cost: number;
  valid: boolean;
  reason?: string;
  bridges: Bridge[];
  tunnels: Tunnel[];
  tunnelLen: number;
  /** What the ground added to the cost (clearing forest, cutting rock, filling marsh), and the land that added most. */
  landExtra: number;
  landWhy?: string;
  /** The stretches it crosses (by ground, bridge or tunnel) and what each costs: point ranges. */
  sections?: { from: number; to: number; cost: number; what: string }[];
  /** Stretches steep enough to slow a train: point ranges, their steepest slope and where it is. */
  steep?: { from: number; to: number; slope: number; at: number }[];
  /** Eased to a grade: the cuttings and embankments, what they cost, and how deep and tall they go. */
  earth?: { cost: number; cut: number; fill: number; deepest: number; tallest: number };
  /** Open cuts: shallow hills dug out from the top instead of tunnelled, over point indices. */
  cuts?: Tunnel[];
  cutLen?: number;
  cutCost?: number;
}

/** A slope from which trains noticeably slow (2% as shown). */
export const STEEP_SLOPE = 0.1;
/** Stretches shorter than this are folded into their neighbour for the cost notes. */
const MIN_SECTION = 1.2;

/**
 * Track heights eased to at most `m` per point, as near the ground (`floor`) as that allows:
 * halfway between the lowest such line that stays on or above the ground everywhere (all
 * embankment) and the highest that stays on or below it (all cutting), so cut and fill roughly
 * balance. Joins with existing track keep their heights, and decks over water stay clear of it.
 */
function gradeProfile(floor: number[], m: number, eA: number | null, eB: number | null, wet: boolean[]): number[] {
  const N = floor.length;
  const lo = floor.slice(), hi = floor.slice();
  for (let i = 1; i < N; i++) { lo[i] = Math.max(lo[i], lo[i - 1] - m); hi[i] = Math.min(hi[i], hi[i - 1] + m); }
  for (let i = N - 2; i >= 0; i--) { lo[i] = Math.max(lo[i], lo[i + 1] - m); hi[i] = Math.min(hi[i], hi[i + 1] + m); }
  let y = lo.map((v, i) => (v + hi[i]) / 2);
  // A light moving average (it can't steepen the line), for gentle vertical curves.
  for (let pass = 0; pass < 2; pass++) {
    const t = y.slice();
    for (let i = 0; i < N; i++) {
      let sum = 0, c = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(N - 1, i + 4); j++) { sum += y[j]; c++; }
      t[i] = sum / c;
    }
    y = t;
  }
  // Within reach of each fixed end at the grade (clamping between such lines can't steepen it either).
  for (let i = 0; i < N; i++) {
    if (eA !== null) y[i] = Math.min(eA + m * i, Math.max(eA - m * i, y[i]));
    if (eB !== null) y[i] = Math.min(eB + m * (N - 1 - i), Math.max(eB - m * (N - 1 - i), y[i]));
    if (wet[i]) y[i] = Math.max(y[i], floor[i]);
  }
  if (eA !== null) y[0] = eA;
  if (eB !== null) y[N - 1] = eB;
  return y;
}

/** Runs of a plan's points steep enough to slow a train (gaps of a few points are bridged over). */
function steepRuns(pts: THREE.Vector3[]): { from: number; to: number; slope: number; at: number }[] {
  const out: { from: number; to: number; slope: number; at: number }[] = [];
  // The same windows as maxSlopeOf, so the notes agree with the grade the tooltip gives.
  for (let i = 0; i + 4 < pts.length; i++) {
    const run = Math.hypot(pts[i + 4].x - pts[i].x, pts[i + 4].z - pts[i].z) || 1;
    const g = Math.abs(pts[i + 4].y - pts[i].y) / run;
    if (g < STEEP_SLOPE) continue;
    const last = out[out.length - 1];
    if (last && i - last.to <= 8) { last.to = i + 4; if (g > last.slope) { last.slope = g; last.at = i + 2; } }
    else out.push({ from: i, to: i + 4, slope: g, at: i + 2 });
  }
  return out.filter((r) => r.to > r.from);
}

export interface Leg {
  pts: THREE.Vector3[];
  cum: number[];
  len: number;
  edges: number[];
  dirs: boolean[]; // traversed a->b?
  starts: number[]; // distance along the leg where each edge begins
  lane: number[]; // per point: sideways offset of the running line (double track keeps right)
  limit: number[]; // per point: speed limit (Infinity = none), from bridges
}

export const LANE = 0.3 * B.RAIL_SCALE; // half the spacing between the two tracks of double track

function pathLength(pts: THREE.Vector3[]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += pts[i].distanceTo(pts[i - 1]);
  return l;
}

function maxSlopeOf(pts: THREE.Vector3[]) {
  let m = 0;
  for (let i = 0; i + 4 < pts.length; i++) {
    const run = Math.hypot(pts[i + 4].x - pts[i].x, pts[i + 4].z - pts[i].z) || 1;
    m = Math.max(m, Math.abs(pts[i + 4].y - pts[i].y) / run);
  }
  return m;
}

const v2 = (x: number, z: number) => new THREE.Vector2(x, z);

export class TrackNet {
  nodes = new Map<number, TNode>();
  edges = new Map<number, TEdge>();
  /** Edges that were split, so stale references (e.g. in a running train's leg) can be resolved. */
  splitFrom = new Map<number, [number, number]>();
  nextId = 1;

  /** What the land is like: sets what track costs to lay across it. */
  land?: LandMap | WorldLand;

  constructor(public hm: HeightField) {}

  addNode(x: number, y: number, z: number): TNode {
    const node: TNode = { id: this.nextId++, x, y, z, edges: [] };
    this.nodes.set(node.id, node);
    return node;
  }

  addEdge(a: number, b: number, pts: THREE.Vector3[], cost: number, bridges: Bridge[] = [], tunnels: Tunnel[] = []): TEdge {
    // Held to the precision a save keeps, so a loaded game runs exactly as this one does.
    for (const p of pts) p.set(Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4, Math.round(p.z * 1e4) / 1e4);
    const e: TEdge = { id: this.nextId++, a, b, pts, len: pathLength(pts), maxSlope: maxSlopeOf(pts), cost, double: false, bridges, tunnels };
    this.edges.set(e.id, e);
    this.nodes.get(a)!.edges.push(e.id);
    this.nodes.get(b)!.edges.push(e.id);
    return e;
  }

  removeEdge(id: number): TEdge | undefined {
    const e = this.edges.get(id);
    if (!e) return;
    this.edges.delete(id);
    for (const nid of [e.a, e.b]) {
      const n = this.nodes.get(nid);
      if (n) n.edges = n.edges.filter((x) => x !== id);
    }
    return e;
  }

  /** Split an edge at a point index, returning the new middle node and the two new edges. */
  splitEdge(edgeId: number, index: number): { node: TNode; e1: TEdge; e2: TEdge; removed: TEdge } {
    const e = this.edges.get(edgeId)!;
    index = Math.max(1, Math.min(e.pts.length - 2, index));
    const p = e.pts[index];
    const node = this.addNode(p.x, p.y, p.z);
    const f = index / (e.pts.length - 1);
    this.removeEdge(edgeId);
    const clip = <T extends { from: number; to: number }>(spans: T[], lo: number, hi: number, shift: number) => spans
      .map((br) => ({ ...br, from: Math.max(br.from, lo) - shift, to: Math.min(br.to, hi) - shift }))
      .filter((br) => br.to - br.from >= 1);
    const last = e.pts.length - 1;
    const e1 = this.addEdge(e.a, node.id, e.pts.slice(0, index + 1), e.cost * f, clip(e.bridges, 0, index, 0), clip(e.tunnels ?? [], 0, index, 0));
    const e2 = this.addEdge(node.id, e.b, e.pts.slice(index), e.cost * (1 - f), clip(e.bridges, index, last, index), clip(e.tunnels ?? [], index, last, index));
    e1.double = e2.double = e.double;
    if (e.graded) e1.graded = e2.graded = true;
    if (e.cuts?.length) { e1.cuts = clip(e.cuts, 0, index, 0); e2.cuts = clip(e.cuts, index, last, index); }
    e1.built = e2.built = e.built ?? e.id;
    e1.laid = e2.laid = e.laid;
    this.splitFrom.set(e.id, [e1.id, e2.id]);
    return { node, e1, e2, removed: e };
  }

  /** Horizontal direction leaving `nodeId` along `edge`. */
  leavingDir(nodeId: number, edge: TEdge): THREE.Vector2 {
    const p = edge.pts, k = Math.min(4, p.length - 1);
    const [from, to] = edge.a === nodeId ? [p[0], p[k]] : [p[p.length - 1], p[p.length - 1 - k]];
    return v2(to.x - from.x, to.z - from.z).normalize();
  }

  /** Horizontal direction of travel when finishing `edge`. */
  arrivingDir(edge: TEdge, forward: boolean): THREE.Vector2 {
    const p = edge.pts, k = Math.min(4, p.length - 1);
    const [from, to] = forward ? [p[p.length - 1 - k], p[p.length - 1]] : [p[k], p[0]];
    return v2(to.x - from.x, to.z - from.z).normalize();
  }

  nearestNode(x: number, z: number, maxD: number): TNode | null {
    let best: TNode | null = null, bd = maxD;
    for (const n of this.nodes.values()) {
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  nearestEdgePoint(x: number, z: number, maxD: number): { edge: TEdge; index: number; dist: number } | null {
    let best: { edge: TEdge; index: number; dist: number } | null = null;
    for (const e of this.edges.values()) {
      for (let i = 0; i < e.pts.length; i++) {
        const d = Math.hypot(e.pts[i].x - x, e.pts[i].z - z);
        if (d < maxD && (!best || d < best.dist)) best = { edge: e, index: i, dist: d };
      }
    }
    if (!best) return null;
    // Too close to an end: caller should use the node instead.
    if (best.index < 3 || best.index > best.edge.pts.length - 4) return null;
    return best;
  }

  endpointXZ(ep: Endpoint): THREE.Vector2 {
    if (ep.kind === 'node') { const n = this.nodes.get(ep.nodeId)!; return v2(n.x, n.z); }
    if (ep.kind === 'edge') { const p = this.edges.get(ep.edgeId)!.pts[ep.index]; return v2(p.x, p.z); }
    return v2(ep.x, ep.z);
  }

  private endpointY(ep: Endpoint): number | null {
    if (ep.kind === 'node') return this.nodes.get(ep.nodeId)!.y;
    if (ep.kind === 'edge') return this.edges.get(ep.edgeId)!.pts[ep.index].y;
    return null;
  }

  /**
   * Track must join existing track smoothly. Returns the required travel
   * direction at this endpoint, null if it is free, or 'sharp' if no
   * smooth join is possible from this direction.
   */
  joinTangent(ep: Endpoint, dir: THREE.Vector2, isStart: boolean): THREE.Vector2 | null | 'sharp' {
    let cands: THREE.Vector2[] = [];
    if (ep.kind === 'node') {
      const node = this.nodes.get(ep.nodeId)!;
      cands = node.edges.map((id) => {
        const u = this.leavingDir(node.id, this.edges.get(id)!);
        return isStart ? u.negate() : u;
      });
    } else if (ep.kind === 'edge') {
      const p = this.edges.get(ep.edgeId)!.pts, i = ep.index;
      const t = v2(p[i + 2].x - p[i - 2].x, p[i + 2].z - p[i - 2].z).normalize();
      cands = [t, t.clone().negate()];
    }
    if (cands.length === 0) return null;
    let best: THREE.Vector2 | null = null, bd = 0.05;
    for (const c of cands) { const d = c.dot(dir); if (d > bd) { bd = d; best = c; } }
    return best ?? 'sharp';
  }

  /**
   * The grade of existing track at a join, along `t` (the new track's direction of travel there):
   * the track behind a start, or ahead of an end. Null if nothing is joined there.
   */
  private joinGrade(ep: Endpoint, t: THREE.Vector2, isStart: boolean): number | null {
    const y0 = this.endpointY(ep);
    if (y0 === null) return null;
    const P = (q: THREE.Vector3) => v2(q.x, q.z);
    const at = this.endpointXZ(ep);
    let cands: THREE.Vector3[] = [];
    if (ep.kind === 'node') {
      cands = this.nodes.get(ep.nodeId)!.edges.map((id) => {
        const e = this.edges.get(id)!, k = Math.min(4, e.pts.length - 1);
        return e.a === ep.nodeId ? e.pts[k] : e.pts[e.pts.length - 1 - k];
      });
    } else if (ep.kind === 'edge') {
      const p = this.edges.get(ep.edgeId)!.pts;
      cands = [p[Math.max(0, ep.index - 4)], p[Math.min(p.length - 1, ep.index + 4)]];
    }
    for (const q of cands) {
      const u = P(q).sub(at), d = u.length();
      if (d < 1e-6) continue;
      const c = u.dot(t) / d;
      if (isStart && c < -0.95) return (y0 - q.y) / d;
      if (!isStart && c > 0.95) return (q.y - y0) / d;
    }
    return null;
  }

  /**
   * `from`: plan as if `start` (a free point) were the end of track just laid, arriving there
   * heading `dir` at height `y`. Lets a survey check the next piece before the last is built.
   */
  plan(start: Endpoint, end: Endpoint, bridgeType = 'trestle', tunnelsOk: Bore = false, from?: { dir: THREE.Vector2; y: number; grade?: number }, grade: number | null = null): Plan {
    const hm = this.hm;
    const A = this.endpointXZ(start), Bp = this.endpointXZ(end);
    const D = Bp.clone().sub(A), L = D.length();
    const fail = (reason: string, pts: THREE.Vector3[] = []): Plan =>
      ({ pts, len: L, maxSlope: 0, bridgeLen: 0, cost: 0, valid: false, reason, bridges: [], tunnels: [], tunnelLen: 0, landExtra: 0 });
    if (L < 0.5) return fail('Too short');
    const dir = D.clone().normalize();

    const tA = from ? (from.dir.dot(dir) > 0.05 ? from.dir.clone() : 'sharp' as const) : this.joinTangent(start, dir, true);
    const tB = this.joinTangent(end, dir, false);

    // Cubic Bezier between endpoints, honoring join directions.
    const k = L * 0.42;
    const P1 = tA instanceof THREE.Vector2 ? A.clone().addScaledVector(tA, k) : A.clone().addScaledVector(D, 1 / 3);
    const P2 = tB instanceof THREE.Vector2 ? Bp.clone().addScaledVector(tB, -k) : A.clone().addScaledVector(D, 2 / 3);
    const dense: THREE.Vector2[] = [];
    const S = Math.max(40, Math.ceil(L * 12));
    for (let i = 0; i <= S; i++) {
      const t = i / S, u = 1 - t;
      dense.push(v2(
        u * u * u * A.x + 3 * u * u * t * P1.x + 3 * u * t * t * P2.x + t * t * t * Bp.x,
        u * u * u * A.y + 3 * u * u * t * P1.y + 3 * u * t * t * P2.y + t * t * t * Bp.y,
      ));
    }
    // Resample to even spacing.
    const flat: THREE.Vector2[] = [dense[0].clone()];
    let acc = 0;
    for (let i = 1; i < dense.length; i++) {
      let seg = dense[i].distanceTo(dense[i - 1]);
      let from = dense[i - 1].clone();
      while (acc + seg >= STEP) {
        const need = STEP - acc;
        from = from.clone().lerp(dense[i], need / seg);
        flat.push(from);
        seg -= need; acc = 0;
      }
      acc += seg;
    }
    if (flat[flat.length - 1].distanceTo(Bp) < STEP * 0.5) flat[flat.length - 1] = Bp.clone();
    else flat.push(Bp.clone());

    // Heights: follow the ground, smoothed into a rideable grade, decks over water.
    const N = flat.length;
    const ground = flat.map((p) => hm.get(p.x, p.y));
    const wet = ground.map((g) => g < SEA + 0.25);
    const floor = ground.map((g, i) => (wet[i] ? DECK : g + 0.04));
    // Joining existing track fixes the height there; it acts as a bank.
    const eA = from ? from.y : this.endpointY(start), eB = this.endpointY(end);
    if (eA !== null) { floor[0] = eA; wet[0] = false; }
    if (eB !== null) { floor[N - 1] = eB; wet[N - 1] = false; }
    const smooth = (fl: number[]) => {
      let s = fl.slice();
      // The window narrows evenly towards the ends (held at the ground or the track joined), so
      // the track ramps into them instead of stepping at the last point.
      for (let pass = 0; pass < 6; pass++) {
        const t = s.slice();
        for (let i = 1; i < N - 1; i++) {
          const r = Math.min(6, i, N - 1 - i);
          let sum = 0, c = 0;
          for (let j = i - r; j <= i + r; j++) { sum += s[j]; c++; }
          t[i] = sum / c;
          if (pass >= 3) t[i] = Math.max(t[i], fl[i]);
        }
        s = t; s[0] = fl[0]; s[N - 1] = fl[N - 1];
      }
      return s;
    };
    // First guess, then hold water crossings level with the approaching track instead of
    // dipping to the waterline: carry the highest nearby approach height out over the
    // low banks and run straight from one side to the other.
    const s0 = smooth(floor);
    const W = 8; // how far back (in points) to look for the approach height
    for (let i = 0; i < N; i++) {
      if (!wet[i]) continue;
      let j = i;
      while (j + 1 < N && wet[j + 1]) j++;
      const a = i - 1, b = j + 1;
      let mA = -1, mB = -1;
      for (let k = Math.max(0, a - W); k <= a; k++) if (mA < 0 || s0[k] > s0[mA]) mA = k;
      for (let k = Math.min(N - 1, b + W); k >= b && b < N; k--) if (mB < 0 || s0[k] > s0[mB]) mB = k;
      const hA = mA >= 0 ? s0[mA] : undefined, hB = mB >= 0 ? s0[mB] : undefined;
      const l = hA ?? hB ?? DECK, r = hB ?? hA ?? DECK;
      const x0 = mA >= 0 ? mA : i, x1 = mB >= 0 ? mB : j;
      for (let k = x0; k <= x1; k++) {
        if ((k === 0 && eA !== null) || (k === N - 1 && eB !== null)) continue; // joins keep their height
        const u = x1 > x0 ? (k - x0) / (x1 - x0) : 0;
        floor[k] = Math.max(floor[k], DECK, l + (r - l) * u);
      }
      i = j;
    }
    // Tunnels: where a hill stands well above a straight grade between the two ends, run at
    // that grade through it rather than climbing over.
    if (tunnelsOk) {
      const line = (i: number) => floor[0] + ((floor[N - 1] - floor[0]) * i) / (N - 1);
      for (let i = 1; i < N - 1; i++) {
        if (wet[i] || floor[i] <= line(i)) continue;
        let j = i, peak = 0;
        while (j + 1 < N - 1 && !wet[j + 1] && floor[j + 1] > line(j + 1)) j++;
        for (let k = i; k <= j; k++) peak = Math.max(peak, ground[k] - line(k));
        if (peak >= B.TUNNEL_MIN_COVER) for (let k = i; k <= j; k++) floor[k] = line(k);
        i = j;
      }
    }
    // Eased to a grade: cut through the humps and fill the hollows, else follow the ground.
    const graded = grade !== null && grade > 0;
    const s = graded ? gradeProfile(floor, grade! * STEP, eA, eB, wet) : smooth(floor);
    // Carry on at the grade of the track joined, easing into this piece's own profile: no peak or
    // dip at the join.
    // A loose end leaves at the lie of the land across it, so whatever is laid on from it later
    // can carry on smoothly too.
    const lie = (i: number, j: number) => {
      const u = flat[i].clone().sub(flat[j]).normalize(), p = flat[i];
      const a = hm.get(p.x - u.x, p.y - u.y), b = hm.get(p.x + u.x, p.y + u.y);
      return Math.min(0.3, Math.max(-0.3, (Math.max(b, SEA) - Math.max(a, SEA)) / 2));
    };
    const gA = from ? from.grade ?? null : tA instanceof THREE.Vector2 ? this.joinGrade(start, tA, true) : eA === null && N > 4 ? -lie(0, 4) : null;
    const gB = tB instanceof THREE.Vector2 ? this.joinGrade(end, tB, false) : eB === null && N > 4 ? lie(N - 1, N - 5) : null;
    const M = Math.min(10, Math.floor((N - 1) / 3));
    const easeJoins = (overWater: boolean) => {
      if (M < 2) return;
      const blend = (i0: number, sign: number, g: number) => {
        const y0 = s[i0];
        for (let k = 1; k <= M; k++) {
          const i = i0 + sign * k, w = ((k / M) * (k / M)) * (3 - 2 * (k / M));
          if (wet[i] && !overWater) break;
          const along = flat[i].distanceTo(flat[i0]);
          s[i] = (y0 + sign * g * along) * (1 - w) + s[i] * w;
          s[i] = Math.max(s[i], floor[i]); // never into the ground, and a deck stays clear of the water
        }
      };
      if (gA !== null) blend(0, 1, gA);
      if (gB !== null) blend(N - 1, -1, gB);
    };
    // A loose end carries on its approach grade, and meets the ground just beyond it, rather than
    // following a bank down (or stopping short of one) at its last step: on a low embankment, at
    // most this far up. Track laid on from it later can then run on smoothly.
    const LOOSE_UP = 0.45;
    if (N > 6) {
      const beyond = (i: number, j: number) => {
        const u = flat[i].clone().sub(flat[j]).normalize();
        return hm.get(flat[i].x + u.x * 0.5, flat[i].y + u.y * 0.5) + 0.04;
      };
      if (eA === null && !wet[0]) s[0] = Math.max(s[0], Math.min(floor[0] + LOOSE_UP, Math.max(2 * s[1] - s[2], beyond(0, 4))));
      if (eB === null && !wet[N - 1]) s[N - 1] = Math.max(s[N - 1], Math.min(floor[N - 1] + LOOSE_UP, Math.max(2 * s[N - 2] - s[N - 3], beyond(N - 1, N - 5))));
    }
    easeJoins(false);
    const pts = flat.map((p, i) => new THREE.Vector3(p.x, s[i], p.y));
    // Under cover: tunnel, portal to portal.
    const tunnels: Tunnel[] = [], cuts: Tunnel[] = [];
    if (tunnelsOk) {
      for (let i = 0; i < N; i++) {
        const under = graded ? B.CUT_TUNNEL : 0.3; // graded: shallower than this is a cutting
        if (ground[i] - s[i] < under) continue;
        let j = i, peak = 0;
        while (j + 1 < N && ground[j + 1] - s[j + 1] >= under) j++;
        for (let k = i; k <= j; k++) peak = Math.max(peak, ground[k] - s[k]);
        // Portals where the track meets the hillside.
        let from = Math.max(0, i - 1), to = Math.min(N - 1, j + 1);
        while (from > 0 && ground[from] - s[from] > 0.05) from--;
        while (to < N - 1 && ground[to] - s[to] > 0.05) to++;
        if (tunnelsOk === 'cut' && peak <= B.OPEN_CUT_MAX) {
          const lc = cuts[cuts.length - 1];
          if (lc && from - lc.to <= 3) lc.to = to; else cuts.push({ from, to });
          i = j;
          continue;
        }
        const last = tunnels[tunnels.length - 1];
        if (peak >= B.TUNNEL_MIN_COVER * 0.6) { if (last && from - last.to <= 3) last.to = to; else tunnels.push({ from, to }); }
        i = j;
      }
    }

    // Bridges wherever we cross water or run high above the ground.
    const over = ground.map((g, i) => g < SEA || s[i] - g > (graded ? B.FILL_MAX : 0.45));
    const bridges: Bridge[] = [];
    for (let i = 0; i < N; i++) {
      if (!over[i]) continue;
      const from = Math.max(0, i - 1);
      let j = i;
      while (j + 1 < N && over[j + 1]) j++;
      const to = Math.min(N - 1, j + 1);
      const last = bridges[bridges.length - 1];
      if (last && from - last.to <= 3) last.to = to; else bridges.push({ from, to, type: bridgeType });
      i = j;
    }
    // Bridge decks run straight between their abutments, never sagging in the middle.
    for (const br of bridges) {
      const y0 = s[br.from], y1 = s[br.to];
      for (let k = br.from + 1; k < br.to; k++) {
        const u = (k - br.from) / (br.to - br.from);
        s[k] = Math.max(floor[k], y0 + (y1 - y0) * u);
        pts[k].y = s[k];
      }
    }
    // A bridge starting right at a join still carries on at the joined track's grade.
    if (bridges.some((br) => br.from < M || br.to > N - 1 - M)) { easeJoins(true); for (let k = 0; k < N; k++) pts[k].y = s[k]; }
    // Plain track and earthworks cost what the ground makes them: more through forest, rock and marsh.
    const spanned = new Uint8Array(N);
    for (const sp of [...bridges, ...tunnels]) for (let k = sp.from + 1; k <= sp.to; k++) spanned[k] = 1;
    let ground$ = 0, landExtra = 0, cut$ = 0, cutLen = 0;
    const extraBy = new Map<string, number>();
    const bt = B.bridgeById(bridgeType);
    // The cost notes: one stretch per run of the same ground (or a bridge or tunnel).
    const raw: { from: number; to: number; cost: number; what: string; len: number; span?: boolean }[] = [];
    const addTo = (i: number, what: string, cost: number, span = false) => {
      const last = raw[raw.length - 1], step = pts[i].distanceTo(pts[i - 1]);
      if (last && last.what === what) { last.to = i; last.cost += cost; last.len += step; }
      else raw.push({ from: i - 1, to: i, cost, what, len: step, span });
    };
    // Eased to a grade: cuttings and embankments, the earth moved for the bed and its sloping sides.
    const earth: Plan['earth'] = graded ? { cost: 0, cut: 0, fill: 0, deepest: 0, tallest: 0 } : undefined;
    const inCut = new Uint8Array(N);
    for (const c of cuts) for (let k = c.from + 1; k <= c.to; k++) if (!spanned[k]) inCut[k] = 1;
    for (let i = 1; i < N; i++) {
      if (spanned[i]) continue;
      const base = pts[i].distanceTo(pts[i - 1]) * B.TRACK_PER_UNIT + Math.abs(s[i] - s[i - 1]) * B.EARTHWORK_PER_UNIT_RISE;
      const li = this.land ? landInfo(landAt(this.land, pts[i].x, pts[i].z)) : null;
      const m = li?.trackCost ?? 1;
      ground$ += base * m;
      if (li && m > 1) { landExtra += base * (m - 1); extraBy.set(li.name, (extraBy.get(li.name) ?? 0) + base * (m - 1)); }
      let what = li?.name ?? 'Track', dug = 0;
      const d = s[i] - 0.04 - ground[i], depth = Math.abs(d);
      if (inCut[i]) {
        const step = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        dug = step * B.OPEN_CUT_PER_UNIT;
        cut$ += dug; cutLen += step;
        what = 'Open cut';
      } else if (earth && !wet[i] && depth >= 0.05) {
        const step = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        dug = step * depth * (0.9 + depth) * B.EARTH_PER_UNIT * m;
        earth.cost += dug;
        if (d < 0) { earth.cut += step; earth.deepest = Math.max(earth.deepest, depth); } else { earth.fill += step; earth.tallest = Math.max(earth.tallest, depth); }
        if (depth >= 0.25) what = d < 0 ? 'Cutting' : 'Embankment';
      }
      addTo(i, what, base * m + dug);
    }
    if (earth) earth.cost = Math.round(earth.cost / 100) * 100;
    for (const br of bridges) raw.push({ from: br.from, to: br.to, cost: bridgeLength(br) * bt.costPerUnit, what: bt.name, len: bridgeLength(br), span: true });
    for (const tu of tunnels) raw.push({ from: tu.from, to: tu.to, cost: tunnelLength(tu) * B.TUNNEL_PER_UNIT, what: 'Tunnel', len: tunnelLength(tu), span: true });
    raw.sort((a, b) => a.from - b.from);
    // Fold short runs of ground into the one before (or after): bridges and tunnels always stand alone.
    const sections: typeof raw = [];
    for (const r of raw) {
      const last = sections[sections.length - 1];
      if (last && !r.span && !last.span && (r.len < MIN_SECTION || last.what === r.what)) {
        last.to = r.to; last.cost += r.cost; if (r.len > last.len && last.what !== r.what) last.what = r.what; last.len += r.len;
      } else if (last && !r.span && !last.span && last.len < MIN_SECTION) {
        last.to = r.to; last.cost += r.cost; last.what = r.what; last.len += r.len;
      } else sections.push({ ...r });
    }
    const bridgeLen = bridges.reduce((a, br) => a + bridgeLength(br), 0);
    const tunnelLen = tunnels.reduce((a, t) => a + tunnelLength(t), 0);
    const len = pathLength(pts);
    const maxSlope = maxSlopeOf(pts);
    const cost = Math.round((ground$ + bridgeLen * bt.costPerUnit + tunnelLen * B.TUNNEL_PER_UNIT + cut$ + (earth?.cost ?? 0)) / 100) * 100;
    const landWhy = [...extraBy].sort((a, b) => b[1] - a[1])[0]?.[0];
    const plan: Plan = { pts, len, maxSlope, bridgeLen, cost, valid: true, bridges, tunnels, tunnelLen, landExtra: Math.round(landExtra / 100) * 100, landWhy,
      sections: sections.map(({ from, to, cost, what }) => ({ from, to, cost, what })), steep: steepRuns(pts), earth,
      cuts, cutLen, cutCost: Math.round(cut$ / 100) * 100 };
    const bad = (reason: string) => ({ ...plan, valid: false, reason });

    if (start.kind === 'node' && end.kind === 'node' && start.nodeId === end.nodeId) return bad('Pick a different end point');
    if (start.kind === 'edge' && end.kind === 'edge' && start.edgeId === end.edgeId) return bad('Cannot join a track to itself');
    if (L < 1.5) return bad('Too short');
    if (L > MAX_LEN) return bad('Too long: build in shorter pieces');
    if (tA === 'sharp' || tB === 'sharp') return bad('Angle too sharp to join here');
    if (pts.some((p) => !hm.inside(p.x, p.z, 1))) return bad('Too close to the map edge');
    for (let i = 4; i + 4 < N; i++) {
      const a = v2(pts[i].x - pts[i - 4].x, pts[i].z - pts[i - 4].z);
      const b = v2(pts[i + 4].x - pts[i].x, pts[i + 4].z - pts[i].z);
      const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (a.length() * b.length() || 1))));
      if (ang > 1 / MIN_RADIUS) return bad('Curve too sharp');
    }
    if (maxSlope > MAX_SLOPE) return bad(`Too steep (${(maxSlope * GRADE_DISPLAY).toFixed(1)}% grade)`);
    if (earth && earth.deepest > B.CUT_MAX) return bad(`A cutting ${earth.deepest.toFixed(1)} deep is too much: ${tunnelsOk ? 'ease to a steeper grade' : 'tunnel through, or ease to a steeper grade'}`);
    if (this.crossesTrack(pts, start, end)) return bad('Crosses existing track: join it instead');
    const longest = Math.max(0, ...bridges.map(bridgeLength));
    if (longest > bt.maxLen) return bad(`${longest.toFixed(1)} mi is too long for a ${bt.name.toLowerCase()} (max ${bt.maxLen} mi). Pick a sturdier bridge.`);
    return plan;
  }

  private crossesTrack(pts: THREE.Vector3[], start: Endpoint, end: Endpoint): boolean {
    const skip = new Set<number>();
    for (const ep of [start, end]) {
      if (ep.kind === 'edge') skip.add(ep.edgeId);
      if (ep.kind === 'node') for (const id of this.nodes.get(ep.nodeId)!.edges) skip.add(id);
    }
    const A = pts[0], Bp = pts[pts.length - 1];
    const test = pts.filter((p) => Math.hypot(p.x - A.x, p.z - A.z) > 1 && Math.hypot(p.x - Bp.x, p.z - Bp.z) > 1);
    if (!test.length) return false;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of test) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    for (const e of this.edges.values()) {
      if (skip.has(e.id)) continue;
      for (const q of e.pts) {
        if (q.x < minX - 1 || q.x > maxX + 1 || q.z < minZ - 1 || q.z > maxZ + 1) continue;
        for (const p of test) if (Math.abs(p.x - q.x) < 0.4 && Math.abs(p.z - q.z) < 0.4) return true;
      }
    }
    return false;
  }

  /**
   * Shortest path between nodes that a train can actually drive: at every
   * junction it may only continue at a gentle angle, never reverse.
   */
  findRoute(from: number, to: number): { edge: TEdge; forward: boolean }[] | null {
    if (from === to) return null;
    type S = { key: number; edge: TEdge; forward: boolean; d: number; prev: number | null };
    const best = new Map<number, S>();
    const open: S[] = [];
    const done = new Set<number>();
    const push = (edge: TEdge, forward: boolean, d: number, prev: number | null) => {
      const key = edge.id * 2 + (forward ? 1 : 0);
      const cur = best.get(key);
      if (cur && cur.d <= d) return;
      const s = { key, edge, forward, d, prev };
      best.set(key, s); open.push(s);
    };
    for (const id of this.nodes.get(from)!.edges) {
      const e = this.edges.get(id)!;
      push(e, e.a === from, e.len, null);
    }
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].d < open[bi].d) bi = i;
      const s = open.splice(bi, 1)[0];
      if (done.has(s.key) || best.get(s.key) !== s) continue;
      done.add(s.key);
      const at = s.forward ? s.edge.b : s.edge.a;
      if (at === to) {
        const out: { edge: TEdge; forward: boolean }[] = [];
        let cur: S | undefined = s;
        while (cur) { out.unshift({ edge: cur.edge, forward: cur.forward }); cur = cur.prev !== null ? best.get(cur.prev) : undefined; }
        return out;
      }
      const d1 = this.arrivingDir(s.edge, s.forward);
      const node = this.nodes.get(at)!;
      for (const id of node.edges) {
        if (id === s.edge.id) continue;
        const e2 = this.edges.get(id)!;
        if (d1.dot(this.leavingDir(at, e2)) < 0.3) continue;
        push(e2, e2.a === at, s.d + e2.len, s.key);
      }
    }
    return null;
  }

  buildLeg(route: { edge: TEdge; forward: boolean }[]): Leg {
    const pts: THREE.Vector3[] = [];
    const startIdx: number[] = [];
    let lane: number[] = [];
    const limit: number[] = [];
    for (const { edge, forward } of route) {
      const p = forward ? edge.pts : edge.pts.slice().reverse();
      let caps = edge.pts.map(() => Infinity);
      for (const br of edge.bridges) {
        const cap = B.bridgeById(br.type).speedCap;
        for (let k = br.from; k <= br.to; k++) caps[k] = Math.min(caps[k], cap);
      }
      if (!forward) caps = caps.reverse();
      startIdx.push(Math.max(0, pts.length - 1));
      const first = pts.length === 0;
      const add = first ? p : p.slice(1);
      pts.push(...add);
      limit.push(...(first ? caps : caps.slice(1)));
      for (let i = 0; i < add.length; i++) lane.push(edge.double ? LANE : 0);
    }
    // Between single and double track: the two lanes come together on the single track, just past
    // the junction (as at a turnout), so a train waiting on double track stands clear on its own lane.
    const merge = Math.max(1, Math.round(B.XO_END / STEP));
    const full = lane.map((x) => x > 0);
    lane = lane.map((x, i) => {
      if (x > 0) return x;
      let near = Infinity;
      for (let j = Math.max(0, i - merge); j <= Math.min(lane.length - 1, i + merge); j++) if (full[j]) near = Math.min(near, Math.abs(j - i));
      if (near === Infinity) return 0;
      const u = near / merge;
      return LANE * (1 - u * u * (3 - 2 * u));
    });
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    return {
      pts, cum, len: cum[cum.length - 1], lane, limit,
      edges: route.map((r) => r.edge.id), dirs: route.map((r) => r.forward), starts: startIdx.map((i) => cum[i]),
    };
  }
}

function legIndex(leg: Leg, s: number): number {
  let lo = 0, hi = leg.cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (leg.cum[mid] <= s) lo = mid; else hi = mid;
  }
  return lo;
}

export function legPos(leg: Leg, s: number, out: THREE.Vector3): THREE.Vector3 {
  s = Math.max(0, Math.min(leg.len, s));
  const i = legIndex(leg, s);
  const j = Math.min(i + 1, leg.pts.length - 1);
  const seg = leg.cum[j] - leg.cum[i] || 1;
  return out.copy(leg.pts[i]).lerp(leg.pts[j], (s - leg.cum[i]) / seg);
}

export function legLane(leg: Leg, s: number): number {
  const i = legIndex(leg, Math.max(0, Math.min(leg.len, s)));
  return leg.lane[i] ?? 0;
}

/**
 * Fastest speed allowed now: every speed limit the train is on or is
 * about to reach, given how hard it can brake.
 */
export function legSpeedCap(leg: Leg, d: number, trainLen: number, decel: number, v: number): number {
  let cap = Infinity;
  const i0 = legIndex(leg, Math.max(0, d - trainLen));
  const look = d + (v * v) / (2 * decel) + 0.5;
  for (let i = i0; i < leg.pts.length && leg.cum[i] <= look; i++) {
    const lim = leg.limit[i];
    if (lim === Infinity) continue;
    const ahead = Math.max(0, leg.cum[i] - d);
    cap = Math.min(cap, Math.sqrt(lim * lim + 2 * decel * ahead));
  }
  return cap;
}

export function legSlope(leg: Leg, s: number): number {
  const i = legIndex(leg, Math.max(0, Math.min(leg.len, s)));
  const j = Math.min(i + 4, leg.pts.length - 1);
  if (j === i) return 0;
  return (leg.pts[j].y - leg.pts[i].y) / (leg.cum[j] - leg.cum[i] || 1);
}
