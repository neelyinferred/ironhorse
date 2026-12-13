import * as THREE from 'three';
import type { World, Town } from '../world/worldgen';
import { townRadius } from '../world/worldgen';
import { TrackNet, legSlope, legSpeedCap, bridgeLength, LANE, type Endpoint, type Leg, type Plan, type TEdge } from './track';
import { BlockSystem, type Run } from './blocks';
import * as B from './balance';
import { clamp, fmtMoney } from '../core/util';

export interface Station {
  id: number;
  nodeId: number;
  name: string;
  x: number;
  y: number;
  z: number;
  dir: THREE.Vector2; // track direction at the platform
  towns: number[];
  waiting: number;
}

export type TrainState = 'loading' | 'running' | 'blocked';

export interface Train {
  id: number;
  name: string;
  stops: number[]; // station ids, visited in a loop
  /** Per stop (parallel to stops): hold the train until every seat is taken. */
  waitFull: boolean[];
  /** Where the train is standing, or the station it last left. */
  at: { node: number; station: number | null; x: number; z: number };
  /** Station the current trip is heading to (null when not running). */
  target: number | null;
  /** Index into stops of the destination after the current position. */
  next: number;
  /** Index into stops of the current trip's destination (stations can appear twice). */
  targetIdx: number;
  leg: Leg | null;
  d: number; // distance of the locomotive's nose along the leg
  v: number;
  state: TrainState;
  status: string;
  timer: number;
  pax: number; // on board (fractional while boarding)
  capacity: number;
  /** Passengers are still getting off after arriving. */
  unloading: boolean;
  /** Days spent at the current station. */
  dwell: number;
  fullWarned: boolean;
  cars: number; // = consist.length
  engine: string; // EngineType id
  consist: string[]; // CarType ids, front to back
  /** Ordered while running: applied at the next station. */
  pending: { engine: string; consist: string[] } | null;
  earnings: number;
  lastTrip: number;
  livery: number;
  // --- signalling
  runs: Run[]; // single-track runs on the current leg
  runIdx: number; // next run to reserve
  held: { block: number; sEnd: number }[];
  stopAt: number | null; // where to stop for a red signal
  waitSince: number | null;
  warned: boolean;
  // --- passing sidings at stations: sideways offset at the start/end of the leg
  slotAt: number; // 0 = main line, 1+ = passing siding (while standing at a station)
  endSlot: number | null;
  startOff: { x: number; z: number } | null;
  endOff: { x: number; z: number } | null;
  // --- pulled onto a siding while waiting at a station it passes through
  waitOff: { x: number; z: number } | null;
  waitAt: number;
  waitBlend: number;
}

export type GameEvent =
  | { type: 'edgeAdded'; edge: TEdge; built?: boolean } // built: new construction (animate it)
  | { type: 'edgeRemoved'; id: number; demolished?: THREE.Vector3[] } // demolished: points to raise dust along
  | { type: 'stationAdded'; station: Station }
  | { type: 'stationRemoved'; id: number }
  | { type: 'trainAdded'; train: Train }
  | { type: 'trainRemoved'; id: number }
  | { type: 'trainChanged'; train: Train } // engine or cars changed
  | { type: 'revenue'; pos: THREE.Vector3; amount: number }
  | { type: 'towns' }
  | { type: 'edgeUpgraded'; edge: TEdge }
  | { type: 'bridgeChanged'; edge: TEdge; index: number }
  | { type: 'blocks' } // block layout / signals changed
  | { type: 'message'; text: string; kind?: 'good' | 'bad' | 'info' };

const LIVERIES = [0x2f5d3a, 0x7a2626, 0x24476b, 0x8a6a1f, 0x4b3a6b, 0x2d5f63];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const COMPASS = ['East', 'South', 'West', 'North'];

export class Game {
  net: TrackNet;
  blocks: BlockSystem;
  stations = new Map<number, Station>();
  trains = new Map<number, Train>();
  money = B.START_MONEY;
  day = 0;
  speed = 1;
  paused = false;
  month = { income: 0, upkeep: 0, build: 0 };
  lastMonth = { income: 0, upkeep: 0, build: 0 };
  private nextId = 1;
  private trainNo = 1;
  private listeners: ((e: GameEvent) => void)[] = [];

  constructor(public world: World, public company: string) {
    this.net = new TrackNet(world.hm);
    this.blocks = new BlockSystem(this.net, (nid) => this.net.nodes.get(nid)?.stationId);
  }

  /** Recompute blocks after any track or station change, keeping reservations of trains on the move. */
  private netChanged() {
    this.blocks.recompute();
    for (const t of this.trains.values()) {
      t.held = [];
      if (t.state !== 'running' || !t.leg) { t.runs = []; t.runIdx = 0; continue; }
      const L = this.trainLen(t);
      t.runs = this.blocks.runs(t.leg);
      t.runIdx = t.runs.findIndex((r) => r.sStart > t.d + 0.01);
      if (t.runIdx < 0) t.runIdx = t.runs.length;
      for (const r of t.runs.slice(0, t.runIdx)) {
        for (const seg of r.blocks) {
          if (seg.sEnd > t.d - L - 0.05) { this.blocks.reserve(t.id, seg); t.held.push({ block: seg.block, sEnd: seg.sEnd }); }
        }
      }
    }
    this.emit({ type: 'blocks' });
  }

