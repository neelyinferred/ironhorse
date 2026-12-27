import { newBooks, type Books } from './finance';
import * as B from './balance';
import { carveEdge } from './grading';
import * as THREE from 'three';
import type { MapConfig } from '../world/regions';
import { townRadius, type Town } from '../world/worldgen';
import type { TileKind } from '../world/expand';
import { sumMonths, type Industry } from './industry';
import { LIVERIES, type Game, type Station, type Train } from './game';
import type { Leg, TEdge, TNode } from './track';
import type { SavedRival } from './rivals';

/**
 * Saved games. The map itself is not stored: it is regenerated from its config (seed and
 * settings), and only what the player changed is saved on top: track, stations, trains,
 * money, the date and town populations.
 */

const VERSION = 1;
const PREFIX = 'ironhorse.';
export const SLOTS = ['auto', '1', '2', '3'] as const;
export type Slot = (typeof SLOTS)[number];

export interface SaveMeta {
  slot: Slot;
  company: string;
  map: string;
  date: string;
  money: number;
  trains: number;
  savedAt: number; // ms since epoch
}

export interface SaveData {
  v: number;
  /** How big a unit of raw goods is (B.RAW_SCALE); missing in saves from before they grew. */
  units?: number;
  meta: SaveMeta;
  config: MapConfig;
  company: string;
  game: { orders?: unknown[]; survey?: Game['survey']; money: number; debt?: number; start?: string; day: number; speed: number; month: Game['month']; lastMonth: Game['month']; nextId: number; trainNo: number; books?: Books; notices?: Game['notices']; lastPaper?: Game['lastPaper'] };
  towns: { pop: number; base: number; drift: number; history: number[]; fed?: number; eaten?: number; got?: Town['got']; energy?: Town['energy']; extra?: Town['extra']; supply?: Town['supply']; railFood?: number; hired?: number; jobs?: number; advised?: number; crime?: number; lost?: number; lostLast?: number; crimeWarned?: number; why?: Town['why'] }[];
  industries?: Industry[];
  /** Land bought, in order (replayed before the towns are restored). */
  bought?: { tx: number; tz: number; kind: string }[];
  net: { nextId: number; nodes: TNode[]; edges: SavedEdge[]; splitFrom: [number, [number, number]][] };
  stations: (Omit<Station, 'dir'> & { dir: [number, number] })[];
  trains: (Omit<Train, 'leg' | 'runs' | 'held' | 'gates'> & { leg: SavedLeg | null })[];
  /** Rival railroads. */
  rivals?: SavedRival[];
}

type SavedEdge = Omit<TEdge, 'pts' | 'len' | 'maxSlope' | 'tunnels'> & { pts: number[]; tunnels?: TEdge['tunnels'] };
type SavedLeg = Omit<Leg, 'pts' | 'limit'> & { pts: number[]; limit: (number | null)[] };

// Points are stored as flat, rounded number lists to keep saves small.
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const packPts = (pts: THREE.Vector3[]) => pts.flatMap((p) => [r4(p.x), r4(p.y), r4(p.z)]);
const unpackPts = (a: number[]) => {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i + 2 < a.length; i += 3) out.push(new THREE.Vector3(a[i], a[i + 1], a[i + 2]));
  return out;
};
const packLeg = (l: Leg): SavedLeg => ({ ...l, pts: packPts(l.pts), limit: l.limit.map((v) => (Number.isFinite(v) ? v : null)) });
const unpackLeg = (l: SavedLeg): Leg => ({ ...l, pts: unpackPts(l.pts), limit: l.limit.map((v) => v ?? Infinity) });

