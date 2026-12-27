import * as THREE from 'three';
import type { World, Town, TownGood, Market } from '../world/worldgen';
import { RESOURCES, type Deposit } from '../world/land';
import { addTile, canBuy, surveyTile, TILE_KINDS, type TileKind } from '../world/expand';
import { townRadius, MARKETS } from '../world/worldgen';
import { TrackNet, legPos, legSlope, legSpeedCap, bridgeLength, tunnelLength, LANE, type Endpoint, type Leg, type Plan, type TEdge, type TNode } from './track';
import { BlockSystem, throatKey, type Run, type Section } from './blocks';
import * as B from './balance';
import { newBooks, newMonth, routeKey, addUp, type Books, type BuildKey } from './finance';
import { clamp, fmtMoney } from '../core/util';

const r2 = (v: number) => Math.round(v * 100) / 100;
import { carLoads } from './cars';
import { carveEdge } from './grading';
import { surveyRoutes, replay, sturdier, tripDays, type SurveyRoute, type SurveyStep, type Obstacle } from './survey';
import { Rivals, type Rival, type RivalStation, type RivalTrain } from './rivals';
import { site, depositStrength, typeOf, type Tram, isFarm, cargoOf, handles, inputPer, towardWater, emptyMonth, addMonth, roadShare, baseRate, upkeepOf, scaleOf, isVenue, isCivic, noCargo, builtCost, venueOf, type Industry, type Site } from './industry';
import { yearPaper, type Paper } from './news';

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
  /** Platform tracks at a double-track station: its two running tracks plus any added beside them. */
  tracks?: number;
  /** A freight stop: loads and unloads freight only, so it serves no towns and takes no passengers. */
  freight?: boolean;
  /** Travellers waiting for a train to a theatre or arena, by the station they are bound for. */
  bound?: Record<number, number>;
  /** Fare level where a rival competes: an index into B.FARE_LEVELS (unset: the standard fare). */
  fare?: number;
}

/** What a freight stop is built to load, from the farms it serves. */
export type StopKind = 'grain' | 'livestock' | 'both' | 'fish' | 'coal' | 'timber' | 'goods';

/** Cargo made in town by a plant (it comes from the plant's store of product, not a farm's). */
const madeInTown = (c: B.Cargo): c is 'food' | 'furniture' | 'lampoil' | 'steel' => c === 'food' || c === 'furniture' || c === 'lampoil' || c === 'steel';
/** Cargo a town's stores buy when no plant takes it. */
const forStores = (c: B.Cargo) => B.STORE_FOOD[c] !== undefined || c === 'timber' || c === 'coal';

/** Another station close enough along the line that the two passing loops join up. */
export interface LoopPartner {
  other: number; // station id
  dist: number; // along the track
  firstEdge: number; // edge leaving this station toward it
  leave: THREE.Vector2; // travel direction leaving this station toward it
  arrive: THREE.Vector2; // travel direction on arriving at the other station
}

/** Loops this close (along the track) would overlap, so they are joined instead. */
export const LOOP_MERGE = 2 * (B.SIDING_LEN + 2.7 * B.RAIL_SCALE);

export interface Rider { to: number; n: number; ride: number; from?: number; stops?: number; show?: boolean } // from: where they boarded; stops: made on the way; show: going to a theatre or arena

/** Freight aboard: so much of a cargo bound for a station. */
export interface Lot { cargo: B.Cargo; to: number; n: number; ride: number; from: number }

export type TrainState = 'loading' | 'running' | 'blocked';

/**
 * A double-track station along a trip. The train needs a platform track there and the crossovers
 * (throats) it runs through, before its nose reaches `s`.
 */
export interface Gate {
  kind: 'dep' | 'pass' | 'arr';
  station: number;
  s: number; // claim it before the nose gets here
  release: number; // let go once the tail is past here (Infinity: on arrival)
  at: number; // where the station itself is along the leg
  throatIn: string | null; // the throat the train enters by (null: none, e.g. from single track)
  throatOut: string | null; // the throat it leaves by
}
export type ThroatMode = 'in' | 'out' | 'both';
/** What a stopped train is waiting for. */
export type WaitWhy = 'single' | 'lane' | 'platform' | 'crossover';
type Blocked = { stopAt: number; node: number | null; throat: string | null; why: WaitWhy; station: number | null; by: number[] }; // which tracks of a throat: both = crossing over
export interface GateHold {
  kind: Gate['kind'];
  station: number;
  slot: number;
  at: number; // where the station is along the leg
  plat: number; // its platform length
  off: { x: number; z: number } | null; // sideways shift of the platform track
  release: number;
  throats: { key: string; mode: ThroatMode }[];
}

export interface Train {
  /** What it has dropped off at each station: station id, then cargo (or 'pax'), the day it last did. */
  dropped?: Record<number, Partial<Record<B.Cargo | 'pax', number>>>;
  /** General cars: the miles each kind last ran set to each cargo (in the latest month it carried any). */
  flexLast?: Record<string, Record<string, number>>;
  /** General cars (boxcars, gondolas): the cargo each is set to now, by its place in the train (null: empty). */
  carLoad?: (B.Cargo | null)[];
  /** How full each kind of car runs on each leg (from-to station ids), averaged over recent trips. */
  legFill?: Record<string, Record<string, number>>;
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
  /** This trip runs between two stations whose passing loops join into one second track. */
  mergedLeg?: boolean;
  leg: Leg | null;
  d: number; // distance of the locomotive's nose along the leg
  v: number;
  state: TrainState;
  status: string;
  timer: number;
  pax: number; // on board in total (fractional while boarding) = sum of riders, plus anyone still stepping off
  /** Passengers aboard, grouped by the station they are going to. `ride` = distance ridden so far. */
  riders: Rider[];
  /** Freight aboard, by cargo and where it is going. */
  freight: Lot[];
  /** Passengers still stepping off at this stop (already paid). */
  alighting: number;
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
  /** Punctuality over recent trips (clean run time ÷ actual, 0–1): late trains charge less. */
  onTime: number;
  /** When it was first ready to leave on the current trip, waiting at the station for the line. */
  readyAt?: number | null;
  /** The current trip: when it was ready to leave, and how long it would take with nothing in the way. */
  tripStart?: { day: number; clean: number } | null;
  livery: number;
  // --- signalling
  runs: Run[]; // single-track runs on the current leg
  runIdx: number; // next run to reserve
  held: { block: number; sEnd: number }[];
  /** Sections along the current leg (a section holds one train), the next to claim, and those held. */
  secs?: Section[];
  secIdx?: number;
  secHeld?: { key: string; sEnd: number }[];
  /** How far along the leg its reservations reached when last saved (blocks are renumbered on load). */
  reach?: number;
  gates: Gate[]; // double-track stations on the current leg
  gateIdx: number; // next gate to claim
  holds: GateHold[]; // platform tracks and crossovers claimed
  waitThroat?: string | null; // stopped at the home signal of this throat
  blockedBy?: number[]; // trains holding what it is waiting for
  /** Stuck for good: part of (or waiting on) a ring of trains each waiting for the next. All trains in that tangle. */
  deadlock?: number[] | null;
  stopAt: number | null; // where to stop for a red signal
  waitSince: number | null;
  warned: boolean;
  // --- where the train crosses to its platform track: the platform length of the stations at each end of the leg
  xoStart?: number;
  xoEnd?: number;
  // --- passing sidings at stations: sideways offset at the start/end of the leg
  slotAt: number; // 0 = main line, 1+ = passing siding (while standing at a station)
  endSlot: number | null;
  startOff: { x: number; z: number } | null;
  endOff: { x: number; z: number } | null;
  // --- pulled onto a siding while waiting at a station it passes through
  waitOff: { x: number; z: number } | null;
  waitAt: number;
  waitBlend: number;
  // --- end of the line
  /** How far past the leg's end the train pulls up (end-of-line stations: an engine's length onto the stub). */
  pull?: number;
  /** Turning back at this station: how the engine gets to the other end. */
  turn?: TurnPlan | null;
  /** Backing up to the station it last left: the engine pushes from behind (set off forward again, it needs no turning). */
  pushing?: boolean;
  /** The day its engine was built or last overhauled: older engines cost more to run and break down. */
  serviced?: number;
  /** What its breakdowns have cost in repairs, and how many there have been, over its life. */
  repairs?: number;
  breakdowns?: number;
  /** Miles run so far this month (charged at the month's end), and last month's miles and running costs. */
  runMi?: number;
  lastRun?: { miles: number; cost: number };
  /** An overhaul is booked for its next station. */
  overhaul?: boolean;
  /** Laid up at a station until this day: in the shops for an overhaul, or repairs after a breakdown. */
  shop?: { until: number; why: 'overhaul' | 'breakdown' } | null;
  /** Whether it has had its chance of a breakdown at this stop yet. */
  rolled?: boolean;
}

/** A survey party's work: routes between two points, revealed when the party reports. */
export interface Survey {
  start: Endpoint;
  end: Endpoint;
  from: { x: number; z: number };
  to: { x: number; z: number };
  began: number;
  ready: number;
  routes: SurveyRoute[];
  /** The route picked to show and build. */
  pick: number;
  /** Bridges at least this sturdy, picked in the report (unset: the builder's choice, the cheapest that spans each crossing). */
  bridge?: string | null;
  /** The player has been told the report is in. */
  told?: boolean;
}

/**
 * A train turning back at a station: its engine is changed end for end, fading out at the
 * buffer end and back in at the other end of the train. It leaves with its front `dDep` along
 * the new leg, its cars where they stood.
 */
export interface TurnPlan {
  mode: 'swap';
  days: number;
  dDep: number;
  /** Days into the stop when the swap began (0: on arrival). */
  swapAt?: number;
}

export type GameEvent =
  | { type: 'edgeAdded'; edge: TEdge; built?: boolean; restored?: boolean } // built: new construction (animate it)
  | { type: 'edgeRemoved'; id: number; demolished?: THREE.Vector3[] } // demolished: points to raise dust along
  | { type: 'stationAdded'; station: Station; instant?: boolean } // instant: restored from a save, no build animation
  | { type: 'stationRemoved'; id: number }
  | { type: 'stationTurned'; station: Station } // turned around so its passing loop lines up with a neighbour's
  | { type: 'trainAdded'; train: Train; instant?: boolean }
  | { type: 'trainRemoved'; id: number }
  | { type: 'trainChanged'; train: Train } // engine or cars changed
  | { type: 'revenue'; pos: THREE.Vector3; amount: number }
  | { type: 'towns' }
  | { type: 'terrain'; x0: number; z0: number; x1: number; z1: number; edge?: TEdge } // the ground was reshaped (cuttings and embankments)
  | { type: 'survey' } // a survey was commissioned, reported, picked or cleared
  | { type: 'deposits' } // a resource was discovered (oil)
  | { type: 'industryAdded'; industry: Industry; instant?: boolean }
  | { type: 'industryRemoved'; id: number }
  | { type: 'industries' } // output and status changed (month end)
  | { type: 'tileAdded'; tx: number; tz: number; towns: Town[] } // land bought: the map grew
  | { type: 'monthEnd' }
  | { type: 'edgeUpgraded'; edge: TEdge }
  | { type: 'bridgeChanged'; edge: TEdge; index: number }
  | { type: 'blocks' } // block layout / signals changed
  | { type: 'message'; text: string; kind?: 'good' | 'bad' | 'info'; town?: number }
  | { type: 'newspaper'; paper: Paper }
  | { type: 'rivalAdded'; rival: Rival }
  | { type: 'rivalRemoved'; id: number; demolished: boolean } // demolished: torn up (else bought by the player)
  | { type: 'rivalEdge'; rival: Rival; edge: TEdge; built?: boolean }
  | { type: 'rivalEdgeChanged'; rival: Rival; edge: TEdge }
  | { type: 'rivalStation'; rival: Rival; station: RivalStation }
  | { type: 'rivalTrain'; rival: Rival; train: RivalTrain }
  | { type: 'rivalTrainChanged'; rival: Rival; train: RivalTrain };

export const LIVERIES = [0x2f5d3a, 0x7a2626, 0x24476b, 0x8a6a1f, 0x4b3a6b, 0x2d5f63];
/** A notice as it was given: when, what, how it read (good news, bad, or just so), and the town it's about. */
/** Something a town needs, for the icons on its map label. */
export interface TownNeed { key: string; icon: string; text: string; urgent: boolean }
export interface Notice { day: number; text: string; kind: 'good' | 'bad' | 'info'; town?: number }

/** Something holding a town back, and what would fix it. `key` names the kind (food, jobs, energy, idle-<plant id>). */
export interface TownAdvice { key: string; problem: string; fix: string }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const COMPASS = ['East', 'South', 'West', 'North'];

/** The widest a farm or mine's land gets (half-width, fully upgraded). */
let farmHalf = 0;
const maxFarmHalf = () => farmHalf ||= Math.max(...B.INDUSTRIES.filter((t) => t.makes).map((t) => B.sizeOf(t.id) * B.levelScale(B.maxLevel(t.id))));

export class Game {
  net: TrackNet;
  blocks: BlockSystem;
  stations = new Map<number, Station>();
  trains = new Map<number, Train>();
  industries = new Map<number, Industry>();
  money = B.START_MONEY;
  /**
   * Small sums still settling: food sold and local supplies bought, a little every day. They are
   * in money already, but the balance shown leaves them out until something real happens (a train
   * is paid, something is built or sold, a loan, the month's accounts), so it doesn't tick constantly.
   */
  unposted = 0;
  /** The balance to show the player. */
  get shownMoney(): number { return this.money - this.unposted; }
  /** Owed to the bank. */
  debt = 0;
  /** The survey party's work: one at a time. */
  survey: Survey | null = null;
  day = 0;
  speed = 1;
  paused = false;
  month = { income: 0, upkeep: 0, build: 0 };
  lastMonth = { income: 0, upkeep: 0, build: 0 };
  /** The company's books, month by month (see finance.ts). */
  books!: Books;
  /** Neighbouring stations whose passing loops join up, per station. */
  loopPartners = new Map<number, LoopPartner[]>();
  /** Platform length per station: long enough for the longest train that stops there. */
  platform = new Map<number, number>();
  /** Id counters (public so a save can restore them). */
  nextId = 1;
  trainNo = 1;
  private listeners: ((e: GameEvent) => void)[] = [];

  /** How the company was founded (a STARTS id); undefined for dev and test games. */
  start?: string;
  /** Rival railroads the player has brought in. */
  rivals = new Rivals(this);
  /** Whose train is being served (a rival's id) while one loads or unloads: goods money goes to it. Unset: the player's. */
  private acct: number | undefined;

  constructor(public world: World, public company: string, start?: string) {
    const kind = B.startById(start);
    if (kind) { this.start = kind.id; this.money = kind.cash; }
    this.net = new TrackNet(world.hm);
    this.net.land = world.land;
    this.blocks = new BlockSystem(this.net, (nid) => this.net.nodes.get(nid)?.stationId, (sid) => this.platformLen(sid) + B.XO_END);
    this.blocks.homeGreen = (sig) => this.throatClear(sig.throat ?? '');
    // A train holding the section beyond a signal still shows it green while it runs up to it.
    const nose = new THREE.Vector3();
    this.blocks.approaching = (id, sig) => {
      const t = this.trains.get(id);
      if (!t || t.state !== 'running' || !t.leg) return false;
      legPos(t.leg, t.d, nose);
      const dx = sig.pos.x - nose.x, dz = sig.pos.z - nose.z;
      return dx * sig.dir.x + dz * sig.dir.y > 0 && dx * dx + dz * dz < 400;
    };
    for (const t of world.towns) { t.base = t.pop; t.drift = 0; t.history = [t.pop]; }
    this.books = newBooks(0, this.money);
  }

  /** Months since January of the start year. */
  monthIndex(): number {
    const d = this.date();
    return (d.getUTCFullYear() - B.START_YEAR) * 12 + d.getUTCMonth();
  }

  /** Recompute blocks after any track or station change, keeping reservations of trains on the move. */
  /** After restoring a save: rebuild signals and reservations, then tell the view about everything. */
  restored() {
    this.platform = this.platformsNow();
    this.netChanged();
    for (const e of this.net.edges.values()) this.emit({ type: 'edgeAdded', edge: e, restored: true });
    for (const s of this.stations.values()) this.emit({ type: 'stationAdded', station: s, instant: true });
    for (const t of this.trains.values()) this.emit({ type: 'trainAdded', train: t, instant: true });
    for (const i of this.industries.values()) this.emit({ type: 'industryAdded', industry: i, instant: true });
    for (const r of this.rivals.list) {
      this.emit({ type: 'rivalAdded', rival: r });
      for (const e of r.net.edges.values()) this.emit({ type: 'rivalEdge', rival: r, edge: e });
      for (const s of r.stations.values()) this.emit({ type: 'rivalStation', rival: r, station: s });
      for (const t of r.trains.values()) this.emit({ type: 'rivalTrain', rival: r, train: t });
    }
    this.emit({ type: 'blocks' });
    this.emit({ type: 'towns' });
  }

  /** Which side of the track a station's passing loop is on, seen while travelling `travel`: +1 or -1. */
  loopSide(st: Station, travel: THREE.Vector2): number {
    const sx = st.dir.y, sz = -st.dir.x; // the loop side (opposite the depot)
    return travel.x * sz - travel.y * sx >= 0 ? 1 : -1;
  }

  /** Follow plain track from a station until the next station, within `max` distance. */
  private walkToStation(nodeId: number, edgeId: number, max: number): { station: number; dist: number; arrive: THREE.Vector2 } | null {
    let cur = nodeId, e = this.net.edges.get(edgeId), dist = 0;
    const seen = new Set<number>();
    while (e && !seen.has(e.id)) {
      seen.add(e.id);
      const other = e.a === cur ? e.b : e.a;
      dist += e.len;
      if (dist > max) return null;
      const n = this.net.nodes.get(other);
      if (!n) return null;
      if (n.stationId !== undefined) return { station: n.stationId, dist, arrive: this.net.leavingDir(other, e).negate() };
      if (n.edges.length !== 2) return null; // junction or dead end
      e = this.net.edges.get(n.edges[0] === e.id ? n.edges[1] : n.edges[0]);
      cur = other;
    }
    return null;
  }

  /**
   * Find stations whose passing loops would overlap, and turn stations around where needed so
   * neighbouring loops are on the same side of the line (they are then drawn as one second track).
   * Earlier stations keep their orientation; later ones turn to match. Returns turned stations.
   */
  private updateLoops(): Station[] {
    this.loopPartners.clear();
    for (const st of this.stations.values()) {
      const node = this.net.nodes.get(st.nodeId);
      const list: LoopPartner[] = [];
      for (const eid of this.stationDouble(st) ? [] : node?.edges.slice(0, 2) ?? []) {
        const r = this.walkToStation(st.nodeId, eid, LOOP_MERGE);
        const other = r && this.stations.get(r.station);
        if (r && other && r.station !== st.id && !this.stationDouble(other)) list.push({ other: r.station, dist: r.dist, firstEdge: eid, leave: this.net.leavingDir(st.nodeId, this.net.edges.get(eid)!), arrive: r.arrive });
      }
      this.loopPartners.set(st.id, list);
    }
    const turned: Station[] = [];
    const done = new Set<number>();
    for (const st of [...this.stations.values()].sort((a, b) => a.id - b.id)) {
      const p = this.loopPartners.get(st.id)?.find((q) => done.has(q.other));
      const other = p && this.stations.get(p.other);
      if (p && other && this.loopSide(st, p.leave) !== this.loopSide(other, p.arrive)) {
        st.dir.negate();
        turned.push(st);
      }
      done.add(st.id);
    }
    return turned;
  }

  /** Are two stations joined by a merged passing loop, the way this leg runs? */
  loopsMerged(a: number, b: number, legLen: number): boolean {
    const p = this.loopPartners.get(a)?.find((q) => q.other === b);
    return !!p && Math.abs(p.dist - legLen) < 0.5;
  }

  private netChanged() {
    this.blocks.recompute();
    for (const st of this.updateLoops()) this.emit({ type: 'stationTurned', station: st });
    // Standing places move when a station turns round or its track is doubled.
    for (const t of this.trains.values()) {
      if (t.at.station !== null) { t.startOff = this.slotOffset(t.at.station, t.slotAt); t.xoStart = this.platformLen(t.at.station); }
      const to = t.state === 'running' ? t.target : null;
      if (to !== null) t.xoEnd = this.platformLen(to);
      const end = t.state === 'running' ? t.target : t.at.station; // standing trains sit at the end of the leg they came in on
      if (end !== null && t.endSlot !== null) t.endOff = this.slotOffset(end, t.endSlot);
    }
    const reach0 = new Map([...this.trains.values()].map((t) => [t.id, t.held.length ? Math.max(...t.held.map((h) => h.sEnd)) : t.reach ?? -Infinity]));
    for (const t of this.trains.values()) {
      t.held = []; t.reach = undefined;
      const old = t.holds ?? [];
      t.gates = []; t.gateIdx = 0; t.holds = [];
      if (t.state !== 'running' || !t.leg) {
        t.runs = []; t.runIdx = 0; t.secs = []; t.secIdx = 0; t.secHeld = [];
        continue;
      }
      const L = this.trainLen(t);
      // Platform tracks and crossovers it had claimed (or is already on) stay claimed.
      t.gates = this.gatesFor(t, t.leg);
      for (const g of t.gates) {
        const had = old.find((h) => h.kind === g.kind && h.station === g.station);
        if (g.s > t.d + 0.01 && !had) break;
        t.gateIdx++;
        if (g.release !== Infinity && t.d - L > g.release) continue;
        const h = this.gateClaim(t, g, true, had?.slot);
        if (h) this.commitHold(t, h);
      }
      t.runs = this.blocks.runs(t.leg);
      t.runIdx = t.runs.findIndex((r) => r.sStart > t.d + 0.01);
      if (t.runIdx < 0) t.runIdx = t.runs.length;
      // Runs it had already been cleared into ahead stay cleared, if the line is still free; but
      // never past a station it hasn't claimed yet. Claims always go in order along the line
      // (platform and crossovers before the track beyond): holding the track into a station
      // while another train holds that station's platform and waits for the track deadlocks both.
      // (A change to the station, such as another platform track, can move where that claim is made.)
      const reach = Math.min(reach0.get(t.id) ?? -Infinity, t.gates[t.gateIdx]?.s ?? Infinity);
      while (t.runIdx < t.runs.length && t.runs[t.runIdx].sStart < reach - 0.01 && this.blocks.canReserve(t.id, t.runs[t.runIdx])) t.runIdx++;
      for (const r of t.runs.slice(0, t.runIdx)) {
        for (const seg of r.blocks) {
          if (seg.sEnd > t.d - L - 0.05) { this.blocks.reserve(t.id, seg); t.held.push({ block: seg.block, sEnd: seg.sEnd }); }
        }
      }
      // The sections under it are its own (those ahead it claims again as it goes).
      t.secs = this.blocks.sections(t.leg); t.secHeld = []; t.secIdx = 0;
      while (t.secIdx < t.secs.length && t.secs[t.secIdx].sStart < t.d + 0.05) {
        const sc = t.secs[t.secIdx++];
        if (sc.sEnd > t.d - L - 0.05) { this.blocks.reserveSec(t.id, sc.key); t.secHeld.push({ key: sc.key, sEnd: sc.sEnd }); }
      }
    }
    this.emit({ type: 'blocks' });
  }

  on(fn: (e: GameEvent) => void) { this.listeners.push(fn); }
  emit(e: GameEvent) { for (const fn of this.listeners) fn(e); }
  message(text: string, kind: 'good' | 'bad' | 'info' = 'info', at?: { town?: number }) {
    const town = at?.town ?? this.townNamed(text);
    this.notices.unshift({ day: this.day, text, kind, town });
    if (this.notices.length > B.NOTICES_KEEP) this.notices.length = B.NOTICES_KEEP;
    this.emit({ type: 'message', text, kind, town });
  }
  /** The town a notice is about, if its text names one (the first named, longest name winning a tie). */
  townNamed(text: string): number | undefined {
    let best: { at: number; len: number; id: number } | null = null;
    for (const t of this.world.towns) {
      const name = t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp('(^|[^A-Za-z])' + name + '(?![A-Za-z])').exec(text);
      if (!m) continue;
      const at = m.index + m[1].length;
      if (!best || at < best.at || (at === best.at && t.name.length > best.len)) best = { at, len: t.name.length, id: t.id };
    }
    return best?.id;
  }
  /** The latest notices, newest first (kept for the notices list in the top bar). */
  notices: Notice[] = [];
  /** The latest year-end paper (to read again from the top bar). */
  lastPaper: Paper | null = null;

