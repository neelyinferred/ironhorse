import * as THREE from 'three';
import { SEA } from '../world/heightmap';
import * as B from './balance';
import { landAt, landInfo } from '../world/land';
import { MAX_LEN, MAX_SLOPE, type Endpoint, type Plan, type TrackNet } from './track';

/**
 * A surveyor's routes between two points. A search over the ground (which way the line is heading
 * as well as where it is, so it only ever bends gently) finds a line within the grade limit; the
 * line is then cut into pieces that Lay Track will build exactly as planned, one flag to the next.
 */

/** What a route's search aimed for. */
export type RouteKind = 'cheap' | 'flat' | 'tunnel' | 'direct' | 'inland' | 'towns' | 'alt';

/** One piece of a surveyed route: lay track from the last flag to here, with this bridge style, tunnelling or not. */
export interface SurveyStep { x: number; z: number; bridge: string; tunnels: boolean }

export interface SurveyRoute {
  kind: RouteKind;
  /** What the report calls it: what it turned out to be best at, or what it was looking for. */
  name: string;
  /** Towns it passes close enough to serve with a station on the way. */
  via: string[];
  /** The flags, in order: each piece ends at one. The last is the survey's end point. */
  steps: SurveyStep[];
  cost: number;
  len: number;
  maxSlope: number;
  tunnelLen: number;
  bridgeLen: number;
  /** Days a light engine with three cars takes, on average each way. */
  days: number;
  /** The planned track, for drawing: x, y, z every few points. */
  line: [number, number, number][];
}


/** Ground a survey must keep clear of: industries and the like. */
/** `stub`: the ground past the end of a line, free to a survey that starts or ends at that station. */
export interface Obstacle { x: number; z: number; r: number; stub?: boolean }

const H = 16; // headings
const STEP = 2; // length of each move
const CELL = 1; // positions closer than this (with the same heading) count as the same place
const DIRS = Array.from({ length: H }, (_, k) => new THREE.Vector2(Math.cos((k * 2 * Math.PI) / H), Math.sin((k * 2 * Math.PI) / H)));
/** What crossing water costs the search, per unit (a mid-priced bridge: the stone viaduct). */
const BRIDGE_EST = B.bridgeById('stone').costPerUnit;
/** How much the flattest route values a unit of track at full speed, against building cost. */
const TIME_VALUE = 3_000;
const LOAD = 0.67; // a typical train: two thirds of what its engine can pull

/** How much slower than on the level a train runs at this slope, averaged over both directions. */
export function gradeTime(slope: number): number {
  const s = Math.abs(slope);
  const up = Math.min(1, Math.max(0.25, 1 - s * 2.4 * (0.5 + LOAD)));
  const down = Math.min(1.15, 1 + s * 0.6);
  return (1 / up + 1 / down) / 2;
}

/** Directions the track may leave (isStart) or arrive at (!isStart) an endpoint: null if any. */
function joinDirs(net: TrackNet, ep: Endpoint, isStart: boolean): THREE.Vector2[] | null {
  if (ep.kind === 'node') {
    const n = net.nodes.get(ep.nodeId);
    if (!n || !n.edges.length) return null;
    return n.edges.map((id) => { const u = net.leavingDir(n.id, net.edges.get(id)!); return isStart ? u.negate() : u; });
  }
  if (ep.kind === 'edge') {
    const p = net.edges.get(ep.edgeId)!.pts, i = ep.index;
    const t = new THREE.Vector2(p[i + 2].x - p[i - 2].x, p[i + 2].z - p[i - 2].z).normalize();
    return [t, t.clone().negate()];
  }
  return null;
}

const nearestHeading = (d: THREE.Vector2) => ((Math.round((Math.atan2(d.y, d.x) / (2 * Math.PI)) * H) % H) + H) % H;

/** A binary heap of search states, cheapest estimate first. */
class Heap {
  private a: number[] = [];
  constructor(private f: Float64Array) {}
  get size() { return this.a.length; }
  push(i: number) {
    const a = this.a, f = this.f;
    a.push(i);
    let k = a.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (f[a[p]] <= f[a[k]]) break; [a[p], a[k]] = [a[k], a[p]]; k = p; }
  }
  pop(): number {
    const a = this.a, f = this.f, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < a.length && f[a[l]] < f[a[m]]) m = l;
        if (r < a.length && f[a[r]] < f[a[m]]) m = r;
        if (m === k) break;
        [a[m], a[k]] = [a[k], a[m]]; k = m;
      }
    }
    return top;
  }
}