  on(fn: (e: GameEvent) => void) { this.listeners.push(fn); }
  private emit(e: GameEvent) { for (const fn of this.listeners) fn(e); }
  message(text: string, kind: 'good' | 'bad' | 'info' = 'info') { this.emit({ type: 'message', text, kind }); }

  date(): Date { return new Date(Date.UTC(B.START_YEAR, 0, 1) + Math.floor(this.day) * 86_400_000); }
  dateLabel(): string { const d = this.date(); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }

  private spend(amount: number) { this.money -= amount; this.month.build += amount; }

  // ---------------------------------------------------------------- track

  buildTrack(start: Endpoint, end: Endpoint, plan: Plan): number | null {
    if (!plan.valid) { this.message(plan.reason ?? 'Cannot build here', 'bad'); return null; }
    if (plan.cost > this.money) { this.message(`Not enough money (${fmtMoney(plan.cost)} needed)`, 'bad'); return null; }
    const resolve = (ep: Endpoint, p: THREE.Vector3): number => {
      if (ep.kind === 'node') return ep.nodeId;
      if (ep.kind === 'edge') {
        const { node, e1, e2, removed } = this.net.splitEdge(ep.edgeId, ep.index);
        this.emit({ type: 'edgeRemoved', id: removed.id });
        this.emit({ type: 'edgeAdded', edge: e1 });
        this.emit({ type: 'edgeAdded', edge: e2 });
        return node.id;
      }
      return this.net.addNode(p.x, p.y, p.z).id;
    };
    const pts = plan.pts;
    const a = resolve(start, pts[0]);
    const b = resolve(end, pts[pts.length - 1]);
    const na = this.net.nodes.get(a)!, nb = this.net.nodes.get(b)!;
    pts[0] = new THREE.Vector3(na.x, na.y, na.z);
    pts[pts.length - 1] = new THREE.Vector3(nb.x, nb.y, nb.z);
    const edge = this.net.addEdge(a, b, pts, plan.cost, plan.bridges.map((br) => ({ ...br })));
    this.spend(plan.cost);
    this.emit({ type: 'edgeAdded', edge, built: true });
    this.netChanged();
    return b;
  }

  removeEdge(id: number): boolean {
    const e = this.net.edges.get(id);
    if (!e) return false;
    const block = this.blocks.blockOf.get(id);
    for (const t of this.trains.values()) {
      if (t.state === 'running' && t.leg && this.blocks.segments(t.leg).some((sg) => sg.block === block)) {
        this.message('A train is using that section right now', 'bad'); return false;
      }
    }
    this.net.removeEdge(id);
    this.money += e.cost * B.REFUND;
    this.emit({ type: 'edgeRemoved', id, demolished: e.pts });
    for (const nid of [e.a, e.b]) {
      const n = this.net.nodes.get(nid);
      if (n && n.edges.length === 0) {
        if (n.stationId) this.removeStation(n.stationId);
        this.net.nodes.delete(nid);
      }
    }
    this.netChanged();
    return true;
  }

  /** Price to rebuild a bridge in a better style (you pay the difference). */
  bridgeUpgradeCost(e: TEdge, index: number, type: string) {
    const br = e.bridges[index];
    if (!br) return Infinity;
    const diff = B.bridgeById(type).costPerUnit - B.bridgeById(br.type).costPerUnit;
    return Math.max(0, Math.round((diff * bridgeLength(br) * (e.double ? 1.6 : 1)) / 100) * 100);
  }