export function serialize(game: Game, slot: Slot): SaveData {
  const meta: SaveMeta = {
    slot, company: game.company, map: game.world.name, date: game.dateLabel(),
    money: Math.round(game.money), trains: game.trains.size, savedAt: Date.now(),
  };
  return {
    v: VERSION,
    units: B.RAW_SCALE,
    meta,
    config: game.world.config,
    company: game.company,
    game: { survey: structuredClone(game.survey), money: game.money, debt: game.debt, start: game.start, day: game.day, speed: game.speed, month: { ...game.month }, lastMonth: { ...game.lastMonth }, nextId: game.nextId, trainNo: game.trainNo, books: structuredClone(game.books), notices: structuredClone(game.notices), lastPaper: structuredClone(game.lastPaper) },
    bought: game.world.bought.map((b) => ({ ...b })),
    towns: game.world.towns.map((t) => ({ pop: t.pop, base: t.base ?? t.pop, drift: t.drift ?? 0, history: t.history ?? [t.pop], fed: t.fed, eaten: t.eaten, got: t.got ? { ...t.got } : undefined, energy: t.energy, extra: t.extra ? { ...t.extra } : undefined, supply: t.supply ? { ...t.supply } : undefined, railFood: t.railFood, hired: t.hired, jobs: t.jobs, advised: t.advised, crime: t.crime, lost: t.lost, lostLast: t.lostLast, crimeWarned: t.crimeWarned, why: t.why?.map((w) => (w ? { ...w } : null)) })),
    industries: [...game.industries.values()].map((i) => structuredClone(i)),
    net: {
      nextId: game.net.nextId,
      nodes: [...game.net.nodes.values()].map((n) => ({ ...n, edges: n.edges.slice() })),
      edges: [...game.net.edges.values()].map((e) => ({
        id: e.id, a: e.a, b: e.b, cost: e.cost, double: e.double, ...(e.graded ? { graded: true } : {}), ...(e.cuts?.length ? { cuts: e.cuts.map((c) => ({ ...c })) } : {}), ...(e.built !== undefined ? { built: e.built } : {}), ...(e.laid !== undefined ? { laid: e.laid } : {}), bridges: e.bridges.map((b) => ({ ...b })), tunnels: (e.tunnels ?? []).map((t) => ({ ...t })), pts: packPts(e.pts),
      })),
      splitFrom: [...game.net.splitFrom.entries()],
    },
    stations: [...game.stations.values()].map((s) => ({ ...s, dir: [s.dir.x, s.dir.y] as [number, number], towns: s.towns.slice() })),
    trains: [...game.trains.values()].map((t) => {
      const { leg, runs: _runs, held: _held, gates: _gates, secs: _secs, secIdx: _secIdx, secHeld: _secHeld, ...rest } = t;
      const reach = _held.length ? Math.max(..._held.map((h) => h.sEnd)) : undefined;
      return { ...structuredClone(rest), reach, leg: leg ? packLeg(leg) : null };
    }),
    rivals: game.rivals.serialize(),
  };
}