interface PathPoint { x: number; z: number; tunnel: boolean } // tunnel: reached by a straight dig from the point before

/** What a search weighs, beyond the cost of building. */
interface Aim {
  kind: RouteKind;
  /** Per unit of line at full speed: running time against building cost. */
  time: number;
  /** Per unit of line, whatever it crosses: favours the shortest way. */
  len: number;
  /** Per unit within sight of water: keeps off riverbanks and shores. */
  shore: number;
  /** Look for ways through hills. */
  dig: boolean;
  /** Ground the line is drawn to (towns on the way): what a unit costs there, as a share. */
  favour?: { x: number; z: number; r: number }[];
  /** Lines already found: what a unit near one adds, to find a different way. */
  shun?: { x: number; z: number }[][];
  /** Someone else's track (a rival's line, or the player's): crossed on an overpass, so dear per unit near it. */
  cross?: { x: number; z: number }[];
}

/** The search: a line from A to B within the grade limit, cheapest by this route's measure. */
function search(net: TrackNet, start: Endpoint, end: Endpoint, aim: Aim, obstacles: Obstacle[]): PathPoint[] | null {
  const hm = net.hm;
  const A = net.endpointXZ(start), Bp = net.endpointXZ(end);
  const dist = A.distanceTo(Bp);
  const margin = Math.max(12, dist * 0.45);
  const x0 = Math.min(A.x, Bp.x) - margin, x1 = Math.max(A.x, Bp.x) + margin;
  const z0 = Math.min(A.y, Bp.y) - margin, z1 = Math.max(A.y, Bp.y) + margin;
  const W = Math.ceil((x1 - x0) / CELL) + 1, D = Math.ceil((z1 - z0) / CELL) + 1;
  const cellOf = (x: number, z: number) => Math.floor((z - z0) / CELL) * W + Math.floor((x - x0) / CELL);

  // Ground to keep off: existing track (except where the line joins it) and industries.
  const blocked = new Uint8Array(W * D);
  const mark = (x: number, z: number, r: number) => {
    for (let zz = Math.floor((z - r - z0) / CELL); zz <= Math.ceil((z + r - z0) / CELL); zz++) {
      for (let xx = Math.floor((x - r - x0) / CELL); xx <= Math.ceil((x + r - x0) / CELL); xx++) {
        if (xx < 0 || zz < 0 || xx >= W || zz >= D) continue;
        const cx = x0 + (xx + 0.5) * CELL, cz = z0 + (zz + 0.5) * CELL;
        if (Math.hypot(cx - x, cz - z) <= r) blocked[zz * W + xx] = 1;
      }
    }
  };
  for (const e of net.edges.values()) for (const p of e.pts) if (p.x > x0 - 1 && p.x < x1 + 1 && p.z > z0 - 1 && p.z < z1 + 1) mark(p.x, p.z, 1.1);
  for (const o of obstacles) if (!(o.stub && Math.min(Math.hypot(o.x - A.x, o.z - A.y), Math.hypot(o.x - Bp.x, o.z - Bp.y)) < B.STUB_LEN + 1)) if (o.x > x0 - o.r && o.x < x1 + o.r && o.z > z0 - o.r && o.z < z1 + o.r) mark(o.x, o.z, o.r);
  const free = (x: number, z: number) => {
    if (x < x0 || z < z0 || x >= x1 || z >= z1 || !hm.inside(x, z, 2)) return false;
    if (Math.hypot(x - A.x, z - A.y) < 3.5 || Math.hypot(x - Bp.x, z - Bp.y) < 3.5) return true; // joining track there
    return !blocked[cellOf(x, z)];
  };
  const ground = (x: number, z: number) => hm.get(x, z);
  const wet = (x: number, z: number) => ground(x, z) < SEA + 0.25;
  const landMul = (x: number, z: number) => (net.land ? landInfo(landAt(net.land, x, z)).trackCost : 1);

  // Towns on the way, and lines already found: marked on the grid.
  const FAVOUR = 0.35, SHUN = 2_500, CROSS = 15_000;
  const near = (list: { x: number; z: number }[], r: number, into: Uint8Array) => {
    for (const p of list) {
      for (let zz = Math.floor((p.z - r - z0) / CELL); zz <= Math.ceil((p.z + r - z0) / CELL); zz++) {
        for (let xx = Math.floor((p.x - r - x0) / CELL); xx <= Math.ceil((p.x + r - x0) / CELL); xx++) {
          if (xx < 0 || zz < 0 || xx >= W || zz >= D) continue;
          if (Math.hypot(x0 + (xx + 0.5) * CELL - p.x, z0 + (zz + 0.5) * CELL - p.z) <= r) into[zz * W + xx] = 1;
        }
      }
    }
  };
  const drawn = new Uint8Array(W * D), shunned = new Uint8Array(W * D);
  for (const t of aim.favour ?? []) near([t], t.r, drawn);
  for (const line of aim.shun ?? []) near(line, 3.5, shunned);
  const foreign = new Uint8Array(W * D);
  if (aim.cross?.length) near(aim.cross.filter((p) => p.x > x0 - 2 && p.x < x1 + 2 && p.z > z0 - 2 && p.z < z1 + 2), 1.3, foreign);
  const onCell = (grid: Uint8Array, x: number, z: number) => x >= x0 && z >= z0 && x < x1 && z < z1 && grid[cellOf(x, z)] === 1;
  const shore = (x: number, z: number) => wet(x + 2.5, z) || wet(x - 2.5, z) || wet(x, z + 2.5) || wet(x, z - 2.5);
  // The least a unit of line can cost: the heuristic.
  const perUnit = (B.TRACK_PER_UNIT + aim.time + aim.len) * (aim.favour?.length ? FAVOUR : 1);
  const startDirs = joinDirs(net, start, true);
  const endDirs = joinDirs(net, end, false);
  const goalCos = Math.cos((35 * Math.PI) / 180);

  // States are made as the search reaches them: one per cell and heading. Positions are kept
  // exactly; the cell only merges near-duplicates.
  const MAXS = 700_000;
  const ids = new Map<number, number>();
  const g = new Float64Array(MAXS), f = new Float64Array(MAXS);
  const px = new Float32Array(MAXS), pz = new Float32Array(MAXS);
  const prev = new Int32Array(MAXS), hdOf = new Uint8Array(MAXS);
  const dug = new Uint8Array(MAXS), closed = new Uint8Array(MAXS);
  const heap = new Heap(f);
  const h = (x: number, z: number) => Math.hypot(x - Bp.x, z - Bp.y) * perUnit * 1.25;
  const push = (x: number, z: number, hd: number, cost: number, from: number, tunnel: boolean) => {
    const key = cellOf(x, z) * H + hd;
    let s = ids.get(key);
    if (s === undefined) {
      if (ids.size >= MAXS) return;
      s = ids.size; ids.set(key, s); g[s] = Infinity;
    }
    if (cost >= g[s] || closed[s]) return;
    g[s] = cost; f[s] = cost + h(x, z); px[s] = x; pz[s] = z; prev[s] = from; hdOf[s] = hd; dug[s] = tunnel ? 1 : 0;
    heap.push(s);
  };
  const heads = startDirs ? [...new Set(startDirs.map(nearestHeading))] : [...Array(H).keys()];
  for (const hd of heads) push(A.x, A.y, hd, 0, -1, false);

  let goal = -1, budget = 500_000;
  while (heap.size && budget-- > 0) {
    const s = heap.pop();
    if (closed[s]) continue;
    closed[s] = 1;
    const x = px[s], z = pz[s], hd = hdOf[s];
    if (Math.hypot(x - Bp.x, z - Bp.y) <= STEP * 1.1 && (!endDirs || endDirs.some((d) => d.dot(DIRS[hd]) >= goalCos))) { goal = s; break; }
    const gx = ground(x, z), wetHere = wet(x, z);
    for (const turn of [0, -1, 1]) {
      const nh = (hd + turn + H) % H, u = DIRS[nh];
      const qx = x + u.x * STEP, qz = z + u.y * STEP, mx = x + u.x * STEP / 2, mz = z + u.y * STEP / 2;
      if (!free(qx, qz) || !free(mx, mz)) continue;
      let cost: number;
      if (wet(qx, qz) || wet(mx, mz)) {
        cost = STEP * (BRIDGE_EST + aim.time + aim.len);
      } else {
        const gq = ground(qx, qz), gm = ground(mx, mz);
        const base = wetHere ? Math.max(gq, gm) : gx; // coming off a bridge: the deck meets the bank
        const slope = Math.max(Math.abs(gm - base), Math.abs(gq - gm)) / (STEP / 2);
        if (!wetHere && slope > MAX_SLOPE * 0.85) continue;
        cost = STEP * B.TRACK_PER_UNIT * landMul(qx, qz) + Math.abs(gq - base) * B.EARTHWORK_PER_UNIT_RISE;
        cost += STEP * (aim.time * gradeTime(Math.abs(gq - gx) / STEP) + aim.len);
        if (aim.shore && shore(qx, qz)) cost += STEP * aim.shore;
      }
      if (aim.shun && onCell(shunned, qx, qz)) cost += STEP * SHUN;
      if (aim.cross && onCell(foreign, qx, qz)) cost += STEP * CROSS;
      if (onCell(drawn, qx, qz)) cost *= FAVOUR;
      if (turn) cost += 150; // straighter is better, all else equal
      push(qx, qz, nh, g[s] + cost, s, false);
    }
    // Through the hills: straight on into rising ground, and out the far side.
    if (aim.dig && !wetHere) {
      const u = DIRS[hd];
      if (ground(x + u.x * STEP, z + u.y * STEP) - gx < 0.35) continue;
      for (let n = 2; n <= 13; n++) {
        const L = n * STEP, qx = x + u.x * L, qz = z + u.y * L;
        if (!free(qx, qz)) break;
        if (wet(qx, qz)) continue;
        const gq = ground(qx, qz);
        if (Math.abs(gq - gx) / L > MAX_SLOPE * 0.5) continue;
        let peak = 0, covered = 0, ok = true;
        for (let k = 1; k < L * 2; k++) {
          const t = k / (L * 2), sx = x + u.x * L * t, sz = z + u.y * L * t;
          const cover = ground(sx, sz) - (gx + (gq - gx) * t);
          if (ground(sx, sz) < SEA + 0.25 || !free(sx, sz)) { ok = false; break; }
          peak = Math.max(peak, cover);
          if (cover > 0.3) covered += 0.5;
        }
        if (!ok) break;
        if (peak < B.TUNNEL_MIN_COVER + 0.3) continue;
        // Priced low here so this search goes looking for a way through: the route's real cost is what the player sees.
        const cost = covered * B.TUNNEL_PER_UNIT * 0.3 + (L - covered) * B.TRACK_PER_UNIT + L * (aim.time * gradeTime((gq - gx) / L) + aim.len);
        push(qx, qz, hd, g[s] + cost, s, true);
      }
    }
  }
  if (goal < 0) return null;
  const out: PathPoint[] = [{ x: Bp.x, z: Bp.y, tunnel: false }];
  for (let s = goal; s >= 0; s = prev[s]) out.unshift({ x: px[s], z: pz[s], tunnel: !!dug[s] });
  // The search's own first point is A itself; the goal point sits within a step of B, which replaces it.
  if (out.length > 2) out.splice(out.length - 2, 1);
  out[0] = { x: A.x, z: A.y, tunnel: false };
  return out;
}

