import * as THREE from 'three';
import * as B from './balance';
import { TrackNet, STEP, legSpeedCap, underground, bridgeLength, type Leg, type Endpoint, type Plan, type TEdge, type Bridge } from './track';
import { rivalRoute, sturdier, type Obstacle } from './survey';
import { SEA } from '../world/heightmap';
import { typeOf, isFarm, noCargo, cargoOf, type Industry } from './industry';
import { fmtMoney } from '../core/util';
import type { Game, Station } from './game';
import type { Town } from '../world/worldgen';

/**
 * Rival railroads. The player brings them in (Rivals report); each builds lines between towns with
 * the same route-finding and prices the player has, runs trains on them, and competes for the
 * travellers and freight of the towns and farms it reaches. How hard it pushes into the player's
 * towns, how fast it builds and whether it starts fare wars is set by the game's difficulty.
 *
 * Rival trains run only on their own lines, and never on the player's: where a line has to cross
 * someone else's track it goes over it on an overpass. Each line is single track with a passing
 * loop at every station; a train sets out only when no train is coming the other way between it
 * and the next station, so rivals' lines never jam.
 */

export interface RivalStation {
  id: number;
  nodeId: number;
  name: string;
  x: number;
  y: number;
  z: number;
  dir: THREE.Vector2;
  towns: number[];
  waiting: number;
  /** Fare level: an index into B.FARE_LEVELS. */
  fare: number;
}

/** A line: stations its trains run between, back and forth. */
export interface RivalLine { id: number; stops: number[] }

export interface RivalLot { cargo: B.Cargo; to: number; n: number; ride: number; from: number }

export interface RivalTrain {
  id: number;
  name: string;
  line: number;
  engine: string;
  consist: string[];
  livery: number;
  leg: Leg | null;
  d: number;
  v: number;
  state: 'running' | 'loading';
  /** Index into the line's stops of the station it stands at, or last left; and which way it runs along the line. */
  idx: number;
  dir: 1 | -1;
  target: number | null;
  at: { node: number; station: number | null; x: number; z: number };
  dwell: number;
  pax: number;
  /** Where the passengers aboard got on. */
  paxFrom: number;
  capacity: number;
  cars: number;
  freight: RivalLot[];
  /** Miles run this month. */
  runMi: number;
  earned: number;
  /** Takings this month and last (fares and freight). */
  month: number;
  lastMonth: number;
  // What the train view reads (a rival train is drawn like the player's).
  riders: never[];
  startOff: { x: number; z: number } | null;
  endOff: { x: number; z: number } | null;
  slot: number;
  waitOff: null;
  waitAt: number;
  waitBlend: number;
  holds: never[];
  mergedLeg: false;
  xoStart?: number;
  xoEnd?: number;
  turn: { mode: 'swap'; days: number; dDep: number; swapAt?: number } | null;
  pushing?: boolean;
}

/** A rival's money, month by month. */
export interface RivalMonth { fares: number; freight: number; goods: number; upkeep: number; build: number; cash: number; /** The game's month (as in the books). */ i?: number }

export interface Rival {
  id: number;
  name: string;
  short: string;
  color: number;
  founded: number;
  cash: number;
  net: TrackNet;
  stations: Map<number, RivalStation>;
  lines: RivalLine[];
  trains: Map<number, RivalTrain>;
  /** Days until its next board meeting. */
  think: number;
  month: RivalMonth;
  history: RivalMonth[];
  /** Months in a row deep in the red. */
  red: number;
  /** Gone bust: since when (its lines are for sale until torn up). */
  bust?: number;
  trainNo: number;
}

const emptyMonth = (cash = 0, i?: number): RivalMonth => ({ fares: 0, freight: 0, goods: 0, upkeep: 0, build: 0, cash, i });
const RIVAL_EFFICIENCY = 0.95; // a rival's trains keep time a little less well than a well-run line

export class Rivals {
  list: Rival[] = [];
  /** The player's share of each contested town's travellers (towns absent: all of them). */
  private shares = new Map<number, number>();
  /** Each rival's share of each contested town's travellers. */
  private rivalShares = new Map<number, Map<number, number>>();
  private shareTimer = 0;
  /** Which way each stretch between two stations is in use, and by which trains. */
  private segs = new Map<string, { dir: number; trains: Set<number> }>();

  constructor(private game: Game) {}

  get(id: number) { return this.list.find((r) => r.id === id); }
  get active() { return this.list.filter((r) => r.bust === undefined); }

  // ---------------------------------------------------------------- founding

  /** Bring in a new rival railroad. */
  add(): Rival | null {
    const g = this.game;
    if (this.list.length >= B.MAX_RIVALS) { g.message(`There are already ${B.MAX_RIVALS} rival railroads`, 'bad'); return null; }
    const used = new Set(this.list.map((r) => r.name));
    const pick = B.RIVALS.find((p) => !used.has(p.name)) ?? B.RIVALS[this.list.length % B.RIVALS.length];
    const style = B.rivalStyle(g.start);
    const net = new TrackNet(g.world.hm);
    net.land = g.world.land;
    const r: Rival = {
      id: g.nextId++, name: pick.name, short: pick.short, color: pick.color, founded: g.day, cash: style.cash,
      net, stations: new Map(), lines: [], trains: new Map(), think: 0, month: emptyMonth(style.cash, g.books.open.i), history: [], red: 0, trainNo: 1,
    };
    this.list.push(r);
    g.emit({ type: 'rivalAdded', rival: r });
    g.message(`${r.name} has been founded with ${fmtMoney(style.cash)} and is looking for its first line`, 'info');
    this.meet(r);
    return r;
  }

  // ---------------------------------------------------------------- the board

  /** A board meeting: fares, trains, an industry and a new line, as the money allows. */
  private meet(r: Rival) {
    const g = this.game, style = B.rivalStyle(g.start);
    r.think = style.think * (0.75 + 0.5 * this.rand(r));
    if (r.bust !== undefined) return;
    this.fareWar(r);
    this.moreTrains(r);
    if (r.lines.length && this.rand(r) < style.industry) this.buildIndustry(r);
    if (r.cash > B.RIVAL_RESERVE + 90_000 && r.stations.size < style.stations) this.newLine(r);
  }

  /** Random but repeatable for a given rival and day. */
  private rand(r: Rival): number {
    const x = Math.sin(r.id * 12.9898 + Math.floor(this.game.day) * 78.233 + r.cash * 0.0001) * 43758.5453;
    return x - Math.floor(x);
  }

  /** Cut fares where it is losing a town to the player; put them back where it has won. */
  private fareWar(r: Rival) {
    const g = this.game, style = B.rivalStyle(g.start);
    for (const st of r.stations.values()) {
      if (!st.towns.length) continue;
      const mine = this.rivalShareAt(r, st), player = st.towns.reduce((a, t) => a + this.share(t), 0) / st.towns.length;
      if (player <= 0.01 || player >= 0.999) { if (st.fare > 0 && this.rand(r) < 0.5) st.fare--; continue; }
      if (mine < 0.4 && st.fare < B.FARE_LEVELS.length - 1 && this.rand(r) < style.war) {
        st.fare++;
        const town = g.world.towns[st.towns[0] - 1];
        g.message(`${r.name} cuts its fares at ${st.name} by ${Math.round((1 - B.FARE_LEVELS[st.fare]) * 100)}% to win travellers from you`, 'bad', { town: town?.id });
      } else if (mine > 0.65 && st.fare > 0) st.fare--;
    }
  }