/** Load a save into a freshly made Game (built from the save's config), before the view exists. */
export function restore(game: Game, d: SaveData) {
  const g = d.game;
  game.notices = structuredClone(g.notices ?? []); game.lastPaper = structuredClone(g.lastPaper ?? null);
  game.money = g.money; game.debt = g.debt ?? 0; game.survey = structuredClone(g.survey ?? null); game.start = g.start; game.day = g.day; game.speed = g.speed;
  game.month = { ...g.month }; game.lastMonth = { ...g.lastMonth };
  game.nextId = g.nextId; game.trainNo = g.trainNo;

  for (const b of d.bought ?? []) game.landAdded(b.tx, b.tz, b.kind as TileKind, true);
  d.towns.forEach((s, i) => {
    const t = game.world.towns[i];
    if (!t) return;
    t.pop = s.pop; t.base = s.base; t.drift = s.drift; t.history = s.history.slice(); t.fed = s.fed; t.eaten = s.eaten; t.got = s.got ? { ...s.got } : undefined; t.energy = s.energy; t.extra = s.extra ? { ...s.extra } : undefined; t.supply = s.supply ? { ...s.supply } : undefined; t.railFood = s.railFood; t.hired = s.hired; t.jobs = s.jobs; t.advised = s.advised; t.crime = s.crime; t.lost = s.lost; t.lostLast = s.lostLast; t.crimeWarned = s.crimeWarned; t.why = s.why?.map((w) => (w ? { ...w } : null));
    t.radius = townRadius(t.pop);
  });

  const net = game.net;
  net.nodes.clear(); net.edges.clear(); net.splitFrom.clear();
  for (const n of d.net.nodes) net.nodes.set(n.id, { ...n, edges: [] });
  net.nextId = d.net.nextId; // temporary ids from addEdge must not collide with saved ones
  for (const e of d.net.edges) {
    const made = net.addEdge(e.a, e.b, unpackPts(e.pts), e.cost, e.bridges.map((b) => ({ ...b })), (e.tunnels ?? []).map((t) => ({ ...t })));
    // addEdge hands out a fresh id: put the saved one back.
    net.edges.delete(made.id);
    made.id = e.id;
    made.double = e.double;
    if (e.graded) made.graded = true;
    if (e.cuts?.length) made.cuts = e.cuts.map((c) => ({ ...c }));
    made.built = e.built ?? e.id; // older saves: ids are close to building order
    made.laid = e.laid;
    net.edges.set(e.id, made);
  }
  // Rebuild node edge lists in the saved order (addEdge filled them with the temporary ids).
  for (const n of d.net.nodes) net.nodes.get(n.id)!.edges = n.edges.slice();
  for (const [k, v] of d.net.splitFrom) net.splitFrom.set(k, v);
  // The land is made afresh from its seed: cut and fill again where graded track was laid.
  // In building order, each leaving the ground under track already there alone, as it did when built.
  const all = [...net.edges.values()], when = (x: { built?: number; id: number }) => x.built ?? x.id;
  for (const e of all.filter((x) => x.graded).sort((a, b) => when(a) - when(b) || a.id - b.id)) carveEdge(game.world.hm, e, all.filter((x) => when(x) < when(e)));
  net.nextId = d.net.nextId;

  game.stations.clear();
  for (const s of d.stations) game.stations.set(s.id, { ...s, dir: new THREE.Vector2(s.dir[0], s.dir[1]), towns: s.towns.slice() });

  game.industries.clear();
  for (const i of d.industries ?? []) {
    const ind = structuredClone(i);
    // Saves from before running totals: start from the months it kept.
    if (!ind.total) { ind.total = sumMonths(ind.history); ind.months = ind.history.length; }
    game.industries.set(ind.id, ind);
  }
  // Saves from before jobs: the plants already there are staffed by the people already living there.
  if (d.towns.some((s) => s.hired === undefined)) {
    const jobs = game.townJobs();
    d.towns.forEach((s, i) => { const t = game.world.towns[i]; if (t && s.hired === undefined) t.hired = Math.round(jobs.get(t.id) ?? 0); });
  }

  game.trains.clear();
  for (const s of d.trains) {
    const t: Train = { ...structuredClone({ ...s, leg: null }), leg: s.leg ? unpackLeg(s.leg) : null, runs: [], runIdx: 0, held: [], gates: [], gateIdx: 0 };
    t.holds ??= [];
    // Saves from before passengers had destinations: everyone aboard rides to the next stop.
    if (!t.riders) t.riders = t.pax > 0 ? [{ to: t.target ?? t.stops[t.next % t.stops.length], n: t.pax, ride: 0 }] : [];
    t.alighting ??= 0;
    t.freight ??= [];
    t.pull ??= 0;
    t.turn ??= null;
    // Saves from before end-of-line turntables went: an engine partway round its train swaps ends instead.
    if (t.turn && (t.turn as { mode: string }).mode !== 'swap') t.turn = { mode: 'swap', days: t.dwell + B.SWAP_DAYS, dDep: t.turn.dDep, swapAt: t.dwell };
    t.onTime ??= 1;
    // Saves where a company's first train was given no colour (and its panel could not be drawn).
    if (typeof t.livery !== 'number') t.livery = LIVERIES[t.id % LIVERIES.length];
    t.readyAt ??= null;
    t.tripStart ??= null;
    // Saves from before general cars (furniture rode in boxcars built for it): set them to what's aboard.
    if (!t.carLoad) game.syncCars(t);
    game.trains.set(t.id, t);
  }
  // Saves from before the books were kept start them now, naming what the company already owns.
  if (g.books) game.books = structuredClone(g.books);
  else {
    game.books = newBooks(game.monthIndex(), game.money);
    for (const t of game.trains.values()) game.books.trains[t.id] = { name: t.name };
    for (const st of game.stations.values()) game.books.stations[st.id] = { name: st.name };
  }
  game.rivals.restore(d.rivals);
  if ((d.units ?? 1) !== B.RAW_SCALE) bigLots(game, B.RAW_SCALE / (d.units ?? 1));
  // The caller runs game.restored() once the view is listening, to rebuild signals and draw it all.
}

/**
 * A save from before raw goods came in bigger lots: k old units make one new one. Farms, mines and
 * plants keep their size in money and food (their rates and stocks shrink by k); loads aboard
 * trains, and the coal and timber towns have taken, likewise.
 */