/** Furthest any point of the plan strays from the searched line between points i and j. */
function strays(pts: THREE.Vector3[], P: PathPoint[], i: number, j: number): number {
  let worst = 0;
  for (let k = 0; k < pts.length; k += 2) {
    const q = pts[k];
    let best = Infinity;
    for (let m = i; m < j; m++) {
      const a = P[m], b = P[m + 1];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.z - a.z) * dz) / l2));
      best = Math.min(best, Math.hypot(q.x - a.x - dx * t, q.z - a.z - dz * t));
    }
    worst = Math.max(worst, best);
    if (worst > 99) break;
  }
  return worst;
}

/** The grade a piece of track finishes on: per unit across the ground. */
function endGrade(pts: THREE.Vector3[]): number {
  const a = pts[Math.max(0, pts.length - 5)], b = pts[pts.length - 1];
  return (b.y - a.y) / (Math.hypot(b.x - a.x, b.z - a.z) || 1);
}

const arriving = (pts: THREE.Vector3[]) => {
  const n = pts.length - 1, k = Math.min(4, n);
  return new THREE.Vector2(pts[n].x - pts[n - k].x, pts[n].z - pts[n - k].z).normalize();
};

/**
 * Cut the searched line into pieces Lay Track will build: from each flag, the furthest point on
 * along the line that a single piece reaches without straying from it. A dig through a hill is a
 * piece of its own, with tunnelling on.
 */
