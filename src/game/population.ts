import type { Town, Growth } from '../world/worldgen';
import type { Game } from './game';

/**
 * Population over time, and why it changed: summed from each town's monthly history and the
 * growth record kept beside it. Towns founded at different times (land bought later) line up
 * from the end: the last entry of every history is the end of last month.
 */

export type PopPeriod = 'lastMonth' | 'year' | 'all';
export const POP_PERIODS: { id: PopPeriod; label: string }[] = [
  { id: 'lastMonth', label: 'Last month' },
  { id: 'year', label: 'Last 12 months' },
  { id: 'all', label: 'All time' },
];

/** What a change in population is made of (people). */
export interface Causes {
  /** Fed by food brought in by your trains (its share of the growth from being fed). */
  rail: number;
  /** Fed by mills and plants in town. */
  local: number;
  /** Gas and power. */
  energy: number;
  /** Workers who came for jobs at plants and nearby farms. */
  jobs: number;
  /** Steel to build with. */
  build: number;
  /** Settlers drawn by theatres and arenas. */
  shows: number;
  /** People moving in and out: the wander about a town's settled size. */
  moved: number;
  /** Months with no record (saves from before records were kept). */
  unknown: number;
}
export const CAUSES: { key: keyof Causes; label: string; tip: string }[] = [
  { key: 'rail', label: 'Food brought by your trains', tip: 'A fed town grows, faster with food to spare. This is the share of that growth from food your trains delivered to its stores.' },
  { key: 'local', label: 'Food from mills and plants in town', tip: 'The share of the growth from being fed that came from mills and packing plants in the town itself.' },
  { key: 'energy', label: 'Gas and power', tip: 'A town lit by gas or power grows faster, more so if it is well fed.' },
  { key: 'jobs', label: 'Jobs at plants and farms', tip: 'Busy plants in town, and the farms, mines and wells nearest it, need workers. A town with jobs open grows to fill them, faster when it is fed.' },
  { key: 'build', label: 'Steel to build with', tip: 'A town that gets the steel it wants builds, and grows a little faster.' },
  { key: 'shows', label: 'Theatres and arenas', tip: 'People like to live where there is a show: a busy theatre or arena draws settlers to its town.' },
  { key: 'moved', label: 'People moving in and out', tip: 'Each town wanders a few percent around its settled size as people come and go. It evens out over time.' },
  { key: 'unknown', label: 'Before records were kept', tip: 'Change in months saved before the game kept growth records.' },
];

export interface TownGrowth {
  town: Town;
  now: number;
  then: number;
  change: number;
  /** Founded (on land bought) within the period: then is its founding size. */
  isNew: boolean;
  causes: Causes;
  /** Average over the period of how well fed it was (1 = fully), and of the share by train. */
  fed: number;
  railShare: number;
  lit: number;
  /** Passenger stations serving it. */
  stations: string[];
}

export interface PopSummary {
  months: number;
  now: number;
  then: number;
  change: number;
  /** People in towns founded within the period (on land you bought), at their founding. */
  founded: number;
  causes: Causes;
  towns: TownGrowth[];
}

const zero = (): Causes => ({ rail: 0, local: 0, energy: 0, jobs: 0, build: 0, shows: 0, moved: 0, unknown: 0 });

/** Months of history the longest-lived town has. */
export function historyMonths(towns: Town[]): number {
  return Math.max(0, ...towns.map((t) => (t.history?.length ?? 1) - 1));
}

export function periodMonths(towns: Town[], p: PopPeriod): number {
  const all = historyMonths(towns);
  return p === 'lastMonth' ? Math.min(1, all) : p === 'year' ? Math.min(12, all) : all;
}

/** Passenger stations serving each town (freight stops serve none), by town id. */
export function townStations(game: Game): Map<number, string[]> {
  const m = new Map<number, string[]>();
  for (const s of game.stations.values()) {
    if (s.freight) continue;
    for (const id of s.towns) { const l = m.get(id) ?? []; l.push(s.name); m.set(id, l); }
  }
  return m;
}

/** One town's change over the last `months` months. */
export function townGrowth(t: Town, months: number, stations: string[] = []): TownGrowth {
  const h = t.history ?? [t.pop];
  const len = h.length;
  const isNew = len - 1 < months;
  const then = h[Math.max(0, len - 1 - months)];
  const now = h[len - 1];
  const causes = zero();
  let fed = 0, rail = 0, lit = 0, n = 0;
  const why = t.why ?? [];
  for (let k = Math.max(1, len - months); k < len; k++) {
    const w: Growth | null | undefined = why[k - 1];
    if (!w) { causes.unknown += h[k] - h[k - 1]; continue; }
    const fedBy = w.food + w.spare;
    causes.rail += fedBy * w.rail;
    causes.local += fedBy * (1 - w.rail);
    causes.energy += w.energy;
    causes.jobs += w.jobs ?? 0;
    causes.build += w.build ?? 0;
    causes.shows += w.shows ?? 0;
    causes.moved += w.moved;
    fed += w.fed; rail += w.rail; lit += w.lit; n++;
  }
  // Whole people: round the food split so the parts still add up to the change.
  const fedBy = Math.round(causes.rail + causes.local);
  causes.rail = Math.round(causes.rail); causes.local = fedBy - causes.rail;
  return { town: t, now, then, change: now - then, isNew, causes, fed: n ? fed / n : 0, railShare: n ? rail / n : 0, lit: n ? lit / n : 0, stations };
}

export function popSummary(game: Game, p: PopPeriod): PopSummary {
  const towns = game.world.towns;
  const months = periodMonths(towns, p);
  const st = townStations(game);
  const rows = towns.map((t) => townGrowth(t, months, st.get(t.id) ?? []));
  const causes = zero();
  let now = 0, then = 0, founded = 0;
  for (const r of rows) {
    now += r.now;
    if (r.isNew) founded += r.then; else then += r.then;
    for (const c of CAUSES) causes[c.key] += r.causes[c.key];
  }
  return { months, now, then, change: now - then, founded, causes, towns: rows };
}

/**
 * Total population at the end of each month (oldest first, the last is the end of last month),
 * of all towns and of the towns your passenger stations serve now. Towns not yet founded add
 * nothing to the months before.
 */
export function popSeries(game: Game): { all: number[]; served: number[] } {
  const towns = game.world.towns;
  const n = historyMonths(towns) + 1;
  const all = new Array<number>(n).fill(0), served = new Array<number>(n).fill(0);
  const st = townStations(game);
  for (const t of towns) {
    const h = t.history ?? [t.pop];
    const on = st.has(t.id);
    for (let k = 0; k < h.length; k++) {
      const i = n - h.length + k;
      all[i] += h[k];
      if (on) served[i] += h[k];
    }
  }
  return { all, served };
}

/** The main reasons for a town's change, biggest first: e.g. "Food by your trains +120". */
export function mainCauses(c: Causes, max = 2): { key: keyof Causes; label: string; v: number }[] {
  const short: Record<keyof Causes, string> = { rail: 'Food by train', local: 'Food from town plants', energy: 'Gas and power', jobs: 'Jobs', build: 'Steel building', shows: 'Shows', moved: 'People moving', unknown: 'Unrecorded' };
  return (Object.keys(short) as (keyof Causes)[])
    .map((key) => ({ key, label: short[key], v: c[key] }))
    .filter((x) => x.v !== 0)
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .slice(0, max);
}