function bigLots(game: Game, k: number) {
  const raw = (c: string) => (B.RAW as string[]).includes(c);
  for (const i of game.industries.values()) {
    const ty = B.industryById(i.kind);
    const input = ty.makes ?? ty.takes;
    if (!input || !raw(input)) continue;
    i.rate /= k; i.stock /= k;
    for (const c of Object.keys(i.extra ?? {}) as B.Cargo[]) i.extra![c]! /= k;
  }
  for (const t of game.trains.values()) for (const l of t.freight) if (raw(l.cargo)) l.n /= k;
  for (const t of game.world.towns) {
    for (const g of ['coal', 'timber'] as const) {
      if (t.got?.[g] !== undefined) t.got[g]! /= k;
      if (t.extra?.[g] !== undefined) t.extra[g]! /= k;
    }
  }
}

// --------------------------------------------------------------- storage

// Save bodies live in IndexedDB, gzipped: a browser gives a site's localStorage only about 5 MB in
// all, which a few big games fill, while IndexedDB may use a large share of the disk. Each slot's
// summary (company, date, money...) stays in localStorage, small and quick for the menus.
const DB = 'ironhorse', STORE = 'saves';
let dbOpen: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbOpen ??= new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => { dbOpen = null; rej(req.error); };
  }));
}
async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => res(req.result as T);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
const gzip = (text: string): Promise<Blob> => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
const gunzip = (b: Blob): Promise<string> => new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();

/** Saves from before IndexedDB: moved over, and out of localStorage (freeing its room), the first time saves are touched. */
let moved: Promise<void> | null = null;
function moveOldSaves(): Promise<void> {
  return (moved ??= (async () => {
    for (const slot of SLOTS) {
      const key = PREFIX + 'save.' + slot;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        await idb('readwrite', (st) => st.put(raw, slot)); // as it was (plain JSON): read back the same way
        localStorage.removeItem(key);
      } catch { /* left where it is: still readable from there */ }
    }
  })());
}

/** Save the game into a slot. Resolves false if it couldn't be stored. */
export async function writeSlot(game: Game, slot: Slot): Promise<boolean> {
  const data = serialize(game, slot);
  try {
    await moveOldSaves();
    const body = await gzip(JSON.stringify(data)); // before the transaction: it closes if left waiting
    await idb('readwrite', (st) => st.put(body, slot));
  } catch {
    try { await idb('readwrite', (st) => st.put(JSON.stringify(data), slot)); } // no compression here: plain
    catch { return false; } // storage full or turned off
  }
  try { localStorage.setItem(PREFIX + 'meta.' + slot, JSON.stringify(data.meta)); } catch { /* the save is safe; only its summary is missing */ }
  return true;
}

/** Read a slot's save (null: none, unreadable, or from an older version). */
export async function readSlot(slot: Slot): Promise<SaveData | null> {
  try {
    await moveOldSaves();
    let body: Blob | string | undefined;
    try { body = await idb<Blob | string | undefined>('readonly', (st) => st.get(slot)); } catch { body = undefined; }
    const raw = body === undefined ? localStorage.getItem(PREFIX + 'save.' + slot) : typeof body === 'string' ? body : await gunzip(body);
    if (!raw) return null;
    const d = JSON.parse(raw) as SaveData;
    return d.v === VERSION ? d : null;
  } catch {
    return null;
  }
}

export function slotMeta(slot: Slot): SaveMeta | null {
  try {
    const raw = localStorage.getItem(PREFIX + 'meta.' + slot);
    return raw ? (JSON.parse(raw) as SaveMeta) : null;
  } catch {
    return null;
  }
}

export function deleteSlot(slot: Slot) {
  localStorage.removeItem(PREFIX + 'save.' + slot);
  localStorage.removeItem(PREFIX + 'meta.' + slot);
  idb('readwrite', (st) => st.delete(slot)).catch(() => { /* nothing there */ });
}

/** The most recently saved slot, for "Continue". */
export function latestSlot(): SaveMeta | null {
  let best: SaveMeta | null = null;
  for (const s of SLOTS) { const m = slotMeta(s); if (m && (!best || m.savedAt > best.savedAt)) best = m; }
  return best;
}

/** Ask the next page load to open a save (loading in-game reloads the page for a clean start). */
export function queueLoad(slot: Slot) { sessionStorage.setItem(PREFIX + 'load', slot); }
export function takeQueuedLoad(): Slot | null {
  const s = sessionStorage.getItem(PREFIX + 'load') as Slot | null;
  sessionStorage.removeItem(PREFIX + 'load');
  return s && (SLOTS as readonly string[]).includes(s) ? s : null;
}