function toSteps(net: TrackNet, start: Endpoint, end: Endpoint, P: PathPoint[], kind: RouteKind): { steps: SurveyStep[]; plans: Plan[] } | null {
  const last = P.length - 1;
  const arc = [0];
  for (let k = 1; k <= last; k++) arc.push(arc[k - 1] + Math.hypot(P[k].x - P[k - 1].x, P[k].z - P[k - 1].z));
  const steps: SurveyStep[] = [], plans: Plan[] = [];
  let budget = 1500; // pieces planned, all told
  // From point i (track arriving there as `from`): the furthest piece on that works, then the rest.
  // If the rest can't be laid, back up and try a shorter piece here.
  const go = (i: number, ep: Endpoint, from: { dir: THREE.Vector2; y: number; grade?: number } | undefined): boolean => {
    if (i >= last) return true;
    let dig = -1;
    for (let k = i + 1; k <= last; k++) if (P[k].tunnel) { dig = k; break; }
    const cands: number[] = [];
    if (dig === i + 1) cands.push(dig);
    else {
      const hi = dig > 0 ? dig - 1 : last;
      for (let j = hi; j > i; j--) {
        if (arc[j] - arc[i] > MAX_LEN - 2) continue;
        if (j !== last && j !== hi && arc[hi] - arc[j] < 4) continue; // would leave a stub too short to lay
        cands.push(j);
      }
    }
    let tries = 0;
    for (const j of cands) {
      if (budget <= 0 || tries >= 4) return false;
      const tunnels = dig === j;
      const to: Endpoint = j === last ? end : { kind: 'free', x: P[j].x, z: P[j].z };
      for (const bt of B.BRIDGE_TYPES) {
        budget--;
        const plan = net.plan(ep, to, bt.id, tunnels, from);
        if (plan.valid && (!tunnels || plan.tunnelLen > 0) && strays(plan.pts, P, i, j) <= (kind === 'cheap' ? 2 : 1.5)) {
          tries++;
          steps.push({ x: P[j].x, z: P[j].z, bridge: bt.id, tunnels });
          plans.push(plan);
          const pts = plan.pts;
          if (go(j, { kind: 'free', x: P[j].x, z: P[j].z }, { dir: arriving(pts), y: pts[pts.length - 1].y, grade: endGrade(pts) })) return true;
          steps.pop(); plans.pop();
          break;
        }
        if (plan.valid || !/too long for a/.test(plan.reason ?? '')) break; // a sturdier bridge would not help
      }
    }
    return false;
  };
  if (!go(0, start, undefined)) return null;
  // The end point's own position (a node or track point), not the search's.
  const e = net.endpointXZ(end);
  steps[steps.length - 1].x = e.x; steps[steps.length - 1].z = e.y;
  return { steps, plans };
}

