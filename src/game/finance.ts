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
} as const;
export const BUILD = {
  track: 'New track',
  bridges: 'Bridges',
  tunnels: 'Tunnels',
  double: 'Double track',
  stations: 'Stations',
  platforms: 'Platform tracks',
  crossovers: 'Crossovers',
  trains: 'Trains and refits',
  land: 'Land',
  industries: 'Farms and plants',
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
  /** Theatre and arena tickets. */
  tickets?: number;
  sales: number; // trains sold, track and stations demolished: what came back
  interest?: number; // on loans
  borrowed?: number;
  repaid?: number;
  debt?: number; // owed at the end of the month (kept current while the month is open)
  worth?: number; // net worth at the end of the month
  upkeep: Record<UpkeepKey, number>;
  build: Record<BuildKey, number>;
  trains: Record<number, { fares: number; upkeep: number }>; // fares include freight
  stations: Record<number, number>; // fares, half to where riders boarded and half to where they got off
  routes: Record<string, number>; // fares between two stations, keyed "lowId-highId" ("?-id": boarded before records began)
}

export interface Books {
  months: MonthBook[]; // closed
  open: MonthBook; // this month so far
  first: number; // month the records begin (the game's start, or when an older save was first loaded)
  startCash: number;
  trains: Record<number, { name: string; sold?: boolean; consist?: string[] }>; // consist: kept once it's sold
  stations: Record<number, { name: string; gone?: boolean }>;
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
  tickets: number;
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
  trains: Map<number, { fares: number; upkeep: number; profit: number }>;
  stations: Map<number, number>;
  routes: Map<string, number>;
}

export function addUp(months: MonthBook[]): Totals {
  const upkeep = zero(UPKEEP), build = zero(BUILD);
  const trains = new Map<number, { fares: number; upkeep: number; profit: number }>();
  const stations = new Map<number, number>(), routes = new Map<string, number>();
  let fares = 0, freight = 0, goods = 0, tickets = 0, sales = 0, interest = 0, borrowed = 0, repaid = 0;
  for (const m of months) {
    fares += m.fares; sales += m.sales; freight += m.freight ?? 0; goods += m.goods ?? 0; tickets += m.tickets ?? 0;
    interest += m.interest ?? 0; borrowed += m.borrowed ?? 0; repaid += m.repaid ?? 0;
    for (const k of Object.keys(upkeep) as UpkeepKey[]) upkeep[k] += m.upkeep[k] ?? 0;
    for (const k of Object.keys(build) as BuildKey[]) build[k] += m.build[k] ?? 0;
    for (const [id, v] of Object.entries(m.trains)) {
      const t = trains.get(+id) ?? { fares: 0, upkeep: 0, profit: 0 };
      t.fares += v.fares; t.upkeep += v.upkeep; t.profit = t.fares - t.upkeep;
      trains.set(+id, t);
    }
    for (const [id, v] of Object.entries(m.stations)) stations.set(+id, (stations.get(+id) ?? 0) + v);
    for (const [k, v] of Object.entries(m.routes)) routes.set(k, (routes.get(k) ?? 0) + v);
  }
  const running = Object.values(upkeep).reduce((a, b) => a + b, 0) + interest;
  const construction = Object.values(build).reduce((a, b) => a + b, 0);
  const income = fares + freight + goods + tickets + sales, expenses = running + construction;
  return { fares, freight, goods, tickets, sales, income, interest, borrowed, repaid, upkeep, build, running, construction, expenses, profit: income - expenses, trains, stations, routes };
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