  /** Another train on a line whose stations have more waiting than its trains carry. */
  private moreTrains(r: Rival) {
    const style = B.rivalStyle(this.game.start);
    for (const line of r.lines) {
      const trains = [...r.trains.values()].filter((t) => t.line === line.id);
      if (!trains.length || trains.length >= style.trains) continue;
      const waiting = line.stops.reduce((a, id) => a + (r.stations.get(id)?.waiting ?? 0), 0);
      const cap = trains.reduce((a, t) => a + t.capacity, 0);
      const cost = this.trainCost(trains[0].engine, trains[0].consist);
      if (waiting > cap * 1.2 && r.cash > cost + B.RIVAL_RESERVE) this.buyTrain(r, line, trains[0].engine, trains[0].consist, (trains[0].idx + 1) % line.stops.length);
    }
  }

  // ---------------------------------------------------------------- new lines

  /** Towns the player's passenger stations serve. */
  private playerTowns(): Set<number> {
    const out = new Set<number>();
    for (const st of this.game.stations.values()) if (!st.freight) for (const t of st.towns) out.add(t);
    return out;
  }

  /** Every station on the map, the player's and every rival's. */
  allStations(): { x: number; z: number; name: string; owner?: number }[] {
    const out: { x: number; z: number; name: string; owner?: number }[] = [...this.game.stations.values()].map((s) => ({ x: s.x, z: s.z, name: s.name }));
    for (const r of this.list) for (const s of r.stations.values()) out.push({ x: s.x, z: s.z, name: s.name, owner: r.id });
    return out;
  }

  /** Points along other companies' track (every few points): the player's, and other rivals'. */
  foreignTrack(except?: number): { x: number; z: number; y: number; under: boolean }[] {
    const out: { x: number; z: number; y: number; under: boolean }[] = [];
    const nets = [this.game.net, ...this.list.filter((r) => r.id !== except).map((r) => r.net)];
    for (const net of nets) for (const e of net.edges.values()) e.pts.forEach((p, i) => { if (i % 2 === 0 || i === e.pts.length - 1) out.push({ x: p.x, z: p.z, y: p.y, under: underground(e, i) }); });
    return out;
  }