/** Days a light engine with three cars takes along these points, averaged both ways. */
export function tripDays(plans: Plan[]): number {
  const v = B.topSpeed('light', 3);
  let days = 0;
  for (const p of plans) {
    const caps = p.pts.map(() => Infinity);
    for (const br of p.bridges) for (let k = br.from; k <= br.to; k++) caps[k] = B.bridgeById(br.type).speedCap;
    for (let k = 1; k < p.pts.length; k++) {
      const a = p.pts[k - 1], b = p.pts[k], run = Math.hypot(b.x - a.x, b.z - a.z) || 1e-6;
      days += a.distanceTo(b) / Math.min(caps[k], v / gradeTime((b.y - a.y) / run));
    }
  }
  return days;
}

/** Build a route from its pieces' plans. */
function routeOf(kind: RouteKind, steps: SurveyStep[], plans: Plan[]): SurveyRoute {
  const line: [number, number, number][] = [];
  for (const p of plans) p.pts.forEach((q, k) => { if (k % 4 === 0 || k === p.pts.length - 1) line.push([q.x, q.y, q.z]); });
  return {
    kind, name: '', via: [], steps,
    cost: plans.reduce((a, p) => a + p.cost, 0),
    len: plans.reduce((a, p) => a + p.len, 0),
    maxSlope: Math.max(...plans.map((p) => p.maxSlope)),
    tunnelLen: plans.reduce((a, p) => a + p.tunnelLen, 0),
    bridgeLen: plans.reduce((a, p) => a + p.bridgeLen, 0),
    days: tripDays(plans),
    line,
  };
}