  date(): Date { return new Date(Date.UTC(B.START_YEAR, 0, 1) + Math.floor(this.day) * 86_400_000); }
  dateLabel(): string { const d = this.date(); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
  year(): number { return this.date().getUTCFullYear(); }

  // ---------------------------------------------------------------- farms and plants

  /** Could this kind of industry go here? (What it would make, or why not.) */
  industrySite(kind: B.IndustryKind, x: number, z: number, rot = 0): Site {
    const ty = B.industryById(kind);
    if (ty.year && this.year() < ty.year) return { ok: false, why: `Not invented yet: available from ${ty.year}` };
    const oil = this.oilFieldWhy(kind, x, z);
    if (oil) return { ok: false, why: oil };
    return site(this.world, kind, x, z, [...this.industries.values()], this.net.edges.values(), this.stationKeepOut(), rot);
  }

  /** An oil well is drilled on an oil field that's been found: why not here (null: it can be). */
  private oilFieldWhy(kind: B.IndustryKind, x: number, z: number): string | null {
    if (kind !== 'oilwell' || this.knownDeposits().some((d) => d.kind === 'oil' && depositStrength(this.world, d, x, z) >= 0.5)) return null;
    return this.knownDeposits().some((d) => d.kind === 'oil') ? 'Drill on a known oil field (shown with the Commodities tool)' : 'No oil has been found yet: new fields turn up as the years go by';
  }

  /** What moving a farm, mine or plant costs (its stock, record and upgrade go with it). */
  moveCost(ind: Industry): number {
    return Math.round(builtCost(ind) * B.MOVE_COST);
  }

  /**
   * Could this farm, mine or plant move here (upgraded on the way, if asked)? As for building one,
   * but clear of everything except itself, at its upgraded size if it is or will be; `cost` is
   * the move (and upgrade, and any new funicular), `rate` what it would make or take there.
   */
  moveSite(ind: Industry, x: number, z: number, rot: number, upgrade = false): Site & { cost?: number } {
    const ty = typeOf(ind);
    const lvl = ind.level ?? 1, to = upgrade ? lvl + 1 : lvl;
    if (upgrade && lvl >= B.maxLevel(ind.kind)) return { ok: false, why: 'Already as big as it gets' };
    const oil = this.oilFieldWhy(ind.kind, x, z);
    if (oil) return { ok: false, why: oil };
    const others = [...this.industries.values()].filter((o) => o.id !== ind.id);
    const where = site(this.world, ind.kind, x, z, others, this.net.edges.values(), this.stationKeepOut(), rot, B.levelScale(to));
    if (!where.ok) return where;
    const rate = isFarm(ind) ? where.rate! * B.levelOutput(to) : ind.rate * (B.levelOutput(to) / B.levelOutput(lvl));
    return { ...where, rate, cost: this.moveCost(ind) + (upgrade ? this.upgradePrice(ind) : 0) + (where.lift?.cost ?? 0) };
  }

  /** Move a farm, mine or plant (and upgrade it, if asked): its stock, record and grown size go with it. */
  moveIndustry(id: number, x: number, z: number, rot: number, upgrade = false): boolean {
    const ind = this.industries.get(id);
    if (!ind) return false;
    if (ind.owner !== undefined) { this.message(`That belongs to ${this.rivals.ownerName(ind)}`, 'bad'); return false; }
    const where = this.moveSite(ind, x, z, rot, upgrade);
    if (!where.ok) { this.message(where.why ?? 'Cannot move it here', 'bad'); return false; }
    if (where.cost! > this.money) { this.message(`Not enough money (${fmtMoney(where.cost!)} needed)`, 'bad'); return false; }
    const ty = typeOf(ind), was = ind.town;
    this.spend(where.cost!, 'industries');
    ind.x = x; ind.z = z; ind.rot = rot;
    if (!isFarm(ind)) ind.town = where.town?.id;
    if (where.lift) ind.lift = where.lift; else delete ind.lift;
    if (upgrade) ind.level = (ind.level ?? 1) + 1;
    ind.rate = where.rate!;
    const tramTo = ind.tram && this.stations.get(ind.tram.stationId);
    if (ind.tram) {
      const plan = tramTo ? this.tramPlan(ind, tramTo) : null;
      if (plan && !('why' in plan)) ind.tram = { ...plan, cost: ind.tram.cost };
      else { this.refund(ind.tram.cost * B.REFUND); delete ind.tram; this.message(`Its tramway was too long to move with it and came down`, 'info'); }
    }
    this.emit({ type: 'industryRemoved', id });
    this.emit({ type: 'industryAdded', industry: ind });
    const town = where.town && where.town.id !== was ? ` to ${where.town.name}` : '';
    this.message(`${ty.name} ${upgrade ? 'moved and upgraded' : 'moved'}${town}`, 'good');
    return true;
  }

  /** Ground a station needs: its platforms, and at the end of a line the stub track beyond. */
  stationKeepOut(): { x: number; z: number; r: number; what: string }[] {
    const out: { x: number; z: number; r: number; what: string }[] = [];
    for (const st of this.stations.values()) {
      out.push({ x: st.x, z: st.z, r: 2.2 * B.RAIL_SCALE, what: st.name });
      const node = this.net.nodes.get(st.nodeId);
      if (node && node.edges.length === 1) {
        const away = this.net.leavingDir(node.id, this.net.edges.get(node.edges[0])!);
        out.push({ x: st.x - away.x * B.STUB_LEN, z: st.z - away.y * B.STUB_LEN, r: 1.6 * B.RAIL_SCALE, what: `${st.name}'s end of the line` });
      }
    }
    return out;
  }

  /** Build an industry, its footprint turned by `rot` (left out: whichever way suits the spot). */
  buildIndustry(kind: B.IndustryKind, x: number, z: number, rot?: number, owner?: number): Industry | null {
    const ty = B.industryById(kind);
    // A fishery left unturned faces the water: its wharf (local +X) runs out over it.
    if (kind === 'fishery' && rot === undefined) { const w = towardWater(this.world, x, z); rot = Math.atan2(-w.z, w.x); }
    rot ??= (Math.round(x * 7.3 + z * 3.1) % 4) * (Math.PI / 2) + ((x * 13.7 + z * 5.3) % 1 - 0.5) * 0.4;
    const where = this.industrySite(kind, x, z, rot);
    if (!where.ok) { this.message(where.why ?? 'Cannot build here', 'bad'); return null; }
    const cost = ty.cost + (where.lift?.cost ?? 0);
    const rival = owner !== undefined ? this.rivals.get(owner) : undefined;
    if (owner !== undefined && (!rival || rival.cash < cost)) return null;
    if (owner === undefined && cost > this.money) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return null; }
    const ind: Industry = {
      id: this.nextId++, kind, x, z, rot, town: ty.makes ? undefined : where.town?.id, rate: where.rate!, stock: 0,
      month: emptyMonth(), history: [], use: 0, income: 0, costs: 0, opened: this.day,
      ...(ty.makes ? { stock: where.rate! * B.FARM_STORE_MONTHS } : {}),
      ...(where.lift ? { lift: where.lift } : {}),
      ...(owner !== undefined ? { owner } : {}),
    };
    this.industries.set(ind.id, ind);
    if (rival) { rival.cash -= cost; rival.month.build += cost; this.emit({ type: 'industryAdded', industry: ind }); return ind; }
    this.spend(cost, 'industries');
    this.emit({ type: 'industryAdded', industry: ind });
    const out = isCivic(ind) ? 'crime there will fall by half' : isVenue(ind) ? `${Math.round(ind.rate).toLocaleString('en-US')} seats a month` : isFarm(ind) ? `${Math.round(ind.rate)} ${B.CARGO[ty.makes!].units} a month` : `up to ${Math.round(ind.rate)} ${B.CARGO[ty.takes!].units} a month`;
    this.message(`${ty.name} built${where.town ? ' in ' + where.town.name : ''}: ${out}`, 'good');
    return ind;
  }

  /** What its next upgrade costs: its first cost again (to large works: one and a half times it). */
  upgradePrice(ind: Industry): number {
    const lvl = ind.level ?? 1;
    return Math.round(typeOf(ind).cost * (B.levelCost(lvl + 1) - B.levelCost(lvl)));
  }

