/**
 * The company's books: one page per month, kept from the start of the game. Each page has the
 * cash at the month's end and where the money came from and went, by kind, by train, by
 * station and by route. The finance report adds pages up for whatever period it shows.
 */

export const UPKEEP = {
  track: 'Track maintenance',
  bridges: 'Bridge maintenance',
  tunnels: 'Tunnel maintenance',
  stations: 'Station upkeep',
  engines: 'Engine running costs',
  cars: 'Car upkeep',
  industries: 'Farm and plant running costs',
  supplies: 'Supplies from local farmers',
  theft: 'Theft and robbery',
} as const;
export const BUILD = {
  track: 'New track',
  bridges: 'Bridges',
  tunnels: 'Tunnels',
  earthworks: 'Cuttings and embankments',
  surveys: 'Surveys and contract builders',
  double: 'Double track',
  stations: 'Stations',
  platforms: 'Platform tracks',
  crossovers: 'Crossovers',
  trains: 'Trains and refits',
  land: 'Land',
  industries: 'Farms and plants',
  rivals: 'Buying out rivals',
} as const;
export type UpkeepKey = keyof typeof UPKEEP;
export type BuildKey = keyof typeof BUILD;

export interface MonthBook {
  i: number; // months since January of the start year
  cash: number; // at the end of the month (kept current while the month is open)
  fares: number;
  /** Freight charges, food and produce sold (absent in older saves). */
  freight?: number;
  goods?: number;
  /** The part of `goods` your own farms, plants and mines sold where they stand (absent in older saves). */
  own?: number;
  /** Each farm, plant and venue's money in and out (absent in older saves). */
  industries?: Record<number, { income: number; costs: number; sold?: number; bought?: number }>;
  /** Theatre and arena tickets. */
  tickets?: number;
  /** Bonuses for filling towns' orders (a feature since retired: kept for old games' books). */
  bonuses?: number;
  sales: number; // trains sold, track and stations demolished: what came back
  interest?: number; // on loans
  borrowed?: number;
  repaid?: number;
  debt?: number; // owed at the end of the month (kept current while the month is open)
  worth?: number; // net worth at the end of the month
  upkeep: Record<UpkeepKey, number>;
  build: Record<BuildKey, number>;
  trains: Record<number, TrainMonth>; // fares include freight
  stations: Record<number, number>; // fares, half to where riders boarded and half to where they got off
  routes: Record<string, number>; // fares between two stations, keyed "lowId-highId" ("?-id": boarded before records began)
}

/** What a train carries: 'pax' for passengers, or a cargo. */
export type Load = string;
/** One cargo's (or the passengers') part of a train's month: what it earned, and its share of the running costs. */
export interface LoadMonth { fares: number; upkeep: number }
/** A kind of car's miles in a month: car-miles run, and how many of them loaded (a half-full car-mile counts half). */
export interface CarMiles { miles: number; full: number }
export interface TrainMonth { fares: number; upkeep: number; by?: Record<Load, LoadMonth>; cars?: Record<string, CarMiles>; flex?: Record<string, Record<string, number>> }

export interface Books {
  months: MonthBook[]; // closed
  open: MonthBook; // this month so far
  first: number; // month the records begin (the game's start, or when an older save was first loaded)
  startCash: number;
  trains: Record<number, { name: string; sold?: boolean; consist?: string[] }>; // consist: kept once it's sold
  stations: Record<number, { name: string; gone?: boolean }>;
  /** Farms, plants and venues, by name, kept once they're gone. */
  industries?: Record<number, { name: string; gone?: boolean }>;
}

const zero = <K extends string>(o: Record<K, string>) => Object.fromEntries(Object.keys(o).map((k) => [k, 0])) as Record<K, number>;

export function newMonth(i: number, cash: number): MonthBook {
  return { i, cash, fares: 0, freight: 0, goods: 0, sales: 0, interest: 0, borrowed: 0, repaid: 0, upkeep: zero(UPKEEP), build: zero(BUILD), trains: {}, stations: {}, routes: {} };
}

export function newBooks(i: number, cash: number): Books {
  return { months: [], open: newMonth(i, cash), first: i, startCash: cash, trains: {}, stations: {} };
}

export const routeKey = (a: number | undefined, b: number) => (a === undefined ? `?-${b}` : a < b ? `${a}-${b}` : `${b}-${a}`);