/** Share of route a's line that runs within a couple of miles of route b's: how much they are the same way. */
function overlap(a: SurveyRoute, b: SurveyRoute): number {
  let n = 0;
  for (const [x, , z] of a.line) if (b.line.some(([u, , w]) => Math.abs(u - x) < 2.5 && Math.abs(w - z) < 2.5)) n++;
  return n / (a.line.length || 1);
}

/** A town a survey can pass: where it is, how far it spreads, what it's called. */
export interface SurveyTown { x: number; z: number; r: number; name: string }

/** Most routes a report offers. */
export const MAX_ROUTES = 5;

/**
 * Survey from `start` to `end`. Several searches look for different things: the cheapest line to
 * build, the flattest (quickest to run), the most direct, one away from rivers and shores, one by
 * way of the towns between, one through the hills, and one by a different way from all of those.
 * Routes that follow much the same line as a cheaper one are left out, and so are those far
 * dearer and no quicker. Each is named for what it turned out best at, or what it went looking for.
 */
export function surveyRoutes(net: TrackNet, start: Endpoint, end: Endpoint, obstacles: Obstacle[], towns: SurveyTown[] = [], foreign: { x: number; z: number }[] = []): SurveyRoute[] {
  const A = net.endpointXZ(start), Bp = net.endpointXZ(end);
  // Towns between (not the ones at either end), within reach of the way across.
  const ends = (t: SurveyTown) => Math.hypot(t.x - A.x, t.z - A.y) < t.r + B.CATCHMENT || Math.hypot(t.x - Bp.x, t.z - Bp.y) < t.r + B.CATCHMENT;
  const dist = A.distanceTo(Bp), margin = Math.max(12, dist * 0.45);
  const between = towns.filter((t) => !ends(t)
    && t.x > Math.min(A.x, Bp.x) - margin && t.x < Math.max(A.x, Bp.x) + margin
    && t.z > Math.min(A.y, Bp.y) - margin && t.z < Math.max(A.y, Bp.y) + margin);
  const half = TIME_VALUE / 2;
  const aims: Aim[] = [
    { kind: 'cheap', time: 0, len: 0, shore: 0, dig: false },
    { kind: 'flat', time: TIME_VALUE, len: 0, shore: 0, dig: false },
    { kind: 'direct', time: half, len: 4_000, shore: 0, dig: false },
    { kind: 'inland', time: half, len: 0, shore: 3_000, dig: false },
    { kind: 'tunnel', time: TIME_VALUE, len: 0, shore: 0, dig: true },
  ];
  if (between.length) aims.push({ kind: 'towns', time: half, len: 0, shore: 0, dig: false, favour: between.map((t) => ({ x: t.x, z: t.z, r: t.r + 2 })) });
  const found: SurveyRoute[] = [];
  const run = (aim: Aim) => {
    if (foreign.length) aim.cross = foreign; // rivals' lines: cross them, don't run along them
    const P = search(net, start, end, aim, obstacles);
    const cut = P && toSteps(net, start, end, P, aim.kind);
    if (!cut) return;
    const r = routeOf(aim.kind, cut.steps, cut.plans);
    if (aim.kind === 'tunnel' && r.tunnelLen <= 0) return;
    found.push(r);
  };
  for (const aim of aims) run(aim);
  // And a different way from everything so far.
  if (found.length) run({ kind: 'alt', time: half, len: 0, shore: 0, dig: false, shun: found.map((r) => r.line.map(([x, , z]) => ({ x, z }))) });
  if (!found.length) return [];

  for (const r of found) {
    r.via = between.filter((t) => r.line.some(([x, , z]) => Math.hypot(x - t.x, z - t.z) < B.CATCHMENT * 0.8)).map((t) => t.name);
  }
  found.sort((a, b) => a.cost - b.cost);
  const cheapest = found[0].cost, quickest = Math.min(...found.map((r) => r.days));
  const keep: SurveyRoute[] = [];
  for (const r of found) {
    // Much the same way as one kept already (which costs no more), and no quicker: leave it out,
    // unless it reaches a town that one doesn't.
    const twin = keep.find((k) => overlap(r, k) > 0.7 && r.days > k.days * 0.97 && r.via.every((t) => k.via.includes(t)));
    if (twin) continue;
    // Far dearer than the cheapest for no time saved.
    if (r.cost > cheapest * 2 && r.days > quickest * 1.02 && r.tunnelLen <= 0) continue;
    keep.push(r);
  }
  // Too many: drop the dearest of those another beats on both counts, then the dearest left.
  const isQuickest = (r: SurveyRoute) => r.days <= Math.min(...keep.map((o) => o.days)) + 1e-9;
  while (keep.length > MAX_ROUTES) {
    const beaten = [...keep].reverse().find((r) => keep.some((o) => o !== r && o.cost <= r.cost && o.days <= r.days));
    const drop = beaten ?? [...keep].reverse().find((r) => r !== keep[0] && !isQuickest(r) && r.tunnelLen <= 0) ?? keep[keep.length - 1];
    keep.splice(keep.indexOf(drop), 1);
  }
  // Names: what each turned out best at, else what its search was after.
  const AIMED: Record<RouteKind, string> = { cheap: 'Another way', flat: 'Another way', direct: 'Most direct', inland: 'Away from the water', towns: 'By way of the towns', tunnel: 'Through the hills', alt: 'Another way' };
  const fastest = Math.min(...keep.map((r) => r.days));
  const gentlest = Math.min(...keep.map((r) => r.maxSlope)), shortest = Math.min(...keep.map((r) => r.len));
  const used = new Map<string, number>();
  for (const r of keep) {
    let name = r.tunnelLen > 0 ? 'Through the hills' : r === keep[0] ? 'Cheapest' : r.days <= fastest + 1e-9 ? 'Flattest' : '';
    // A route that alone reaches a town is named for it; else for what it alone does best.
    const own = r.via.filter((t) => keep.every((o) => o === r || !o.via.includes(t)));
    if (!name && own.length) name = `By way of ${own[0]}`;
    if (!name && r.maxSlope <= gentlest + 1e-9 && keep.filter((o) => o.maxSlope <= gentlest + 1e-9).length === 1) name = 'Gentlest grades';
    if (!name && r.len <= shortest + 1e-9 && keep.filter((o) => o.len <= shortest + 1e-9).length === 1) name = 'Shortest';
    name ||= AIMED[r.kind];
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    r.name = n > 1 ? `${name} (${n})` : name;
  }
  return keep;
}