  /** Why a plant can't be upgraded (null: it can). */
  upgradeBlocked(ind: Industry): string | null {
    const lvl = ind.level ?? 1, price = this.upgradePrice(ind);
    if (lvl >= B.maxLevel(ind.kind)) return lvl > 1 ? 'Already as big as it gets' : 'It can\'t be upgraded';
    if (price > this.money) return `Not enough money (${fmtMoney(price)} needed)`;
    // The bigger site needs room: no track across it (a station's included), clear of its neighbours, the water and the map's edge.
    const grown = B.sizeOf(ind.kind) * B.levelScale(lvl + 1), half = grown + 0.4, c = Math.cos(ind.rot), s = Math.sin(ind.rot);
    if (!this.world.hm.inside(ind.x, ind.z, grown + 1)) return 'No room to expand: too near the edge of the map';
    for (const e of this.net.edges.values()) for (const p of e.pts) {
      const dx = p.x - ind.x, dz = p.z - ind.z;
      if (Math.abs(dx * c - dz * s) < half && Math.abs(dx * s + dz * c) < half) return 'No room to expand: track runs too close';
    }
    for (const o of this.industries.values()) {
      if (o.id !== ind.id && Math.hypot(o.x - ind.x, o.z - ind.z) < grown + B.sizeOf(o.kind) * scaleOf(o) + 0.3) return `No room to expand: the ${typeOf(o).name.toLowerCase()} is too close`;
    }
    // The stub track past an end-of-line station (the station itself is on the track, checked above).
    for (const k of this.stationKeepOut()) {
      if (k.what.endsWith('end of the line') && Math.hypot(k.x - ind.x, k.z - ind.z) < k.r + grown - 0.6) return `No room to expand: too close to ${k.what}`;
    }
    // A fishery's wharf belongs over the water; anything else needs dry ground under its new edges.
    if (ind.kind !== 'fishery') {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const u = dx * grown, v = dz * grown;
        if (this.world.hm.get(ind.x + u * c + v * s, ind.z - u * s + v * c) < 0.35) return 'No room to expand: water in the way';
      }
    }
    return null;
  }

  /** Upgrade a farm, mine or plant: twice the output on a bigger site, for its first cost again. */
  upgradeIndustry(id: number): boolean {
    const ind = this.industries.get(id);
    if (!ind) return false;
    if (ind.owner !== undefined) { this.message(`That belongs to ${this.rivals.ownerName(ind)}`, 'bad'); return false; }
    const why = this.upgradeBlocked(ind);
    if (why) { this.message(why, 'bad'); return false; }
    const ty = typeOf(ind), lvl = ind.level ?? 1;
    this.spend(this.upgradePrice(ind), 'industries');
    ind.level = lvl + 1;
    ind.rate *= B.levelOutput(lvl + 1) / B.levelOutput(lvl);
    // Rebuilt bigger where it stands.
    this.emit({ type: 'industryRemoved', id });
    this.emit({ type: 'industryAdded', industry: ind });
    this.message(isVenue(ind)
      ? `${ty.name} upgraded: ${Math.round(ind.rate).toLocaleString('en-US')} seats a month, and twice the crowds`
      : ind.level === 3 ? `${ty.name} rebuilt as large works: it can now take ${Math.round(ind.rate)} ${B.CARGO[ty.takes!].units} a month`
      : isFarm(ind)
      ? `${ty.name} upgraded: it now makes ${Math.round(ind.rate)} ${B.CARGO[ty.makes!].units} a month`
      : `${ty.name} upgraded: it can now take ${Math.round(ind.rate)} ${B.CARGO[ty.takes!].units} a month`, 'good');
    return true;
  }

  removeIndustry(id: number) {
    const ind = this.industries.get(id);
    if (!ind) return;
    if (ind.owner !== undefined) { this.message(`That belongs to ${this.rivals.ownerName(ind)}`, 'bad'); return; }
    this.industries.delete(id);
    const named = this.books.industries?.[id];
    if (named) named.gone = true;
    this.refund((builtCost(ind) + (ind.lift?.cost ?? 0) + (ind.tram?.cost ?? 0)) * B.REFUND);
    this.emit({ type: 'industryRemoved', id });
  }

  /**
   * Where a mine's aerial tramway could run: a freight stop within TRAM_MAX, its loading terminal
   * beside the track on the mine's side, and what the cable costs (longer and steeper costs more).
   */
  tramPlan(ind: Industry, st: Station): { why: string } | Tram {
    if (!typeOf(ind).tram) return { why: 'Only mines build tramways' };
    if (!st.freight) return { why: 'A tramway runs to a freight stop' };
    // The terminal stands off the track on the side facing the mine.
    const px = -st.dir.y, pz = st.dir.x, side = (ind.x - st.x) * px + (ind.z - st.z) * pz >= 0 ? 1 : -1;
    const x = st.x + px * side * B.TRAM_TERMINAL, z = st.z + pz * side * B.TRAM_TERMINAL;
    const half = B.sizeOf(ind.kind) * scaleOf(ind);
    const len = Math.max(0.5, Math.hypot(ind.x - x, ind.z - z) - half - 0.15);
    if (len > B.TRAM_MAX) return { why: `${st.name} is too far: a tramway reaches ${B.TRAM_MAX} mi` };
    const drop = this.world.hm.get(ind.x, ind.z) - this.world.hm.get(x, z);
    return { stationId: st.id, x, z, len: Math.round(len * 100) / 100, drop: Math.round(drop * 100) / 100, cost: B.tramCost(len, drop) };
  }

  /** Freight stops a mine could string a tramway to (nearest first), with the plan for each. */
  tramOptions(ind: Industry): { st: Station; plan: Tram }[] {
    if (!typeOf(ind).tram) return [];
    const out: { st: Station; plan: Tram }[] = [];
    for (const st of this.stations.values()) {
      if (!st.freight || ind.tram?.stationId === st.id) continue;
      const plan = this.tramPlan(ind, st);
      if (!('why' in plan)) out.push({ st, plan });
    }
    return out.sort((a, b) => a.plan.len - b.plan.len);
  }

  /** String a mine's aerial tramway down to a freight stop (replacing any it had). */
  buildTram(id: number, stationId: number): boolean {
    const ind = this.industries.get(id), st = this.stations.get(stationId);
    if (!ind || !st) return false;
    const plan = this.tramPlan(ind, st);
    if ('why' in plan) { this.message(plan.why, 'bad'); return false; }
    if (plan.cost > this.money) { this.message(`Not enough money (${fmtMoney(plan.cost)} needed)`, 'bad'); return false; }
    this.spend(plan.cost, 'industries');
    if (ind.tram) this.refund(ind.tram.cost * B.REFUND);
    ind.tram = plan;
    this.emit({ type: 'industryRemoved', id });
    this.emit({ type: 'industryAdded', industry: ind });
    this.message(`Aerial tramway built: ${typeOf(ind).name.toLowerCase()} to ${st.name}, ${plan.len.toFixed(1)} mi`, 'good');
    return true;
  }

  /** Take a mine's tramway down (some of its cost back). */
  removeTram(id: number, why?: string) {
    const ind = this.industries.get(id);
    if (!ind?.tram) return;
    this.refund(ind.tram.cost * B.REFUND);
    delete ind.tram;
    this.emit({ type: 'industryRemoved', id });
    this.emit({ type: 'industryAdded', industry: ind });
    if (why) this.message(why, 'info');
  }

  /** A freight stop moved or went: the tramways down to it follow it, or come down. */
  private tramsFollow(st: Station, gone: boolean) {
    for (const ind of this.industries.values()) {
      if (ind.tram?.stationId !== st.id) continue;
      const plan = gone ? null : this.tramPlan(ind, st);
      if (!plan || 'why' in plan) { this.removeTram(ind.id, `The ${typeOf(ind).name.toLowerCase()}'s tramway to ${st.name} came down`); continue; }
      ind.tram = { ...plan, cost: ind.tram.cost };
      this.emit({ type: 'industryRemoved', id: ind.id });
      this.emit({ type: 'industryAdded', industry: ind });
    }
  }

  /**
   * What a farm makes a month now: its own rate, and more if it is fed by a neighbour (a hog farm
   * by a grain farm or a dairy). Each kind of neighbour counts once.
   */
  farmRate(ind: Industry): number { return ind.rate * (1 + this.feedBonus(ind).bonus); }

  /** The neighbours that feed a farm (hogs on corn and skim milk), and how much more they make it. */
  feedBonus(ind: { kind: B.IndustryKind; x: number; z: number; level?: number; id?: number }): { bonus: number; from: Industry[] } {
    const feed = B.industryById(ind.kind).feed;
    if (!feed) return { bonus: 0, from: [] };
    const half = B.sizeOf(ind.kind) * scaleOf(ind), from: Industry[] = [];
    let bonus = 0;
    for (const [kind, add] of Object.entries(feed) as [B.IndustryKind, number][]) {
      const o = [...this.industries.values()].find((o) => o.kind === kind && o !== ind && o.id !== ind.id
        && Math.hypot(o.x - ind.x, o.z - ind.z) <= half + B.sizeOf(o.kind) * scaleOf(o) + B.FEED_RANGE);
      if (o) { bonus += add; from.push(o); }
    }
    return { bonus, from };
  }

  /** Industries a station serves (of one cargo, and farms or plants, if asked). */
  industriesAt(st: Station, cargo?: B.Cargo, farms?: boolean): Industry[] {
    const out: Industry[] = [];
    for (const i of this.industries.values()) {
      if (noCargo(i)) continue; // no freight
      if (cargo && !handles(i, cargo)) continue;
      if (farms !== undefined && isFarm(i) !== farms) continue;
      if (this.serves(st, i)) out.push(i);
    }
    return out;
  }

  /** Stations that serve an industry. */
  stationsFor(ind: Industry): Station[] {
    return [...this.stations.values()].filter((st) => this.serves(st, ind));
  }

  /**
   * Whether a station handles an industry's freight. A station reaches out a long way, as farms
   * cart their crop to it; a freight stop serves only the land right by it.
   */
  serves(st: { x: number; z: number; freight?: boolean; id?: number }, ind: { kind: B.IndustryKind; x: number; z: number; level?: number; id?: number; tram?: Tram }): boolean {
    const d = Math.hypot(ind.x - st.x, ind.z - st.z);
    if (!st.freight) return d <= B.FREIGHT_REACH;
    if (ind.tram && 'id' in st && ind.tram.stationId === st.id) return true; // its tramway runs down to it
    const half = B.sizeOf(ind.kind) * scaleOf(ind);
    if (d <= half + B.STOP_REACH) return true;
    return this.besideServed(st, ind, half, d) !== null;
  }

  /**
   * A farm or mine just past a freight stop's reach still loads there when it sits right next to
   * one the stop does reach: the neighbour it shares the siding with (one step only, no chains).
   */
  /** The neighbour a freight stop reaches an industry through, if it is only served by being next door. */
  nextDoor(st: { x: number; z: number; freight?: boolean }, ind: Industry): Industry | null {
    if (!st.freight) return null;
    const half = B.sizeOf(ind.kind) * scaleOf(ind), d = Math.hypot(ind.x - st.x, ind.z - st.z);
    return d <= half + B.STOP_REACH ? null : this.besideServed(st, ind, half, d);
  }

  besideServed(st: { x: number; z: number }, ind: { kind: B.IndustryKind; x: number; z: number; level?: number; id?: number }, half = B.sizeOf(ind.kind) * scaleOf(ind), d = Math.hypot(ind.x - st.x, ind.z - st.z)): Industry | null {
    if (!B.industryById(ind.kind).makes) return null;
    if (d > half + B.STOP_REACH + 2 * maxFarmHalf() + B.STOP_NEIGHBOR) return null; // too far for any neighbour to bridge
    for (const o of this.industries.values()) {
      if (o === ind || o.id === ind.id || !isFarm(o)) continue;
      const oh = B.sizeOf(o.kind) * scaleOf(o);
      if (Math.hypot(o.x - st.x, o.z - st.z) > oh + B.STOP_REACH) continue;
      if (Math.hypot(o.x - ind.x, o.z - ind.z) <= oh + half + B.STOP_NEIGHBOR) return o;
    }
    return null;
  }

  /** What a freight stop looks like: a grain elevator, stock pens, both, a fish house, a coal tipple, a log dock, or a goods shed. */
  stopKind(st: Station): StopKind {
    const farms = this.industriesAt(st, undefined, true);
    const has = (c: B.Cargo) => farms.some((f) => cargoOf(f) === c);
    const g = has('grain'), l = has('livestock') || has('hogs');
    return g && l ? 'both' : g ? 'grain' : l ? 'livestock' : has('fish') ? 'fish' : has('coal') ? 'coal' : has('timber') ? 'timber' : 'goods';
  }

  /** The nearest plant a farm's wagons can reach by road, if any. */
  roadBuyer(farm: Industry): { plant: Industry; dist: number } | null {
    const cargo = cargoOf(farm);
    let best: { plant: Industry; dist: number } | null = null;
    for (const p of this.industries.values()) {
      if (isFarm(p) || noCargo(p) || !handles(p, cargo)) continue;
      const dist = Math.hypot(p.x - farm.x, p.z - farm.z);
      if (dist <= B.ROAD_RANGE && (!best || dist < best.dist)) best = { plant: p, dist };
    }
    return best;
  }

  /** Room left in a plant's store. */
  private plantRoom(p: Industry) { return Math.max(0, p.rate * B.PLANT_STORE_MONTHS - this.plantStore(p)); }
  /** All a plant has in store, counted in its main input (other inputs at what they count as). */
  plantStore(p: Industry): number {
    let v = p.stock;
    for (const [c, n] of Object.entries(p.extra ?? {}) as [B.Cargo, number][]) v += n * inputPer(p, c);
    return v;
  }
  /** A delivery into a plant, by rail or by road (n in the cargo's own units). */
  private receive(p: Industry, cargo: B.Cargo, n: number, via: 'rail' | 'road', seller: number | undefined = this.acct) {
    p.costs += n * B.CARGO[cargo].price;
    // Delivered by another company (or sent by road from another's farm): the plant's owner buys it.
    if (seller !== p.owner) this.payBetween(p.owner, seller, n * B.CARGO[cargo].price);
    if (cargo === typeOf(p).takes) { p.stock += n; p.month[via] += n; return; }
    (p.extra ??= {})[cargo] = (p.extra[cargo] ?? 0) + n;
    const side = ((p.month.side ??= {})[cargo] ??= { rail: 0, road: 0, used: 0 });
    side[via] += n;
  }

  /** Goods earned: food sold, produce sold off locally, freight dumped at the wrong stop. */
  /** Money from goods sold: by one of your own farms, plants or mines (`ind`), or freight sold off in town. */
  private earnGoods(amount: number, ind?: Industry) {
    if (!amount) return;
    // A rival's farm or plant, or a rival's train selling its freight: the money is the rival's.
    const owner = ind ? ind.owner : this.acct;
    if (owner !== undefined) { this.rivals.credit(owner, amount); return; }
    this.money += amount; this.month.income += amount; this.unposted += amount;
    this.books.open.goods = (this.books.open.goods ?? 0) + amount;
    if (ind) { this.books.open.own = (this.books.open.own ?? 0) + amount; this.bookIndustry(ind, amount, 0); }
  }

  /**
   * Raw goods one of your farms sent to one of your plants, in the books at the usual price: the
   * farm's sale, the plant's cost for its supplies. No money changes hands, so it cancels out; it
   * only shows what each earns of the whole.
   */
  private bookTrade(farm: Industry, plant: Industry, value: number) {
    if (value <= 0 || farm.owner !== undefined || plant.owner !== undefined) return;
    const b = this.books, rows = (b.open.industries ??= {});
    const f = (rows[farm.id] ??= { income: 0, costs: 0 }), p = (rows[plant.id] ??= { income: 0, costs: 0 });
    f.sold = (f.sold ?? 0) + value; p.bought = (p.bought ?? 0) + value;
    (b.industries ??= {})[farm.id] ??= { name: this.industryName(farm) };
    (b.industries ??= {})[plant.id] ??= { name: this.industryName(plant) };
  }
  /** A delivery by rail into a plant, from the farms where it was loaded (shared by what each sent lately). */
  private tradeFrom(from: number | undefined, cargo: B.Cargo, plant: Industry, n: number) {
    if (this.acct !== undefined) return; // a rival's delivery
    const st = from === undefined ? undefined : this.stations.get(from);
    if (!st) return;
    const farms = this.freightSources(st, cargo).filter((f) => isFarm(f));
    if (!farms.length) return;
    const sent = (f: Industry) => f.month.rail + (f.history[f.history.length - 1]?.rail ?? 0);
    const all = farms.reduce((a, f) => a + sent(f), 0);
    const value = n * B.CARGO[cargo].price;
    for (const f of farms) this.bookTrade(f, plant, value * (all > 0 ? sent(f) / all : 1 / farms.length));
  }

  /** A farm, plant or venue's money in and out, in the books under its name. */
  private bookIndustry(ind: Industry, income: number, costs: number) {
    if (ind.owner !== undefined) return; // a rival's: not in the player's books
    const b = this.books, row = ((b.open.industries ??= {})[ind.id] ??= { income: 0, costs: 0 });
    row.income += income; row.costs += costs;
    (b.industries ??= {})[ind.id] ??= { name: this.industryName(ind) };
  }

  /** What the books call an industry: its kind and the town it's in or near. */
  industryName(ind: Industry): string {
    const town = ind.town !== undefined ? this.world.towns[ind.town - 1] : this.nearestTown(ind.x, ind.z);
    return town ? `${typeOf(ind).name}, ${town.name}` : typeOf(ind).name;
  }

  /** A day (or part) of farming and processing. */
  private runIndustries(dt: number) {
    if (!this.industries.size) return;
    const page = this.books.open;
    // Power stations first: gasworks make up what's left of a town's energy.
    const order = [...this.industries.values()].sort((a, b) => (typeOf(a).product === 'gas' ? 1 : 0) - (typeOf(b).product === 'gas' ? 1 : 0));
    for (const ind of order) {
      if (noCargo(ind)) continue; // takes no cargo (a venue's visitors come by train: see arrive)
      const ty = typeOf(ind), price = B.CARGO[cargoOf(ind)].price;
      if (isFarm(ind)) {
        let made = (this.farmRate(ind) / 30) * dt;
        ind.month.made += made;
        // Wagons take a share to the nearest plant by road.
        const buyer = this.roadBuyer(ind);
        if (buyer) {
          const per = inputPer(buyer.plant, cargoOf(ind));
          const took = Math.min(made * roadShare(buyer.dist), this.plantRoom(buyer.plant) / per);
          if (took > 0) {
            this.receive(buyer.plant, cargoOf(ind), took, 'road', ind.owner);
            ind.month.road += took; ind.income += took * price;
            this.bookTrade(ind, buyer.plant, took * price);
            made -= took;
          }
        }
        // A market garden carts some of its harvest straight to its town's market.
        const market = ty.nearTown ? this.gardenTown(ind) : undefined;
        const sf = B.STORE_FOOD[cargoOf(ind)];
        if (market && sf && made > 0) {
          const room = Math.max(0, this.townWant(market, 'food') - this.townHas(market, 'food')) / sf.food;
          const sold = Math.min(made * B.GARDEN_LOCAL, room);
          if (sold > 0) {
            const got = this.crimeTakeTown(market, sold * sf.food * sf.price * this.marketFactor(market, 'food'));
            this.townTake(market, 'food', sold * sf.food);
            ind.month.road += sold; ind.income += got; this.earnGoods(got, ind);
            made -= sold;
          }
        }
        // The rest waits for a train; what will not keep is sold off cheaply.
        ind.stock += made;
        const cap = ind.rate * B.FARM_STORE_MONTHS;
        if (ind.stock > cap) {
          const extra = ind.stock - cap;
          ind.stock = cap; ind.month.local += extra;
          const got = extra * price * B.LOCAL_SALE;
          ind.income += got; this.earnGoods(got, ind);
        }
      } else {
        // Local farmers bring in some whatever the railway does.
        const local = Math.min((ind.rate / 30) * B.LOCAL_SUPPLY * dt, this.plantRoom(ind));
        if (local > 0) {
          ind.stock += local; ind.month.local += local;
          const cost = local * price;
          ind.costs += cost;
          if (ind.owner !== undefined) this.rivals.debit(ind.owner, cost);
          else {
            this.money -= cost; this.month.upkeep += cost; this.unposted -= cost; this.bookIndustry(ind, 0, cost);
            page.upkeep.supplies = (page.upkeep.supplies ?? 0) + cost;
          }
        }
        const store = this.plantStore(ind);
        const prod = ty.product ?? 'food', per = ty.yield ?? 1;
        const town = ind.town !== undefined ? this.world.towns[ind.town - 1] : undefined;
        // Crime in its town: workers stay home, stock walks off; it gets less done.
        let can = (ind.rate / 30) * dt * (town ? 1 - B.CRIME_WORK * (town.crime ?? 0) : 1);
        // Gas and power can't be stored or sent away: burn only what the town uses, as it uses it.
        if (B.isEnergy(prod)) can = Math.min(can, town ? this.energyRoom(town, prod) / per : 0);
        const n = Math.max(0, Math.min(store, can));
        if (n > 0) {
          // Each input in proportion to what's in store (other inputs at what they count as).
          const share = n / store;
          ind.stock -= ind.stock * share; ind.month.made += n;
          for (const c of Object.keys(ind.extra ?? {}) as B.Cargo[]) {
            const use = ind.extra![c]! * share;
            ind.extra![c]! -= use;
            ((ind.month.side ??= {})[c] ??= { rail: 0, road: 0, used: 0 }).used += use;
          }
          let made = n * per;
          if (B.isEnergy(prod)) {
            if (town) {
              this.townTake(town, prod, made);
              ind.month.eaten = (ind.month.eaten ?? 0) + made;
              ind.income += made * B.ENERGY_PRICE; this.earnGoods(made * B.ENERGY_PRICE, ind);
            }
            continue;
          }
          // Its own town takes what it wants, day by day (food: what it eats, and some to spare);
          // the rest waits for a train. Goods: the town gets at most its share, so there are always
          // some for boxcars to take to other towns.
          const toTown = (n: number) => {
            if (!town || n <= 0) return 0;
            const got = n * this.marketPrice(town, prod);
            this.townTake(town, prod, n);
            ind.month.eaten = (ind.month.eaten ?? 0) + n;
            ind.income += got; this.earnGoods(got, ind);
            return n;
          };
          const want = town ? this.townWant(town, prod) : 0;
          if (town) {
            const cap = prod === 'food' ? made : made * B.LOCAL_GOODS_SHARE;
            made -= toTown(Math.min(cap, (want / 30) * dt, want - this.townHas(town, prod)));
          }
          const room = Math.max(0, ind.rate * per * B.PLANT_STORE_MONTHS - (ind.out ?? 0));
          const keep = Math.min(made, room);
          ind.out = (ind.out ?? 0) + keep;
          let glut = made - keep;
          // The store is full (no train has come for it): the town buys what it still wants.
          if (glut > 0 && town) glut -= toTown(Math.min(glut, want - this.townHas(town, prod)));
          if (glut > 0) {
            // Still more: the town buys it too, at the price a glut fetches.
            ind.month.glut = (ind.month.glut ?? 0) + glut;
            const got = town ? glut * this.marketPrice(town, prod) : glut * B.CARGO[prod].price * B.FOOD_GLUT;
            if (town) this.townSurplus(town, prod, glut);
            ind.income += got; this.earnGoods(got, ind);
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- freight

  /**
   * How much of a cargo a train can carry: its cars built for it, its general cars set to it, and
   * (unless `free` is false) the general cars still empty that could take it.
   */
  freightCap(t: Train, cargo: B.Cargo, free = true): number {
    let cap = 0;
    t.consist.forEach((id, i) => {
      const c = B.carById(id), n = B.carCap(c, cargo);
      if (!n) return;
      if (!c.carries) cap += n;
      else { const set = t.carLoad?.[i] ?? null; if (set === cargo || (free && set === null)) cap += n; }
    });
    return cap;
  }
  /**
   * Set a train's general cars to what's aboard: each cargo fills the cars built for it first,
   * then the general cars already set to it, then empty ones (the biggest for it first); cars
   * no longer needed are emptied.
   */
  syncCars(t: Train) {
    const load = (t.carLoad ??= []);
    load.length = t.consist.length;
    for (let i = 0; i < load.length; i++) if (load[i] === undefined || !B.carById(t.consist[i]).carries) load[i] = null;
    for (const cargo of B.CARGOS) {
      // What the general cars must hold: what's aboard beyond the cars built for it.
      const built = t.consist.reduce((a, id) => a + (B.carById(id).cargo === cargo ? B.carById(id).capacity : 0), 0);
      let need = this.aboard(t, cargo) - built;
      t.consist.forEach((id, i) => {
        if (load[i] !== cargo) return;
        if (need > 1e-6) need -= B.carCap(B.carById(id), cargo); else load[i] = null;
      });
      if (need <= 1e-6) continue;
      const free = t.consist.map((id, i) => ({ i, cap: B.carCap(B.carById(id), cargo) })).filter((x) => x.cap > 0 && load[x.i] === null && B.carById(t.consist[x.i]).carries).sort((a, b) => b.cap - a.cap);
      for (const f of free) { if (need <= 1e-6) break; load[f.i] = cargo; need -= f.cap; }
    }
  }
  /**
   * What each car (in train order) is carrying: passengers spread evenly over the coaches; each
   * cargo fills its own cars front to back, those built for it first, then the general cars set
   * to it. `cargo` null: a general car standing empty.
   */
  carLoads(t: Train): { car: string; cargo: B.Cargo | 'pax' | null; n: number; cap: number }[] {
    const out = t.consist.map((id, i) => {
      const c = B.carById(id);
      if (B.isPaxCar(c)) return { car: id, cargo: 'pax' as const, n: t.capacity ? (t.pax * c.capacity) / t.capacity : 0, cap: c.capacity };
      if (c.service) return { car: id, cargo: null, n: 0, cap: 0 };
      const cargo = c.carries ? t.carLoad?.[i] ?? null : c.cargo!;
      return { car: id, cargo, n: 0, cap: cargo ? B.carCap(c, cargo) : c.capacity };
    });
    for (const cargo of B.CARGOS) {
      let left = this.aboard(t, cargo);
      if (left <= 0) continue;
      const cars = out.map((x, i) => ({ x, i })).filter(({ x }) => x.cargo === cargo)
        .sort((a, b) => (B.carById(a.x.car).carries ? 1 : 0) - (B.carById(b.x.car).carries ? 1 : 0) || a.i - b.i);
      for (const { x } of cars) { const n = Math.min(left, x.cap); x.n = n; left -= n; }
    }
    return out;
  }
  aboard(t: Train, cargo: B.Cargo): number {
    return (t.freight ?? []).reduce((a, l) => a + (l.cargo === cargo ? l.n : 0), 0);
  }

  /**
   * Sell food (or fish) to the stores of the towns a station serves, the hungriest first, up to what
   * each keeps this month: it's eaten there. Returns what they couldn't take.
   */
  private sellToStores(at: Station, good: Market, n: number, price: number): number {
    let sale = 0;
    const towns = at.towns.map((id) => this.world.towns[id - 1]).filter(Boolean);
    const short = (t: Town) => this.townWant(t, good) - this.townHas(t, good);
    for (const town of towns.sort((a, b) => short(b) - short(a))) {
      const take = Math.min(n, Math.max(0, short(town)));
      if (take <= 0) continue;
      // At the price before it arrived; food for a town that can't feed itself earns a premium.
      const relief = good === 'food' ? this.foodRelief(town) : 0;
      sale += this.crimeTakeTown(town, take * price * this.marketFactor(town, good) * (1 + relief));
      this.townTake(town, good, take); n -= take;
      if (good === 'food') town.railFood = (town.railFood ?? 0) + take;
    }
    this.earnGoods(sale);
    return n;
  }

  /**
   * How well supplied a town is with a good: what it's had against what it wants, last month's
   * figure blended into this month's pace as the month goes on (1 = just enough).
   */
  supplyRatio(t: Town, good: Market): number {
    const want = this.townWant(t, good);
    if (want <= 0) return 1;
    const f = this.monthFrac(), had = this.townHas(t, good) + (t.extra?.[good] ?? 0);
    const pace = had / (want * Math.max(f, 0.15));
    const last = t.supply?.[good];
    return last === undefined ? pace : last * (1 - f) + pace * f;
  }
  /** What a good fetches in a town now, as a share of its usual price. */
  marketFactor(t: Town, good: Market): number { return B.priceFactor(this.supplyRatio(t, good)); }
  /** The usual price a town pays for a good (fish sell as food, at their own price). */
  static basePrice(good: Market | 'fish'): number {
    switch (good) {
      case 'food': return B.CARGO.food.price;
      case 'fish': return B.FISH_STORE_PRICE * B.FISH_FOOD;
      case 'coal': return B.COAL_STORE_PRICE;
      case 'timber': return B.WOOD_STORE_PRICE;
      case 'furniture': return B.CARGO.furniture.price;
      case 'lampoil': return B.CARGO.lampoil.price;
      case 'steel': return B.CARGO.steel.price;
    }
  }
  /** What a town pays for a unit of a good right now. */
  marketPrice(t: Town, good: Market): number { return Game.basePrice(good) * this.marketFactor(t, good); }
  /** What a town pays for a unit of a good a train brings: food carries a premium where it's needed. */
  railPrice(t: Town, good: Market): number { return this.marketPrice(t, good) * (good === 'food' ? 1 + this.foodRelief(t) : 1); }
  /** Goods a town takes beyond what it wants: no use to it now, but it buys them cheaply. */
  private townSurplus(t: Town, good: Market, n: number) {
    (t.extra ??= {})[good] = (t.extra[good] ?? 0) + n;
  }
  /**
   * Freight nobody along the route would take, sold where it is: to the stores in town at the
   * glut price (the least-supplied town first), or else off cheaply.
   */
  private sellSurplus(at: Station, cargo: B.Cargo, n: number) {
    const good = this.storeGood(cargo);
    const towns = at.towns.map((id) => this.world.towns[id - 1]).filter(Boolean);
    if (good && towns.length) {
      const town = towns.sort((a, b) => this.supplyRatio(a, good) - this.supplyRatio(b, good))[0];
      const sf = B.STORE_FOOD[cargo], k = B.foodPer(cargo); // a ton of fish or produce is this much food
      this.townSurplus(town, good, n * k);
      this.earnGoods(this.crimeTake(at, n * k * Game.basePrice(good) * this.marketFactor(town, good) * (sf ? sf.price / B.CARGO.food.price : 1)));
    } else this.earnGoods(n * B.CARGO[cargo].price * B.LOCAL_SALE);
  }

  /**
   * Goods a town could buy from you: those your farms, mines, camps and plants make (food and
   * furniture from a plant in another town), and how much a month your sources of it make.
   */
  suppliable(t: Town): { good: Market; rate: number }[] {
    const out: { good: Market; rate: number }[] = [];
    for (const good of MARKETS) {
      let rate = 0;
      for (const i of this.industries.values()) {
        if (noCargo(i)) continue;
        const ty = typeOf(i);
        const makes = isFarm(i) ? (B.STORE_FOOD[ty.makes!] ? 'food' : ty.makes) : ty.product;
        if (makes !== good) continue;
        if (good !== 'coal' && good !== 'timber' && !isFarm(i) && i.town === t.id) continue; // its own
        rate += isFarm(i) ? this.farmRate(i) * B.foodPer(ty.makes!) : i.rate * (ty.yield ?? 1);
      }
      if (rate > 0) out.push({ good, rate });
    }
    return out;
  }

  /** What a town takes of a good in a month (food: what it eats, plus some to spare; gas: its share of the town's energy). */
  townWant(t: Town, good: 'food' | TownGood): number {
    switch (good) {
      case 'food': return this.foodKeep(t);
      case 'timber': return t.pop * B.WOOD_PER_POP;
      case 'coal': return t.pop * B.COAL_PER_POP;
      case 'furniture': return t.pop * B.FURNITURE_PER_POP;
      case 'steel': return t.pop * B.STEEL_PER_POP;
      case 'power': return this.energyNeed(t);
      case 'gas': return this.energyNeed(t) * B.GAS_SHARE;
      // Lamp oil: the lighting gas and power don't give it (gas and lamp oil share GAS_SHARE of its energy).
      case 'lampoil': {
        const need = this.energyNeed(t), gas = this.townHas(t, 'gas'), power = this.townHas(t, 'power');
        return Math.max(0, Math.min(need * B.GAS_SHARE - gas, need - gas - power));
      }
    }
  }
  /** What it has taken so far this month. */
  townHas(t: Town, good: 'food' | TownGood): number { return good === 'food' ? t.eaten ?? 0 : t.got?.[good] ?? 0; }
  private townTake(t: Town, good: 'food' | TownGood, n: number) {
    if (good === 'food') t.eaten = (t.eaten ?? 0) + n;
    else (t.got ??= {})[good] = (t.got[good] ?? 0) + n;
  }
  /** Energy a town uses in a month. */
  energyNeed(t: Town): number { return t.pop * B.ENERGY_PER_POP; }
  /**
   * Energy a gasworks or power station could sell the town right now: its need so far this month,
   * less what it's had. Gas only ever meets GAS_SHARE of it.
   */
  energyRoom(t: Town, kind: 'gas' | 'power'): number {
    // Lamp oil brought in lights the town too: it takes from the room for gas.
    const sofar = this.energyNeed(t) * this.monthFrac(), lamp = this.townHas(t, 'lampoil');
    const gas = this.townHas(t, 'gas'), all = gas + this.townHas(t, 'power') + lamp;
    const room = sofar - all;
    return Math.max(0, kind === 'gas' ? Math.min(room, sofar * B.GAS_SHARE - gas - lamp) : room);
  }
  /** Most a gasworks or power station could have burned last month: what its town wanted of it, in input. */
  energyTarget(p: Industry): number {
    const ty = typeOf(p), town = p.town !== undefined ? this.world.towns[p.town - 1] : undefined;
    if (!town) return 0;
    const need = this.energyNeed(town);
    const lamp = this.townHas(town, 'lampoil');
    const want = ty.product === 'gas' ? Math.min(need * B.GAS_SHARE - lamp, need - this.townHas(town, 'power') - lamp) : need - lamp;
    return Math.max(0, want) / (ty.yield ?? 1);
  }

  /** Food a town eats in a month. */
  foodNeed(t: Town): number { return t.pop * B.FOOD_PER_POP; }
  /** How far through the month we are (0–1). */
  monthFrac(): number {
    const d = this.date();
    const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return Math.min(1, (d.getUTCDate() - 1 + (this.day % 1)) / days);
  }
  /** Food a town could give up to a waiting food car: what it holds beyond FOOD_FLOOR of its need so far this month. */
  townSpare(t: Town): number {
    return Math.max(0, (t.eaten ?? 0) - B.FOOD_FLOOR * this.foodNeed(t) * this.monthFrac());
  }
  /** How much of what a town ate last month its own food plants made (0 to 1). */
  homeFed(t: Town): number {
    const need = this.foodNeed(t);
    if (need <= 0) return 1;
    let made = 0;
    for (const i of this.industries.values()) {
      if (isFarm(i) || i.town !== t.id || (typeOf(i).product ?? 'food') !== 'food') continue;
      made += Math.max(0, i.history[i.history.length - 1]?.eaten ?? 0);
    }
    return Math.min(1, made / need);
  }
  /** The premium on food a train brings a town, as a share of the price: more the less it feeds itself. */
  foodRelief(t: Town): number { return B.FOOD_RELIEF * (1 - this.homeFed(t)); }
  /** Food a town keeps in a month: what it eats, plus some to spare for growing. */
  foodKeep(t: Town): number { return this.foodNeed(t) * B.FOOD_KEEP; }

  /**
   * The first stop ahead on the route that takes this cargo: for grain and cattle, one with a plant
   * for it; for food, one serving a town other than those it was made in.
   */
  freightDest(t: Train, cargo: B.Cargo, madeIn: Set<number> = new Set()): number | null {
    const n = t.stops.length, here = t.at.station;
    if (n < 2 || here === null) return null;
    const start = t.stops[t.next % n] === here ? (t.next + 1) % n : t.next % n;
    for (let k = 0; k < n; k++) {
      const sid = t.stops[(start + k) % n];
      if (sid === here) break;
      const st = this.stations.get(sid);
      if (!st) continue;
      if (this.takesAt(st, cargo, madeIn)) return sid;
    }
    return null;
  }

  /**
   * Whether a station takes this cargo: a plant for it, or (fish, timber, coal) the stores of a
   * town; food and furniture sell in any town but the ones they were made in.
   */
  takesAt(st: Station, cargo: B.Cargo, madeIn: Set<number> = new Set()): boolean {
    if (madeInTown(cargo)) return st.towns.some((id) => !madeIn.has(id));
    return this.industriesAt(st, cargo, false).length > 0 || (forStores(cargo) && st.towns.length > 0);
  }
  /** The town good a cargo sells to the stores as. */
  private storeGood(cargo: B.Cargo): Market | null {
    switch (cargo) {
      case 'fish': case 'produce': case 'food': return 'food';
      case 'coal': return 'coal';
      case 'timber': return 'timber';
      case 'furniture': return 'furniture';
      case 'lampoil': return 'lampoil';
      case 'steel': return 'steel';
      default: return null;
    }
  }
  /** How much of a cargo a station could take this month: room in its plants and its towns' stores. */
  freightDemand(st: Station, cargo: B.Cargo, madeIn: Set<number> = new Set()): number {
    let d = 0;
    if (!madeInTown(cargo)) {
      for (const p of this.industriesAt(st, cargo, false)) d += this.plantRoom(p) / inputPer(p, cargo);
    }
    const good = this.storeGood(cargo);
    if (good && (madeInTown(cargo) || forStores(cargo))) {
      for (const id of st.towns) {
        if (madeInTown(cargo) && madeIn.has(id)) continue;
        const town = this.world.towns[id - 1];
        if (town) d += Math.max(0, this.townWant(town, good) - this.townHas(town, good)) / B.foodPer(cargo);
      }
    }
    return d;
  }
  /** The towns a lot of freight was made in (food and furniture don't go back there). */
  private madeInOf(cargo: B.Cargo, from?: number): Set<number> {
    if (!madeInTown(cargo) || from === undefined) return new Set();
    const st = this.stations.get(from);
    return new Set(st ? this.freightSources(st, cargo).map((p) => p.town ?? -1) : []);
  }
  /**
   * The other stops ahead that take a cargo, in route order, before the train is back where it was
   * loaded (each once).
   */
  private takersAhead(t: Train, cargo: B.Cargo, madeIn: Set<number>, from: number | undefined, here: number): number[] {
    const n = t.stops.length, out: number[] = [];
    for (let k = 0; k < n; k++) {
      const sid = t.stops[(t.next + k) % n];
      if (sid === from) break;
      if (sid === here || out.includes(sid)) continue;
      const st = this.stations.get(sid);
      if (st && this.takesAt(st, cargo, madeIn)) out.push(sid);
    }
    return out;
  }
  /** Deliver freight into the plants and stores here. Returns what they couldn't take. */
  private deliver(at: Station, cargo: B.Cargo, n: number, from?: number): number {
    const c = B.CARGO[cargo];
    if (madeInTown(cargo)) return this.sellToStores(at, cargo, n, c.price);
    // Into the plants here, the most room first; then fish, timber and coal to the stores in town.
    for (const p of this.industriesAt(at, cargo, false).sort((a, b) => this.plantRoom(b) - this.plantRoom(a))) {
      const took = Math.min(n, this.plantRoom(p) / inputPer(p, cargo));
      if (took <= 0) continue;
      this.receive(p, cargo, took, 'rail');
      this.tradeFrom(from, cargo, p, took);
      n -= took;
    }
    const sf = B.STORE_FOOD[cargo];
    if (n > 0 && sf) n = this.sellToStores(at, 'food', n * sf.food, sf.price) / sf.food;
    if (n > 0 && cargo === 'timber') n = this.sellToStores(at, 'timber', n, B.WOOD_STORE_PRICE);
    if (n > 0 && cargo === 'coal') n = this.sellToStores(at, 'coal', n, B.COAL_STORE_PRICE);
    return n;
  }

  /** Whether any stop on a train's route takes this cargo (a plant for it, or a town's stores). */
  routeTakes(t: Train, cargo: B.Cargo): boolean {
    return t.stops.some((sid) => {
      const st = this.stations.get(sid);
      if (!st) return false;
      return madeInTown(cargo) ? st.towns.length > 0 : this.industriesAt(st, cargo, false).length > 0 || (forStores(cargo) && st.towns.length > 0);
    });
  }

  /** Where a station's freight comes from: farms, mines and camps for raw materials, plants for what they make. */
  freightSources(st: Station, cargo: B.Cargo): Industry[] {
    return madeInTown(cargo)
      ? this.industriesAt(st, undefined, false).filter((p) => (typeOf(p).product ?? 'food') === cargo)
      : this.industriesAt(st, cargo, true);
  }
  private sourceStock(i: Industry, cargo: B.Cargo): number { return madeInTown(cargo) ? i.out ?? 0 : i.stock; }
  /** The towns whose plants a station ships food from. */
  private foodTowns(plants: Industry[]): Town[] {
    return [...new Set(plants.map((p) => p.town).filter((id): id is number => id !== undefined))].map((id) => this.world.towns[id - 1]).filter(Boolean);
  }

  /** Waiting at the farms (or, for food, the plants) a station serves. */
  freightWaiting(st: Station, cargo: B.Cargo): number {
    return this.freightSources(st, cargo).reduce((a, f) => a + this.sourceStock(f, cargo), 0);
  }

  /** Load what there is for a train standing at a station. Returns each cargo it could be carrying here. */
  private loadFreight(t: Train, st: Station, dt: number): { cargo: B.Cargo; cap: number; aboard: number; avail: number; full: boolean }[] {
    const out: { cargo: B.Cargo; cap: number; aboard: number; avail: number; full: boolean }[] = [];
    // The best-paying first: it gets first call on the general cars.
    for (const cargo of [...B.CARGOS].sort((a, b) => B.CARGO[b].freight - B.CARGO[a].freight)) {
      const cap = this.freightCap(t, cargo);
      if (!cap) continue;
      const farms = this.freightSources(st, cargo);
      if (!farms.length) continue;
      const to = this.freightDest(t, cargo, new Set(farms.map((p) => p.town ?? -1)));
      if (to === null) continue;
      let aboard = this.aboard(t, cargo);
      const stored = farms.reduce((a, f) => a + this.sourceStock(f, cargo), 0);
      // Food: once the plants' surplus is gone, the town sells some of its own share to fill the car.
      const towns = cargo === 'food' ? this.foodTowns(farms) : [];
      let avail = stored + towns.reduce((a, t) => a + this.townSpare(t), 0);
      const cars = cap / B.carFor(cargo).capacity;
      const n = Math.min(cap - aboard, avail, B.LOAD_PER_CAR_DAY * cars * dt);
      if (n > 0) {
        const price = B.CARGO[cargo].price;
        const fromStore = Math.min(n, stored);
        for (const f of farms) {
          const take = stored > 0 ? (fromStore * this.sourceStock(f, cargo)) / stored : 0;
          if (madeInTown(cargo)) { f.out = (f.out ?? 0) - take; f.month.shipped = (f.month.shipped ?? 0) + take; continue; }
          f.stock -= take; f.month.rail += take; f.income += take * price;
          if (f.owner !== undefined) this.payBetween(undefined, f.owner, take * price); // the player buys a rival's goods
        }
        let rest = n - fromStore;
        for (const town of towns) {
          const take = Math.min(rest, this.townSpare(town));
          if (take <= 0) continue;
          rest -= take;
          town.eaten = (town.eaten ?? 0) - take;
          // It was sold to the town; now it goes by train instead (and sells where it's delivered).
          // Shared among the town's plants by how much of its food each made this month.
          const ps = farms.filter((f) => f.town === town.id);
          const fed = ps.reduce((a, f) => a + Math.max(0, f.month.eaten ?? 0), 0);
          for (const p of ps) {
            const part = take * (fed > 0 ? Math.max(0, p.month.eaten ?? 0) / fed : 1 / ps.length);
            p.month.eaten = (p.month.eaten ?? 0) - part; p.month.shipped = (p.month.shipped ?? 0) + part;
            p.income -= part * B.FOOD_PRICE; this.earnGoods(-part * B.FOOD_PRICE, p);
          }
        }
        const lot = t.freight.find((l) => l.cargo === cargo && l.to === to && l.ride === 0);
        if (lot) lot.n += n; else t.freight.push({ cargo, to, n, ride: 0, from: st.id });
        aboard += n; avail -= n;
        this.syncCars(t); // general cars taken up by it
      }
      out.push({ cargo, cap, aboard, avail, full: aboard >= cap - 1e-6 });
    }
    return out;
  }

  /**
   * Unload freight at a station. A load is shared out between the stops ahead that take it, each
   * its share of what they all could take this month (as passengers spread over the towns ahead),
   * and whatever is still aboard at the last of them, before the train is back where it loaded,
   * comes off there. Each part pays for the distance it rode.
   */
  private unloadFreight(t: Train, at: Station, hop: number, ahead: Set<number>): number {
    if (!t.freight?.length) return 0;
    const rate = Game.fareFactor(t);
    const paid: { from?: number; fare: number; load?: string }[] = [];
    let total = 0;
    t.freight = t.freight.filter((l) => {
      l.ride += hop;
      const c = B.CARGO[l.cargo];
      const madeIn = this.madeInOf(l.cargo, l.from);
      const back = at.id === l.from;
      const later = back ? [] : this.takersAhead(t, l.cargo, madeIn, l.from, at.id);
      const takes = this.takesAt(at, l.cargo, madeIn);
      // Not a stop for it: ride on to the next one that is.
      if (!takes && later.length) { l.to = later[0]; return true; }
      if (!takes && l.to !== at.id && ahead.has(l.to) && !back) return true;
      let left = l.n;
      if (takes) {
        let share = left;
        if (later.length) {
          const here = this.freightDemand(at, l.cargo, madeIn);
          const there = later.reduce((a, sid) => a + this.freightDemand(this.stations.get(sid)!, l.cargo, madeIn), 0);
          const part = here + there > 0 ? here / (here + there) : 1 / (1 + later.length);
          // Its share, or more if the stops ahead couldn't take the rest anyway.
          share = Math.min(left, Math.max(left * part, left - there));
        }
        left = left - share + this.deliver(at, l.cargo, share, l.from);
      }
      // The last stop for it: what nobody would take is sold off cheap here.
      if (!later.length && left > 0) {
        this.sellSurplus(at, l.cargo, left);
        left = 0;
      }
      const fare = this.crimeTake(at, (l.n - left) * l.ride * c.freight * rate);
      if (fare > 0) { total += fare; paid.push({ from: l.from, fare, load: l.cargo }); }
      if (l.n - left > 0) ((t.dropped ??= {})[at.id] ??= {})[l.cargo] = this.day;
      if (left <= 1e-6) return false;
      l.n = left; l.to = later[0];
      return true;
    });
    const charged = Math.round(total);
    if (charged > 0) {
      this.bookFares(t, at.id, paid, charged / total, 'freight'); // arrive() banks it with the fares
    }
    return charged;
  }

  // ---------------------------------------------------------------- loans and worth

  /** What the company owns, at what it cost: track and bridges, stations, crossovers, trains. */
  assets(): number {
    let v = 0;
    for (const e of this.net.edges.values()) v += e.cost;
    for (const n of this.net.nodes.values()) if (n.crossover) v += B.CROSSOVER_COST;
    for (const st of this.stations.values()) v += this.stationCost(st) + Math.max(0, (st.tracks ?? 2) - 2) * B.PLATFORM_TRACK_COST;
    for (const t of this.trains.values()) v += this.consistCost(t.engine, t.consist);
    v += this.landValue();
    for (const i of this.industries.values()) if (i.owner === undefined) v += builtCost(i);
    return v;
  }

  /** What the land bought so far cost. */
  landValue(): number {
    let v = 0;
    for (let i = 0; i < this.world.bought.length; i++) v += B.landPrice(i);
    return v;
  }

  // ---------------------------------------------------------------- land

  /** Price of the next tile of land. */
  landPrice(): number { return B.landPrice(this.world.bought.length); }

  /** Buy the tile next to the map at (tx, tz). */
  buyLand(tx: number, tz: number): boolean {
    if (!canBuy(this.world, tx, tz)) { this.message('That land is not for sale', 'bad'); return false; }
    const price = this.landPrice();
    if (price > this.money) { this.message(`Not enough money (${fmtMoney(price)} needed)`, 'bad'); return false; }
    const kind = surveyTile(this.world, tx, tz);
    this.spend(price, 'land');
    this.landAdded(tx, tz, kind);
    this.message(`Bought the ${TILE_KINDS[kind].name.toLowerCase()} ${this.compassOf(tx, tz)}`, 'good');
    return true;
  }

  /** Grow the map (bought now, or replayed from a save). */
  landAdded(tx: number, tz: number, kind: TileKind, restoring = false) {
    const towns = addTile(this.world, tx, tz, kind);
    for (const t of towns) { t.base = t.pop; t.drift = 0; t.history = [t.pop]; }
    if (!restoring) this.emit({ type: 'tileAdded', tx, tz, towns });
  }

  private compassOf(tx: number, tz: number): string {
    const ns = tz < 0 ? 'north' : tz > 0 ? 'south' : '', ew = tx < 0 ? 'west' : tx > 0 ? 'east' : '';
    return `to the ${ns}${ns && ew ? '-' : ''}${ew}`;
  }

  /** Cash and what the company owns, less what it owes. */
  netWorth(): number { return this.money + this.assets() - this.debt; }

  /** The most the bank will lend in all. */
  creditLimit(): number {
    return Math.max(B.CREDIT_MIN, Math.floor((this.assets() * B.CREDIT_SHARE) / B.LOAN_STEP) * B.LOAN_STEP);
  }

  /** Yearly interest on the whole debt: dearer the nearer it is to the limit. */
  interestRate(debt = this.debt): number {
    const use = Math.min(1, debt / Math.max(1, this.creditLimit()));
    return Math.max(0.01, B.RATE_MIN + (B.RATE_MAX - B.RATE_MIN) * use + (B.startById(this.start)?.rate ?? 0));
  }

  borrow(amount = B.LOAN_STEP): boolean {
    const room = this.creditLimit() - this.debt;
    if (room < amount) { this.message(room > 0 ? `The bank will lend only ${fmtMoney(room)} more` : 'The bank will lend no more until the company owns more', 'bad'); return false; }
    this.debt += amount; this.money += amount; this.unposted = 0;
    const b = this.books.open;
    b.borrowed = (b.borrowed ?? 0) + amount; b.debt = this.debt; b.cash = this.money;
    return true;
  }

  repay(amount = B.LOAN_STEP): boolean {
    amount = Math.min(amount, this.debt);
    if (amount <= 0) return false;
    if (amount > this.money) { this.message(`Not enough cash to repay ${fmtMoney(amount)}`, 'bad'); return false; }
    this.debt -= amount; this.money -= amount; this.unposted = 0;
    const b = this.books.open;
    b.repaid = (b.repaid ?? 0) + amount; b.debt = this.debt; b.cash = this.money;
    return true;
  }

  private spend(amount: number, kind: BuildKey) {
    this.money -= amount; this.month.build += amount; this.unposted = 0;
    this.books.open.build[kind] = (this.books.open.build[kind] ?? 0) + amount;
  }

  /** Money back from selling or demolishing. */
  private refund(amount: number) {
    this.money += amount; this.unposted = 0;
    this.books.open.sales += amount;
  }

  // ---------------------------------------------------------------- track

  buildTrack(start: Endpoint, end: Endpoint, plan: Plan): number | null {
    plan = this.rivals.checkPlayerPlan(plan);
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
    const edge = this.net.addEdge(a, b, pts, plan.cost, plan.bridges.map((br) => ({ ...br })), plan.tunnels.map((t) => ({ ...t })));
    edge.built = edge.id;
    // The bridges', tunnels' and earthworks' shares of the bill go down as such.
    const bridges = Math.min(plan.cost, plan.bridges.reduce((sum, br) => sum + bridgeLength(br) * B.bridgeById(br.type).costPerUnit, 0));
    const tunnels = Math.min(plan.cost - bridges, plan.tunnelLen * B.TUNNEL_PER_UNIT);
    const earth = Math.min(plan.cost - bridges - tunnels, (plan.earth?.cost ?? 0) + (plan.cutCost ?? 0));
    if (bridges > 0) this.spend(bridges, 'bridges');
    if (tunnels > 0) this.spend(tunnels, 'tunnels');
    if (earth > 0) this.spend(earth, 'earthworks');
    this.spend(plan.cost - bridges - tunnels - earth, 'track');
    // Cuttings, embankments and open cuts: reshape the ground to the bed.
    if (plan.earth || plan.cutLen) {
      edge.graded = true;
      if (plan.cuts?.length) edge.cuts = plan.cuts.map((c) => ({ ...c }));
      const box = carveEdge(this.world.hm, edge, [...this.net.edges.values()].filter((x) => x !== edge));
      if (box) this.emit({ type: 'terrain', ...box, edge });
    }
    this.emit({ type: 'edgeAdded', edge, built: true });
    this.netChanged();
    this.rivals.playerBuilt(edge); // rivals' lines it crosses go over it
    return b;
  }

  // ---------------------------------------------------------------- surveys

  /** What a survey between two points costs, and how long the party takes. */
  surveyCost(a: Endpoint, b: Endpoint): { fee: number; days: number; dist: number } {
    const dist = this.net.endpointXZ(a).distanceTo(this.net.endpointXZ(b));
    return {
      dist,
      fee: Math.round((B.SURVEY_BASE + dist * B.SURVEY_PER_UNIT) / 100) * 100,
      days: B.SURVEY_DAYS,
    };
  }

  /** Ground new track must keep off: industries, and the stub past the end of a line. */
  private surveyObstacles(): Obstacle[] {
    const out: Obstacle[] = [...this.industries.values()].map((i) => ({ x: i.x, z: i.z, r: B.sizeOf(i.kind) * scaleOf(i) + 0.6 }));
    for (const k of this.stationKeepOut()) if (k.what.endsWith('end of the line')) out.push({ x: k.x, z: k.z, r: k.r, stub: true });
    for (const r of this.rivals.list) for (const s of r.stations.values()) out.push({ x: s.x, z: s.z, r: 2.4 });
    return out;
  }

  /** Send a survey party from `start` to `end`. Its routes are ready when it reports. */
  commissionSurvey(start: Endpoint, end: Endpoint): boolean {
    const { fee, days, dist } = this.surveyCost(start, end);
    if (dist < B.SURVEY_MIN_DIST) { this.message('Too close to need a survey: just lay the track', 'bad'); return false; }
    if (fee > this.money) { this.message(`Not enough money (${fmtMoney(fee)} needed)`, 'bad'); return false; }
    const towns = this.world.towns.map((t) => ({ x: t.x, z: t.z, r: t.radius, name: t.name }));
    // Rivals' lines: the survey crosses them (on their overpasses) rather than running along them.
    const rivalTrack = this.rivals.list.flatMap((r) => [...r.net.edges.values()].flatMap((e) => e.pts.filter((_, i) => i % 2 === 0).map((p) => ({ x: p.x, z: p.z }))));
    const routes = surveyRoutes(this.net, start, end, this.surveyObstacles(), towns, rivalTrack);
    if (!routes.length) { this.message('The surveyors can find no way to build between those points within the grade limit', 'bad'); return false; }
    this.spend(fee, 'surveys');
    const A = this.net.endpointXZ(start), Bp = this.net.endpointXZ(end);
    this.survey = { start, end, from: { x: A.x, z: A.y }, to: { x: Bp.x, z: Bp.y }, began: this.day, ready: this.day + days, routes, pick: 0 };
    this.message(`Surveyors set out: their report is due in ${days} days`, 'info');
    this.emit({ type: 'survey' });
    return true;
  }

  /** Has the survey party reported? */
  surveyDone(): boolean { return !!this.survey && this.day >= this.survey.ready; }

  pickSurveyRoute(i: number) {
    if (!this.survey || !this.survey.routes[i]) return;
    this.survey.pick = i;
    this.emit({ type: 'survey' });
  }

  /** Build the survey's bridges at least this sturdy (null: the builder's choice). */
  setSurveyBridge(id: string | null) {
    if (!this.survey) return;
    this.survey.bridge = id;
    this.emit({ type: 'survey' });
  }

  /** The bridge style a surveyed piece is built with. */
  surveyBridge(s: SurveyStep): string { return sturdier(s.bridge, this.survey?.bridge); }

  private statsCache = new Map<string, { cost: number; days: number; spans: number[]; types: string[]; why?: string }>();
  /** A surveyed route's cost and running time with its bridges at least this sturdy, and its bridge spans. */
  surveyRouteStats(i: number, bridge: string | null | undefined): { cost: number; days: number; spans: number[]; types: string[]; why?: string } {
    const sv = this.survey!, route = sv.routes[i];
    const key = `${sv.began}|${i}|${bridge ?? ''}|${this.net.edges.size}|${this.net.nodes.size}`;
    let got = this.statsCache.get(key);
    if (!got) {
      const r = replay(this.net, this.freshEndpoint(sv.start, sv.from), route, this.freshEndpoint(sv.end, sv.to), bridge);
      got = { cost: r.plans.reduce((a, p) => a + p.cost, 0), days: tripDays(r.plans), spans: r.plans.flatMap((p) => p.bridges.map(bridgeLength)), types: [...new Set(r.plans.flatMap((p) => p.bridges.map((b) => b.type)))], why: r.why };
      if (this.statsCache.size > 200) this.statsCache.clear();
      this.statsCache.set(key, got);
    }
    return got;
  }

  clearSurvey() {
    if (!this.survey) return;
    this.survey = null;
    this.emit({ type: 'survey' });
  }

  /** An endpoint as the network now stands: track it named may have been split or removed since. */
  private freshEndpoint(ep: Endpoint, at: { x: number; z: number }): Endpoint {
    if (ep.kind === 'node' && this.net.nodes.has(ep.nodeId)) return ep;
    if (ep.kind === 'edge') {
      const p = this.net.edges.get(ep.edgeId)?.pts[ep.index];
      if (p && Math.hypot(p.x - at.x, p.z - at.z) < 0.05) return ep;
    }
    if (ep.kind === 'free') return ep;
    const n = this.net.nearestNode(at.x, at.z, 0.3);
    if (n) return { kind: 'node', nodeId: n.id, x: n.x, z: n.z };
    const e = this.net.nearestEdgePoint(at.x, at.z, 0.5);
    if (e) { const q = e.edge.pts[e.index]; return { kind: 'edge', edgeId: e.edge.id, index: e.index, x: q.x, z: q.z }; }
    return { kind: 'free', x: at.x, z: at.z };
  }

  /** What a contract builder asks to lay the picked route: its cost and their fee, or why they can't. */
  builderQuote(): { cost: number; fee: number; why?: string } {
    const sv = this.survey;
    if (!sv || !this.surveyDone()) return { cost: 0, fee: 0, why: 'No survey report yet' };
    const r = this.surveyRouteStats(sv.pick, sv.bridge);
    const fee = Math.round((B.BUILDER_BASE + r.cost * B.BUILDER_SHARE) / 100) * 100;
    return { cost: r.cost, fee, why: r.why };
  }

  /** Have a contract builder lay the picked route, piece by piece, as surveyed. */
  hireBuilder(): boolean {
    const sv = this.survey;
    if (!sv) return false;
    const q = this.builderQuote();
    if (q.why) { this.message(q.why, 'bad'); return false; }
    if (q.cost + q.fee > this.money) { this.message(`Not enough money (${fmtMoney(q.cost + q.fee)} needed)`, 'bad'); return false; }
    const route = sv.routes[sv.pick];
    this.spend(q.fee, 'surveys');
    let ep = this.freshEndpoint(sv.start, sv.from);
    for (let k = 0; k < route.steps.length; k++) {
      const s = route.steps[k];
      const to: Endpoint = k === route.steps.length - 1 ? this.freshEndpoint(sv.end, sv.to) : { kind: 'free', x: s.x, z: s.z };
      const end = this.buildTrack(ep, to, this.net.plan(ep, to, this.surveyBridge(s), s.tunnels));
      if (end === null) { this.message(`The builders stopped at flag ${k + 1}: the ground has changed since the survey`, 'bad'); return false; }
      const n = this.net.nodes.get(end)!;
      ep = { kind: 'node', nodeId: end, x: n.x, z: n.z };
    }
    this.message(`The builders have laid the line: ${route.steps.length} pieces, ${fmtMoney(q.cost + q.fee)} in all`, 'good');
    this.survey = null;
    this.emit({ type: 'survey' });
    return true;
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
    this.refund(e.cost * B.REFUND);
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
    this.spend(cost, 'bridges');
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
    this.spend(cost, 'double');
    this.emit({ type: 'edgeUpgraded', edge: e });
    this.netChanged();
    return true;
  }

  stationTracks(st: Station) { return st.tracks ?? 2; }

  /**
   * Platform tracks in order of preference for a train whose own (keep-right) track is `own`:
   * its own, then extra tracks on that side (no crossing), then across the other running track.
   * Extra tracks lie beyond track 1.
   */
  private slotChoices(st: Station, own: number): number[] {
    const extra = [...Array(Math.max(0, this.stationTracks(st) - 2)).keys()].map((k) => k + 2);
    return own === 1 ? [1, ...extra, 0] : [0, 1, ...extra];
  }

  platformTrackCost(st: Station) { return B.PLATFORM_TRACK_COST; }

  /** Cut (or restore) the fare at a passenger station: an index into FARE_LEVELS. */
  setFare(id: number, level: number) {
    const st = this.stations.get(id);
    if (!st || st.freight) return;
    const k = Math.max(0, Math.min(B.FARE_LEVELS.length - 1, Math.round(level)));
    if (k) st.fare = k; else delete st.fare;
    this.rivals.recomputeShares();
  }

  /** Lay another platform track beside a double-track station, so more trains can stand there. */
  addPlatformTrack(id: number): boolean {
    const st = this.stations.get(id);
    if (!st) return false;
    if (!this.stationDouble(st)) { this.message('Double the track at this station first: it then has two platforms, and room for more', 'bad'); return false; }
    if (this.stationTracks(st) >= B.MAX_PLATFORM_TRACKS) { this.message(`${st.name} already has ${B.MAX_PLATFORM_TRACKS} platform tracks`, 'bad'); return false; }
    const cost = this.platformTrackCost(st);
    if (cost > this.money) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return false; }
    st.tracks = this.stationTracks(st) + 1;
    this.spend(cost, 'platforms');
    this.netChanged();
    this.message(`${st.name} now has ${st.tracks} platform tracks`, 'good');
    return true;
  }

  /** Why a crossover can't go here, or null if it can. */
  crossoverProblem(x: number, z: number, edge: TEdge | null): string | null {
    if (!edge?.double) return 'Crossovers go on double track';
    for (const st of this.stations.values()) {
      if (Math.hypot(st.x - x, st.z - z) < this.platformLen(st.id) + B.XO_END + 1.5 * B.RAIL_SCALE) return 'Too close to a station (it has its own crossovers)';
    }
    for (const n of this.net.nodes.values()) {
      if (n.crossover && Math.hypot(n.x - x, n.z - z) < 3 * B.RAIL_SCALE) return 'Too close to another crossover';
      if (n.edges.length > 2 && Math.hypot(n.x - x, n.z - z) < 1.5) return 'Too close to a junction';
    }
    return null;
  }

  /**
   * A crossover between the two tracks of double track. It splits the line into sections with a
   * signal each way, so trains can follow each other more closely.
   */
  buildCrossover(ep: Endpoint): boolean {
    if (ep.kind !== 'edge') { this.message('Crossovers go on double track', 'bad'); return false; }
    const e = this.net.edges.get(ep.edgeId);
    const p = e?.pts[ep.index];
    const why = p ? this.crossoverProblem(p.x, p.z, e!) : 'Crossovers go on double track';
    if (why) { this.message(why, 'bad'); return false; }
    if (this.money < B.CROSSOVER_COST) { this.message(`Not enough money (${fmtMoney(B.CROSSOVER_COST)} needed)`, 'bad'); return false; }
    const { node, e1, e2, removed } = this.net.splitEdge(ep.edgeId, ep.index);
    this.emit({ type: 'edgeRemoved', id: removed.id });
    this.emit({ type: 'edgeAdded', edge: e1 });
    this.emit({ type: 'edgeAdded', edge: e2 });
    node.crossover = true;
    this.spend(B.CROSSOVER_COST, 'crossovers');
    this.netChanged();
    return true;
  }

  removeCrossover(nodeId: number): boolean {
    const n = this.net.nodes.get(nodeId);
    if (!n?.crossover) return false;
    delete n.crossover;
    this.refund(B.CROSSOVER_COST * B.REFUND);
    this.netChanged();
    return true;
  }

  // ------------------------------------------------------------- stations

  servedTowns(x: number, z: number): Town[] {
    return this.world.towns.filter((t) => Math.hypot(t.x - x, t.z - z) <= B.CATCHMENT + t.radius * 0.5);
  }

  stationCost(st: { freight?: boolean }): number { return st.freight ? B.FREIGHT_STOP_COST : B.STATION_COST; }

  /** Why a station (or freight stop) can't go here, if it can't: the nearest one in the way. */
  stationTooClose(x: number, z: number, freight: boolean): { st: Station; gap: number } | null {
    // Rivals' stations: room for both, nothing more (they compete for the same towns).
    for (const r of this.rivals.list) for (const s of r.stations.values()) if (Math.hypot(s.x - x, s.z - z) < B.RIVAL_STATION_GAP) return { st: s as unknown as Station, gap: B.RIVAL_STATION_GAP };
    for (const s of this.stations.values()) {
      // Stations keep their catchments apart; a freight stop takes no passengers, so it needs only room.
      const gap = freight || s.freight ? B.FREIGHT_STOP_GAP : B.MIN_STATION_GAP;
      if (Math.hypot(s.x - x, s.z - z) < gap) return { st: s, gap };
    }
    return null;
  }

  buildStation(ep: Endpoint, freight = false): Station | null {
    const what = freight ? 'Freight stops' : 'Stations';
    if (ep.kind === 'free') { this.message(`${what} must be built on track`, 'bad'); return null; }
    const cost = this.stationCost({ freight });
    if (this.money < cost) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return null; }
    const xz = this.net.endpointXZ(ep);
    const near = this.stationTooClose(xz.x, xz.y, freight);
    if (near) { this.message(`Too close to ${near.st.name}: needs ${near.gap} mi between them`, 'bad'); return null; }
    let nodeId: number;
    if (ep.kind === 'node') {
      const node = this.net.nodes.get(ep.nodeId)!;
      if (node.edges.length > 2) { this.message(`${what} cannot sit on a junction`, 'bad'); return null; }
      nodeId = node.id;
    } else {
      const { node, e1, e2, removed } = this.net.splitEdge(ep.edgeId, ep.index);
      this.emit({ type: 'edgeRemoved', id: removed.id });
      this.emit({ type: 'edgeAdded', edge: e1 });
      this.emit({ type: 'edgeAdded', edge: e2 });
      nodeId = node.id;
    }
    const st = this.placeStation(nodeId, freight);
    this.spend(cost, 'stations');
    const towns = st.towns;
    if (freight) {
      if (!this.industriesAt(st).length) this.message(`${st.name} has no farm or plant beside it yet: build one within ${B.STOP_REACH} mi`, 'info');
    } else if (!towns.length) this.message(`${st.name} has no town nearby, so no passengers will use it`, 'info');
    this.netChanged();
    return st;
  }

  /** Put a station at a node (no checks, no charge). */
  private placeStation(nodeId: number, freight: boolean, name?: string): Station {
    const node = this.net.nodes.get(nodeId)!;
    const dir = this.faceStation(node, freight);
    const towns = freight ? [] : this.servedTowns(node.x, node.z);
    const st: Station = {
      id: this.nextId++, nodeId, name: name ?? this.stationName(node.x, node.z, freight),
      x: node.x, y: node.y, z: node.z, dir, towns: towns.map((t) => t.id), waiting: 0,
    };
    if (freight) st.freight = true;
    node.stationId = st.id;
    this.stations.set(st.id, st);
    this.updateLoops(); // face it so its loop lines up with any close neighbour
    this.books.stations[st.id] = { name: st.name };
    this.emit({ type: 'stationAdded', station: st });
    return st;
  }

  /** Which way a new station at this node runs: its buildings stand on the left of it. */
  private faceStation(node: TNode, freight: boolean): THREE.Vector2 {
    const dir = new THREE.Vector2(1, 0);
    if (node.edges.length) {
      dir.copy(this.net.leavingDir(node.id, this.net.edges.get(node.edges[0])!));
      if (node.edges.length === 2) dir.sub(this.net.leavingDir(node.id, this.net.edges.get(node.edges[1])!)).normalize();
    }
    // The buildings stand on the left of dir. Face them toward what they serve (a station's
    // towns, a freight stop's farms and plants); with nothing near, toward the more level side.
    // Ground rising above the track would bury them, so that counts for more than ground falling away.
    const toward: { x: number; z: number }[] = freight
      ? [...this.industries.values()].filter((i) => !noCargo(i) && this.serves({ x: node.x, z: node.z, freight: true }, i))
      : this.servedTowns(node.x, node.z);
    if (toward.length) {
      const cx = toward.reduce((a, p) => a + p.x, 0) / toward.length - node.x, cz = toward.reduce((a, p) => a + p.z, 0) / toward.length - node.z;
      if (-dir.y * cx + dir.x * cz < 0) dir.negate();
    } else {
      const rough = (sgn: number) => {
        let r = 0;
        for (let a = -1.2; a <= 1.21; a += 0.6) for (const b of [0.8, 1.4, 2.0]) {
          const px = node.x + dir.x * a - dir.y * b * sgn, pz = node.z + dir.y * a + dir.x * b * sgn;
          const d = this.world.hm.get(px, pz) - node.y;
          r += d > 0 ? d * 3 : -d;
        }
        return r;
      };
      if (rough(-1) < rough(1) - 0.5) dir.negate();
    }
    return dir;
  }

  /** What moving a freight stop costs. */
  stopMoveCost(st: Station): number { return Math.round(this.stationCost(st) * B.MOVE_COST / 100) * 100; }

  /**
   * Could this freight stop move to that spot on its track? It goes a short way along the line
   * it is on (at most STOP_MOVE_MAX by track), not onto a junction or too near another stop.
   * Returns why not, or how far along the track it would go.
   */
  stopMoveCheck(id: number, ep: Endpoint): { why: string } | { dist: number; cost: number } {
    const st = this.stations.get(id);
    if (!st?.freight) return { why: 'Only freight stops can be moved' };
    if (ep.kind === 'free') return { why: 'Freight stops go on track' };
    if (ep.kind === 'node') {
      const n = this.net.nodes.get(ep.nodeId)!;
      if (n.stationId === id) return { why: 'That is where it stands' };
      if (n.stationId !== undefined) return { why: 'Another stop stands there' };
      if (n.edges.length > 2) return { why: 'Freight stops cannot sit on a junction' };
    }
    const xz = this.net.endpointXZ(ep);
    for (const s of this.stations.values()) {
      if (s.id === id) continue;
      const gap = B.FREIGHT_STOP_GAP;
      if (Math.hypot(s.x - xz.x, s.z - xz.y) < gap) return { why: `Too close to ${s.name}: needs ${gap} mi between them` };
    }
    const dist = this.trackDistance(st.nodeId, ep);
    if (dist === null || dist > B.STOP_MOVE_MAX) return { why: `A stop moves along its own track, at most ${B.STOP_MOVE_MAX} mi` };
    if (dist < 0.1) return { why: 'That is where it stands' };
    const cost = this.stopMoveCost(st);
    if (cost > this.money) return { why: `Not enough money (${fmtMoney(cost)} needed)` };
    return { dist, cost };
  }

  /** How far a train would run from a node to a spot on the track (null: it can't get there). */
  private trackDistance(from: number, ep: Endpoint): number | null {
    const len = (to: number) => {
      if (to === from) return 0;
      const r = this.net.findRoute(from, to);
      return r ? this.net.buildLeg(r).len : null;
    };
    if (ep.kind === 'node') return len(ep.nodeId);
    if (ep.kind !== 'edge') return null;
    const e = this.net.edges.get(ep.edgeId);
    if (!e) return null;
    const along = (a: number, b: number) => { let d = 0; for (let k = a; k < b; k++) d += e.pts[k].distanceTo(e.pts[k + 1]); return d; };
    const viaA = len(e.a), viaB = len(e.b);
    const ds = [viaA === null ? null : viaA + along(0, ep.index), viaB === null ? null : viaB + along(ep.index, e.pts.length - 1)].filter((d): d is number => d !== null);
    return ds.length ? Math.min(...ds) : null;
  }

  /**
   * Move a freight stop a short way along its track. Trains on their way to it run on to the new
   * spot; trains standing at it stand there instead. Its name, trains and records go with it.
   */
  moveStation(id: number, ep: Endpoint): boolean {
    const st = this.stations.get(id);
    const ok = this.stopMoveCheck(id, ep);
    if (!st || 'why' in ok) { this.message('why' in ok ? ok.why : 'No such stop', 'bad'); return false; }
    let nodeId: number;
    if (ep.kind === 'node') nodeId = ep.nodeId;
    else {
      const { node, e1, e2, removed } = this.net.splitEdge((ep as Extract<Endpoint, { kind: 'edge' }>).edgeId, (ep as Extract<Endpoint, { kind: 'edge' }>).index);
      this.emit({ type: 'edgeRemoved', id: removed.id });
      this.emit({ type: 'edgeAdded', edge: e1 });
      this.emit({ type: 'edgeAdded', edge: e2 });
      nodeId = node.id;
    }
    // Trains bound for it: the same way on to the new spot, unless one is already past it.
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    const legs = new Map<number, Leg>();
    for (const t of this.trains.values()) {
      if (t.state !== 'running' || t.target !== id || !t.leg) continue;
      const r = this.net.findRoute(t.at.node, nodeId);
      const leg = r && this.net.buildLeg(r);
      if (!leg || leg.len < t.d + this.trainLen(t) * 0.5 || legPos(leg, t.d, p).distanceTo(legPos(t.leg, t.d, q)) > 0.05) {
        this.message(`${t.name} is passing there: try again in a moment`, 'bad');
        this.netChanged();
        return false;
      }
      legs.set(t.id, leg);
    }
    for (const [tid, leg] of legs) this.trains.get(tid)!.leg = leg;
    // Trains standing at it: drawn at the end of the track they came in on, so that runs on (or back) to the new spot.
    for (const t of this.trains.values()) {
      if (t.state === 'running' || t.at.station !== id) continue;
      const start = t.leg?.pts[0];
      const from = start && [...this.net.nodes.values()].find((n) => Math.hypot(n.x - start.x, n.z - start.z) < 0.01);
      const r = from && this.net.findRoute(from.id, nodeId);
      if (r) { t.leg = this.net.buildLeg(r); t.d = t.leg.len; }
      const n = this.net.nodes.get(nodeId)!;
      t.at = { node: nodeId, station: id, x: n.x, z: n.z };
    }
    const old = this.net.nodes.get(st.nodeId);
    if (old) delete old.stationId;
    const node = this.net.nodes.get(nodeId)!;
    node.stationId = id;
    st.nodeId = nodeId; st.x = node.x; st.y = node.y; st.z = node.z;
    st.dir = this.faceStation(node, true);
    this.spend(ok.cost, 'stations');
    this.emit({ type: 'stationRemoved', id });
    this.emit({ type: 'stationAdded', station: st });
    this.tramsFollow(st, false);
    this.netChanged();
    if (!this.industriesAt(st).length) this.message(`${st.name} no longer reaches a farm or plant: none within ${B.STOP_REACH} mi`, 'info');
    return true;
  }

  private stationName(x: number, z: number, freight = false): string {
    const towns = this.world.towns.slice().sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    const t = towns[0];
    if (!t) return `${freight ? 'Freight Stop' : 'Station'} ${this.stations.size + 1}`;
    const taken = new Set([...this.stations.values()].map((s) => s.name));
    const ang = Math.atan2(z - t.z, x - t.x);
    const side = COMPASS[((Math.round(ang / (Math.PI / 2)) % 4) + 4) % 4];
    if (freight) {
      for (const name of [`${t.name} Freight`, `${t.name} ${side} Freight`, `${t.name} Loading`]) if (!taken.has(name)) return name;
      return `${t.name} Freight #${this.stations.size + 1}`;
    }
    const near = Math.hypot(t.x - x, t.z - z) <= B.CATCHMENT;
    if (near && !taken.has(t.name)) return t.name;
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
    this.refund(this.stationCost(st) * B.REFUND);
    const bs = this.books.stations[id];
    if (bs) bs.gone = true;
    this.emit({ type: 'stationRemoved', id });
    this.tramsFollow(st, true);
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
    if (engineId !== t.engine) t.serviced = this.day; // a new engine
    t.engine = engineId;
    t.consist = consist.slice();
    t.cars = consist.length;
    t.capacity = consist.reduce((a, c) => a + (B.isPaxCar(B.carById(c)) ? B.carById(c).capacity : 0), 0);
    t.freight ??= [];
    // The general cars are set afresh to what's aboard; what no car can hold now is lost.
    t.carLoad = consist.map(() => null);
    this.syncCars(t);
    for (const cargo of B.CARGOS) {
      const cap = this.freightCap(t, cargo, false), aboard = this.aboard(t, cargo);
      if (aboard > cap) for (const l of t.freight) if (l.cargo === cargo) l.n *= cap / aboard;
    }
    t.freight = t.freight.filter((l) => l.n > 1e-6);
    // Fewer seats: some riders have to stay behind.
    const aboard = (t.riders ?? []).reduce((a, r) => a + r.n, 0);
    if (aboard > t.capacity && aboard > 0) for (const r of t.riders) r.n *= t.capacity / aboard;
    t.pax = Math.min(t.pax, t.capacity + (t.alighting ?? 0));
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
    if (cost > 0) this.spend(cost, 'trains'); else this.refund(-cost);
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

  /** The name the next train gets if it isn't given one. */
  nextTrainName(): string { return `Engine No. ${this.trainNo}`; }
  /** A train name as typed: trimmed, spaces collapsed, at most TRAIN_NAME_MAX characters. */
  static cleanName(name: string): string { return name.replace(/\s+/g, ' ').trim().slice(0, B.TRAIN_NAME_MAX); }
  /** Rename a train (a blank name leaves it as it was). Returns whether it changed. */
  renameTrain(id: number, name: string): boolean {
    const t = this.trains.get(id), n = Game.cleanName(name);
    if (!t || !n || n === t.name) return false;
    t.name = n;
    (this.books.trains[id] ??= { name: n }).name = n;
    return true;
  }

  buyTrain(stops: number[], engineId = 'light', consist: string[] = ['pax', 'pax', 'pax'], waitFull: boolean[] = [], name = '', free = false): Train | null {
    ({ stops, full: waitFull } = Game.cleanRoute(stops, waitFull));
    const err = this.checkRoute(stops);
    if (err) { this.message(err, 'bad'); return null; }
    const eng = B.engineById(engineId);
    if (consist.length < 1 || consist.length > eng.maxCars) { this.message(`The ${eng.name} can pull 1 to ${eng.maxCars} cars`, 'bad'); return null; }
    const price = free ? 0 : this.consistCost(engineId, consist);
    if (this.money < price) { this.message(`Not enough money (${fmtMoney(price)} needed)`, 'bad'); return null; }
    // A double-track station has two platforms: start at the first stop with one free.
    const first = stops.findIndex((id) => {
      const st = this.stations.get(id);
      return !st || !this.stationDouble(st) || this.slotsUsed(id, -1).size < this.stationTracks(st);
    });
    if (first < 0) { this.message('Every station on this route is full. Wait for a platform to free up', 'bad'); return null; }
    const t: Train = {
      id: this.nextId++, name: Game.cleanName(name) || `Engine No. ${this.trainNo}`, stops: stops.slice(), waitFull, at: this.atStation(stops[first]), target: null, next: (first + 1) % stops.length, targetIdx: first, leg: null,
      d: 0, v: 0, state: 'loading', status: 'Boarding', timer: 0, pax: 0, riders: [], freight: [], alighting: 0, unloading: false, dwell: 0, fullWarned: false,
      capacity: 0, cars: 0, engine: engineId, consist: [], pending: null, earnings: 0, lastTrip: 0, onTime: 1, readyAt: null, tripStart: null, serviced: this.day,
      livery: LIVERIES[(this.trainNo - 1) % LIVERIES.length],
      runs: [], runIdx: 0, held: [], gates: [], gateIdx: 0, holds: [], stopAt: null, waitSince: null, warned: false,
      slotAt: 0, endSlot: null, startOff: null, endOff: null, waitOff: null, waitAt: 0, waitBlend: 0, pull: 0, turn: null,
    };
    this.trainNo++;
    this.applyConsist(t, engineId, consist);
    t.slotAt = this.freeSlot(stops[first], t.id);
    t.startOff = this.slotOffset(stops[first], t.slotAt);
    this.planLeg(t);
    this.trains.set(t.id, t);
    if (price) this.spend(price, 'trains');
    this.books.trains[t.id] = { name: t.name };
    this.emit({ type: 'trainAdded', train: t });
    this.checkPlatforms();
    return t;
  }

  sellTrain(id: number) {
    const t = this.trains.get(id);
    if (!t) return;
    this.trains.delete(id);
    this.blocks.releaseAll(id);
    this.refund(this.consistCost(t.engine, t.consist) * B.REFUND);
    const bt = this.books.trains[id];
    if (bt) { bt.sold = true; bt.consist = [...t.consist]; }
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
  /** Distance from the main line to a single-track station's passing loop. */
  sidingOffset(_st: Station): number { return 0.65 * B.RAIL_SCALE; }

  /**
   * A station on double track (on either side) uses the two running tracks as its two standing
   * places instead of having a passing loop of its own.
   */
  stationDouble(st: Station): boolean {
    const node = this.net.nodes.get(st.nodeId);
    return !!node?.edges.some((id) => this.net.edges.get(id)?.double);
  }

  /**
   * A free standing place at a station (single track: 0 = main line, 1+ = loop; double track:
   * 0 = the track by the platform, 1 = the far track). `prefer` is the sideways shift the train
   * would naturally arrive at, so on double track it takes the track it is already on if free.
   */
  /** Standing places at a station that other trains are on, coming to, or passing through, and by whom. */
  private slotUsers(stationId: number, self: number): Map<number, number[]> {
    const used = new Map<number, number[]>();
    const add = (slot: number, id: number) => used.set(slot, [...(used.get(slot) ?? []), id]);
    for (const o of this.trains.values()) {
      if (o.id === self) continue;
      if (o.state !== 'running' && o.at.station === stationId) add(o.slotAt, o.id);
      if (o.state === 'running' && o.target === stationId && o.endSlot !== null) add(o.endSlot, o.id);
      for (const h of o.holds ?? []) if (h.station === stationId && h.kind === 'pass') add(h.slot, o.id);
    }
    return used;
  }

  private slotsUsed(stationId: number, self: number): Set<number> {
    return new Set(this.slotUsers(stationId, self).keys());
  }

  private freeSlot(stationId: number, self: number, prefer?: { x: number; z: number }): number {
    const used = this.slotsUsed(stationId, self);
    const st = this.stations.get(stationId);
    if (prefer && st && this.stationDouble(st)) {
      const score = (k: number) => { const o = this.slotOffset(stationId, k); return o ? o.x * prefer.x + o.z * prefer.z : 0; };
      const pick = [...Array(this.stationTracks(st)).keys()].filter((k) => !used.has(k)).sort((a, b) => score(b) - score(a))[0];
      if (pick !== undefined) return pick;
    }
    let k = 0;
    while (used.has(k)) k++;
    return k;
  }

  /** World-space sideways shift for a standing place. Loops lie on the far side from the depot. */
  private slotOffset(stationId: number, slot: number): { x: number; z: number } | null {
    const st = this.stations.get(stationId);
    if (!st) return null;
    const sx = st.dir.y, sz = -st.dir.x; // away from the depot
    if (this.stationDouble(st)) {
      const o = slot === 0 ? -LANE : LANE + (slot - 1) * 2 * LANE; // extra tracks on the far side, evenly spaced
      return { x: sx * o, z: sz * o };
    }
    if (slot === 0) return null;
    const off = this.sidingOffset(st) + (slot - 1) * 0.5 * B.RAIL_SCALE;
    return { x: sx * off, z: sz * off };
  }

  // ---------------------------------------------------------- signalling

  platformLen(stationId: number) { return this.platform.get(stationId) ?? B.PLATFORM_MIN; }

  /** Platforms grow to fit the longest train calling at them; rebuild signals and track if any changed. */
  private platformsNow() {
    const m = new Map<number, number>();
    for (const t of this.trains.values()) {
      const L = Math.round(this.trainLen(t) * 100) / 100;
      for (const id of t.stops) if (L > B.PLATFORM_MIN) m.set(id, Math.max(m.get(id) ?? 0, L));
    }
    return m;
  }

  private checkPlatforms() {
    const m = this.platformsNow();
    if (m.size === this.platform.size && [...m].every(([k, v]) => this.platform.get(k) === v)) return;
    this.platform = m;
    this.netChanged();
  }

  /** Sideways shift onto the right-hand track at distance s along a leg (keep right). */
  private keepRight(leg: Leg, s: number): { x: number; z: number } {
    const i = Math.max(0, Math.min(leg.pts.length - 2, leg.cum.findIndex((c) => c >= s) - 1));
    const a = leg.pts[i], b = leg.pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return { x: (-dz / l) * LANE, z: (dx / l) * LANE };
  }

  /** Double-track stations the leg departs from, runs through and arrives at. */
  private gatesFor(t: Train, leg: Leg): Gate[] {
    const segs = this.blocks.segments(leg);
    if (!segs.length) return [];
    const W = (id: number) => this.platformLen(id) + B.XO_END;
    const dblAt = (nodeId: number) => {
      const sid = this.net.nodes.get(nodeId)?.stationId;
      const st = sid !== undefined ? this.stations.get(sid) : undefined;
      return st && this.stationDouble(st) ? st : undefined;
    };
    const throat = (node: number, block: number) => (this.blocks.blocks.get(block)?.double ? throatKey(node, block) : null);
    const gates: Gate[] = [];
    const s0 = dblAt(segs[0].entry);
    if (s0) gates.push({ kind: 'dep', station: s0.id, s: -1, release: W(s0.id), at: 0, throatIn: null, throatOut: throat(segs[0].entry, segs[0].block) });
    for (let i = 1; i < segs.length; i++) {
      const st = dblAt(segs[i].entry);
      if (!st) continue;
      const at = segs[i].sStart;
      gates.push({ kind: 'pass', station: st.id, s: at - W(st.id) - 0.3, release: at + W(st.id), at, throatIn: throat(st.nodeId, segs[i - 1].block), throatOut: throat(st.nodeId, segs[i].block) });
    }
    const to = t.target !== null ? this.stations.get(t.target) : undefined;
    if (to && this.stationDouble(to)) {
      const last = segs[segs.length - 1];
      gates.push({ kind: 'arr', station: to.id, s: leg.len - W(to.id) - 0.3, release: Infinity, at: leg.len, throatIn: throat(to.nodeId, last.block), throatOut: null });
    }
    return gates.sort((a, b) => a.s - b.s);
  }

  /** Can this train use a throat this way? Crossing over needs both tracks; else one per direction. */
  private throatFree(key: string, mode: ThroatMode, self: number): boolean {
    for (const o of this.trains.values()) {
      if (o.id === self) continue;
      for (const h of o.holds ?? []) for (const th of h.throats) {
        if (th.key === key && (mode === 'both' || th.mode === 'both' || th.mode === mode)) return false;
      }
    }
    return true;
  }

  /** Home signal: clear unless a train is waiting at it, running in by it, or crossing over. */
  private throatClear(key: string): boolean {
    for (const o of this.trains.values()) {
      if (o.waitThroat === key) return false;
      for (const h of o.holds ?? []) for (const th of h.throats) if (th.key === key && th.mode !== 'out') return false;
    }
    return true;
  }

  /**
   * What a train needs at a gate: a platform track (the one it is on when departing, its own
   * track when running through, any free one when stopping) and the throats it crosses. Null if
   * any of it is taken. `force` claims without checking (rebuilding after a track change).
   */
  /** Why the last gate claim failed, and which trains were in the way. */
  private gateWhy: WaitWhy = 'platform';
  private gateBy: number[] = [];

  private gateClaim(t: Train, g: Gate, force = false, slotHint?: number): GateHold | null {
    this.gateWhy = 'platform'; this.gateBy = [];
    const leg = t.leg!;
    const st = this.stations.get(g.station);
    if (!st) return null;
    const same = (slot: number, v: { x: number; z: number }) => {
      const o = this.slotOffset(g.station, slot);
      return !!o && o.x * v.x + o.z * v.z > 0;
    };
    const users = this.slotUsers(g.station, t.id);
    const used = new Set(users.keys());
    const takenBy = () => { this.gateBy = [...new Set([...users.values()].flat())]; return null; };
    let slot: number;
    if (g.kind === 'dep') slot = t.slotAt;
    else if (slotHint !== undefined) slot = slotHint;
    else if (g.kind === 'pass') {
      // Running through: on our own track, or if a train stands there, across to the other one and back.
      const own = same(0, this.keepRight(leg, g.at)) ? 0 : 1;
      const pick = this.slotChoices(st, own).find((k) => !used.has(k));
      if (pick === undefined) { if (!force) return takenBy(); slot = own; } else slot = pick;
    } else {
      // Stopping: our own track if free, else another one (crossing over to it if it is across the other track).
      const own = same(0, this.keepRight(leg, leg.len)) ? 0 : 1;
      const pick = this.slotChoices(st, own).find((k) => !used.has(k));
      if (pick === undefined) { if (!force) return takenBy(); slot = t.endSlot ?? own; } else slot = pick;
    }
    // Off our own track at either end means crossing over there, which needs both tracks.
    const throats: GateHold['throats'] = [];
    const inRight = same(slot, this.keepRight(leg, g.kind === 'arr' ? leg.len : g.at));
    const outRight = same(slot, this.keepRight(leg, g.kind === 'dep' ? 0 : g.at));
    if (g.throatIn) throats.push({ key: g.throatIn, mode: inRight ? 'in' : 'both' });
    if (g.throatOut) throats.push({ key: g.throatOut, mode: outRight ? 'out' : 'both' });
    if (!force && !throats.every((th) => this.throatFree(th.key, th.mode, t.id))) {
      this.gateWhy = 'crossover';
      this.gateBy = [...this.trains.values()].filter((o) => o.id !== t.id && (o.holds ?? []).some((h) => h.throats.some((x) => throats.some((th) => x.key === th.key && (th.mode === 'both' || x.mode === 'both' || x.mode === th.mode))))).map((o) => o.id);
      return null;
    }
    return { kind: g.kind, station: g.station, slot, release: g.release, throats, at: g.at, plat: this.platformLen(g.station), off: this.slotOffset(g.station, slot) };
  }

  private commitHold(t: Train, h: GateHold) {
    t.holds.push(h);
    if (h.kind === 'arr') { t.endSlot = h.slot; t.endOff = this.slotOffset(h.station, h.slot); }
  }

  /**
   * The next thing to claim along the leg from run ri / gate gi: a run (with the stations at the
   * end of single track, so a train never runs onto single track towards a station with no room
   * for it) or a station gate.
   */
  private nextClaim(t: Train, ri: number, gi: number) {
    const r = t.runs[ri], g = t.gates[gi];
    if (r && (!g || r.sStart <= g.s)) {
      const gates: Gate[] = [];
      if (!r.lane) for (let k = gi; k < t.gates.length && t.gates[k].s < r.sEnd; k++) gates.push(t.gates[k]);
      return { s: r.sStart, run: r as Run | null, gates, ri: ri + 1, gi: gi + gates.length };
    }
    if (!g) return null;
    return { s: g.s, run: null as Run | null, gates: [g], ri, gi: gi + 1 };
  }

  /**
   * Claim single track, directions of double track and double-track stations ahead, in order,
   * up to `look` beyond `d`. A train must not stop with its tail in a station's crossovers (it
   * would block trains crossing there), so anything it would have to stop for before it is clear
   * of them is claimed in the same go. Returns where to stop if something is taken.
   */
  private claimAhead(t: Train, d: number, look: number): Blocked | null {
    const L = this.trainLen(t);
    for (;;) {
      const first = this.nextClaim(t, t.runIdx, t.gateIdx);
      if (!first || first.s - d > look) return null;
      const runs: Run[] = [], holds: GateHold[] = [];
      let reach = -Infinity, ri = t.runIdx, gi = t.gateIdx, ok = true;
      let why: WaitWhy = 'single', at: number | null = null, by: number[] = [];
      for (let c: typeof first | null = first; c; ) {
        if (c.run && !this.blocks.canReserve(t.id, c.run)) {
          ok = false; why = c.run.lane ? 'lane' : 'single'; by = this.blocks.blockers(t.id, c.run);
          const sid = this.net.nodes.get(c.run.blocks[0].entry)?.stationId;
          at = sid ?? null;
          break;
        }
        for (const g of c.gates) {
          const h = this.gateClaim(t, g);
          if (!h) { ok = false; why = this.gateWhy; at = g.station; by = this.gateBy; break; }
          holds.push(h);
          if (h.release !== Infinity && h.throats.length) reach = Math.max(reach, h.release);
        }
        if (!ok) break;
        if (c.run) runs.push(c.run);
        ri = c.ri; gi = c.gi;
        c = this.nextClaim(t, ri, gi);
        if (c && c.s - 0.1 - L > reach) c = null;
      }
      // Through a station's crossovers: the track beyond must be clear far enough for the whole
      // train to get through them without stopping.
      if (ok && reach > -Infinity) {
        const busy = this.sectionsBusy(t, first.s, reach + L + 0.2);
        if (busy.length) { ok = false; why = 'lane'; by = busy; at = first.run ? null : first.gates[0].station; }
      }
      if (!ok) {
        const g0 = first.run ? null : first.gates[0];
        return { stopAt: Math.max(d, first.s - 0.1), node: first.run ? first.run.blocks[0].entry : null, throat: g0 ? g0.throatIn ?? `st${g0.station}` : null, why, station: at, by };
      }
      for (const r of runs) this.tryRun(t, r);
      for (const h of holds) this.commitHold(t, h);
      t.runIdx = ri; t.gateIdx = gi;
      if (reach > -Infinity) this.claimSections(t, reach + L + 0.2);
    }
  }

  /** Other trains holding sections of a train's leg between from and to. */
  private sectionsBusy(t: Train, from: number, to: number): number[] {
    const out = new Set<number>();
    for (const sc of t.secs ?? []) {
      if (sc.sEnd <= from + 0.01 || sc.sStart >= to) continue;
      for (const o of this.blocks.secHolders(t.id, sc.key)) out.add(o);
    }
    return [...out];
  }

  /**
   * Claim sections ahead up to `upTo`: a section holds one train, so a train following another
   * stops at the signal before the section the one ahead still holds.
   */
  private claimSections(t: Train, upTo: number): Blocked | null {
    const secs = t.secs ?? [];
    t.secIdx ??= 0; t.secHeld ??= [];
    while (t.secIdx < secs.length && secs[t.secIdx].sStart < upTo) {
      const sc = secs[t.secIdx];
      const by = this.blocks.secHolders(t.id, sc.key);
      if (by.length) return { stopAt: Math.max(t.d, sc.sStart - 0.15), node: null, throat: null, why: 'lane', station: null, by };
      this.blocks.reserveSec(t.id, sc.key);
      t.secHeld.push({ key: sc.key, sEnd: sc.sEnd });
      t.secIdx++;
    }
    return null;
  }

  private tryRun(t: Train, run: Run): boolean {
    if (!this.blocks.canReserve(t.id, run)) return false;
    for (const seg of run.blocks) {
      this.blocks.reserve(t.id, seg);
      t.held.push({ block: seg.block, sEnd: seg.sEnd });
    }
    return true;
  }

  private waiting(t: Train, near: string, why: WaitWhy = 'single', stationId: number | null = null) {
    if (t.waitSince === null) t.waitSince = this.day;
    const sname = stationId !== null ? this.stations.get(stationId)?.name ?? near : near;
    const at = near ? ' at ' + near : '';
    t.status = why === 'platform' ? `Waiting for a free platform at ${sname}`
      : why === 'crossover' ? `Waiting for the crossover at ${sname}`
      : why === 'lane' ? `Waiting at signal${at}: train ahead`
      : `Waiting at red signal${at}`;
    if (!t.warned && this.day - t.waitSince > 30) {
      t.warned = true;
      this.message(
        why === 'platform' || why === 'crossover'
          ? `${t.name} has waited a month to get into ${sname}. Its platforms stay busy: another platform track there, or fewer trains, will keep things moving.`
          : why === 'lane'
            ? `${t.name} has been stuck behind another train for a month${at}. Check the trains ahead of it.`
            : `${t.name} has waited a month at a red signal${at}. Consider double track or a station where trains can pass.`,
        'bad');
    }
  }

  /**
   * Could this train back up to the station it last left? It must be out on the line, and the
   * track it stands on and the stretch behind it must be free of other trains. Returns why not,
   * or the station, the reversed leg and where its new front would be.
   */
  private reversePlan(t: Train): { why: string } | { st: Station; leg: Leg; d: number } {
    if (t.state !== 'running' || !t.leg || t.target === null) return { why: `${t.name} isn't out on the line` };
    const st = t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    if (!st || st.id === t.target) return { why: `${t.name} has no station behind it to back up to` };
    const leg = t.leg;
    // The edges it has come along, up to the one its front is on, the other way round.
    let k = 0;
    while (k + 1 < leg.starts.length && leg.starts[k + 1] <= t.d) k++;
    const route: { edge: TEdge; forward: boolean }[] = [];
    for (let i = k; i >= 0; i--) {
      const e = this.net.edges.get(leg.edges[i]);
      if (!e) return { why: 'The track behind it has changed' };
      route.push({ edge: e, forward: !leg.dirs[i] });
    }
    const back = this.net.buildLeg(route);
    const end = back.pts[back.pts.length - 1];
    if (Math.hypot(end.x - st.x, end.z - st.z) > 0.05) return { why: 'The track behind it has changed' };
    const L = this.trainLen(t);
    const d = Math.min(back.len, back.len - (t.d - L)); // its tail is its new front
    return { st, leg: back, d };
  }

  /**
   * Back a train up to the station it last left, its engine pushing (a way out of a deadlock).
   * It goes on from there to its next stop as usual, once the way is clear.
   */
  reverseTrain(id: number): boolean {
    const t = this.trains.get(id);
    if (!t) return false;
    const plan = this.reversePlan(t);
    if ('why' in plan) { this.message(plan.why, 'bad'); return false; }
    const L = this.trainLen(t);
    // Try it: give up what it holds, take the reversed leg, and see if the track behind is ours.
    const keys = ['leg', 'd', 'runs', 'runIdx', 'gates', 'gateIdx', 'holds', 'held', 'secs', 'secIdx', 'secHeld'] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, t[k]])) as Pick<Train, typeof keys[number]>;
    this.blocks.releaseAll(t.id);
    t.leg = plan.leg; t.d = plan.d; t.held = []; t.holds = []; t.secHeld = [];
    t.runs = this.blocks.runs(plan.leg); t.runIdx = 0;
    t.secs = this.blocks.sections(plan.leg); t.secIdx = 0;
    t.gates = this.gatesFor(t, plan.leg); t.gateIdx = 0;
    const by = new Set(this.sectionsBusy(t, plan.d - L - 0.05, plan.d + 0.3));
    for (const r of t.runs) {
      if (r.sStart > plan.d + 0.5) break;
      if (!this.blocks.canReserve(t.id, r)) for (const o of this.blocks.blockers(t.id, r)) by.add(o);
    }
    by.delete(t.id);
    if (by.size) {
      Object.assign(t, saved);
      this.netChanged(); // everything it held, held again
      const names = [...by].map((o) => this.trains.get(o)?.name).filter(Boolean);
      this.message(`${t.name} can't back up: ${names.join(', ') || 'another train'} ${names.length > 1 ? 'are' : 'is'} on the track behind it`, 'bad');
      return false;
    }
    const n = t.stops.length;
    const prev = t.stops[(t.targetIdx - 1 + n) % n] === plan.st.id ? (t.targetIdx - 1 + n) % n : Math.max(0, t.stops.indexOf(plan.st.id));
    t.target = plan.st.id; t.targetIdx = prev; t.next = prev;
    t.endSlot = null; t.endOff = null; t.startOff = null; t.waitOff = null;
    t.xoStart = undefined; t.xoEnd = this.platformLen(plan.st.id); t.mergedLeg = false;
    t.turn = null; t.pull = 0; t.pushing = true;
    t.stopAt = null; t.waitSince = null; t.warned = false; t.blockedBy = undefined; t.deadlock = null;
    t.v = 0; t.tripStart = null;
    t.status = `Backing up to ${plan.st.name}`;
    this.netChanged(); // claims made again for its new way
    this.message(`${t.name} is backing up to ${plan.st.name}`, 'info');
    return true;
  }

  private depart(t: Train) {
    t.readyAt ??= this.day; // the clock runs from here: time held at the station counts as late
    if (t.stops.length < 2) { t.state = 'blocked'; t.timer = 1e9; t.status = 'Needs at least two stops'; return; }
    if (t.stops[t.next % t.stops.length] === t.at.station) t.next = (t.next + 1) % t.stops.length;
    const to = this.stations.get(t.stops[t.next % t.stops.length]);
    const route = to && to.nodeId !== t.at.node ? this.net.findRoute(t.at.node, to.nodeId) : null;
    if (!to || !route) {
      t.state = 'blocked'; t.timer = 3; t.status = `No route to ${to?.name ?? '?'}`;
      return;
    }
    const leg = this.net.buildLeg(route);
    const prevLeg = t.leg, prevTarget = t.target;
    const prevEnd = [t.endSlot, t.endOff] as const;
    t.leg = leg; t.target = to.id; t.endSlot = null; t.endOff = null;
    t.runs = this.blocks.runs(leg); t.runIdx = 0;
    t.gates = this.gatesFor(t, leg); t.gateIdx = 0; t.holds = []; t.held = [];
    t.secs = this.blocks.sections(leg); t.secIdx = 0; t.secHeld = [];
    // Whatever the train needs to pull out (track out of the station, the crossovers, a free
    // platform at a station just ahead, the sections it will stand on) must be ours before it
    // moves; else wait here.
    let stuck = this.claimAhead(t, 0, 0.2);
    if (!stuck) {
      const busy = this.sectionsBusy(t, 0, Math.max(this.trainLen(t), t.pull ?? 0) + 0.5);
      if (busy.length) stuck = { stopAt: 0, node: null, throat: null, why: 'lane', station: null, by: busy };
    }
    t.blockedBy = stuck?.by;
    if (stuck) {
      this.blocks.releaseAll(t.id);
      t.held = []; t.holds = []; t.runs = []; t.gates = []; t.secs = []; t.secHeld = []; t.secIdx = 0;
      t.leg = prevLeg; t.target = prevTarget; [t.endSlot, t.endOff] = prevEnd;
      t.timer = 0.2;
      const here = t.at.station !== null ? this.stations.get(t.at.station)?.name ?? '' : '';
      this.waiting(t, here, stuck.why, stuck.station);
      return;
    }
    const from = t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    // Leave from where the train stands. Carrying straight on, its front is at the station point
    // (its tail still on the track it came in on). Turning back, the engine has been
    // changed to the other end, and the train starts with its front that far along the way out.
    const node = this.net.nodes.get(t.at.node);
    const end = prevLeg?.pts[prevLeg.pts.length - 1];
    const cameIn = !!(prevLeg && node && end && Math.hypot(end.x - node.x, end.z - node.z) < 0.01);
    const back = cameIn && prevLeg!.edges[prevLeg!.edges.length - 1] === leg.edges[0];
    if (cameIn && !back) t.d = t.pull ?? 0; // (it pulled up that far past the station point)
    else if (back && t.turn) t.d = Math.min(t.turn.dDep, leg.len * 0.4);
    else t.d = Math.min(this.trainLen(t), leg.len * 0.4);
    // Never start beyond the next place where we might have to wait.
    const next = Math.min(t.runs[t.runIdx]?.sStart ?? Infinity, t.gates[t.gateIdx]?.s ?? Infinity);
    if (next > 0.2 && next < Infinity) t.d = Math.min(t.d, next - 0.1);
    t.waitOff = null;
    t.startOff = this.slotOffset(t.at.station ?? -1, t.slotAt);
    t.stopAt = null; t.waitSince = null; t.warned = false;
    t.unloading = false; t.alighting = 0; t.dwell = 0;
    t.targetIdx = t.next;
    t.xoStart = from ? this.platformLen(from.id) : undefined;
    t.xoEnd = this.platformLen(to.id);
    t.mergedLeg = from ? this.loopsMerged(from.id, to.id, leg.len) : false;
    // Leaving from a loop joined to the next station's: stay on it the whole way if its far end
    // is free (picked now, so the train never swaps tracks partway); else run on the main line.
    if (t.mergedLeg) {
      if (t.startOff && !this.stationDouble(to) && !this.slotsUsed(to.id, t.id).has(1)) { t.endSlot = 1; t.endOff = this.slotOffset(to.id, 1); }
      else t.mergedLeg = false;
    }
    t.turn = null; t.pushing = false;
    t.pull = this.turnsBackAt(t, to, leg) ? B.engineGroupLen(t.engine) + B.GAP : 0;
    this.claimSections(t, t.d + 0.2); // the sections it stands on (checked free above)
    t.v = 0; t.state = 'running'; t.status = `To ${to.name}`;
    t.tripStart = { day: t.readyAt ?? this.day, clean: this.cleanDays(t, leg, t.d) };
    t.readyAt = null;
  }

  /** Fare multiplier for a train before stops: its engine's speed, and how punctual it has been. */
  static fareFactor(t: Train): number {
    return B.speedFare(t.engine) * Math.max(B.ON_TIME_MIN, t.onTime);
  }

  /** Fare multiplier for a rider who sat through this many stops on the way. */
  static stopFare(stops: number): number {
    return Math.max(B.STOP_FARE_MIN, 1 - B.STOP_DISCOUNT * stops);
  }

  /** Fold the trip just finished into the train's punctuality. */
  private timeTrip(t: Train) {
    const s = t.tripStart;
    t.tripStart = null;
    const days = s ? this.day - s.day : 0;
    if (!s || days <= 0 || s.clean <= 0) return;
    t.onTime += B.ON_TIME_SMOOTH * (Math.min(1, s.clean / days) - t.onTime);
  }

  /** Days this train would take along `leg` from `d0`, starting from rest, with no signal or train in the way. */
  private cleanDays(t: Train, leg: Leg, d0: number): number {
    const L = this.trainLen(t), end = leg.len + (t.pull ?? 0), dt = 0.05;
    let d = d0, v = 0, days = 0;
    while (d < end - 1e-6 && days < 1000) {
      v = this.nextSpeed(t, leg, L, d, v, end, false, dt);
      d = Math.min(d + v * dt, end);
      days += dt;
    }
    return days;
  }

  /** The train's speed after `dt`: as fast as its engine manages on this grade, slowed for bridges and for stopping at `stopPoint`. */
  private nextSpeed(t: Train, leg: Leg, L: number, d: number, v: number, stopPoint: number, signal: boolean, dt: number): number {
    const slope = legSlope(leg, d);
    const eng = B.engineById(t.engine);
    const load = t.cars / eng.maxCars; // a full engine struggles more on hills
    const gradeFactor = slope > 0 ? clamp(1 - slope * 2.4 * (0.5 + load), 0.25, 1) : Math.min(1.15, 1 - slope * 0.6);
    const accel = B.ACCEL * clamp(1.3 - load * 0.6, 0.6, 1.3);
    const brake = Math.sqrt(2 * B.DECEL * Math.max(0, stopPoint - d)) + (signal ? 0 : 0.15);
    const limit = legSpeedCap(leg, d, L, B.DECEL, v); // bridges
    const target = Math.min(B.topSpeed(t.engine, t.cars) * gradeFactor * (t.pushing ? B.PUSH_SPEED : 1), brake, limit);
    return v < target ? Math.min(target, v + accel * dt) : Math.max(target, v - B.DECEL * 1.5 * dt);
  }

  /**
   * Travellers getting off in a town with a theatre or arena go to the show and buy a ticket:
   * those who came for it, and a share of the rest (each venue its own share, up to its seats
   * this month).
   */
  private admitVisitors(st: Station, off: number, shows: number) {
    const vs = this.venuesAt(st);
    if (!vs.length) return;
    const total = vs.reduce((a, v) => a + venueOf(v)!.share, 0);
    const stay = off * Math.min(B.VENUE_SHARE_MAX, total);
    for (const v of vs) {
      const ve = venueOf(v)!, part = ve.share / total;
      v.month.arrived = (v.month.arrived ?? 0) + (off + shows) * part;
      const room = Math.max(0, v.rate - v.month.made);
      const came = Math.min(shows * part, room), n = Math.min(came + stay * part, room);
      if (n <= 0) continue;
      v.month.made += n; v.month.rail += n; v.month.shows = (v.month.shows ?? 0) + came;
      const got = n * ve.ticket;
      v.income += got;
      this.money += got; this.month.income += got; this.unposted += got;
      this.books.open.tickets = (this.books.open.tickets ?? 0) + got;
      this.bookIndustry(v, got, 0);
    }
  }

  private arrive(t: Train) {
    // A train pulls clear into the station, freeing the track behind it.
    this.blocks.releaseAll(t.id);
    t.held = []; t.runs = []; t.runIdx = 0; t.stopAt = null; t.waitSince = null; t.waitOff = null;
    t.secs = []; t.secIdx = 0; t.secHeld = [];
    t.gates = []; t.gateIdx = 0; t.holds = []; t.waitThroat = null; t.blockedBy = undefined;
    t.slotAt = t.endSlot ?? 0;
    const at = t.target !== null ? this.stations.get(t.target) : undefined;
    const fromX = t.at.x, fromZ = t.at.z, fromSt = t.at.station;
    if (at) this.logLoads(t, fromSt, at.id, Math.hypot(at.x - fromX, at.z - fromZ));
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
    // Everyone aboard has ridden this hop. Those bound here (or whose stop is no longer on the
    // route) get off and pay for the distance they rode.
    const hop = at ? Math.hypot(at.x - fromX, at.z - fromZ) : 0;
    this.timeTrip(t);
    const rate = B.FARE_PER_UNIT * Game.fareFactor(t) * B.dinerFare(t.consist);
    let revenue = 0, off = 0, shows = 0;
    const ahead = new Set(t.stops);
    const paid: { from?: number; fare: number; load?: string }[] = [];
    t.riders = (t.riders ?? []).filter((r) => {
      r.ride += hop;
      if (at && r.to !== at.id && ahead.has(r.to)) { r.stops = (r.stops ?? 0) + 1; return true; }
      const cut = r.from !== undefined ? B.FARE_LEVELS[this.stations.get(r.from)?.fare ?? 0] ?? 1 : 1; // a fare cut where they boarded
      const fare = at ? this.crimeTake(at, r.n * r.ride * rate * Game.stopFare(r.stops ?? 0) * cut) : r.n * r.ride * rate * Game.stopFare(r.stops ?? 0) * cut;
      revenue += fare;
      paid.push({ from: r.from, fare });
      off += r.n;
      if (r.show && at && r.to === at.id) shows += r.n;
      return false;
    });
    const raw = revenue;
    revenue = Math.round(revenue);
    if (revenue > 0 && at) this.bookFares(t, at.id, paid, revenue / raw);
    // Freight bound here (or for a stop no longer on the route) is unloaded and delivered.
    const carried = at ? this.unloadFreight(t, at, hop, ahead) : 0;
    this.syncCars(t); // general cars emptied here are free for a new load
    revenue += carried;
    t.alighting = off;
    if (at && off > 0) { this.admitVisitors(at, off - shows, shows); ((t.dropped ??= {})[at.id] ??= {}).pax = this.day; }
    if (revenue > 0 && at) {
      this.money += revenue; this.month.income += revenue; t.earnings += revenue; this.unposted = 0;
      this.emit({ type: 'revenue', pos: new THREE.Vector3(at.x, at.y, at.z), amount: revenue });
    }
    t.target = null;
    t.lastTrip = revenue; t.v = 0;
    t.unloading = off > 0; t.dwell = 0; t.timer = 0; t.fullWarned = false;
    if (t.pending) {
      this.applyConsist(t, t.pending.engine, t.pending.consist);
      t.pending = null;
      this.emit({ type: 'trainChanged', train: t });
    }
    t.rolled = false;
    if (t.overhaul) { t.overhaul = false; this.intoShops(t, 'overhaul'); }
    t.state = 'loading';
    t.status = at ? `Unloading at ${at.name}` : 'Stopped';
    t.turn = at && !t.pushing ? this.planTurn(t, at) : null; // backed in: the engine is already at the far end
  }

  /**
   * Will the train turn back at `to` (the end of the line, or a route that doubles back)? Then it
   * pulls up an engine's length past the station point, so that with the engine moved to the other
   * end the whole train still stands at the platform.
   */
  private turnsBackAt(t: Train, to: Station, leg: Leg): boolean {
    if (this.terminus(to)) return true;
    const after = this.stations.get(t.stops[(t.next + 1) % t.stops.length]);
    const route = after && after.nodeId !== to.nodeId ? this.net.findRoute(to.nodeId, after.nodeId) : null;
    if (!route) return false;
    return this.net.buildLeg(route).edges[0] === leg.edges[leg.edges.length - 1];
  }

  /** End of the line: one track in, and a short stub on past the platform to the buffers. */
  terminus(st: Station): boolean {
    return this.net.nodes.get(st.nodeId)?.edges.length === 1;
  }

  /** Sideways positions of a station's tracks (along its away-from-depot direction). */
  stationLanes(st: Station): number[] {
    if (this.stationDouble(st)) return [...Array(this.stationTracks(st)).keys()].map((k) => (k === 0 ? -LANE : LANE + (k - 1) * 2 * LANE));
    return [0, this.sidingOffset(st)];
  }

  /** Will the train turn back here, and how does its engine get round to the other end? */
  private planTurn(t: Train, st: Station): TurnPlan | null {
    const came = t.leg;
    const to = this.stations.get(t.stops[t.next % t.stops.length]);
    const route = came && to && to.nodeId !== st.nodeId ? this.net.findRoute(st.nodeId, to.nodeId) : null;
    if (!came || !route) return null;
    const leg = this.net.buildLeg(route);
    if (leg.edges[0] !== came.edges[came.edges.length - 1]) return null; // carries straight on
    const L = this.trainLen(t), G = B.engineGroupLen(t.engine);
    // Pulled up an engine's length past the station point: the cars stand just where the train will leave from.
    if ((t.pull ?? 0) > 0) return { mode: 'swap', days: B.SWAP_DAYS, dDep: Math.min(L, leg.len * 0.4) };
    // Turning back at a through station: the engine is changed end for end beyond the last car.
    return { mode: 'swap', days: B.SWAP_DAYS, dDep: Math.min(L + G + B.GAP, leg.len * 0.4) };
  }

  /**
   * Where new passengers boarding here want to go: the coming stops that serve a town, in route
   * order up to (not including) this station again. Each gets a share in proportion to how big a
   * draw it is: the population it serves, boosted if those towns have been growing over the past
   * year and trimmed if they have been shrinking. Distance does not matter, only the draw.
   */
  destinations(t: Train): { station: number; share: number }[] {
    const n = t.stops.length, here = t.at.station;
    if (n < 2 || here === null) return [];
    const start = t.stops[t.next % n] === here ? (t.next + 1) % n : t.next % n;
    const list: number[] = [];
    for (let k = 0; k < n; k++) {
      const sid = t.stops[(start + k) % n];
      if (sid === here) break;
      if (!list.includes(sid) && this.stations.get(sid)?.towns.length) list.push(sid);
    }
    const draw = list.map((sid) => this.stationDraw(this.stations.get(sid)!));
    const total = draw.reduce((a, b) => a + b, 0) || 1;
    return list.map((station, i) => ({ station, share: draw[i] / total }));
  }

  /** How strongly a station pulls in travellers: its towns' population times their growth. */
  stationDraw(st: Station): number {
    return this.stationPop(st) * this.stationGrowth(st).factor * (1 + this.venueDraw(st));
  }

  /** Population change of a station's towns over the past year, and the pull that gives it. */
  stationGrowth(st: Station): { rate: number; factor: number } {
    let now = 0, before = 0;
    for (const id of st.towns) {
      const t = this.world.towns[id - 1];
      if (!t) continue;
      const h = t.history ?? [t.pop];
      now += t.pop;
      before += h[Math.max(0, h.length - 13)];
    }
    const rate = before > 0 ? (now - before) / before : 0;
    return { rate, factor: clamp(1 + B.GROWTH_PULL * rate, 0.5, 2) };
  }

  /** Standing at a station: passengers off, passengers on, then away. */
  private updateLoading(t: Train, dt: number) {
    t.dwell += dt;
    const st = t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    const name = st?.name ?? 'the station';
    const staying = () => t.riders.reduce((a, r) => a + r.n, 0);
    if (t.unloading) {
      t.alighting = Math.max(0, t.alighting - B.UNLOAD_PER_CAR_DAY * t.cars * dt);
      t.pax = staying() + t.alighting;
      if (t.alighting > 0) { t.status = `Unloading at ${name}`; return; }
      t.unloading = false;
    }
    const dests = this.destinations(t);
    const idx = this.stopIndex(t);
    const travelling = !!(st && st.towns.length && dests.length);
    if (travelling && st!.bound) {
      // Showgoers first: those bound for a stop ahead on this train.
      for (const d of dests) {
        const want = st!.bound[d.station] ?? 0;
        const n = Math.min(t.capacity - staying(), want, B.BOARD_PER_CAR_DAY * t.cars * dt);
        if (n <= 0) continue;
        st!.bound[d.station] = want - n;
        const g = t.riders.find((r) => r.to === d.station && r.ride === 0 && r.show);
        if (g) g.n += n; else t.riders.push({ to: d.station, n, ride: 0, from: st!.id, show: true });
      }
    }
    if (travelling) {
      const n = Math.min(t.capacity - staying(), st!.waiting, B.BOARD_PER_CAR_DAY * t.cars * dt);
      if (n > 0) {
        st!.waiting -= n;
        for (const d of dests) {
          const g = t.riders.find((r) => r.to === d.station && r.ride === 0 && !r.show);
          if (g) g.n += n * d.share; else t.riders.push({ to: d.station, n: n * d.share, ride: 0, from: st!.id });
        }
      }
    }
    t.pax = staying();
    const full = t.pax >= t.capacity - 1e-6;
    // Freight: load whatever the farms here have for a stop ahead that takes it.
    const work = st ? this.loadFreight(t, st, dt) : [];
    const waitFull = (travelling || work.length > 0) && idx >= 0 && !!t.waitFull[idx];
    const seats = `${Math.floor(t.pax)}/${t.capacity}`;
    const turned = !t.turn || t.dwell >= t.turn.days;
    const minDone = t.dwell >= B.MIN_DWELL_DAYS && turned; // and the engine has got round to the other end
    const anyWork = travelling || work.length > 0;
    const allFull = (!travelling || full) && work.every((w) => w.full);
    const idle = (!travelling || full || st!.waiting < 1) && work.every((w) => w.full || w.avail < 1);
    const ready = minDone && (!anyWork || allFull || (!waitFull && idle));
    // Freight being loaded (or waited for) says so, unless passengers are still boarding.
    const loadingFreight = work.find((w) => !w.full && (w.avail >= 1 || waitFull)) ?? (!minDone ? work[0] : undefined);
    if (!ready && loadingFreight && (!travelling || full || st!.waiting < 1)) {
      const c = B.CARGO[loadingFreight.cargo];
      const what = `${c.name.toLowerCase()} at ${name} (${Math.floor(loadingFreight.aboard)}/${loadingFreight.cap} ${c.units})`;
      t.status = loadingFreight.avail >= 1 || !minDone ? `Loading ${what}` : `Waiting for a full load of ${what}`;
      return;
    }
    if (!ready) {
      if (waitFull && minDone && idle) {
        t.status = `Waiting for a full load at ${name} (${seats})`;
        if (!t.fullWarned && t.dwell > 45) {
          t.fullWarned = true;
          this.message(`${t.name} has waited ${Math.round(t.dwell)} days for a full load at ${name}. Fewer cars, or letting it leave when boarded, would keep it moving.`, 'bad');
        }
      } else t.status = `Boarding at ${name} (${seats})`;
      return;
    }
    // Ready to go: an old engine may break down here, and wait for repairs.
    if (!t.rolled) {
      t.rolled = true;
      const p = B.breakdownChance(this.engineAge(t));
      if (p > 0 && Math.random() < p) {
        const bill = Math.round(B.engineById(t.engine).cost * B.BREAKDOWN_COST * this.costScale());
        this.money -= bill; this.unposted = 0; this.month.upkeep += bill;
        const page = this.books.open;
        page.upkeep.engines += bill;
        (page.trains[t.id] ??= { fares: 0, upkeep: 0 }).upkeep += bill;
        t.repairs = (t.repairs ?? 0) + bill; t.breakdowns = (t.breakdowns ?? 0) + 1;
        this.intoShops(t, 'breakdown');
        this.message(`${t.name} broke down at ${name}: ${B.BREAKDOWN_DAYS} days in the shops and ${fmtMoney(bill)} for repairs. Its engine is ${Math.floor(this.engineAge(t))} years old: an overhaul would make it as good as new.`, 'bad');
        return;
      }
    }
    if (t.waitSince === null) t.status = `Departing ${name}${t.pax >= 1 ? ` (${seats})` : ''}`;
    t.timer -= dt;
    if (t.timer <= 0) this.depart(t);
  }

  private updateTrain(t: Train, dt: number) {
    if (t.state === 'loading' && t.shop) {
      if (this.day < t.shop.until) {
        const left = Math.max(1, Math.ceil(t.shop.until - this.day));
        t.status = `In the shops at ${this.stations.get(t.at.station ?? -1)?.name ?? 'the station'}: ${t.shop.why === 'overhaul' ? 'overhaul' : 'repairs'}, ${left} day${left === 1 ? '' : 's'} left`;
        return;
      }
      t.shop = null;
    }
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

    t.secHeld = (t.secHeld ?? []).filter((h) => {
      if (t.d - L <= h.sEnd + 0.05) return true;
      this.blocks.releaseSec(t.id, h.key);
      return false;
    });

    // Let go of platform tracks and crossovers the whole train has passed.
    t.holds = t.holds.filter((h) => h.release === Infinity || t.d - L <= h.release);

    // Claim track ahead in time to stop if it is taken.
    t.stopAt = null;
    const look = (t.v * t.v) / (2 * B.DECEL) + 1.2;
    let block = this.claimAhead(t, t.d, look);
    // Then the sections, as far as the track is ours: behind another train, stop a section short of it.
    const ours = Math.min(t.d + look, block ? block.stopAt + 0.1 : this.nextClaim(t, t.runIdx, t.gateIdx)?.s ?? Infinity);
    const behind = this.claimSections(t, ours);
    if (behind && (!block || behind.stopAt < block.stopAt)) block = behind;
    t.blockedBy = block?.by;
    let waitNode: number | null = null;
    t.waitThroat = null;
    const why = block?.why ?? 'single', whyAt = block?.station ?? null;
    if (block) {
      t.stopAt = block.stopAt;
      waitNode = block.node;
      if (block.throat !== null) t.waitThroat = block.throat;
    }

    // Pick a standing place at the destination before pulling in (double-track stations: at the gate).
    if (t.endSlot === null && t.target !== null && leg.len - t.d < L + 3 && !t.gates.some((g) => g.kind === 'arr')) {
      // On double track, keep to the track the train is running on if that place is free.
      const a = leg.pts[Math.max(0, leg.pts.length - 3)], b = leg.pts[leg.pts.length - 1];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      t.endSlot = this.freeSlot(t.target, t.id, { x: (-dz / l) * LANE, z: (dx / l) * LANE });
      t.endOff = this.slotOffset(t.target, t.endSlot);
    }

    const end = leg.len + (t.pull ?? 0);
    const stopPoint = t.stopAt ?? end;
    t.v = this.nextSpeed(t, leg, L, t.d, t.v, stopPoint, t.stopAt !== null, dt);
    const was = t.d;
    t.d = Math.min(t.d + t.v * dt, stopPoint);
    t.runMi = (t.runMi ?? 0) + Math.max(0, t.d - was);

    if (t.stopAt !== null && block === behind) {
      // Following another train: wait at the signal for it to clear the section ahead.
      if (t.v < 0.05) this.waiting(t, '', 'lane');
      return;
    }
    if (t.stopAt !== null && (waitNode !== null || t.waitThroat)) {
      if (t.v < 0.05) {
        const node = waitNode !== null ? this.net.nodes.get(waitNode) : undefined;
        const st = node?.stationId !== undefined ? this.stations.get(node.stationId) : undefined;
        if (t.waitThroat) {
          const g = t.gates[t.gateIdx];
          this.waiting(t, g ? this.stations.get(g.station)?.name ?? '' : '', why, whyAt);
          return;
        }
        // Standing at a station: it has pulled into the loop, so the track behind is clear.
        // (At a double-track station it simply waits on its own track.)
        if (st && !this.stationDouble(st)) {
          t.held = t.held.filter((h) => { if (h.sEnd > t.d + 0.25) return true; this.blocks.release(t.id, h.block); return false; });
          t.secHeld = (t.secHeld ?? []).filter((h) => { if (h.sEnd > t.d + 0.25) return true; this.blocks.releaseSec(t.id, h.key); return false; });
          if (!t.waitOff) { t.waitOff = this.slotOffset(st.id, 1); t.waitAt = t.d; t.waitBlend = 0; }
          t.waitBlend = Math.min(1, t.waitBlend + dt * 1.5);
        }
        this.waiting(t, st?.name ?? '', why, whyAt);
      }
      return;
    }
    if (t.waitOff && t.d - L > t.waitAt + 2.8) t.waitOff = null;
    if (t.waitSince !== null) {
      t.waitSince = null; t.warned = false;
      const to = t.target !== null ? this.stations.get(t.target) : undefined;
      t.status = `To ${to?.name ?? '?'}`;
    }
    if (t.d >= end - 1e-6) { t.d = end; this.arrive(t); }
  }

  // -------------------------------------------------------------- deadlock

  /**
   * Trains that can never move again: a ring of stopped trains each waiting for track or a
   * platform the next one holds, plus any train waiting only on such a ring.
   */
  private findDeadlocks() {
    const stuck = (t: Train) => !!t.blockedBy?.length && t.waitSince !== null && this.day - t.waitSince > 1;
    const waiting = new Map([...this.trains.values()].filter(stuck).map((t) => [t.id, t] as const));
    const dead = new Set<number>();
    // On a ring: can reach itself through waiting trains.
    for (const t of waiting.values()) {
      const seen = new Set<number>(), stack = [...t.blockedBy!];
      while (stack.length) {
        const id = stack.pop()!;
        if (id === t.id) { dead.add(t.id); break; }
        if (seen.has(id)) continue;
        seen.add(id);
        const o = waiting.get(id);
        if (o) stack.push(...o.blockedBy!);
      }
    }
    // Waiting only on trains that are stuck for good.
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of waiting.values()) {
        if (!dead.has(t.id) && t.blockedBy!.every((id) => dead.has(id))) { dead.add(t.id); grew = true; }
      }
    }
    const before = new Set([...this.trains.values()].filter((t) => t.deadlock).map((t) => t.id));
    const fresh: Train[] = [];
    for (const t of this.trains.values()) {
      if (!dead.has(t.id)) { t.deadlock = null; continue; }
      // Everyone tangled with it: follow who it waits on, and who waits on them.
      const group = new Set([t.id]), stack = [t.id];
      while (stack.length) {
        const id = stack.pop()!;
        for (const o of this.trains.values()) {
          if (!dead.has(o.id)) continue;
          const linked = o.id !== id && ((this.trains.get(id)?.blockedBy ?? []).includes(o.id) || (o.blockedBy ?? []).includes(id));
          if (linked && !group.has(o.id)) { group.add(o.id); stack.push(o.id); }
        }
      }
      t.deadlock = [...group].sort((a, b) => a - b);
      if (!t.deadlock.some((id) => before.has(id))) fresh.push(t); // a new tangle, not one growing
    }
    if (fresh.length) {
      const names = [...new Set(fresh.flatMap((t) => t.deadlock!))].map((id) => this.trains.get(id)?.name ?? '').filter(Boolean);
      this.message(`Deadlock: ${names.join(', ')} are each waiting for one another and can't move. Add a platform track at a busy station, sell one of them, or send one elsewhere by changing a route.`, 'bad');
    }
  }

  // ----------------------------------------------------------------- time

  tick(dtSeconds: number) {
    if (this.paused) return;
    const sv = this.survey;
    if (sv && !sv.told && this.day >= sv.ready) {
      sv.told = true;
      const n = sv.routes.length;
      this.message(`Survey report in: ${n === 1 ? 'one route' : `${n} routes`} to choose from. Open the Survey tool to compare them`, 'good');
      this.emit({ type: 'survey' });
    }
    // Sub-step so fast-forward stays smooth and stable.
    let total = dtSeconds * this.speed * B.DAYS_PER_SECOND;
    const trips = this.venueTrips();
    while (total > 0) {
      const dt = Math.min(total, 0.25);
      total -= dt;
      const monthBefore = this.date().getUTCMonth();
      this.day += dt;
      for (const s of this.stations.values()) {
        const pop = s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0), 0);
        // New travellers trickle in, more slowly as the platform fills up: where a rival runs, only the player's share of them.
        const ours = this.rivals.list.length ? s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0) * this.rivals.share(id), 0) : pop;
        const cap = pop * B.MAX_WAITING_SHARE;
        if (cap > 0) s.waiting = Math.min(cap, s.waiting + ours * B.PAX_PER_POP_PER_DAY * dt * (1 - 0.6 * s.waiting / cap));
        // And those bound for a show, at each venue a train runs to from here.
        const to = trips.get(s.id);
        if (to || s.bound) {
          const bound = (s.bound ??= {});
          for (const k of Object.keys(bound)) if (!to?.has(+k)) delete bound[+k];
          if (to && cap > 0) for (const [d, k] of to) {
            const c = cap * k, b = bound[d] ?? 0;
            bound[d] = Math.min(c, b + pop * B.PAX_PER_POP_PER_DAY * k * dt * (1 - 0.6 * b / c));
          }
          if (!Object.keys(bound).length) delete s.bound;
        }
      }
      this.runIndustries(dt);
      this.rivals.tick(dt);
      // The train that has waited longest gets first claim on track that frees up.
      const order = [...this.trains.values()].sort((a, b) => (a.waitSince ?? 1e12) - (b.waitSince ?? 1e12));
      for (const t of order) this.updateTrain(t, dt);
      this.findDeadlocks();
      this.checkPlatforms(); // routes and trains change between ticks
      if (this.date().getUTCMonth() !== monthBefore) this.monthEnd();
    }
  }

  /** The venues (theatres, arenas) in a station's towns. */
  venuesAt(st: Station): Industry[] {
    if (st.freight || !st.towns.length) return [];
    return [...this.industries.values()].filter((i) => isVenue(i) && i.town !== undefined && st.towns.includes(i.town));
  }

  /**
   * Showgoers, station by station: a station with a train running from it to a venue's town sends
   * travellers there, that venue's `trips` (a share of its usual travellers). The result maps each
   * station to the stations they are bound for and how many (each venue counted once, at the first
   * of its town's stations a train from here reaches).
   */
  venueTrips(): Map<number, Map<number, number>> {
    const out = new Map<number, Map<number, number>>();
    if (![...this.industries.values()].some(isVenue)) return out;
    const seen = new Map<number, Set<number>>(); // station -> venues already counted
    for (const t of this.trains.values()) {
      const vs = t.stops.flatMap((sid) => { const st = this.stations.get(sid); return st ? this.venuesAt(st).map((v) => ({ at: sid, v })) : []; });
      if (!vs.length) continue;
      for (const sid of new Set(t.stops)) {
        const st = this.stations.get(sid);
        if (!st || st.freight || !st.towns.length) continue;
        for (const { at, v } of vs) {
          if (at === sid || this.venuesAt(st).includes(v)) continue;
          const done = seen.get(sid) ?? new Set<number>();
          if (done.has(v.id)) continue;
          done.add(v.id); seen.set(sid, done);
          const m = out.get(sid) ?? new Map<number, number>();
          m.set(at, (m.get(at) ?? 0) + (venueOf(v)?.trips ?? 0));
          out.set(sid, m);
        }
      }
    }
    return out;
  }

  /** A station's towns' venues: how much more they pull in travellers (0 with none). */
  venueDraw(st: Station): number {
    return this.venuesAt(st).reduce((a, v) => a + (venueOf(v)?.draw ?? 0), 0);
  }

  private stationPop(s: Station) {
    return s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0), 0);
  }
  /** Most passengers that will wait at a station. */
  stationCap(s: Station) { return this.stationPop(s) * B.MAX_WAITING_SHARE; }
  /** New travellers per day at the current crowd level. */
  stationRate(s: Station) {
    const cap = this.stationCap(s);
    const ours = s.towns.reduce((a, id) => a + (this.world.towns[id - 1]?.pop ?? 0) * this.rivals.share(id), 0); // rivals take their share
    return cap > 0 && s.waiting < cap ? ours * B.PAX_PER_POP_PER_DAY * (1 - 0.6 * s.waiting / cap) : 0;
  }

  /** A train's fares into the books: by train, by station (half each end) and by route. */
  private bookFares(t: Train, here: number, paid: { from?: number; fare: number; load?: string }[], scale: number, kind: 'fares' | 'freight' = 'fares') {
    const page = this.books.open;
    const row = (page.trains[t.id] ??= { fares: 0, upkeep: 0 });
    let total = 0;
    for (const p of paid) {
      const fare = p.fare * scale;
      total += fare;
      // By what earned it: passengers, or the cargo.
      const by = ((row.by ??= {})[p.load ?? 'pax'] ??= { fares: 0, upkeep: 0 });
      by.fares += fare;
      if (p.from !== undefined && p.from !== here) {
        page.stations[p.from] = (page.stations[p.from] ?? 0) + fare / 2;
        page.stations[here] = (page.stations[here] ?? 0) + fare / 2;
      } else page.stations[here] = (page.stations[here] ?? 0) + fare;
      const k = routeKey(p.from === here ? undefined : p.from, here);
      page.routes[k] = (page.routes[k] ?? 0) + fare;
    }
    if (kind === 'fares') page.fares += Math.round(total); else page.freight = (page.freight ?? 0) + Math.round(total);
    row.fares += Math.round(total);
    this.books.trains[t.id] ??= { name: t.name };
  }

  /** How full each kind of car on a train is right now (0–1), on average over its cars of that kind. */
  carFill(t: Train): Map<string, number> {
    const sum = new Map<string, { f: number; n: number }>();
    carLoads({ ...t, pax: (t.riders ?? []).reduce((a, r) => a + r.n, 0) }).forEach((c, i) => {
      if (B.carById(t.consist[i]).service) return;
      const s = sum.get(t.consist[i]) ?? { f: 0, n: 0 };
      s.f += c.cap > 0 ? c.n / c.cap : 0; s.n++;
      sum.set(t.consist[i], s);
    });
    return new Map([...sum].map(([id, s]) => [id, s.f / s.n]));
  }

  /** A hop run: each kind of car's miles, loaded or empty, into the books and the train's record of the leg. */
  private logLoads(t: Train, from: number | null, to: number, hop: number) {
    if (hop <= 0 || !t.consist.length) return;
    const row = (this.books.open.trains[t.id] ??= { fares: 0, upkeep: 0 });
    const loads = carLoads({ ...t, pax: (t.riders ?? []).reduce((a, r) => a + r.n, 0) });
    loads.forEach((c, i) => {
      const id = t.consist[i], f = c.cap > 0 ? c.n / c.cap : 0;
      if (B.carById(id).service) return; // carries nothing: no load to count
      const m = ((row.cars ??= {})[id] ??= { miles: 0, full: 0 });
      m.miles += hop; m.full += hop * f;
      // A general car: the miles it ran set to each cargo (its costs are shared out by them).
      if (B.carById(id).carries && c.load && c.load !== 'pax' && c.n > 0) {
        const fl = ((row.flex ??= {})[id] ??= {});
        fl[c.load] = (fl[c.load] ?? 0) + hop;
      }
    });
    if (from === null || from === to) return;
    const leg = ((t.legFill ??= {})[`${from}-${to}`] ??= {});
    for (const [id, f] of this.carFill(t)) leg[id] = leg[id] === undefined ? f : leg[id] * 0.6 + f * 0.4;
  }

  /**
   * Cars that keep running (nearly) empty on a leg of a train's route, with freight loaded at its
   * start for stops ahead on the route that they can't carry: a chance for a return load.
   */
  /**
   * Freight a train's cars could load on its route but will never carry, because no stop on the
   * route takes it: each cargo, the stops where it waits, and who would take it.
   */
  stranded(t: Train): { cargo: B.Cargo; at: number[]; takers: B.IndustryType[]; stores: boolean; plants: { ind: Industry; station?: number; dist: number }[] }[] {
    const out: { cargo: B.Cargo; at: number[]; takers: B.IndustryType[]; stores: boolean; plants: { ind: Industry; station?: number; dist: number }[] }[] = [];
    const stops = t.stops.map((id) => this.stations.get(id)).filter((x): x is Station => !!x);
    for (const cargo of B.CARGOS) {
      if (madeInTown(cargo)) continue; // a plant's goods sell in its own town anyway
      if (!this.freightCap(t, cargo, true) && !this.freightCap(t, cargo, false)) continue;
      if (!t.consist.some((id) => B.carCap(B.carById(id), cargo) > 0)) continue;
      const at = stops.filter((st) => this.freightSources(st, cargo).length > 0);
      if (!at.length) continue;
      const madeIn = new Set(at.flatMap((st) => this.freightSources(st, cargo).map((p) => p.town ?? -1)));
      if (stops.some((st) => !at.includes(st) && this.takesAt(st, cargo, madeIn))) continue;
      const takers = B.INDUSTRIES.filter((ty) => ty.takes === cargo || ty.alsoTakes?.[cargo] !== undefined);
      // Your plants that would take it, but that no stop on this route reaches: the nearest stop on it, and how far.
      const plants = [...this.industries.values()].filter((i) => !isFarm(i) && handles(i, cargo)).map((ind) => {
        const near = stops.map((st) => ({ st, d: Math.hypot(st.x - ind.x, st.z - ind.z) })).sort((p, q) => p.d - q.d)[0];
        return { ind, station: near?.st.id, dist: near?.d ?? Infinity };
      });
      out.push({ cargo, at: at.map((st) => st.id), takers, stores: forStores(cargo) || madeInTown(cargo), plants });
    }
    return out;
  }

  emptyLegs(t: Train): { from: number; to: number; car: string; fill: number; could: B.Cargo[] }[] {
    const out: { from: number; to: number; car: string; fill: number; could: B.Cargo[] }[] = [];
    const n = t.stops.length;
    for (let i = 0; i < n; i++) {
      const from = t.stops[i], to = t.stops[(i + 1) % n];
      const leg = t.legFill?.[`${from}-${to}`];
      if (!leg) continue;
      const st = this.stations.get(from);
      for (const [car, fill] of Object.entries(leg)) {
        if (fill > B.EMPTY_LEG || !t.consist.includes(car) || B.isPaxCar(B.carById(car))) continue;
        // What's there for the taking: freight made here that a stop ahead takes, and no car on the train carries.
        const could = st ? B.CARGOS.filter((c) => {
          const src = this.freightSources(st, c);
          if (!src.length || this.freightCap(t, c) > 0) return false;
          // Another stop on the route takes it (food and furniture: in a town other than where it's made).
          const madeIn = new Set(src.map((p) => p.town ?? -1));
          return t.stops.some((sid) => sid !== from && this.stations.get(sid) && this.takesAt(this.stations.get(sid)!, c, madeIn));
        }) : [];
        out.push({ from, to, car, fill, could });
      }
    }
    return out;
  }

  /**
   * A train's running costs a month, by what its cars carry: each car its own upkeep and an equal
   * share of the engine's. A general car's is shared out by the miles it ran set to each cargo
   * (`flex`: this month's, or the last month's it carried any); one that has never carried anything goes down to 'empty'. (A train with no
   * cars puts the engine down to passengers.)
   */
  upkeepByLoad(t: Train, flex: Record<string, Record<string, number>> = {}, c = this.trainCosts(t, t.lastRun?.miles ?? B.TYPICAL_MILES)): Map<string, number> {
    const out = new Map<string, number>();
    const add = (k: string, v: number) => out.set(k, (out.get(k) ?? 0) + v);
    const n = t.consist.length;
    if (!n) { out.set('pax', c.eng); return out; }
    // Each car's share of the cars' bill (its standing cost plus the miles), and an equal share of the engine's.
    const own = t.consist.map((id) => B.carById(id).upkeep + B.CAR_PER_MILE * c.miles), ownSum = own.reduce((a, b) => a + b, 0) || 1;
    for (const [i, id] of t.consist.entries()) {
      const car = B.carById(id), cost = c.cars * own[i] / ownSum + c.eng / n;
      if (!car.carries) { add(car.cargo ?? 'pax', cost); continue; }
      const ran = Object.entries(flex[id] ?? {}), total = ran.reduce((a, [, m]) => a + m, 0);
      if (total <= 0) { add('empty', cost); continue; }
      for (const [k, m] of ran) add(k, cost * m / total);
    }
    return out;
  }

  /** A year closed: what it made, against the year before, and the train that did best. */
  /** Raw materials known so far (oil turns up partway through the century). */
  knownDeposits(): Deposit[] {
    const year = this.date().getUTCFullYear();
    return this.world.deposits.filter((d) => !d.foundYear || d.foundYear <= year);
  }

  /**
   * Jobs in each town (by town id): its plants' workers by how busy they were, and a share for the
   * farms, mines and wells nearest it. Venues hire none here (their pull is their shows).
   */
  townJobs(): Map<number, number> {
    const m = new Map<number, number>();
    for (const ind of this.industries.values()) {
      if (isVenue(ind)) continue;
      const farm = isFarm(ind);
      const town = farm ? this.nearestTown(ind.x, ind.z) : ind.town !== undefined ? this.world.towns[ind.town - 1] : undefined;
      if (!town) continue;
      m.set(town.id, (m.get(town.id) ?? 0) + this.jobsAt(ind));
    }
    return m;
  }

  /**
   * What a train brings to a station: what it has dropped off there lately (within B.DROP_RECENT
   * days) and what it carries there now. Passengers first, then cargo.
   */
  trainBrings(t: Train, st: Station): (B.Cargo | 'pax')[] {
    const got = new Set<B.Cargo | 'pax'>();
    for (const [k, day] of Object.entries(t.dropped?.[st.id] ?? {}) as [B.Cargo | 'pax', number][]) if (this.day - day <= B.DROP_RECENT) got.add(k);
    if ((t.riders ?? []).some((r) => r.to === st.id && r.n >= 1)) got.add('pax');
    for (const l of t.freight ?? []) if (l.to === st.id && l.n > 0.5) got.add(l.cargo);
    return [...got].sort((a, b) => (a === 'pax' ? -1 : b === 'pax' ? 1 : 0));
  }

  /** Is it a town you could do something for: one your stations serve or your plants stand in? */
  onYourLines(t: Town): boolean {
    for (const s of this.stations.values()) if (s.towns.includes(t.id)) return true;
    for (const i of this.industries.values()) if (i.town === t.id) return true;
    return false;
  }

  /**
   * What holds a town back that you could fix, most pressing first, from last month's record:
   * hunger (worse with jobs waiting), plants standing idle for want of their input, and the dark.
   */
  townAdvice(t: Town): TownAdvice[] {
    const out: TownAdvice[] = [];
    const plants = [...this.industries.values()].filter((i) => i.town === t.id && !isFarm(i) && !noCargo(i));
    const idle = (i: Industry) => i.history.length > 0 && (i.use ?? 0) < 0.25;
    const name = (i: Industry) => typeOf(i).name.toLowerCase();
    const takes = (i: Industry) => B.CARGO[typeOf(i).takes!].name.toLowerCase();
    const open = Math.max(0, (t.jobs ?? 0) - (t.hired ?? 0));
    const fed = t.fed ?? 0;
    if (fed < 0.4) {
      const food = plants.filter((i) => typeOf(i).product === 'food');
      const jobs = open > 0 ? ` and ${Math.round(open).toLocaleString('en-US')} jobs waiting for workers` : '';
      const fix = food.length
        ? food.some(idle) ? `its ${name(food.find(idle)!)} needs ${takes(food.find(idle)!)}: bring some by train, or bring food` : 'bring food by train from towns with some to spare'
        : 'build a flour mill or packing plant there, a market garden at its edge, or bring food by train';
      out.push({ key: 'food', problem: `is going hungry (${Math.round(fed * 100)}% fed${jobs})`, fix });
    } else if (open > 0 && fed < B.JOB_FED_FULL) {
      out.push({ key: 'jobs', problem: `has ${Math.round(open).toLocaleString('en-US')} jobs open but too little food for workers to come quickly`, fix: 'more food (a mill, a packing plant, or food by train) brings them up to four times faster' });
    }
    for (const i of plants) {
      if (!idle(i) || typeOf(i).product === 'food') continue;
      out.push({ key: `idle-${i.id}`, problem: `has a ${name(i)} standing idle`, fix: `bring it ${takes(i)} by train` });
    }
    if ((t.crime ?? 0) >= B.CRIME_WARN) {
      // Food already advised above: the crime line points to it rather than saying it again.
      const fed = out.some((a) => a.key === 'food');
      const rest = this.crimeFix(t, undefined, fed).replace(/^To bring it down: /, '');
      out.push({ key: 'crime', problem: `has ${this.crimeLabel(t.crime!)} crime, costing you ${fmtMoney(t.lostLast ?? 0)} a month there`, fix: fed ? `feeding it will bring that down${rest.startsWith('It will') ? '' : `; or ${rest}`}` : rest });
    }
    const e = t.energy, lit = e ? e.gas + e.power + (e.lamp ?? 0) : 0;
    const energyPlants = plants.filter((i) => B.isEnergy(typeOf(i).product));
    if (lit < 0.2 && !energyPlants.length && fed >= 0.4) {
      const power = this.year() >= (B.industryById('power').year ?? 0);
      out.push({ key: 'energy', problem: 'has no gas or power', fix: `build a ${power ? 'gasworks or power station' : 'gasworks'} there (it grows faster lit)${this.year() >= (B.industryById('refinery').year ?? 0) ? ', or bring lamp oil' : ''}` });
    }
    return out;
  }

  /**
   * What a town needs most, for the icons under its name on the map (most pressing first, a few
   * at most): food, the police, light, work for idle hands, the raw material its idle plants
   * want, and steel to build with if you make it. Only what holds the town back: goods it would
   * merely buy (timber, coal, furniture) are in its Demand table instead.
   */
  townNeeds(t: Town, max = 5): TownNeed[] {
    const out: TownNeed[] = [];
    const fed = t.fed ?? 0, c = this.crimeCauses(t), crime = t.crime ?? 0;
    if (t.history && t.history.length > 1 && fed < 0.4) out.push({ key: 'food', icon: B.CARGO.food.icon, text: `Hungry: ${Math.round(fed * 100)}% fed. A food plant, a market garden at its edge, or food by train`, urgent: c.hunger > 0.5 });
    if (crime >= B.CRIME_WARN && !c.police) {
      const police = this.year() >= (B.industryById('police').year ?? 0);
      out.push({ key: 'police', icon: police ? B.industryById('police').icon : '🚨', text: `Crime ${this.crimeLabel(crime)} (${Math.round(crime * 100)}%)${police ? ': a police station would halve it' : ': feed its newcomers and find them work'}`, urgent: crime >= 0.5 });
    }
    if (c.idle > 0.01) out.push({ key: 'jobs', icon: '🛠️', text: `${Math.round(c.idle * t.pop).toLocaleString('en-US')} idle workers: keep its plants busy`, urgent: false });
    const plants = [...this.industries.values()].filter((i) => i.town === t.id && !isFarm(i) && !noCargo(i));
    for (const p of plants) {
      if (!p.history.length || (p.use ?? 0) >= 0.25) continue;
      const take = typeOf(p).takes!;
      if (out.some((n) => n.key === take)) continue;
      out.push({ key: take, icon: B.CARGO[take].icon, text: `Its ${typeOf(p).name.toLowerCase()} stands idle: bring it ${B.CARGO[take].name.toLowerCase()}`, urgent: false });
    }
    const e = t.energy, lit = e ? e.gas + e.power + (e.lamp ?? 0) : 0;
    if (t.history && t.history.length > 1 && lit < 0.2 && !plants.some((i) => B.isEnergy(typeOf(i).product))) out.push({ key: 'energy', icon: '💡', text: 'In the dark: a gasworks, a power station, or lamp oil by train', urgent: false });
    // Steel builds towns: short of it while you make it.
    if (!out.some((n) => n.key === 'steel') && this.townWant(t, 'steel') > 0 && this.supplyRatio(t, 'steel') < 0.3 && this.suppliable(t).some((s) => s.good === 'steel')) {
      out.push({ key: 'steel', icon: B.CARGO.steel.icon, text: 'Short of steel to build with: it grows faster when it gets what it wants', urgent: false });
    }
    return out.slice(0, max);
  }

  /** Once a month: tell of one struggling town on your lines (each at most once a year), biggest first. */
  private adviseTowns() {
    if (this.books.months.length < 3) return;
    const due = this.world.towns
      .filter((t) => this.onYourLines(t) && this.day - (t.advised ?? -Infinity) >= B.ADVICE_EVERY)
      .map((t) => ({ t, a: this.townAdvice(t) }))
      .filter((x) => x.a.length)
      .sort((x, y) => y.t.pop - x.t.pop)[0];
    if (!due) return;
    due.t.advised = this.day;
    const a = due.a[0];
    this.message(`${due.t.name} ${a.problem}: ${a.fix}.`, 'info', { town: due.t.id });
  }

  /** Workers a farm or plant employs: by its running costs, and (plants) how busy it was. */
  jobsAt(ind: Industry): number {
    if (isVenue(ind)) return 0;
    if (isCivic(ind)) return upkeepOf(ind) * B.JOBS_PER_UPKEEP * B.POLICE_JOBS; // constables and turnkeys
    const farm = isFarm(ind);
    return upkeepOf(ind) * B.JOBS_PER_UPKEEP * (farm ? B.FARM_JOBS : clamp(ind.use ?? 0, 0, 1));
  }

  /** The town a market garden carts its harvest to: the nearest, if it is still at its edge. */
  gardenTown(ind: Industry): Town | undefined {
    const ty = typeOf(ind);
    if (!ty.nearTown) return undefined;
    const half = B.sizeOf(ind.kind) * scaleOf(ind);
    return this.world.towns
      .map((tw) => ({ tw, gap: Math.hypot(tw.x - ind.x, tw.z - ind.z) - tw.radius - half }))
      .filter((o) => o.gap <= ty.nearTown! + 1)
      .sort((a, b) => a.gap - b.gap)[0]?.tw;
  }

  // ---------------------------------------------------------------- crime

  /** Does a town have a police station? */
  policed(t: Town): boolean {
    for (const i of this.industries.values()) if (isCivic(i) && i.town === t.id) return true;
    return false;
  }
  /**
   * What breeds crime in a town now. `newcomers`: the share of it come since it was founded;
   * `hunger`: how many of them go unfed (0–1, weighed by how many there are); `idle`: workers
   * with no job left, as a share of the town; `target`: where its crime is heading (0–1).
   */
  crimeCauses(t: Town): { newcomers: number; hunger: number; idle: number; police: boolean; target: number } {
    const founded = t.history?.[0] ?? t.pop;
    const newcomers = Math.max(0, 1 - founded / Math.max(1, t.base ?? t.pop)); // its settled size: not the month's wander
    const fed = t.fed ?? 0;
    const hunger = newcomers > 0 ? (1 - Math.min(1, fed / newcomers)) * Math.min(1, newcomers / B.CRIME_NEWCOMERS) : 0;
    const idle = Math.max(0, (t.hired ?? 0) - (t.jobs ?? 0)) / Math.max(1, t.pop);
    const police = this.policed(t);
    const target = clamp(B.CRIME_HUNGER * hunger + B.CRIME_IDLE * idle, 0, 1) * (police ? 1 - B.CRIME_POLICE : 1);
    return { newcomers, hunger, idle, police, target };
  }
  /** Crime at a station: its towns', by their size. */
  stationCrime(st: Station): number {
    let w = 0, c = 0;
    for (const id of st.towns) { const t = this.world.towns[id - 1]; if (t) { w += t.pop; c += t.pop * (t.crime ?? 0); } }
    return w > 0 ? c / w : 0;
  }
  /** Money earned in a town, less what crime takes there (noted against the town). */
  private crimeTakeTown(t: Town, amount: number): number {
    const lost = amount * B.CRIME_EARN * (t.crime ?? 0);
    if (lost > 0) t.lost = (t.lost ?? 0) + lost;
    return amount - lost;
  }
  /** Money earned at a station, less what crime takes there (noted against its towns by size). */
  private crimeTake(st: Station, amount: number): number {
    if (amount <= 0 || !st.towns.length) return amount;
    const towns = st.towns.map((id) => this.world.towns[id - 1]).filter(Boolean);
    const w = towns.reduce((a, t) => a + t.pop, 0);
    let kept = amount;
    for (const t of towns) {
      const lost = amount * (t.pop / Math.max(1, w)) * B.CRIME_EARN * (t.crime ?? 0);
      if (lost > 0) { t.lost = (t.lost ?? 0) + lost; kept -= lost; }
    }
    return kept;
  }
  /** Month's end: crime moves toward what breeds it; thieves strike now and then; bad towns are warned of. */
  private updateCrime(t: Town) {
    const c = this.crimeCauses(t);
    t.crime = r2(clamp((t.crime ?? 0) + (c.target - (t.crime ?? 0)) * B.CRIME_PACE, 0, 1));
    t.lostLast = Math.round(t.lost ?? 0); t.lost = 0;
    const crime = t.crime;
    const st = [...this.stations.values()].find((s) => s.towns.includes(t.id));
    if (!st) return;
    if (crime > B.CRIME_THEFT_MIN && Math.random() < B.CRIME_THEFT_CHANCE * crime) {
      const cost = Math.round((B.THEFT_COST * (1 + Math.min(1, t.pop / 10_000)) * (0.6 + 0.8 * Math.random())) / 100) * 100;
      this.money -= cost; this.month.upkeep += cost; this.unposted -= cost;
      this.books.open.upkeep.theft = (this.books.open.upkeep.theft ?? 0) + cost;
      const what = [
        `Thieves broke into the freight shed at ${st.name} and made off with ${fmtMoney(cost)} of goods`,
        `Robbers held up a train outside ${t.name}: ${fmtMoney(cost)} taken from the express safe`,
        `The ticket office at ${st.name} was robbed of ${fmtMoney(cost)} overnight`,
        `Freight cars were broken open in the ${t.name} yard: ${fmtMoney(cost)} of cargo gone`,
      ][Math.floor(Math.random() * 4)];
      this.message(`${what}. ${c.police ? 'The police are on it, but hunger and idle hands keep the town restless.' : `Crime in ${t.name} is ${this.crimeLabel(crime)}.`}`, 'bad', { town: t.id });
    } else if (crime >= B.CRIME_WARN && this.day - (t.crimeWarned ?? -Infinity) >= B.ADVICE_EVERY) {
      t.crimeWarned = this.day;
      this.message(`Crime is ${this.crimeLabel(crime)} in ${t.name}: it cost you ${fmtMoney(t.lostLast)} there last month. ${this.crimeFix(t, c)}.`, 'bad', { town: t.id });
    }
  }
  /** A word for how bad crime is. */
  crimeLabel(c: number): string { return c < 0.1 ? 'low' : c < 0.25 ? 'rising' : c < 0.5 ? 'high' : 'rampant'; }
  /** What would bring a town's crime down, most effective first. */
  crimeFix(t: Town, c = this.crimeCauses(t), skipFood = false): string {
    const out: string[] = [];
    if (c.hunger > 0.2 && !skipFood) out.push('feed its newcomers (a food plant, a market garden at its edge, or food by train)');
    if (c.idle > 0.01) out.push('find its idle workers jobs (busy plants hire them)');
    if (!c.police && this.year() >= (B.industryById('police').year ?? 0)) out.push('build a police station');
    return out.length ? `To bring it down: ${out.join('; ')}` : 'It will ease as the town settles';
  }

  // ----------------------------------------------------------- rivals

  /**
   * Money between companies for goods: the player (undefined) or a rival (its id) pays the other.
   * Goods the player buys go down as supplies; goods it sells, as goods sold.
   */
  private payBetween(payer: number | undefined, payee: number | undefined, amount: number) {
    if (payer === payee || amount <= 0) return;
    if (payer === undefined) {
      this.money -= amount; this.month.upkeep += amount; this.unposted -= amount;
      const u = this.books.open.upkeep; u.supplies = (u.supplies ?? 0) + amount;
    } else this.rivals.debit(payer, amount);
    if (payee === undefined) {
      this.money += amount; this.month.income += amount; this.unposted += amount;
      this.books.open.goods = (this.books.open.goods ?? 0) + amount;
    } else this.rivals.credit(payee, amount);
  }

  /**
   * A rival's train loads freight at one of its stations, from the farms, mines and plants there
   * (whoever owns them): it buys the goods from their owner. Returns how much it got.
   */
  takeFreight(st: Station, cargo: B.Cargo, room: number, buyer: number): number {
    const farms = this.freightSources(st, cargo);
    const stored = farms.reduce((a, f) => a + this.sourceStock(f, cargo), 0);
    const n = Math.min(room, stored);
    if (n <= 0) return 0;
    const price = B.CARGO[cargo].price;
    for (const f of farms) {
      const take = (n * this.sourceStock(f, cargo)) / stored;
      if (take <= 0) continue;
      if (madeInTown(cargo)) { f.out = (f.out ?? 0) - take; f.month.shipped = (f.month.shipped ?? 0) + take; }
      else { f.stock -= take; f.month.rail += take; }
      if (f.owner !== buyer) { f.income += take * price; this.payBetween(buyer, f.owner, take * price); this.bookIndustry(f, take * price, 0); }
    }
    return n;
  }

  /** A rival's train unloads freight: into the plants (their owners pay for it) and stores here, the rest sold off. */
  deliverFor(rival: number, st: Station, cargo: B.Cargo, n: number, from: number): number {
    this.acct = rival;
    try {
      const left = this.deliver(st, cargo, n, from);
      if (left > 1e-6) this.sellSurplus(st, cargo, left);
    } finally { this.acct = undefined; }
    return 0;
  }

  /** A rival's passengers off at its station: some of them for the theatres and arenas in town (whoever owns them). */
  admitRivalPassengers(st: Station, n: number) { this.admitVisitors(st, n, 0); }

  /** What a rival's farm or plant costs it to run a month. */
  industryUpkeep(ind: Industry): number { return Math.round(upkeepOf(ind)); }
  industryValue(ind: Industry): number { return builtCost(ind); }

  /** A rival's farm or plant closes (it went bust, and nobody bought it). */
  removeIndustryQuietly(id: number) {
    if (!this.industries.delete(id)) return;
    this.emit({ type: 'industryRemoved', id });
  }

  /** The player buys a rival out: its track, stations, trains and industries become the company's. */
  absorbRival(r: Rival, price: number) {
    this.spend(price, 'rivals');
    const nodes = new Map<number, number>();
    for (const n of r.net.nodes.values()) nodes.set(n.id, this.net.addNode(n.x, n.y, n.z).id);
    for (const e of r.net.edges.values()) {
      const made = this.net.addEdge(nodes.get(e.a)!, nodes.get(e.b)!, e.pts.map((p) => p.clone()), e.cost, e.bridges.map((b) => ({ ...b })), (e.tunnels ?? []).map((t) => ({ ...t })));
      made.built = made.id; made.laid = e.laid ?? this.day;
      this.emit({ type: 'edgeAdded', edge: made });
    }
    const stations = new Map<number, number>();
    for (const s of r.stations.values()) {
      const st = this.placeStation(nodes.get(s.nodeId)!, false, this.stationName(s.x, s.z, false));
      stations.set(s.id, st.id);
    }
    this.netChanged();
    let trains = 0;
    for (const t of r.trains.values()) {
      const line = r.lines.find((l) => l.id === t.line);
      const stops = (line?.stops ?? []).map((id) => stations.get(id)).filter((id): id is number => id !== undefined);
      if (stops.length < 2) continue;
      if (this.buyTrain(stops, t.engine, t.consist, [], '', true)) trains++;
    }
    let inds = 0;
    for (const ind of this.industries.values()) if (ind.owner === r.id) { delete ind.owner; inds++; this.books.industries ??= {}; this.books.industries[ind.id] = { name: this.industryName(ind) }; }
    const miles = [...r.net.edges.values()].reduce((a, e) => a + e.len, 0);
    this.message(`You have bought out ${r.name} for ${fmtMoney(price)}: ${Math.round(miles)} mi of track, ${r.stations.size} station${r.stations.size === 1 ? '' : 's'}, ${trains} train${trains === 1 ? '' : 's'}${inds ? ` and ${inds} farm${inds === 1 ? '' : 's'} and plant${inds === 1 ? '' : 's'}` : ''} are now yours`, 'good');
  }

  /** The nearest town to a spot. */
  nearestTown(x: number, z: number): Town | undefined {
    return [...this.world.towns].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
  }

  private discover(year: number) {
    const found = this.world.deposits.filter((d) => d.foundYear === year);
    for (const d of found) this.message(`${RESOURCES[d.kind].name} struck near ${this.nearestTown(d.x, d.z)?.name ?? 'the frontier'}! It will be worth carrying once industry needs it.`, 'good');
    if (found.length) this.emit({ type: 'deposits' });
  }

  private yearEnd(year: number) {
    const of = (y: number) => this.books.months.filter((m) => Math.floor(m.i / 12) === y);
    const now = addUp(of(year));
    if (now.income === 0 && now.expenses === 0) return;
    const before = of(year - 1).length ? addUp(of(year - 1)) : null;
    const best = [...now.trains].sort((a, b) => b[1].profit - a[1].profit)[0];
    const name = best ? this.books.trains[best[0]]?.name : undefined;
    const change = before ? ` (${now.profit >= before.profit ? 'up' : 'down'} ${fmtMoney(Math.abs(now.profit - before.profit))} on ${B.START_YEAR + year - 1})` : '';
    const star = best && name && best[1].profit > 0 ? ` Best train: ${name}, ${fmtMoney(best[1].profit)} profit.` : '';
    this.message(`${B.START_YEAR + year} closed with a ${now.profit >= 0 ? 'profit' : 'loss'} of ${fmtMoney(Math.abs(now.profit))}${change}.${star} Click your balance for the full report.`, now.profit >= 0 ? 'good' : 'info');
  }

  /** A train's running costs in a typical month: at last month's mileage (or a fair guess for a new train). */
  trainUpkeep(t: Train) {
    const { eng, cars } = this.trainCosts(t, t.lastRun?.miles ?? B.TYPICAL_MILES);
    return eng + cars;
  }

  bridgeUpkeep(): number {
    let u = 0;
    for (const e of this.net.edges.values()) for (const br of e.bridges) u += bridgeLength(br) * B.bridgeById(br.type).upkeep * (e.double ? 1.6 : 1);
    return u;
  }

  tunnelUpkeep(): number {
    let u = 0;
    for (const e of this.net.edges.values()) for (const t of e.tunnels ?? []) u += tunnelLength(t) * B.TUNNEL_UPKEEP * (e.double ? 1.6 : 1);
    return u;
  }

  /** How much dearer running costs are at this game's difficulty (1 for dev and test games). */
  costScale(): number { return B.startById(this.start)?.costs ?? 1; }

  /** Years since a train's engine was built or overhauled. */
  engineAge(t: Train): number { return Math.max(0, this.day - (t.serviced ?? 0)) / B.DAYS_PER_YEAR; }
  /**
   * How an engine is doing, as a traffic light: good until it starts to wear, then due an
   * overhaul, then overdue once it can break down.
   */
  engineCondition(t: Train): { level: 'good' | 'due' | 'overdue'; label: string } {
    const age = this.engineAge(t);
    if (age >= B.BREAKDOWN_FROM) return { level: 'overdue', label: 'Overhaul now: it may break down' };
    if (age >= B.ENGINE_WEAR_FROM) return { level: 'due', label: `Wearing: overhaul before ${B.BREAKDOWN_FROM} years` };
    return { level: 'good', label: 'In good order' };
  }

  /** Years since a stretch of track was laid or relaid. */
  trackAge(e: TEdge): number { return Math.max(0, this.day - (e.laid ?? this.day)) / B.DAYS_PER_YEAR; }

  /** A train's running costs this month so far: its engine (worn engines cost more) and its cars, standing and by the mile. */
  trainCosts(t: Train, miles = t.runMi ?? 0): { eng: number; cars: number; miles: number } {
    const k = this.costScale(), e = B.engineById(t.engine);
    const eng = Math.round((e.upkeep + e.perMile * miles) * B.engineWear(this.engineAge(t)) * k);
    const cars = Math.round((t.consist.reduce((a, c) => a + B.carById(c).upkeep, 0) + B.CAR_PER_MILE * miles * t.consist.length) * k);
    return { eng, cars, miles };
  }

  /** Track maintenance for a month: older track costs more to keep up. */
  trackUpkeep(): number {
    const k = this.costScale();
    let sum = 0;
    for (const e of this.net.edges.values()) {
      e.laid ??= this.day; // laid since the last month's end
      sum += e.len * B.TRACK_MAINT * B.trackWear(this.trackAge(e)) * k;
    }
    return sum;
  }

  /** Track old enough to wear: how many miles, and what relaying it all would cost. */
  relayQuote(): { miles: number; cost: number; extra: number } {
    let miles = 0, cost = 0, base = 0, worn = 0;
    for (const e of this.net.edges.values()) {
      const w = B.trackWear(this.trackAge(e));
      base += e.len; worn += e.len * w;
      if (this.trackAge(e) < B.TRACK_WEAR_FROM) continue;
      const len = e.len * (e.double ? 2 : 1);
      miles += len; cost += len * B.TRACK_PER_UNIT * B.RELAY_SHARE;
    }
    return { miles, cost: Math.round(cost / 500) * 500, extra: base ? worn / base - 1 : 0 };
  }

  /** Relay all the worn track: new rails and ties on the old bed, as good as new. */
  relayTrack(): boolean {
    const q = this.relayQuote();
    if (q.miles <= 0) { this.message('No track is old enough to need relaying yet', 'info'); return false; }
    if (this.money < q.cost) { this.message(`Not enough money (${fmtMoney(q.cost)} needed)`, 'bad'); return false; }
    for (const e of this.net.edges.values()) if (this.trackAge(e) >= B.TRACK_WEAR_FROM) e.laid = this.day;
    this.spend(q.cost, 'track');
    this.message(`${q.miles.toFixed(0)} miles of track relaid for ${fmtMoney(q.cost)}: maintenance is back to the price of new track`, 'good');
    return true;
  }

  /** What an overhaul of this train's engine costs. */
  overhaulCost(t: Train): number { return Math.round((B.engineById(t.engine).cost * B.OVERHAUL_COST) / 500) * 500; }

  /** Overhaul a train's engine: now if it stands at a station, else at its next stop. */
  overhaulEngine(id: number): boolean {
    const t = this.trains.get(id);
    if (!t || t.overhaul || t.shop) return false;
    const cost = this.overhaulCost(t);
    if (this.money < cost) { this.message(`Not enough money (${fmtMoney(cost)} needed)`, 'bad'); return false; }
    this.spend(cost, 'trains');
    if (t.state === 'loading') this.intoShops(t, 'overhaul');
    else { t.overhaul = true; this.message(`${t.name} will go into the shops for an overhaul at its next station`, 'info'); }
    this.emit({ type: 'trainChanged', train: t });
    return true;
  }

  private intoShops(t: Train, why: 'overhaul' | 'breakdown') {
    t.shop = { until: this.day + (why === 'overhaul' ? B.OVERHAUL_DAYS : B.BREAKDOWN_DAYS), why };
    if (why === 'overhaul') t.serviced = this.day;
  }

  trackLength(): number {
    let l = 0;
    for (const e of this.net.edges.values()) l += e.len;
    return l;
  }

  private monthEnd() {
    // Running costs, kind by kind and train by train.
    const page = this.books.open;
    const u = page.upkeep;
    const k = this.costScale();
    const track = Math.round(this.trackUpkeep()), bridges = Math.round(this.bridgeUpkeep() * k), tunnels = Math.round(this.tunnelUpkeep() * k);
    let stations = 0;
    for (const st of this.stations.values()) stations += Math.round((st.freight ? B.FREIGHT_STOP_MAINT : B.STATION_MAINT) * k);
    u.track += track; u.bridges += bridges; u.tunnels = (u.tunnels ?? 0) + tunnels; u.stations += stations;
    let upkeep = track + bridges + tunnels + stations;
    for (const t of this.trains.values()) {
      const run = this.trainCosts(t), { eng, cars, miles } = run;
      t.runMi = 0; t.lastRun = { miles, cost: eng + cars };
      u.engines += eng; u.cars += cars; upkeep += eng + cars;
      const row = (page.trains[t.id] ??= { fares: 0, upkeep: 0 });
      row.upkeep += eng + cars;
      // Split by what each car carries: its own upkeep, and the engine's shared by car.
      // General cars that carried nothing this month (running back empty, say) go down to what they last carried.
      const flex = { ...(t.flexLast ?? {}), ...(row.flex ?? {}) };
      t.flexLast = flex;
      for (const [load, cost] of this.upkeepByLoad(t, flex, run)) {
        const by = ((row.by ??= {})[load] ??= { fares: 0, upkeep: 0 });
        by.upkeep += cost;
      }
    }
    // Farms and plants: running costs, the month's record, and plants that are busy expand.
    for (const ind of this.industries.values()) {
      const ty = typeOf(ind);
      // (A rival's: it pays its own, at the month's end of its books.)
      const up = ind.owner !== undefined ? 0 : Math.round(upkeepOf(ind) * k);
      u.industries = (u.industries ?? 0) + up; upkeep += up;
      ind.costs += ind.owner !== undefined ? this.industryUpkeep(ind) : up; this.bookIndustry(ind, 0, up);
      if (isCivic(ind)) {
        ind.use = 1;
      } else if (isVenue(ind)) {
        // How full its seats were: visitors over seats (its first month, over the part it was open).
        const open = !ind.history.length && ind.opened !== undefined ? clamp((this.day - ind.opened) / 30, 0.1, 1) : 1;
        const fill = Math.min(1, ind.month.made / Math.max(1, ind.rate * open));
        ind.use = ind.history.length ? ind.use * 0.5 + fill * 0.5 : fill;
      } else if (!isFarm(ind)) {
        const busy = ind.month.made / Math.max(1, ind.rate);
        // Gas and power: judged by how much of what the town wanted it supplied (it burns no more).
        const fill = B.isEnergy(ty.product) ? Math.min(1, ind.month.made / Math.max(1, Math.min(ind.rate, this.energyTarget(ind)))) : busy;
        ind.use = ind.history.length ? ind.use * 0.5 + fill * 0.5 : fill;
        const base = baseRate(ind);
        if (busy >= B.PLANT_BUSY && ind.rate < base * B.PLANT_MAX_GROWTH) {
          ind.rate = Math.min(base * B.PLANT_MAX_GROWTH, ind.rate * (1 + B.PLANT_EXPAND));
        } else if (ind.use < 0.4 && ind.rate > base) ind.rate = Math.max(base, ind.rate * 0.98);
      }
      ind.history.push(ind.month);
      addMonth((ind.total ??= emptyMonth()), ind.month); ind.months = (ind.months ?? 0) + 1;
      if (ind.history.length > 24) ind.history.shift();
      ind.month = emptyMonth();
      ind.lastIncome = ind.income; ind.lastCosts = ind.costs;
      ind.income = 0; ind.costs = 0;
    }
    // Interest on what is owed.
    const interest = Math.round((this.debt * this.interestRate()) / 12);
    page.interest = (page.interest ?? 0) + interest;
    upkeep += interest;
    this.money -= upkeep; this.unposted = 0;
    this.month.upkeep += upkeep;
    page.cash = this.money;
    page.debt = this.debt;
    page.worth = this.netWorth();
    if (this.money < 0) this.message(this.debt + B.LOAN_STEP <= this.creditLimit()
      ? `${this.company} is overdrawn: borrow from the bank in the finance report (F) to cover it`
      : `${this.company} is overdrawn and the bank will lend no more: sell trains or track you can spare`, 'bad');
    let paperYear: number | null = null;
    this.books.months.push(page);
    this.books.open = newMonth(page.i + 1, this.money);
    this.rivals.monthEnd();
    if (this.books.open.i % 12 === 0) {
      this.yearEnd(Math.floor(page.i / 12));
      paperYear = B.START_YEAR + Math.floor(page.i / 12);
      const year = B.START_YEAR + this.books.open.i / 12;
      this.discover(year);
      for (const ty of B.INDUSTRIES) if (ty.year === year) this.message(`${year}: the ${ty.name.toLowerCase()} has arrived! ${ty.blurb.split('.')[0]}. Build one with ${ty.makes ? 'Commodities (C)' : 'Industry (I)'}.`, 'good');
    }
    this.lastMonth = this.month;
    this.month = { income: 0, upkeep: 0, build: 0 };

    // Without industry, towns don't really grow: people just move about, so each town wanders a
    // few percent around its base size. (Industries will raise the base when they arrive.)
    const jobs = this.townJobs();
    const shows = new Map<number, number>();
    for (const ind of this.industries.values()) {
      const v = venueOf(ind);
      if (v && ind.town !== undefined) shows.set(ind.town, (shows.get(ind.town) ?? 0) + B.VENUE_GROWTH * v.draw * clamp(ind.use ?? 0, 0, 1));
    }
    for (const t of this.world.towns) {
      // How well supplied it was with each good (this sets next month's prices).
      for (const g of MARKETS) {
        const want = this.townWant(t, g);
        if (want > 0) (t.supply ??= {})[g] = (this.townHas(t, g) + (t.extra?.[g] ?? 0)) / want;
      }
      // Well-fed towns grow: food from their own mills and packing plants, and brought in by train, against what they eat.
      t.fed = Math.min(B.FOOD_KEEP, (t.eaten ?? 0) / Math.max(1, this.foodNeed(t)));
      const rail = (t.eaten ?? 0) > 0 ? Math.min(1, (t.railFood ?? 0) / t.eaten!) : 0;
      t.eaten = 0; t.railFood = 0;
      // Fed: up to TOWN_GROWTH a month at 100%; food to spare adds a slower TOWN_GROWTH_SPARE.
      const gFood = t.fed > 0.4 ? B.TOWN_GROWTH * clamp((t.fed - 0.4) / 0.6, 0, 1) : 0;
      const gSpare = t.fed > 0.4 ? B.TOWN_GROWTH_SPARE * clamp((t.fed - 1) / (B.FOOD_KEEP - 1), 0, 1) : 0;
      let growth = gFood + gSpare;
      const popWas = t.pop, baseWas = t.base ?? t.pop;
      // Energy: gas and power against what it uses; a lit town grows faster (more so if well fed).
      const need = Math.max(1, this.energyNeed(t));
      // Lamp oil lights it as gas does: the two together up to GAS_SHARE of what it uses.
      const gasHad = this.townHas(t, 'gas'), lampHad = Math.min(this.townHas(t, 'lampoil'), Math.max(0, need * B.GAS_SHARE - gasHad));
      t.energy = { gas: gasHad / need, power: this.townHas(t, 'power') / need, lamp: lampHad / need };
      t.got = undefined; t.extra = undefined;
      const lit = Math.min(1, t.energy.gas + t.energy.power + (t.energy.lamp ?? 0));
      const gEnergy = lit > 0 ? B.ENERGY_GROWTH * lit * (0.5 + 0.5 * Math.min(1, t.fed)) : 0;
      growth += gEnergy;
      // Steel to build with: a town that gets what it wants builds and grows (half as fast if hungry).
      const steelWant = this.townWant(t, 'steel');
      const built = steelWant > 0 ? Math.min(1, t.supply?.steel ?? 0) : 0;
      const gBuild = B.STEEL_GROWTH * built * (0.5 + 0.5 * Math.min(1, t.fed));
      // Shows: people like to live where there's a theatre or an arena.
      const gShows = Math.min(B.VENUE_GROWTH_MAX, shows.get(t.id) ?? 0);
      growth += gBuild + gShows;
      // Jobs: workers come to fill them, slowly to a hungry town, faster as it is fed.
      t.jobs = Math.round(jobs.get(t.id) ?? 0);
      const open = Math.max(0, t.jobs - (t.hired ?? 0));
      const fedK = B.JOB_UNFED + (1 - B.JOB_UNFED) * clamp((t.fed - B.JOB_FED_MIN) / (B.JOB_FED_FULL - B.JOB_FED_MIN), 0, 1);
      const came = Math.round(Math.min(open, baseWas * B.JOB_GROWTH) * fedK);
      if (came > 0) t.hired = (t.hired ?? 0) + came;
      if (growth > 0 || came > 0) t.base = Math.round((t.base ?? t.pop) * (1 + growth)) + came;
      const shock = (Math.random() + Math.random() + Math.random() - 1.5) * 0.02; // roughly ±1%/month
      t.drift = clamp((t.drift ?? 0) * 0.8 + shock, -B.TOWN_DRIFT_MAX, B.TOWN_DRIFT_MAX);
      t.pop = Math.round((t.base ?? t.pop) * (1 + t.drift));
      t.radius = townRadius(t.pop);
      (t.history ??= []).push(t.pop);
      this.updateCrime(t);
      // Why: what each cause added to its settled size; the rest is people moving about.
      const food = Math.round(baseWas * gFood), spare = Math.round(baseWas * gSpare), energy = Math.round(baseWas * gEnergy);
      const build = Math.round(baseWas * gBuild), show = Math.round(baseWas * gShows);
      const why = (t.why ??= []);
      while (why.length < t.history.length - 2) why.push(null);
      why.push({ food, spare, energy, jobs: came, build, shows: show, moved: t.pop - popWas - food - spare - energy - came - build - show, fed: r2(t.fed), rail: r2(rail), lit: r2(lit) });
    }
    this.adviseTowns();
    // The year-end paper, once the towns have grown: shown once, then gone.
    if (paperYear !== null) { this.lastPaper = yearPaper(this, paperYear); this.emit({ type: 'newspaper', paper: this.lastPaper }); }
    this.emit({ type: 'towns' });
    if (this.industries.size) this.emit({ type: 'industries' });
    this.emit({ type: 'monthEnd' });
    if (this.lastMonth.income > 0 || upkeep > 0) {
      const net = this.lastMonth.income - upkeep;
      this.message(`Month closed: income ${fmtMoney(this.lastMonth.income)}, upkeep ${fmtMoney(upkeep)} (net ${fmtMoney(net)})`, net >= 0 ? 'good' : 'info');
    }
  }
}