/** Money in and out over some months, added up. */
export interface Totals {
  fares: number;
  freight: number;
  goods: number;
  own: number;
  tickets: number;
  bonuses: number;
  sales: number;
  income: number;
  upkeep: Record<UpkeepKey, number>;
  build: Record<BuildKey, number>;
  interest: number;
  borrowed: number;
  repaid: number;
  running: number; // all upkeep, and interest
  construction: number; // all building and buying
  expenses: number;
  profit: number;
  trains: Map<number, { fares: number; upkeep: number; profit: number; miles: number; full: number; by: Map<Load, { fares: number; upkeep: number; profit: number }> }>;
  stations: Map<number, number>;
  routes: Map<string, number>;
  /** income and costs: money; sold and bought: raw goods your farms sent your plants (in the books only); profit counts both. */
  industries: Map<number, { income: number; costs: number; sold: number; bought: number; profit: number }>;
}

export function addUp(months: MonthBook[]): Totals {
  const upkeep = zero(UPKEEP), build = zero(BUILD);
  const trains = new Map<number, { fares: number; upkeep: number; profit: number; miles: number; full: number; by: Map<Load, { fares: number; upkeep: number; profit: number }> }>();
  const stations = new Map<number, number>(), routes = new Map<string, number>();
  const industries = new Map<number, { income: number; costs: number; sold: number; bought: number; profit: number }>();
  let own = 0, fares = 0, freight = 0, goods = 0, tickets = 0, bonuses = 0, sales = 0, interest = 0, borrowed = 0, repaid = 0;
  for (const m of months) {
    fares += m.fares; sales += m.sales; freight += m.freight ?? 0; goods += m.goods ?? 0; tickets += m.tickets ?? 0; bonuses += m.bonuses ?? 0;
    interest += m.interest ?? 0; borrowed += m.borrowed ?? 0; repaid += m.repaid ?? 0;
    for (const k of Object.keys(upkeep) as UpkeepKey[]) upkeep[k] += m.upkeep[k] ?? 0;
    for (const k of Object.keys(build) as BuildKey[]) build[k] += m.build[k] ?? 0;
    for (const [id, v] of Object.entries(m.trains)) {
      const t = trains.get(+id) ?? { fares: 0, upkeep: 0, profit: 0, miles: 0, full: 0, by: new Map() };
      for (const c of Object.values(v.cars ?? {})) { t.miles += c.miles; t.full += c.full; }
      t.fares += v.fares; t.upkeep += v.upkeep; t.profit = t.fares - t.upkeep;
      for (const [k, l] of Object.entries(v.by ?? {})) {
        const b = t.by.get(k) ?? { fares: 0, upkeep: 0, profit: 0 };
        b.fares += l.fares; b.upkeep += l.upkeep; b.profit = b.fares - b.upkeep;
        t.by.set(k, b);
      }
      trains.set(+id, t);
    }
    for (const [id, v] of Object.entries(m.stations)) stations.set(+id, (stations.get(+id) ?? 0) + v);
    for (const [k, v] of Object.entries(m.routes)) routes.set(k, (routes.get(k) ?? 0) + v);
    own += m.own ?? 0;
    for (const [id, v] of Object.entries(m.industries ?? {})) {
      const x = industries.get(+id) ?? { income: 0, costs: 0, sold: 0, bought: 0, profit: 0 };
      x.income += v.income; x.costs += v.costs; x.sold += v.sold ?? 0; x.bought += v.bought ?? 0;
      x.profit = x.income + x.sold - x.costs - x.bought;
      industries.set(+id, x);
    }
  }
  const running = Object.values(upkeep).reduce((a, b) => a + b, 0) + interest;
  const construction = Object.values(build).reduce((a, b) => a + b, 0);
  const income = fares + freight + goods + tickets + bonuses + sales, expenses = running + construction;
  return { fares, freight, goods, own, tickets, bonuses, sales, income, interest, borrowed, repaid, upkeep, build, running, construction, expenses, profit: income - expenses, trains, stations, routes, industries };
}

export type Period = 'month' | 'lastMonth' | 'year' | 'lastYear' | 'all';
export const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'year', label: 'This year' },
  { id: 'lastYear', label: 'Last year' },
  { id: 'all', label: 'All time' },
];

/** The months in a period, the open one included where it belongs. */
export function monthsIn(b: Books, p: Period): MonthBook[] {
  const all = [...b.months, b.open];
  const y = Math.floor(b.open.i / 12);
  switch (p) {
    case 'month': return [b.open];
    case 'lastMonth': return all.filter((m) => m.i === b.open.i - 1);
    case 'year': return all.filter((m) => Math.floor(m.i / 12) === y);
    case 'lastYear': return all.filter((m) => Math.floor(m.i / 12) === y - 1);
    case 'all': return all;
  }
}