  /** Where a station for this town would stand, on the side toward `to`. */
  private siteFor(r: Rival, town: Town, to: { x: number; z: number }, foreign: { x: number; z: number }[]): { x: number; z: number } | null {
    const g = this.game, hm = g.world.hm, stations = this.allStations();
    const base = Math.atan2(to.z - town.z, to.x - town.x);
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
      for (const k of [0.45, 0.7, 1, 1.3]) {
        const dist = Math.min(B.CATCHMENT - 1.5, Math.max(1.5, town.radius * k + 0.8));
        const x = town.x + Math.cos(base + turn) * dist, z = town.z + Math.sin(base + turn) * dist;
        if (!hm.inside(x, z, 4) || hm.get(x, z) < SEA + 0.3) continue;
        if (stations.some((s) => Math.hypot(s.x - x, s.z - z) < B.RIVAL_STATION_GAP + 1)) continue;
        if (foreign.some((p) => Math.hypot(p.x - x, p.z - z) < 2.5)) continue;
        if ([...g.industries.values()].some((i) => Math.hypot(i.x - x, i.z - z) < B.sizeOf(i.kind) + 1.5)) continue;
        if (!g.servedTowns(x, z).some((t) => t.id === town.id)) continue;
        return { x, z };
      }
    }
    return null;
  }

  /** Towns worth joining, best first: by size, distance and (by difficulty) whether the player is there. */
  private candidates(r: Rival): { a: Town; b: Town; from?: RivalStation; score: number }[] {
    const g = this.game, towns = g.world.towns.filter((t) => g.world.hm.inside(t.x, t.z, 6));
    const style = B.rivalStyle(g.start), player = this.playerTowns();
    const others = new Map<number, number>(); // town -> other rivals there
    for (const o of this.list) if (o.id !== r.id) for (const s of o.stations.values()) for (const t of s.towns) others.set(t, (others.get(t) ?? 0) + 1);
    const mine = new Map<number, RivalStation>();
    for (const s of r.stations.values()) for (const t of s.towns) if (!mine.has(t)) mine.set(t, s);
    const weight = (t: Town) => (player.has(t.id) ? style.target : 1) * (others.has(t.id) ? 0.5 / others.get(t.id)! : 1);
    const out: { a: Town; b: Town; from?: RivalStation; score: number }[] = [];
    for (const a of towns) for (const b of towns) {
      if (a.id === b.id || mine.has(b.id)) continue;
      if (!mine.size && a.id > b.id) continue;
      if (mine.size && !mine.has(a.id)) continue; // grow from its own network
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < B.RIVAL_MIN_LEN || d > B.RIVAL_MAX_LEN) continue;
      const fit = Math.exp(-(((d - 24) / 14) ** 2));
      out.push({ a, b, from: mine.get(a.id), score: Math.sqrt(a.pop * b.pop) * fit * weight(a) * weight(b) });
    }
    return out.sort((p, q) => q.score - p.score);
  }

  /** Plan and (if it can pay) build the best line it can find. */
  private newLine(r: Rival): boolean {
    const g = this.game;
    const foreignAll = this.foreignTrack(r.id);
    const foreign = foreignAll.filter((p) => !p.under);
    const obstacles: Obstacle[] = [...g.industries.values()].map((i) => ({ x: i.x, z: i.z, r: B.sizeOf(i.kind) + 0.8 }));
    for (const s of this.allStations()) if (s.owner !== r.id) obstacles.push({ x: s.x, z: s.z, r: 2.6 });
    let tries = 0;
    for (const c of this.candidates(r)) {
      if (tries++ >= 4) break;
      const startSt = c.from;
      const aSite = startSt ? null : this.siteFor(r, c.a, c.b, foreign);
      if (!startSt && !aSite) continue;
      const bSite = this.siteFor(r, c.b, startSt ?? aSite!, foreign);
      if (!bSite) continue;
      const start: Endpoint = startSt ? { kind: 'node', nodeId: startSt.nodeId, x: startSt.x, z: startSt.z } : { kind: 'free', x: aSite!.x, z: aSite!.z };
      const end: Endpoint = { kind: 'free', x: bSite.x, z: bSite.z };
      const route = rivalRoute(r.net, start, end, obstacles, foreign);
      if (!route) continue;
      const plans = route.plans;
      // No looping round over a lake to come at a station the right way: a line that wanders far or runs mostly on bridges isn't worth it.
      const len = plans.reduce((a, p) => a + p.len, 0), crow = Math.hypot(end.x - start.x, end.z - start.z);
      if (len > crow * B.RIVAL_MAX_DETOUR || plans.reduce((a, p) => a + p.bridgeLen, 0) > len * B.RIVAL_MAX_BRIDGE) continue;
      if (!this.overpasses(plans, foreignAll)) continue;
      if (!this.clearEnds(plans)) continue;
      const engine = this.engineFor(), consist = this.consistFor(c.a, c.b, startSt, bSite);
      const cost = plans.reduce((a, p) => a + p.cost, 0) + (startSt ? 0 : B.STATION_COST) + B.STATION_COST + this.trainCost(engine, consist);
      if (cost + B.RIVAL_RESERVE > r.cash) continue;
      this.build(r, start, plans, startSt, c, engine, consist);
      return true;
    }
    return false;
  }

  /** No bridge or tunnel where the station loops will run, near either end of the line. */
  private clearEnds(plans: Plan[]): boolean {
    const reach = Math.ceil(4.5 / STEP);
    const first = plans[0], last = plans[plans.length - 1];
    const near = (p: Plan, fromStart: boolean) => {
      const n = p.pts.length, lo = fromStart ? 0 : n - 1 - reach, hi = fromStart ? reach : n - 1;
      return p.bridges.some((b) => b.to >= lo && b.from <= hi) || (p.tunnels ?? []).some((t) => t.to >= lo && t.from <= hi);
    };
    return !near(first, true) && !near(last, false);
  }

  /** The best engine on offer this year. */
  private engineFor(): string { return B.ENGINES.length > 1 ? B.ENGINES[1].id : B.ENGINES[0].id; }

  /** Coaches for the towns, and a freight car or two for what the stations at either end could load and take. */
  private consistFor(a: Town, b: Town, fromSt: RivalStation | undefined, bSite: { x: number; z: number }): string[] {
    const pax = Math.min(a.pop, b.pop) > 2500 ? 4 : 3;
    const consist = Array<string>(pax).fill('pax');
    const ends = [fromSt ?? { x: a.x, z: a.z, towns: [a.id] }, { x: bSite.x, z: bSite.z, towns: [b.id] }];
    const cargo = this.bestFreight(ends[0], ends[1]) ?? this.bestFreight(ends[1], ends[0]);
    if (cargo) consist.push(B.carFor(cargo).id);
    return consist.slice(0, B.engineById(this.engineFor()).maxCars);
  }

  /** The best-paying cargo loaded at one place and taken at the other. */
  private bestFreight(from: { x: number; z: number; towns?: number[] }, to: { x: number; z: number; towns?: number[] }): B.Cargo | null {
    const g = this.game;
    const st = (p: { x: number; z: number; towns?: number[] }) => ({ id: -1, nodeId: -1, name: '', x: p.x, y: 0, z: p.z, dir: new THREE.Vector2(1, 0), towns: p.towns ?? [], waiting: 0 }) as Station;
    const A = st(from), Bt = st(to);
    let best: B.Cargo | null = null;
    for (const c of B.CARGOS) {
            if (!g.freightSources(A, c).length || !g.takesAt(Bt, c, new Set())) continue;
      if (!best || B.CARGO[c].freight > B.CARGO[best].freight) best = c;
    }
    return best;
  }

  /**
   * Raise each place the line crosses someone else's track onto an overpass, ramping up to it and
   * down again. The pieces are lifted together, so they still meet. False if a crossing comes too
   * close to either end of the line (a station) to climb over in time.
   */
  private overpasses(plans: Plan[], foreign: { x: number; z: number; y: number; under: boolean }[]): boolean {
    const all: THREE.Vector3[] = [];
    const starts: number[] = [];
    for (const p of plans) { starts.push(all.length ? all.length - 1 : 0); all.push(...(all.length ? p.pts.slice(1) : p.pts)); }
    const hits: { i: number; y: number }[] = [];
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      let y = -Infinity;
      for (const q of foreign) if (!q.under && Math.abs(q.x - p.x) < 0.6 && Math.abs(q.z - p.z) < 0.6 && Math.hypot(q.x - p.x, q.z - p.z) < 0.55) y = Math.max(y, q.y);
      if (y > -Infinity) hits.push({ i, y });
    }
    if (!hits.length) return true;
    const ramp = Math.ceil((B.OVERPASS_CLEAR + 0.6) / B.OVERPASS_SLOPE / STEP) + 4;
    if (hits.some((h) => h.i < ramp || h.i > all.length - 1 - ramp)) return false;
    const lift = new Float64Array(all.length).fill(-Infinity);
    for (const h of hits) {
      const top = h.y + B.OVERPASS_CLEAR + 0.15;
      for (let k = 0; k < all.length; k++) {
        const along = Math.abs(k - h.i) * STEP;
        lift[k] = Math.max(lift[k], top - Math.max(0, along - 0.8) * B.OVERPASS_SLOPE);
      }
    }
    for (let k = 0; k < all.length; k++) if (lift[k] > all[k].y) all[k].y = lift[k];
    // Back into the pieces (they share their end points), with their bridges redone.
    plans.forEach((p, n) => {
      const s0 = starts[n];
      for (let k = 0; k < p.pts.length; k++) p.pts[k].y = all[s0 + k].y;
      const old = p.bridges;
      const bridges = this.reBridge(p.pts, old, hits.map((h) => h.i - s0).filter((i) => i >= -8 && i < p.pts.length + 8));
      const price = (bs: Bridge[]) => bs.reduce((a, b) => a + bridgeLength(b) * B.bridgeById(b.type).costPerUnit, 0);
      p.cost = Math.round((p.cost + Math.max(0, price(bridges) - price(old))) / 100) * 100;
      p.bridges = bridges;
    });
    return true;
  }

  /** Lay the line, put up the stations and start a train. */
  private build(r: Rival, start: Endpoint, plans: Plan[], startSt: RivalStation | undefined, c: { a: Town; b: Town }, engine: string, consist: string[]) {
    const g = this.game, net = r.net;
    let prev = start.kind === 'node' ? start.nodeId : net.addNode(plans[0].pts[0].x, plans[0].pts[0].y, plans[0].pts[0].z).id;
    const first = prev;
    for (const p of plans) {
      const e = p.pts[p.pts.length - 1];
      const b = net.addNode(e.x, e.y, e.z).id;
      const na = net.nodes.get(prev)!;
      p.pts[0] = new THREE.Vector3(na.x, na.y, na.z);
      const edge = net.addEdge(prev, b, p.pts, p.cost, p.bridges.map((x) => ({ ...x })), p.tunnels.map((x) => ({ ...x })));
      edge.built = edge.id; edge.laid = g.day;
      this.spend(r, p.cost);
      g.emit({ type: 'rivalEdge', rival: r, edge, built: true });
      prev = b;
    }
    const a = startSt ?? this.addStation(r, first, c.a);
    const b = this.addStation(r, prev, c.b);
    const line: RivalLine = { id: g.nextId++, stops: [a.id, b.id] };
    r.lines.push(line);
    this.buyTrain(r, line, engine, consist, 0);
    const len = plans.reduce((s, p) => s + p.len, 0);
    const yours = this.playerTowns();
    const into = [c.a, c.b].filter((t) => yours.has(t.id));
    g.message(`${r.name} is building a ${Math.round(len)} mi line from ${c.a.name} to ${c.b.name}${into.length ? `: competing with you in ${into.map((t) => t.name).join(' and ')}` : ''}`, into.length ? 'bad' : 'info', { town: (into[0] ?? c.b).id });
  }

  private addStation(r: Rival, nodeId: number, town: Town): RivalStation {
    const g = this.game, node = r.net.nodes.get(nodeId)!;
    const e = r.net.edges.get(node.edges[0])!;
    const dir = r.net.leavingDir(nodeId, e).clone();
    if (node.edges.length === 2) dir.sub(r.net.leavingDir(nodeId, r.net.edges.get(node.edges[1])!)).normalize();
    const towns = g.servedTowns(node.x, node.z);
    if (towns.length) {
      const cx = towns.reduce((a, t) => a + t.x, 0) / towns.length - node.x, cz = towns.reduce((a, t) => a + t.z, 0) / towns.length - node.z;
      if (-dir.y * cx + dir.x * cz < 0) dir.negate();
    }
    const st: RivalStation = { id: g.nextId++, nodeId, name: `${town.name} (${r.short})`, x: node.x, y: node.y, z: node.z, dir, towns: towns.map((t) => t.id), waiting: 0, fare: 0 };
    node.stationId = st.id;
    r.stations.set(st.id, st);
    this.spend(r, B.STATION_COST);
    g.emit({ type: 'rivalStation', rival: r, station: st });
    return st;
  }

  trainCost(engine: string, consist: string[]): number {
    return B.engineById(engine).cost + consist.reduce((a, c) => a + B.carById(c).cost, 0);
  }

  private buyTrain(r: Rival, line: RivalLine, engine: string, consist: string[], idx: number): RivalTrain | null {
    const g = this.game;
    const st = r.stations.get(line.stops[idx]);
    if (!st) return null;
    const capacity = consist.reduce((a, c) => a + (B.isPaxCar(B.carById(c)) ? B.carById(c).capacity : 0), 0);
    const t: RivalTrain = {
      id: g.nextId++, name: `${r.short} No. ${r.trainNo++}`, line: line.id, engine, consist: consist.slice(), livery: r.color,
      leg: null, d: 0, v: 0, state: 'loading', idx, dir: idx === line.stops.length - 1 ? -1 : 1, target: null,
      at: { node: st.nodeId, station: st.id, x: st.x, z: st.z }, dwell: 0, pax: 0, paxFrom: st.id, capacity, cars: consist.length,
      freight: [], runMi: 0, earned: 0, month: 0, lastMonth: 0,
      riders: [], startOff: null, endOff: null, slot: 0, waitOff: null, waitAt: 0, waitBlend: 0, holds: [], mergedLeg: false, turn: null,
    };
    // Stand it at the station, facing the way it will go.
    const next = line.stops[idx + t.dir];
    const to = next !== undefined ? r.stations.get(next) : undefined;
    if (to) {
      const route = r.net.findRoute(to.nodeId, st.nodeId);
      if (route) { t.leg = r.net.buildLeg(route); t.d = t.leg.len; }
    }
    t.slot = this.freeSlot(r, st.id, t.id);
    t.endOff = this.slotOffset(st, t.slot);
    r.trains.set(t.id, t);
    this.spend(r, this.trainCost(engine, consist));
    g.emit({ type: 'rivalTrain', rival: r, train: t });
    return t;
  }

  private spend(r: Rival, amount: number) { r.cash -= amount; r.month.build += amount; }

  // ---------------------------------------------------------------- industries

  /** A farm, mine or plant that would give one of its lines something to carry. */
  private buildIndustry(r: Rival): boolean {
    const g = this.game;
    for (const line of r.lines) {
      for (const [i, id] of line.stops.entries()) {
        const st = r.stations.get(id);
        if (!st) continue;
        const others = line.stops.filter((_, k) => k !== i).map((o) => r.stations.get(o)!).filter(Boolean);
        // Producers whose output a station at the other end takes (a plant there, or a town's stores).
        for (const ty of B.INDUSTRIES) {
          if (!ty.makes || ty.cost + B.RIVAL_RESERVE > r.cash) continue;
          if (ty.year && g.date().getUTCFullYear() < ty.year) continue;
          const cargo = ty.makes;
          if (!others.some((o) => g.takesAt(o as unknown as Station, cargo, new Set()))) continue;
          if (g.industriesAt(st as unknown as Station, cargo, true).length) continue; // has one already
          let best: { x: number; z: number; rate: number } | null = null;
          for (let a = 0; a < 16; a++) for (const rr of [3, 5, 7]) {
            const x = st.x + Math.cos((a / 16) * Math.PI * 2) * rr, z = st.z + Math.sin((a / 16) * Math.PI * 2) * rr;
            const s = g.industrySite(ty.id, x, z, 0);
            if (s.ok && Math.hypot(x - st.x, z - st.z) <= B.FREIGHT_REACH - B.sizeOf(ty.id) && (!best || s.rate! > best.rate)) best = { x, z, rate: s.rate! };
          }
          if (!best || best.rate < ty.rate * 0.6) continue;
          const ind = g.buildIndustry(ty.id, best.x, best.z, 0, r.id);
          if (!ind) continue;
          this.equip(r, line, cargo);
          const town = g.nearestTown(ind.x, ind.z);
          g.message(`${r.name} has opened a ${ty.name.toLowerCase()}${town ? ` near ${town.name}` : ''}`, 'info', { town: town?.id });
          return true;
        }
      }
    }
    return false;
  }

  /** Make room on a line's trains for a cargo: a car for it in place of a coach, or on the end. */
  private equip(r: Rival, line: RivalLine, cargo: B.Cargo) {
    const car = B.carFor(cargo).id;
    for (const t of r.trains.values()) {
      if (t.line !== line.id || t.consist.includes(car)) continue;
      const max = B.engineById(t.engine).maxCars;
      if (t.consist.length < max) t.consist.push(car);
      else { const k = t.consist.lastIndexOf('pax'); if (k > 0) t.consist[k] = car; else continue; }
      t.cars = t.consist.length;
      t.capacity = t.consist.reduce((a, c) => a + (B.isPaxCar(B.carById(c)) ? B.carById(c).capacity : 0), 0);
      this.spend(r, B.carById(car).cost);
      this.game.emit({ type: 'rivalTrainChanged', rival: r, train: t });
    }
  }

  // ---------------------------------------------------------------- competition

  /** The player's share of a town's travellers (1 where no rival runs). */
  share(townId: number): number { return this.shares.get(townId) ?? 1; }

  /** A rival's share of the travellers at its station (by its towns). */
  private rivalShareAt(r: Rival, st: RivalStation): number {
    if (!st.towns.length) return 0;
    return st.towns.reduce((a, t) => a + (this.rivalShares.get(t)?.get(r.id) ?? 1), 0) / st.towns.length;
  }

  /**
   * Who wins a town's travellers: each company by the trains it runs there, how fast and how
   * punctual they are, and how cheap its fare is.
   */
  recomputeShares() {
    const g = this.game;
    this.shares.clear(); this.rivalShares.clear();
    if (!this.list.length) return;
    const appeal = (fare: number) => B.FARE_LEVELS[fare] ** -B.FARE_APPEAL;
    const service = new Map<number, Map<number, number>>(); // town -> company (0: player) -> service
    const add = (town: number, who: number, v: number) => {
      let m = service.get(town);
      if (!m) service.set(town, (m = new Map()));
      m.set(who, (m.get(who) ?? 0) + v);
    };
    // The player: every train calling at a passenger station in the town.
    const calls = new Map<number, number>();
    for (const t of g.trains.values()) {
      if (!t.consist.some((c) => B.isPaxCar(B.carById(c)))) continue;
      const v = B.speedFare(t.engine) * Math.max(B.ON_TIME_MIN, t.onTime);
      for (const sid of new Set(t.stops)) calls.set(sid, (calls.get(sid) ?? 0) + v);
    }
    for (const st of g.stations.values()) {
      if (st.freight) continue;
      const v = (calls.get(st.id) ?? 0) * appeal(st.fare ?? 0);
      for (const town of st.towns) add(town, 0, Math.max(v, 0.05)); // a station with no trains yet still draws a few
    }
    for (const r of this.list) {
      const per = new Map<number, number>();
      for (const t of r.trains.values()) {
        const line = r.lines.find((l) => l.id === t.line);
        const v = B.speedFare(t.engine) * RIVAL_EFFICIENCY;
        for (const sid of line?.stops ?? []) per.set(sid, (per.get(sid) ?? 0) + v);
      }
      for (const st of r.stations.values()) {
        const v = (per.get(st.id) ?? 0) * appeal(st.fare);
        for (const town of st.towns) add(town, r.id, Math.max(v, 0.05));
      }
    }
    for (const [town, m] of service) {
      if (m.size < 2) continue;
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      if (total <= 0) continue;
      this.shares.set(town, (m.get(0) ?? 0) / total);
      const rs = new Map<number, number>();
      for (const [who, v] of m) if (who) rs.set(who, v / total);
      this.rivalShares.set(town, rs);
    }
  }

  /** Who competes in a town: the player's share, and each rival's. */
  contest(townId: number): { player: number; rivals: { rival: Rival; share: number }[] } | null {
    const rs = this.rivalShares.get(townId);
    if (!rs) return null;
    return { player: this.share(townId), rivals: [...rs].map(([id, share]) => ({ rival: this.get(id)!, share })).filter((x) => x.rival).sort((a, b) => b.share - a.share) };
  }

  // ---------------------------------------------------------------- running

  tick(dt: number) {
    if (!this.list.length) return;
    const g = this.game;
    this.shareTimer -= dt;
    if (this.shareTimer <= 0) { this.shareTimer = 3; this.recomputeShares(); }
    for (const r of this.list) {
      // Travellers turn up at its stations, its share of each town's.
      for (const s of r.stations.values()) {
        let pop = 0, all = 0;
        for (const id of s.towns) { const p = g.world.towns[id - 1]?.pop ?? 0; all += p; pop += p * (this.rivalShares.get(id)?.get(r.id) ?? 1); }
        const cap = all * B.MAX_WAITING_SHARE;
        if (cap > 0) s.waiting = Math.min(cap, s.waiting + pop * B.PAX_PER_POP_PER_DAY * dt * (1 - 0.6 * s.waiting / cap));
      }
      for (const t of r.trains.values()) this.runTrain(r, t, dt);
      if (r.bust !== undefined) continue;
      r.think -= dt;
      if (r.think <= 0) this.meet(r);
    }
  }

  private segKey(a: number, b: number) { return a < b ? `${a}-${b}` : `${b}-${a}`; }
  private segDir(a: number, b: number) { return a < b ? 1 : -1; }

  private freeSlot(r: Rival, stationId: number, self: number): number {
    const used = new Set([...r.trains.values()].filter((o) => o.id !== self && ((o.state === 'loading' && o.at.station === stationId) || (o.state === 'running' && o.target === stationId))).map((o) => o.slot));
    let k = 0;
    while (used.has(k)) k++;
    return Math.min(k, 2);
  }

  /** Sideways shift for a standing place: 0 the main line, 1 and 2 the loops beside it, away from the depot. */
  slotOffset(st: { dir: THREE.Vector2 }, slot: number): { x: number; z: number } | null {
    if (!slot) return null;
    const off = 0.65 * B.RAIL_SCALE * slot;
    return { x: st.dir.y * off, z: -st.dir.x * off };
  }

  private runTrain(r: Rival, t: RivalTrain, dt: number) {
    const line = r.lines.find((l) => l.id === t.line);
    if (!line) return;
    if (t.state === 'loading') {
      const st = t.at.station !== null ? r.stations.get(t.at.station) : undefined;
      if (st && t.dwell < 0.25) this.board(r, t, st, line);
      t.dwell += dt;
      const turnDays = t.turn ? t.turn.days : 0;
      if (t.dwell < B.RIVAL_DWELL + turnDays || r.bust !== undefined && t.dwell < 30) return;
      this.depart(r, t, line);
      return;
    }
    const leg = t.leg!;
    const L = B.trainLength(t.cars, t.engine);
    // Following a train ahead on the same stretch, the same way: keep a gap behind its tail.
    let stop = leg.len;
    const key = t.target !== null && t.at.station !== null ? this.segKey(t.at.station, t.target) : '';
    const seg = this.segs.get(key);
    if (seg) for (const id of seg.trains) {
      if (id === t.id) continue;
      const o = r.trains.get(id) ?? this.findTrain(id);
      if (o && o.state === 'running' && o.leg && o.target === t.target && o.d > t.d) stop = Math.min(stop, o.d - B.trainLength(o.cars, o.engine) - 0.8);
    }
    const top = B.topSpeed(t.engine, t.cars);
    const brake = Math.sqrt(2 * B.DECEL * Math.max(0, stop - t.d));
    const cap = Math.min(top, brake, legSpeedCap(leg, t.d, L, B.DECEL, t.v));
    t.v = t.v < cap ? Math.min(cap, t.v + B.ACCEL * dt) : Math.max(cap, t.v - B.DECEL * 1.5 * dt);
    const was = t.d;
    t.d = Math.min(t.d + t.v * dt, stop);
    t.runMi += Math.max(0, t.d - was);
    if (t.d >= leg.len - 1e-6) this.arrive(r, t, line);
  }

  private findTrain(id: number): RivalTrain | undefined {
    for (const r of this.list) { const t = r.trains.get(id); if (t) return t; }
    return undefined;
  }

  /** Passengers and freight on, at the start of its stand. */
  private board(r: Rival, t: RivalTrain, st: RivalStation, line: RivalLine) {
    const nextIdx = t.idx + t.dir;
    const next = line.stops[nextIdx >= 0 && nextIdx < line.stops.length ? nextIdx : t.idx - t.dir];
    if (next === undefined || next === st.id) return;
    const n = Math.min(t.capacity - t.pax, st.waiting);
    if (n > 0) { t.pax += n; st.waiting -= n; t.paxFrom = st.id; }
    // Freight: whatever its cars take that the next station has a taker for.
    const to = r.stations.get(next);
    if (!to) return;
    const g = this.game;
    for (const id of new Set(t.consist)) {
      const car = B.carById(id);
      if (!car.cargo) continue;
      const cargo = car.cargo;
      const room = t.consist.filter((c) => c === id).length * car.capacity - t.freight.filter((l) => l.cargo === cargo).reduce((a, l) => a + l.n, 0);
      if (room <= 0 || !g.takesAt(to as unknown as Station, cargo, new Set())) continue;
      const got = g.takeFreight(st as unknown as Station, cargo, room, r.id);
      if (got > 0) t.freight.push({ cargo, to: to.id, n: got, ride: 0, from: st.id });
    }
  }

  private depart(r: Rival, t: RivalTrain, line: RivalLine) {
    let nextIdx = t.idx + t.dir;
    if (nextIdx < 0 || nextIdx >= line.stops.length) { t.dir = (-t.dir) as 1 | -1; nextIdx = t.idx + t.dir; }
    const from = r.stations.get(line.stops[t.idx]), to = r.stations.get(line.stops[nextIdx]);
    if (!from || !to) return;
    // Only onto a stretch no train is running the other way along.
    const key = this.segKey(from.id, to.id), dir = this.segDir(from.id, to.id);
    const seg = this.segs.get(key);
    if (seg && seg.trains.size && seg.dir !== dir) return;
    const route = r.net.findRoute(from.nodeId, to.nodeId);
    if (!route) return;
    const leg = r.net.buildLeg(route);
    const L = B.trainLength(t.cars, t.engine);
    const back = !!t.turn;
    const d0 = back ? Math.min(t.turn!.dDep, leg.len * 0.4) : Math.min(L, leg.len * 0.4);
    // Don't start on top of a train ahead that left just before.
    if (seg) for (const id of seg.trains) { const o = r.trains.get(id); if (o && o.d - B.trainLength(o.cars, o.engine) < d0 + 1) return; }
    if (seg) seg.trains.add(t.id); else this.segs.set(key, { dir, trains: new Set([t.id]) });
    t.startOff = this.slotOffset(from, t.slot);
    t.xoStart = Math.max(L, B.PLATFORM_MIN);
    t.leg = leg; t.d = d0; t.v = 0; t.state = 'running'; t.target = to.id; t.turn = null; t.dwell = 0;
    t.slot = this.freeSlot(r, to.id, t.id);
    t.endOff = this.slotOffset(to, t.slot);
    t.xoEnd = Math.max(L, B.PLATFORM_MIN);
  }

  private arrive(r: Rival, t: RivalTrain, line: RivalLine) {
    const g = this.game;
    const from = t.at.station !== null ? r.stations.get(t.at.station) : undefined;
    const at = t.target !== null ? r.stations.get(t.target) : undefined;
    if (from && at) {
      const seg = this.segs.get(this.segKey(from.id, at.id));
      if (seg) { seg.trains.delete(t.id); if (!seg.trains.size) this.segs.delete(this.segKey(from.id, at.id)); }
    }
    if (!at) { t.state = 'loading'; return; }
    const hop = from ? Math.hypot(at.x - from.x, at.z - from.z) : 0;
    const rate = B.speedFare(t.engine) * RIVAL_EFFICIENCY;
    let takings = 0;
    // Passengers off: they pay by the fare where they got on.
    if (t.pax > 0) {
      const fromSt = r.stations.get(t.paxFrom);
      const fare = t.pax * hop * B.FARE_PER_UNIT * rate * B.FARE_LEVELS[fromSt?.fare ?? 0];
      r.month.fares += fare; takings += fare;
      g.admitRivalPassengers(at as unknown as Station, t.pax);
      t.pax = 0;
    }
    // Freight off, into the plants and stores here.
    const keep: RivalLot[] = [];
    for (const l of t.freight) {
      l.ride += hop;
      if (l.to !== at.id) { keep.push(l); continue; }
      const left = g.deliverFor(r.id, at as unknown as Station, l.cargo, l.n, l.from);
      const fare = (l.n - left) * l.ride * B.CARGO[l.cargo].freight * rate;
      r.month.freight += fare; takings += fare;
    }
    t.freight = keep;
    r.cash += takings; t.earned += takings; t.month += takings;
    t.at = { node: at.nodeId, station: at.id, x: at.x, z: at.z };
    t.idx = line.stops.indexOf(at.id);
    t.state = 'loading'; t.v = 0; t.dwell = 0; t.target = null;
    // At the end of the line the engine changes ends.
    const nextIdx = t.idx + t.dir;
    if (nextIdx < 0 || nextIdx >= line.stops.length) {
      const L = B.trainLength(t.cars, t.engine), G = B.engineGroupLen(t.engine);
      t.turn = { mode: 'swap', days: B.SWAP_DAYS, dDep: L + G + B.GAP, swapAt: 0.1 };
    }
  }

  // ---------------------------------------------------------------- the books

  monthEnd() {
    const g = this.game;
    for (const r of this.list) {
      let upkeep = 0;
      for (const e of r.net.edges.values()) upkeep += e.len * B.TRACK_MAINT;
      upkeep += r.stations.size * B.STATION_MAINT;
      for (const t of r.trains.values()) {
        const e = B.engineById(t.engine);
        upkeep += e.upkeep + e.perMile * t.runMi;
        upkeep += t.consist.reduce((a, c) => a + B.carById(c).upkeep, 0) + B.CAR_PER_MILE * t.runMi * t.consist.length;
        t.runMi = 0; t.lastMonth = t.month; t.month = 0;
      }
      for (const ind of g.industries.values()) if (ind.owner === r.id) upkeep += g.industryUpkeep(ind);
      r.cash -= upkeep; r.month.upkeep += upkeep;
      r.month.cash = r.cash;
      r.history.push(r.month);
      if (r.history.length > B.RIVAL_HISTORY) r.history.shift();
      r.month = emptyMonth(r.cash, g.books.open.i);
      // Deep in the red month after month: bust, and its lines go up for sale.
      if (r.bust === undefined) {
        r.red = r.cash < B.BUST_CASH ? r.red + 1 : 0;
        if (r.red >= B.BUST_MONTHS) {
          r.bust = g.day;
          g.message(`${r.name} has gone bust. Its lines are for sale for ${fmtMoney(this.buyoutPrice(r))} in the Rivals report; in ${B.SALE_MONTHS} months they will be torn up`, 'info');
        }
      } else if (g.day - r.bust > B.SALE_MONTHS * 30.4) {
        g.message(`Nobody bought ${r.name}: its lines are being torn up`, 'info');
        this.remove(r, true);
      }
    }
  }

  /** A rival's months in one of the finance report's periods (as the player's books count them). */
  monthsIn(r: Rival, p: 'month' | 'lastMonth' | 'year' | 'lastYear' | 'all'): RivalMonth[] {
    const now = this.game.books.open.i, y = Math.floor(now / 12);
    const all = [...r.history, r.month];
    switch (p) {
      case 'month': return [r.month];
      case 'lastMonth': return all.filter((m) => m.i === now - 1);
      case 'year': return all.filter((m) => m.i !== undefined && Math.floor(m.i / 12) === y);
      case 'lastYear': return all.filter((m) => m.i !== undefined && Math.floor(m.i / 12) === y - 1);
      case 'all': return all;
    }
  }

  /** What a rival is worth: what it owns, plus its cash (or less its debts). */
  netWorth(r: Rival): number { return this.assets(r) + r.cash; }

  /** Miles of a rival's track. */
  miles(r: Rival): number { return [...r.net.edges.values()].reduce((a, e) => a + e.len, 0); }

  /** What a rival's track, stations, trains and industries are worth, as built. */
  assets(r: Rival): number {
    let v = 0;
    for (const e of r.net.edges.values()) v += e.cost;
    v += r.stations.size * B.STATION_COST;
    for (const t of r.trains.values()) v += this.trainCost(t.engine, t.consist);
    for (const ind of this.game.industries.values()) if (ind.owner === r.id) v += this.game.industryValue(ind);
    return v;
  }

  /** What it takes to buy a rival out: a premium on what it owns, or a bargain once bust, and its debts or cash with it. */
  buyoutPrice(r: Rival): number {
    const k = r.bust !== undefined ? B.BUYOUT_BUST : B.BUYOUT_PREMIUM;
    return Math.max(10_000, Math.round((this.assets(r) * k + r.cash) / 1000) * 1000);
  }

  /** Buy a rival out: its lines, stations, trains and industries become the player's. */
  buyout(id: number): boolean {
    const g = this.game, r = this.get(id);
    if (!r) return false;
    const price = this.buyoutPrice(r);
    if (price > g.money) { g.message(`Not enough money (${fmtMoney(price)} needed)`, 'bad'); return false; }
    g.absorbRival(r, price);
    this.remove(r, false);
    return true;
  }

  /** Take a rival off the map (torn up), or out of the list (bought: its things are the player's now). */
  remove(r: Rival, tearUp: boolean) {
    const g = this.game;
    for (const [key, seg] of this.segs) { for (const id of r.trains.keys()) seg.trains.delete(id); if (!seg.trains.size) this.segs.delete(key); }
    if (tearUp) for (const ind of [...g.industries.values()]) if (ind.owner === r.id) g.removeIndustryQuietly(ind.id);
    this.list = this.list.filter((x) => x !== r);
    g.emit({ type: 'rivalRemoved', id: r.id, demolished: tearUp });
    this.recomputeShares();
  }

  // ---------------------------------------------------------------- the player's track

  /**
   * Check a piece of the player's track against the rivals' lines: it may cross one (the rival
   * builds an overpass over it) but not run along one, nor through a rival's station.
   */
  checkPlayerPlan(plan: Plan): Plan {
    if (!plan.valid || !this.list.length) return plan;
    for (const r of this.list) {
      for (const st of r.stations.values()) {
        if (plan.pts.some((p) => Math.hypot(p.x - st.x, p.z - st.z) < 2)) return { ...plan, valid: false, reason: `Runs through ${r.name}'s station at ${st.name}` };
      }
      // Its line has to climb over the crossing: not where that ramp would reach into a station's loops.
      for (const e of r.net.edges.values()) for (const q of e.pts) {
        const p = plan.pts.find((p) => Math.abs(q.x - p.x) < 0.55 && Math.abs(q.z - p.z) < 0.55);
        if (!p) continue;
        const rise = Math.max(0, p.y + B.OVERPASS_CLEAR + 0.15 - q.y);
        const need = B.RIVAL_LOOP_SPAN + 0.8 + rise / B.OVERPASS_RETRO_SLOPE;
        const st = [...r.stations.values()].find((s) => Math.hypot(s.x - q.x, s.z - q.z) < need);
        if (st) return { ...plan, valid: false, reason: `Too near ${r.name}'s station at ${st.name} for its line to bridge over: cross further out` };
      }
      for (const e of r.net.edges.values()) {
        let run = 0, worst = 0;
        for (const p of plan.pts) {
          const near = e.pts.some((q) => Math.abs(q.x - p.x) < 0.7 && Math.abs(q.z - p.z) < 0.7);
          run = near ? run + 1 : 0;
          worst = Math.max(worst, run);
        }
        if (worst * STEP > 3) return { ...plan, valid: false, reason: `Runs along ${r.name}'s line: cross it instead` };
      }
    }
    return plan;
  }

  /** The player laid track across a rival's line: the rival lifts its line over it. */
  playerBuilt(edge: TEdge) {
    const g = this.game;
    for (const r of this.list) {
      for (const e of [...r.net.edges.values()]) {
        const hits: number[] = [];
        e.pts.forEach((p, i) => { if (!underground(e, i) && edge.pts.some((q) => Math.abs(q.x - p.x) < 0.55 && Math.abs(q.z - p.z) < 0.55)) hits.push(i); });
        if (!hits.length) continue;
        const fy = Math.max(...hits.map((i) => { let y = -Infinity; for (const q of edge.pts) if (Math.hypot(q.x - e.pts[i].x, q.z - e.pts[i].z) < 0.6) y = Math.max(y, q.y); return y; }));
        const plan = { pts: e.pts, bridges: e.bridges, cost: 0 } as unknown as Plan;
        const lifted = this.liftEdge(plan, hits, fy);
        if (!lifted) continue;
        e.bridges = plan.bridges;
        r.cash -= plan.cost; r.month.build += plan.cost; e.cost += plan.cost;
        g.emit({ type: 'rivalEdgeChanged', rival: r, edge: e });
        g.message(`${r.name} is building a bridge to carry its line over your new track`, 'info');
      }
    }
  }

  /**
   * Bridges for track lifted over a crossing: iron truss over the track it crosses, stone arches
   * on the approaches wherever they stand clear of the ground (keeping any sturdier bridge there was).
   */
  private reBridge(pts: THREE.Vector3[], old: Bridge[], hits: number[]): Bridge[] {
    const hm = this.game.world.hm, bridges: Bridge[] = [];
    const over = pts.map((q) => hm.get(q.x, q.z) < SEA || q.y - hm.get(q.x, q.z) > 0.45);
    const span = Math.round(1.1 / STEP);
    const kind = (k: number) => (hits.some((h) => Math.abs(h - k) <= span) ? 'truss' : 'stone');
    for (let i = 0; i < over.length; i++) {
      if (!over[i]) continue;
      let j = i;
      while (j + 1 < over.length && over[j + 1] && kind(j + 1) === kind(i)) j++;
      // A piece right after another starts where it ends.
      const from = i > 0 && over[i - 1] ? i : Math.max(0, i - 1), to = Math.min(over.length - 1, j + 1);
      const was = old.find((b) => b.to >= from && b.from <= to);
      const want = kind(i);
      bridges.push({ from, to, type: was ? sturdier(was.type, want) : want });
      i = j;
    }
    // Neighbouring pieces of one type join up (an old bridge may have made them sturdier alike).
    for (let k = bridges.length - 1; k > 0; k--) {
      const a = bridges[k - 1], b = bridges[k];
      if (a.type === b.type && b.from <= a.to + 1) { a.to = Math.max(a.to, b.to); bridges.splice(k, 1); }
    }
    return bridges;
  }

  /** Lift an existing piece of rival track over a crossing at these points. */
  private liftEdge(plan: Plan, hits: number[], fy: number): boolean {
    const pts = plan.pts, top = fy + B.OVERPASS_CLEAR + 0.15;
    for (let k = 0; k < pts.length; k++) {
      const along = Math.min(...hits.map((h) => Math.abs(k - h))) * STEP;
      const y = top - Math.max(0, along - 0.8) * B.OVERPASS_RETRO_SLOPE;
      if (y > pts[k].y) pts[k].y = y;
    }
    const old = plan.bridges, bridges = this.reBridge(pts, old, hits);
    const price = (bs: Bridge[]) => bs.reduce((a, b) => a + bridgeLength(b) * B.bridgeById(b.type).costPerUnit, 0);
    plan.cost = Math.round(Math.max(0, price(bridges) - price(old)) / 100) * 100;
    plan.bridges = bridges;
    return true;
  }

  // ---------------------------------------------------------------- views

  /** A rival train or station by id, with its owner. */
  trainById(id: number): { rival: Rival; train: RivalTrain } | null {
    for (const r of this.list) { const t = r.trains.get(id); if (t) return { rival: r, train: t }; }
    return null;
  }
  stationById(id: number): { rival: Rival; station: RivalStation } | null {
    for (const r of this.list) { const s = r.stations.get(id); if (s) return { rival: r, station: s }; }
    return null;
  }
  lineOf(r: Rival, t: RivalTrain) { return r.lines.find((l) => l.id === t.line); }

  /** Takings over the last 12 months (or as many as it has had). */
  yearTakings(r: Rival): number { return r.history.slice(-12).reduce((a, m) => a + m.fares + m.freight + m.goods, 0) + r.month.fares + r.month.freight + r.month.goods; }
  yearProfit(r: Rival): number { return r.history.slice(-12).reduce((a, m) => a + m.fares + m.freight + m.goods - m.upkeep, 0); }

  /** Credit a rival with money from goods it sold (its farms and plants, or freight sold in town). */
  credit(id: number, amount: number) {
    const r = this.get(id);
    if (!r) return;
    r.cash += amount; r.month.goods += amount;
  }
  /** A rival pays out (supplies for its plants, goods it bought). */
  debit(id: number, amount: number) {
    const r = this.get(id);
    if (!r) return;
    r.cash -= amount; r.month.upkeep += amount;
  }

  /** Towns where a rival has a station. */
  rivalTowns(): Map<number, Rival[]> {
    const out = new Map<number, Rival[]>();
    for (const r of this.list) for (const s of r.stations.values()) for (const t of s.towns) { const a = out.get(t) ?? []; if (!a.includes(r)) a.push(r); out.set(t, a); }
    return out;
  }

  /** What an industry's owner is called. */
  ownerName(ind: Industry): string | null {
    return ind.owner !== undefined ? this.get(ind.owner)?.name ?? 'a rival railroad' : null;
  }

  // ---------------------------------------------------------------- saving

  serialize(): SavedRival[] {
    return this.list.map((r) => ({
      id: r.id, name: r.name, short: r.short, color: r.color, founded: r.founded, cash: r.cash, think: r.think,
      month: { ...r.month }, history: r.history.map((m) => ({ ...m })), red: r.red, bust: r.bust, trainNo: r.trainNo,
      net: packNet(r.net),
      stations: [...r.stations.values()].map((s) => ({ ...s, dir: [s.dir.x, s.dir.y] as [number, number], towns: s.towns.slice() })),
      lines: r.lines.map((l) => ({ id: l.id, stops: l.stops.slice() })),
      trains: [...r.trains.values()].map((t) => ({ ...structuredClone({ ...t, leg: null }), leg: t.leg ? { edges: t.leg.edges.slice(), dirs: t.leg.dirs.slice() } : null })),
    }));
  }

  restore(saved: SavedRival[] | undefined) {
    this.list = []; this.segs.clear();
    const g = this.game;
    for (const s of saved ?? []) {
      const net = new TrackNet(g.world.hm);
      net.land = g.world.land;
      unpackNet(net, s.net);
      const r: Rival = {
        id: s.id, name: s.name, short: s.short, color: s.color, founded: s.founded, cash: s.cash, think: s.think,
        month: { ...s.month }, history: s.history.map((m) => ({ ...m })), red: s.red, bust: s.bust, trainNo: s.trainNo,
        net, stations: new Map(), lines: s.lines.map((l) => ({ id: l.id, stops: l.stops.slice() })), trains: new Map(),
      };
      for (const st of s.stations) r.stations.set(st.id, { ...st, dir: new THREE.Vector2(st.dir[0], st.dir[1]), towns: st.towns.slice() });
      for (const st of s.trains) {
        const t = { ...structuredClone({ ...st, leg: null }), leg: null } as RivalTrain;
        if (st.leg) {
          const route = st.leg.edges.map((id, i) => ({ edge: net.edges.get(id)!, forward: st.leg!.dirs[i] })).filter((x) => x.edge);
          if (route.length === st.leg.edges.length) t.leg = net.buildLeg(route);
        }
        if (t.state === 'running' && !t.leg) { t.state = 'loading'; t.dwell = 0; }
        r.trains.set(t.id, t);
        if (t.state === 'running' && t.at.station !== null && t.target !== null) {
          const key = this.segKey(t.at.station, t.target), seg = this.segs.get(key);
          if (seg) seg.trains.add(t.id); else this.segs.set(key, { dir: this.segDir(t.at.station, t.target), trains: new Set([t.id]) });
        }
      }
      this.list.push(r);
    }
    this.recomputeShares();
  }
}