/**
 * A rival railroad's line from `start` to `end`: the cheapest way, crossing `foreign` track (other
 * companies' lines) as directly as it can. The pieces as planned, or null if there is no way.
 */
export function rivalRoute(net: TrackNet, start: Endpoint, end: Endpoint, obstacles: Obstacle[], foreign: { x: number; z: number }[]): { steps: SurveyStep[]; plans: Plan[] } | null {
  for (const aim of [{ kind: 'cheap', time: 1_000, len: 0, shore: 0, dig: false, cross: foreign }, { kind: 'tunnel', time: 1_000, len: 0, shore: 0, dig: true, cross: foreign }] as Aim[]) {
    const P = search(net, start, end, aim, obstacles);
    const cut = P && toSteps(net, start, end, P, aim.kind);
    if (cut) return cut;
  }
  return null;
}

/** Replay a route's pieces against the network as it stands: the plans Lay Track would make, or why not. */
/** The sturdier of two bridge styles (`min` unset: `a`). Each style spans at least as far as the ones before it. */
export function sturdier(a: string, min?: string | null): string {
  if (!min) return a;
  const at = (id: string) => B.BRIDGE_TYPES.findIndex((t) => t.id === id);
  return at(min) > at(a) ? min : a;
}

/** `minBridge`: build every bridge at least this sturdy (unset: the cheapest that spans each crossing). */
export function replay(net: TrackNet, start: Endpoint, route: SurveyRoute, end: Endpoint, minBridge?: string | null): { plans: Plan[]; why?: string } {
  const plans: Plan[] = [];
  let ep: Endpoint = start, from: { dir: THREE.Vector2; y: number; grade?: number } | undefined;
  route.steps.forEach((s, k) => {
    if (plans.length < k) return;
    const to: Endpoint = k === route.steps.length - 1 ? end : { kind: 'free', x: s.x, z: s.z };
    const plan = net.plan(ep, to, sturdier(s.bridge, minBridge), s.tunnels, from);
    if (!plan.valid) return;
    plans.push(plan);
    from = { dir: arriving(plan.pts), y: plan.pts[plan.pts.length - 1].y, grade: endGrade(plan.pts) };
    ep = { kind: 'free', x: s.x, z: s.z };
  });
  if (plans.length < route.steps.length) return { plans, why: `The ground has changed since the survey: piece ${plans.length + 1} can no longer be built` };
  return { plans };
}