  upgradeBridge(edgeId: number, index: number, type: string): boolean {
    const e = this.net.edges.get(edgeId);
    const br = e?.bridges[index];
    if (!e || !br) return false;
    const from = B.bridgeById(br.type), to = B.bridgeById(type);
    if (B.BRIDGE_TYPES.indexOf(to) <= B.BRIDGE_TYPES.indexOf(from)) { this.message('Bridges can only be upgraded to a better style', 'bad'); return false; }
    if (bridgeLength(br) > to.maxLen) { this.message(`Too long for a ${to.name.toLowerCase()} (max ${to.maxLen} mi)`, 'bad'); return false; }
    const cost = this.bridgeUpgradeCost(e, index, type);
    if (cost > this.money) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return false; }
    br.type = type;
    e.cost += cost;
    this.spend(cost);
    // Trains pick up the new speed limit on their next trip.
    this.emit({ type: 'bridgeChanged', edge: e, index });
    this.message(`Bridge rebuilt as a ${to.name.toLowerCase()}`, 'good');
    return true;
  }

  upgradeCost(e: TEdge) { return Math.max(1000, Math.round((e.cost * 0.6) / 100) * 100); }

  /** Add a second track alongside an existing section so trains can pass anywhere on it. */
  upgradeEdge(id: number): boolean {
    const e = this.net.edges.get(id);
    if (!e || e.double) return false;
    const cost = this.upgradeCost(e);
    if (cost > this.money) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return false; }
    e.double = true;
    e.cost += cost;
    this.spend(cost);
    this.emit({ type: 'edgeUpgraded', edge: e });
    this.netChanged();
    return true;
  }

  // ------------------------------------------------------------- stations

  servedTowns(x: number, z: number): Town[] {
    return this.world.towns.filter((t) => Math.hypot(t.x - x, t.z - z) <= B.CATCHMENT + t.radius * 0.5);
  }

  buildStation(ep: Endpoint): Station | null {
    if (ep.kind === 'free') { this.message('Stations must be built on track', 'bad'); return null; }
    if (this.money < B.STATION_COST) { this.message(`Not enough money (${fmtMoney(B.STATION_COST)} needed)`, 'bad'); return null; }
    const xz = this.net.endpointXZ(ep);
    for (const s of this.stations.values()) {
      if (Math.hypot(s.x - xz.x, s.z - xz.y) < 3) { this.message('Too close to another station', 'bad'); return null; }
    }
    let nodeId: number;
    if (ep.kind === 'node') {
      const node = this.net.nodes.get(ep.nodeId)!;
      if (node.edges.length > 2) { this.message('Stations cannot sit on a junction', 'bad'); return null; }
      nodeId = node.id;
    } else {
      const { node, e1, e2, removed } = this.net.splitEdge(ep.edgeId, ep.index);
      this.emit({ type: 'edgeRemoved', id: removed.id });
      this.emit({ type: 'edgeAdded', edge: e1 });
      this.emit({ type: 'edgeAdded', edge: e2 });
      nodeId = node.id;
    }
    const node = this.net.nodes.get(nodeId)!;
    const dir = new THREE.Vector2(1, 0);
    if (node.edges.length) {
      dir.copy(this.net.leavingDir(node.id, this.net.edges.get(node.edges[0])!));
      if (node.edges.length === 2) dir.sub(this.net.leavingDir(node.id, this.net.edges.get(node.edges[1])!)).normalize();
    }
    const towns = this.servedTowns(node.x, node.z);
    const st: Station = {
      id: this.nextId++, nodeId, name: this.stationName(node.x, node.z),
      x: node.x, y: node.y, z: node.z, dir, towns: towns.map((t) => t.id), waiting: 0,
    };
    node.stationId = st.id;
    this.stations.set(st.id, st);
    this.spend(B.STATION_COST);
    this.emit({ type: 'stationAdded', station: st });
    if (!towns.length) this.message(`${st.name} has no town nearby, so no passengers will use it`, 'info');
    this.netChanged();
    return st;
  }

  private stationName(x: number, z: number): string {
    const towns = this.world.towns.slice().sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    const t = towns[0];
    if (!t) return `Station ${this.stations.size + 1}`;
    const taken = new Set([...this.stations.values()].map((s) => s.name));
    const near = Math.hypot(t.x - x, t.z - z) <= B.CATCHMENT;
    if (near && !taken.has(t.name)) return t.name;
    const ang = Math.atan2(z - t.z, x - t.x);
    const side = COMPASS[((Math.round(ang / (Math.PI / 2)) % 4) + 4) % 4];
    for (const name of near ? [`${t.name} ${side}`, `${t.name} Central`] : [`${t.name} Junction`, `${t.name} ${side} Junction`]) {
      if (!taken.has(name)) return name;
    }
    return `${t.name} #${this.stations.size + 1}`;
  }

  removeStation(id: number) {
    const st = this.stations.get(id);
    if (!st) return;
    this.stations.delete(id);
    const node = this.net.nodes.get(st.nodeId);
    if (node) delete node.stationId;
    this.money += B.STATION_COST * B.REFUND;
    this.emit({ type: 'stationRemoved', id });
    for (const t of this.trains.values()) {
      if (t.at.station === id) t.at.station = null;
      if (!t.stops.includes(id)) continue;
      const keep = t.stops.map((s) => s !== id);
      const r = Game.cleanRoute(t.stops.filter((_, i) => keep[i]), t.waitFull.filter((_, i) => keep[i]));
      this.applyStops(t, r.stops, r.full);
    }
    this.netChanged();
  }

  // --------------------------------------------------------------- trains

  /** Each leg of a looping route, with the drivable path if there is one. */
  routeLegs(stops: number[]): { from: Station; to: Station; leg: Leg | null }[] {
    const out: { from: Station; to: Station; leg: Leg | null }[] = [];
    const clean = Game.cleanStops(stops);
    if (clean.length < 2) return out;
    for (let i = 0; i < clean.length; i++) {
      const from = this.stations.get(clean[i]), to = this.stations.get(clean[(i + 1) % clean.length]);
      if (!from || !to) continue;
      const r = this.net.findRoute(from.nodeId, to.nodeId);
      out.push({ from, to, leg: r ? this.net.buildLeg(r) : null });
    }
    return out;
  }

  /** Checks that every leg of a route can be driven. Returns an error or null. */
  checkRoute(stops: number[]): string | null {
    if (stops.length < 2) return 'A train needs at least two stops';
    for (let i = 0; i < stops.length; i++) {
      const a = this.stations.get(stops[i]), b = this.stations.get(stops[(i + 1) % stops.length]);
      if (!a || !b) return 'A stop on this route no longer exists';
      if (a.id === b.id) continue;
      if (!this.net.findRoute(a.nodeId, b.nodeId)) return `No drivable track from ${a.name} to ${b.name}. Check the joins: trains cannot take sharp turns.`;
    }
    return null;
  }

  trainLen(t: Train) { return B.trainLength(t.cars, t.engine); }

  /** Price of a brand-new train. */
  consistCost(engineId: string, consist: string[]) {
    return B.engineById(engineId).cost + consist.reduce((a, c) => a + B.carById(c).cost, 0);
  }

  /** Net cost of changing a train (negative = refund for cars removed). */
  changeCost(t: Train, engineId: string, consist: string[]) {
    const cur = t.pending ?? { engine: t.engine, consist: t.consist };
    let cost = Math.max(0, B.engineById(engineId).cost - B.engineById(cur.engine).cost);
    const count = (list: string[]) => list.reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map<string, number>());
    const before = count(cur.consist), after = count(consist);
    for (const ct of B.CAR_TYPES) {
      const diff = (after.get(ct.id) ?? 0) - (before.get(ct.id) ?? 0);
      cost += diff > 0 ? diff * ct.cost : diff * ct.cost * B.REFUND;
    }
    return Math.round(cost);
  }

  private applyConsist(t: Train, engineId: string, consist: string[]) {
    t.engine = engineId;
    t.consist = consist.slice();
    t.cars = consist.length;
    t.capacity = consist.reduce((a, c) => a + B.carById(c).capacity, 0);
  }

  /** Change a train's engine and cars. Applied now if standing, else at its next stop. */
  changeConsist(id: number, engineId: string, consist: string[]): boolean {
    const t = this.trains.get(id);
    if (!t) return false;
    const eng = B.engineById(engineId);
    const cur = B.engineById((t.pending ?? t).engine);
    if (B.ENGINES.indexOf(eng) < B.ENGINES.indexOf(cur)) { this.message('Engines can be upgraded but not downgraded', 'bad'); return false; }
    if (consist.length < 1 || consist.length > eng.maxCars) { this.message(`The ${eng.name} can pull 1 to ${eng.maxCars} cars`, 'bad'); return false; }
    const cost = this.changeCost(t, engineId, consist);
    if (cost > this.money) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return false; }
    if (cost > 0) this.spend(cost); else this.money -= cost;
    if (t.state === 'running') {
      t.pending = { engine: engineId, consist: consist.slice() };
      this.message(`${t.name} will be refitted at its next station`, 'info');
    } else {
      t.pending = null;
      this.applyConsist(t, engineId, consist);
      t.pax = Math.min(t.pax, t.capacity);
      this.emit({ type: 'trainChanged', train: t });
    }
    return true;
  }

  buyTrain(stops: number[], engineId = 'light', consist: string[] = ['pax', 'pax', 'pax'], waitFull: boolean[] = []): Train | null {
    ({ stops, full: waitFull } = Game.cleanRoute(stops, waitFull));
    const err = this.checkRoute(stops);
    if (err) { this.message(err, 'bad'); return null; }
    const eng = B.engineById(engineId);
    if (consist.length < 1 || consist.length > eng.maxCars) { this.message(`The ${eng.name} can pull 1 to ${eng.maxCars} cars`, 'bad'); return null; }
    const price = this.consistCost(engineId, consist);
    if (this.money < price) { this.message(`Not enough money (${fmtMoney(price)} needed)`, 'bad'); return null; }
    const t: Train = {
      id: this.nextId++, name: `Engine No. ${this.trainNo++}`, stops: stops.slice(), waitFull, at: this.atStation(stops[0]), target: null, next: 1, targetIdx: 0, leg: null,
      d: 0, v: 0, state: 'loading', status: 'Boarding', timer: 0, pax: 0, unloading: false, dwell: 0, fullWarned: false,
      capacity: 0, cars: 0, engine: engineId, consist: [], pending: null, earnings: 0, lastTrip: 0,
      livery: LIVERIES[(this.trainNo - 2) % LIVERIES.length],
      runs: [], runIdx: 0, held: [], stopAt: null, waitSince: null, warned: false,
      slotAt: 0, endSlot: null, startOff: null, endOff: null, waitOff: null, waitAt: 0, waitBlend: 0,
    };
    this.applyConsist(t, engineId, consist);
    t.slotAt = this.freeSlot(stops[0], t.id);
    t.startOff = this.slotOffset(stops[0], t.slotAt);
    this.planLeg(t);
    this.trains.set(t.id, t);
    this.spend(price);
    this.emit({ type: 'trainAdded', train: t });
    return t;
  }

  sellTrain(id: number) {
    const t = this.trains.get(id);
    if (!t) return;
    this.trains.delete(id);
    this.blocks.releaseAll(id);
    this.money += this.consistCost(t.engine, t.consist) * B.REFUND;
    this.emit({ type: 'trainRemoved', id });
  }

  private atStation(id: number): Train['at'] {
    const st = this.stations.get(id)!;
    return { node: st.nodeId, station: st.id, x: st.x, z: st.z };
  }

  /** Normalize a stop list: no repeats back-to-back (including wrapping around). */
  static cleanStops(stops: number[]): number[] {
    const out = stops.filter((s, i) => i === 0 || s !== stops[i - 1]);
    while (out.length > 1 && out[out.length - 1] === out[0]) out.pop();
    return out;
  }

  /** cleanStops for a stop list with per-stop "wait for a full load" flags alongside. */
  static cleanRoute(stops: number[], full: boolean[]): { stops: number[]; full: boolean[] } {
    const keep = stops.map((s, i) => i === 0 || s !== stops[i - 1]);
    let st = stops.filter((_, i) => keep[i]);
    let fl = stops.map((_, i) => !!full[i]).filter((_, i) => keep[i]);
    while (st.length > 1 && st[st.length - 1] === st[0]) { fl[0] = fl[0] || fl[fl.length - 1]; st = st.slice(0, -1); fl = fl.slice(0, -1); }
    return { stops: st, full: fl };
  }

  /** Change a train's route. A train on the move finishes its current trip first. */
  setRoute(id: number, stops: number[], waitFull: boolean[] = []): boolean {
    const t = this.trains.get(id);
    if (!t) return false;
    const r = Game.cleanRoute(stops, waitFull);
    const err = this.checkRoute(r.stops);
    if (err) { this.message(err, 'bad'); return false; }
    this.applyStops(t, r.stops, r.full);
    return true;
  }

  /** Toggle whether a train waits for a full load at one of its stops. */
  setStopMode(id: number, idx: number, full: boolean) {
    const t = this.trains.get(id);
    if (!t || idx < 0 || idx >= t.stops.length) return;
    t.waitFull[idx] = full;
  }

  /** Index into stops of the station the train is standing at. */
  stopIndex(t: Train): number {
    const n = t.stops.length;
    if (!n) return -1;
    const i = (t.next - 1 + n) % n;
    return t.stops[i] === t.at.station ? i : t.stops.indexOf(t.at.station ?? -1);
  }

  private applyStops(t: Train, stops: number[], full: boolean[] = stops.map(() => false)) {
    t.stops = stops;
    t.waitFull = full;
    if (stops.length < 2) {
      t.next = 0;
      if (t.state !== 'running') { t.state = 'blocked'; t.status = 'Needs at least two stops'; t.timer = 1e9; }
      return;
    }
    // Continue from wherever the train is (or is heading) in the new list.
    const ref = t.state === 'running' ? t.target : t.at.station;
    const i = ref !== null ? stops.indexOf(ref) : -1;
    t.next = i >= 0 ? (i + 1) % stops.length : 0;
    t.targetIdx = i >= 0 ? i : -1;
    if (t.state === 'blocked') t.timer = Math.min(t.timer, 0.5);
    if (t.state !== 'running') {
      const to = this.stations.get(stops[t.next]);
      if (to) t.status = `Boarding for ${to.name}`;
    }
  }

  private planLeg(t: Train): boolean {
    if (t.stops.length < 2) return false;
    // Skip a stop that is where we already are.
    if (t.stops[t.next % t.stops.length] === t.at.station) t.next = (t.next + 1) % t.stops.length;
    const to = this.stations.get(t.stops[t.next % t.stops.length]);
    if (!to || to.nodeId === t.at.node) return false;
    const route = this.net.findRoute(t.at.node, to.nodeId);
    if (!route) return false;
    t.leg = this.net.buildLeg(route);
    // The train occupies the first stretch of track out of the station.
    // On very short legs it still has to travel most of the way.
    t.d = Math.min(this.trainLen(t), t.leg.len * 0.4);
    return true;
  }

  // ------------------------------------------------------- station slots

  /** How far a station's passing siding sits from the main line. */
  sidingOffset(st: Station): number {
    const node = this.net.nodes.get(st.nodeId);
    const dbl = node?.edges.some((id) => this.net.edges.get(id)?.double);
    return 0.65 + (dbl ? LANE : 0);
  }

  /** Lowest free standing place at a station (0 = main line, 1+ = siding). */
  private freeSlot(stationId: number, self: number): number {
    const used = new Set<number>();
    for (const o of this.trains.values()) {
      if (o.id === self) continue;
      if (o.state !== 'running' && o.at.station === stationId) used.add(o.slotAt);
      if (o.state === 'running' && o.target === stationId && o.endSlot !== null) used.add(o.endSlot);
    }
    let k = 0;
    while (used.has(k)) k++;
    return k;
  }

  /** World-space sideways shift for a standing place: sidings lie on the far side from the depot. */
  private slotOffset(stationId: number, slot: number): { x: number; z: number } | null {
    const st = this.stations.get(stationId);
    if (!st || slot === 0) return null;
    const off = this.sidingOffset(st) + (slot - 1) * 0.5;
    return { x: st.dir.y * off, z: -st.dir.x * off };
  }

  // ---------------------------------------------------------- signalling

  private tryRun(t: Train, run: Run): boolean {
    if (!this.blocks.canReserve(t.id, run)) return false;
    for (const seg of run.blocks) {
      this.blocks.reserve(t.id, seg);
      t.held.push({ block: seg.block, sEnd: seg.sEnd });
    }
    return true;
  }

  private waiting(t: Train, near: string) {
    if (t.waitSince === null) t.waitSince = this.day;
    t.status = `Waiting at red signal${near ? ' at ' + near : ''}`;
    if (!t.warned && this.day - t.waitSince > 30) {
      t.warned = true;
      this.message(`${t.name} has waited a month at a red signal${near ? ' at ' + near : ''}. Consider double track or a station where trains can pass.`, 'bad');
    }
  }

  private depart(t: Train) {
    if (t.stops.length < 2) { t.state = 'blocked'; t.timer = 1e9; t.status = 'Needs at least two stops'; return; }
    if (t.stops[t.next % t.stops.length] === t.at.station) t.next = (t.next + 1) % t.stops.length;
    const to = this.stations.get(t.stops[t.next % t.stops.length]);
    const route = to && to.nodeId !== t.at.node ? this.net.findRoute(t.at.node, to.nodeId) : null;
    if (!to || !route) {
      t.state = 'blocked'; t.timer = 3; t.status = `No route to ${to?.name ?? '?'}`;
      return;
    }
    const leg = this.net.buildLeg(route);
    const runs = this.blocks.runs(leg);
    let runIdx = 0;
    if (runs.length && runs[0].sStart < 0.05) {
      // Single track right out of the station: wait here until it is ours.
      if (!this.tryRun(t, runs[0])) {
        t.timer = 0.2;
        const here = t.at.station !== null ? this.stations.get(t.at.station)?.name ?? '' : '';
        this.waiting(t, here);
        return;
      }
      runIdx = 1;
    }
    const from = t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    t.leg = leg; t.runs = runs; t.runIdx = runIdx;
    t.d = Math.min(this.trainLen(t), leg.len * 0.4);
    // Never start beyond the next place where we might have to wait.
    const nextRun = runs[runIdx];
    if (nextRun && nextRun.sStart > 0.2) t.d = Math.min(t.d, nextRun.sStart - 0.1);
    t.waitOff = null;
    t.startOff = this.slotOffset(t.at.station ?? -1, t.slotAt);
    t.endOff = null; t.endSlot = null; t.stopAt = null; t.waitSince = null; t.warned = false;
    // Boarding happened while standing; anyone half-way through the door stays behind.
    const whole = Math.floor(t.pax + 1e-6);
    if (from) from.waiting += t.pax - whole;
    t.pax = whole; t.unloading = false; t.dwell = 0;
    t.target = to.id;
    t.targetIdx = t.next;
    t.v = 0; t.state = 'running'; t.status = `To ${to.name}`;
  }

  private arrive(t: Train) {
    // A train pulls clear into the station, freeing the track behind it.
    this.blocks.releaseAll(t.id);
    t.held = []; t.runs = []; t.runIdx = 0; t.stopAt = null; t.waitSince = null; t.waitOff = null;
    t.slotAt = t.endSlot ?? 0;
    const at = t.target !== null ? this.stations.get(t.target) : undefined;
    const fromX = t.at.x, fromZ = t.at.z;
    if (at) {
      t.at = this.atStation(at.id);
      const i = t.stops[t.targetIdx] === at.id ? t.targetIdx : t.stops.indexOf(at.id);
      if (i >= 0) t.next = (i + 1) % t.stops.length; // else: route was edited, keep the planned next stop
    } else {
      // The destination was demolished mid-trip: stop at the end of the track we were on.
      const end = t.leg!.pts[t.leg!.pts.length - 1];
      const node = [...this.net.nodes.values()].find((n) => Math.hypot(n.x - end.x, n.z - end.z) < 0.01);
      t.at = { node: node?.id ?? t.at.node, station: null, x: end.x, z: end.z };
    }
    const revenue = at ? Math.round(t.pax * Math.hypot(at.x - fromX, at.z - fromZ) * B.FARE_PER_UNIT) : 0;
    if (revenue > 0 && at) {
      this.money += revenue; this.month.income += revenue; t.earnings += revenue;
      this.emit({ type: 'revenue', pos: new THREE.Vector3(at.x, at.y, at.z), amount: revenue });
    }
    t.target = null;
    t.lastTrip = revenue; t.v = 0;
    t.unloading = t.pax > 0; t.dwell = 0; t.timer = 0; t.fullWarned = false;
    if (t.pending) {
      this.applyConsist(t, t.pending.engine, t.pending.consist);
      t.pending = null;
      this.emit({ type: 'trainChanged', train: t });
    }
    t.state = 'loading';
    t.status = at ? `Unloading at ${at.name}` : 'Stopped';
  }

  /** Where the train will head next from the station it is standing at. */
  private nextStop(t: Train): Station | undefined {
    const n = t.stops.length;
    if (n < 2) return undefined;
    let i = t.next % n;
    if (t.stops[i] === t.at.station) i = (i + 1) % n;
    return this.stations.get(t.stops[i]);
  }

  /** Standing at a station: passengers off, passengers on, then away. */
  private updateLoading(t: Train, dt: number) {
    t.dwell += dt;
    const st = t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    const name = st?.name ?? 'the station';
    if (t.unloading) {
      t.pax = Math.max(0, t.pax - B.UNLOAD_PER_CAR_DAY * t.cars * dt);
      if (t.pax > 0) { t.status = `Unloading at ${name}`; return; }
      t.unloading = false;
    }
    const to = this.nextStop(t);
    const idx = this.stopIndex(t);
    const travelling = !!(st && to && to.towns.length && st.towns.length);
    if (travelling) {
      const n = Math.min(t.capacity - t.pax, st!.waiting, B.BOARD_PER_CAR_DAY * t.cars * dt);
      if (n > 0) { t.pax += n; st!.waiting -= n; }
    }
    const full = t.pax >= t.capacity - 1e-6;
    const waitFull = travelling && idx >= 0 && !!t.waitFull[idx];
    const seats = `${Math.floor(t.pax)}/${t.capacity}`;
    const minDone = t.dwell >= B.MIN_DWELL_DAYS;
    const ready = minDone && (full || !travelling || (!waitFull && st!.waiting < 1));
    if (!ready) {
      if (waitFull && minDone && st!.waiting < 1) {
        t.status = `Waiting for a full load at ${name} (${seats})`;
        if (!t.fullWarned && t.dwell > 45) {
          t.fullWarned = true;
          this.message(`${t.name} has waited ${Math.round(t.dwell)} days for a full load at ${name}. Fewer cars, or letting it leave when boarded, would keep it moving.`, 'bad');
        }
      } else t.status = `Boarding at ${name} (${seats})`;
      return;
    }
    if (t.waitSince === null) t.status = `Departing ${name}${t.pax >= 1 ? ` (${seats})` : ''}`;
    t.timer -= dt;
    if (t.timer <= 0) this.depart(t);
  }

  private updateTrain(t: Train, dt: number) {
    if (t.state === 'loading') { this.updateLoading(t, dt); return; }
    if (t.state === 'blocked') {
      t.timer -= dt;
      if (t.timer <= 0) this.depart(t);
      return;
    }
    const leg = t.leg;
    if (!leg) { t.state = 'blocked'; t.timer = 3; t.status = 'Track removed'; return; }
    const L = this.trainLen(t);

    // Free blocks the whole train has left behind.
    t.held = t.held.filter((h) => {
      if (t.d - L <= h.sEnd + 0.05) return true;
      this.blocks.release(t.id, h.block);
      return false;
    });

    // Reserve single track ahead in time to stop if it is taken.
    t.stopAt = null;
    const look = (t.v * t.v) / (2 * B.DECEL) + 1.2;
    let waitNode: number | null = null;
    while (t.runIdx < t.runs.length) {
      const r = t.runs[t.runIdx];
      if (r.sStart - t.d > look) break;
      if (this.tryRun(t, r)) { t.runIdx++; continue; }
      t.stopAt = Math.max(t.d, r.sStart - 0.1);
      waitNode = r.blocks[0].entry;
      break;
    }

    // Pick a standing place at the destination before pulling in.
    if (t.endSlot === null && t.target !== null && leg.len - t.d < L + 3) {
      t.endSlot = this.freeSlot(t.target, t.id);
      t.endOff = this.slotOffset(t.target, t.endSlot);
    }

    const slope = legSlope(leg, t.d);
    const eng = B.engineById(t.engine);
    const load = t.cars / eng.maxCars; // a full engine struggles more on hills
    const gradeFactor = slope > 0 ? clamp(1 - slope * 2.4 * (0.5 + load), 0.25, 1) : Math.min(1.15, 1 - slope * 0.6);
    const accel = B.ACCEL * clamp(1.3 - load * 0.6, 0.6, 1.3);
    const stopPoint = t.stopAt ?? leg.len;
    const brake = Math.sqrt(2 * B.DECEL * Math.max(0, stopPoint - t.d)) + (t.stopAt !== null ? 0 : 0.15);
    const limit = legSpeedCap(leg, t.d, L, B.DECEL, t.v); // bridges
    const target = Math.min(eng.vmax * gradeFactor, brake, limit);
    t.v = t.v < target ? Math.min(target, t.v + accel * dt) : Math.max(target, t.v - B.DECEL * 1.5 * dt);
    t.d = Math.min(t.d + t.v * dt, stopPoint);

    if (t.stopAt !== null && waitNode !== null) {
      if (t.v < 0.05) {
        const node = this.net.nodes.get(waitNode);
        const st = node?.stationId !== undefined ? this.stations.get(node.stationId) : undefined;
        // Standing at a station: it has pulled into the loop, so the track behind is clear.
        if (st) {
          t.held = t.held.filter((h) => { if (h.sEnd > t.d + 0.25) return true; this.blocks.release(t.id, h.block); return false; });
          if (!t.waitOff) { t.waitOff = this.slotOffset(st.id, 1); t.waitAt = t.d; t.waitBlend = 0; }
          t.waitBlend = Math.min(1, t.waitBlend + dt * 1.5);
        }
        this.waiting(t, st?.name ?? '');
      }
      return;
    }
    if (t.waitOff && t.d - L > t.waitAt + 2.8) t.waitOff = null;
    if (t.waitSince !== null) {
      t.waitSince = null; t.warned = false;
      const to = t.target !== null ? this.stations.get(t.target) : undefined;
      t.status = `To ${to?.name ?? '?'}`;
    }
    if (t.d >= leg.len - 1e-6) { t.d = leg.len; this.arrive(t); }
  }

  // ----------------------------------------------------------------- time

  tick(dtSeconds: number) {
    if (this.paused) return;
    // Sub-step so fast-forward stays smooth and stable.
    let total = dtSeconds * this.speed * B.DAYS_PER_SECOND;
    while (total > 0) {
      const dt = Math.min(total, 0.25);
      total -= dt;
      const monthBefore = this.date().getUTCMonth();
      this.day += dt;
      for (const s of this.stations.values()) {
        const pop = s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0), 0);
        // New travellers trickle in, more slowly as the platform fills up.
        const cap = pop * B.MAX_WAITING_SHARE;
        if (cap > 0) s.waiting = Math.min(cap, s.waiting + pop * B.PAX_PER_POP_PER_DAY * dt * (1 - 0.6 * s.waiting / cap));
      }
      for (const t of this.trains.values()) this.updateTrain(t, dt);
      if (this.date().getUTCMonth() !== monthBefore) this.monthEnd();
    }
  }

  private stationPop(s: Station) {
    return s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0), 0);
  }
  /** Most passengers that will wait at a station. */
  stationCap(s: Station) { return this.stationPop(s) * B.MAX_WAITING_SHARE; }
  /** New travellers per day at the current crowd level. */
  stationRate(s: Station) {
    const cap = this.stationCap(s);
    return cap > 0 && s.waiting < cap ? this.stationPop(s) * B.PAX_PER_POP_PER_DAY * (1 - 0.6 * s.waiting / cap) : 0;
  }

  trainUpkeep(t: Train) {
    return B.engineById(t.engine).upkeep + t.consist.reduce((a, c) => a + B.carById(c).upkeep, 0);
  }

  bridgeUpkeep(): number {
    let u = 0;
    for (const e of this.net.edges.values()) for (const br of e.bridges) u += bridgeLength(br) * B.bridgeById(br.type).upkeep * (e.double ? 1.6 : 1);
    return u;
  }

  trackLength(): number {
    let l = 0;
    for (const e of this.net.edges.values()) l += e.len;
    return l;
  }

  private monthEnd() {
    const upkeep = Math.round(this.trackLength() * B.TRACK_MAINT + this.bridgeUpkeep() + this.stations.size * B.STATION_MAINT + [...this.trains.values()].reduce((a, t) => a + this.trainUpkeep(t), 0));
    this.money -= upkeep;
    this.month.upkeep += upkeep;
    this.lastMonth = this.month;
    this.month = { income: 0, upkeep: 0, build: 0 };

    // Towns with rail service grow faster.
    const served = new Set<number>();
    for (const s of this.stations.values()) s.towns.forEach((id) => served.add(id));
    for (const t of this.world.towns) {
      t.pop = Math.round(t.pop * (served.has(t.id) ? 1.004 : 1.001));
      t.radius = townRadius(t.pop);
    }
    this.emit({ type: 'towns' });
    if (this.lastMonth.income > 0 || upkeep > 0) {
      const net = this.lastMonth.income - upkeep;
      this.message(`Month closed: fares ${fmtMoney(this.lastMonth.income)}, upkeep ${fmtMoney(upkeep)} (net ${fmtMoney(net)})`, net >= 0 ? 'good' : 'info');
    }
  }
}