export interface SavedRival {
  id: number; name: string; short: string; color: number; founded: number; cash: number; think: number;
  month: RivalMonth; history: RivalMonth[]; red: number; bust?: number; trainNo: number;
  net: SavedNet;
  stations: (Omit<RivalStation, 'dir'> & { dir: [number, number] })[];
  lines: RivalLine[];
  trains: (Omit<RivalTrain, 'leg'> & { leg: { edges: number[]; dirs: boolean[] } | null })[];
}

export interface SavedNet { nextId: number; nodes: { id: number; x: number; y: number; z: number; edges: number[]; stationId?: number }[]; edges: { id: number; a: number; b: number; cost: number; bridges: Bridge[]; tunnels: { from: number; to: number }[]; pts: number[]; built?: number; laid?: number }[] }

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
export function packNet(net: TrackNet): SavedNet {
  return {
    nextId: net.nextId,
    nodes: [...net.nodes.values()].map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z, edges: n.edges.slice(), ...(n.stationId !== undefined ? { stationId: n.stationId } : {}) })),
    edges: [...net.edges.values()].map((e) => ({ id: e.id, a: e.a, b: e.b, cost: e.cost, bridges: e.bridges.map((b) => ({ ...b })), tunnels: (e.tunnels ?? []).map((t) => ({ ...t })), pts: e.pts.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z)]), built: e.built, laid: e.laid })),
  };
}
export function unpackNet(net: TrackNet, s: SavedNet) {
  net.nodes.clear(); net.edges.clear();
  for (const n of s.nodes) net.nodes.set(n.id, { ...n, edges: [] });
  net.nextId = s.nextId;
  for (const e of s.edges) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i + 2 < e.pts.length; i += 3) pts.push(new THREE.Vector3(e.pts[i], e.pts[i + 1], e.pts[i + 2]));
    const made = net.addEdge(e.a, e.b, pts, e.cost, e.bridges.map((b) => ({ ...b })), e.tunnels.map((t) => ({ ...t })));
    net.edges.delete(made.id);
    made.id = e.id; made.built = e.built; made.laid = e.laid;
    net.edges.set(e.id, made);
  }
  for (const n of s.nodes) net.nodes.get(n.id)!.edges = n.edges.slice();
  net.nextId = s.nextId;
}

