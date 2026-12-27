import { ICONS } from '../core/icons';
// All the tunable numbers in one place.

export const START_YEAR = 1830;
export const START_MONEY = 300_000; // (tests and dev games)

/** How a new company is founded: sets the money it starts with. */
/**
 * How hard the game is: every company starts with the same cash; harder levels pay more to run
 * (track, stations, trains, farms and plants all cost `costs` times as much a month) and borrow
 * dearer (`rate` added to the bank's interest).
 */
export interface StartKind { id: string; name: string; tag: string; cash: number; costs: number; rate: number; blurb: string }
export const START_CASH = 400_000;
export const STARTS: StartKind[] = [
  { id: 'easy', name: 'Easy', tag: 'Relaxed', cash: START_CASH, costs: 0.8, rate: -0.01, blurb: 'Running costs 20% below normal, and cheap credit. Room to try things out.' },
  { id: 'normal', name: 'Normal', tag: 'Balanced', cash: START_CASH, costs: 1, rate: 0, blurb: 'A well-run line keeps about a third of what it takes in. Borrow to grow fast.' },
  { id: 'hard', name: 'Hard', tag: 'Lean', cash: START_CASH, costs: 1.15, rate: 0.01, blurb: 'Running costs 15% higher, and dearer loans. Half-empty trains lose money.' },
  { id: 'tycoon', name: 'Tycoon', tag: 'Ruthless', cash: START_CASH, costs: 1.3, rate: 0.02, blurb: 'Running costs 30% higher, and the dearest loans. Only a tight, well-loaded network pays.' },
];
export const startById = (id: string | undefined) => STARTS.find((s) => s.id === id);

// Construction
export const TRACK_PER_UNIT = 1_000;
export const EARTHWORK_PER_UNIT_RISE = 2_500;
export const STATION_COST = 20_000;
/** A freight stop: a loading platform out by the farms, for freight only (no passengers). */
export const FREIGHT_STOP_COST = 6_000;
export const CROSSOVER_COST = 4_000;
/** Extra platform tracks at a double-track station (it starts with its two running tracks). */
export const PLATFORM_TRACK_COST = 15_000;
export const MAX_PLATFORM_TRACKS = 4;
export const TRAIN_COST = 40_000;
export const REFUND = 0.5;

// Loans
export const LOAN_STEP = 50_000; // borrowed and repaid in steps this big
export const CREDIT_SHARE = 0.6; // the bank lends up to this share of what the company owns...
export const CREDIT_MIN = 200_000; // ...and at least this much (enough to found a small line)
export const RATE_MIN = 0.05; // yearly interest with little borrowed...
export const RATE_MAX = 0.09; // ...rising to this at the credit limit

// Upkeep (per month)
export const TRACK_MAINT = 40; // per unit of track
export const STATION_MAINT = 300;
export const FREIGHT_STOP_MAINT = 80;
export const TRAIN_MAINT = 1_200;

// Passengers
export const CATCHMENT = 7; // station radius, world units
export const PAX_PER_POP_PER_DAY = 0.0011; // new travellers turning up at the station
export const FARE_PER_UNIT = 2.8; // $ per passenger per unit of distance (on time, no stops on the way, reference speed)
/**
 * A dining car seats no one, but riders on a train with one pay DINER_FARE more. Against a coach's
 * fares it pays once the train has four full coaches (it costs more to run). One is enough.
 */
export const DINER_FARE = 0.3;
/** Faster engines charge more: fare × (top speed ÷ REF_VMAX)^SPEED_EXP (fastest ~30% over slowest). */
export const REF_VMAX = 2.6;
export const SPEED_EXP = 1.5;
/** Late trains charge less: fare × the share of its recent trips' time it would have taken with no
 *  signals or waits (clean run ÷ actual, from ready to leave to arrival), averaged over recent trips. */
export const ON_TIME_SMOOTH = 0.25; // weight of the latest trip (a few clean trips win back a bad name)
export const ON_TIME_MIN = 0.4;
export const STOP_DISCOUNT = 0.04; // each stop a rider sits through takes this much off their fare...
export const STOP_FARE_MIN = 0.85; // ...down to this
export const MAX_WAITING_SHARE = 0.06; // of served population
export const TOWN_DRIFT_MAX = 0.05; // towns wander at most this far from their base size without industry
export const GROWTH_PULL = 5; // a town 10% bigger than a year ago draws 50% more travellers

// Trains
export const DAYS_PER_SECOND = 1; // at 1x speed
export const ACCEL = 1.2;
export const DECEL = 2;
export const MIN_DWELL_DAYS = 1.5; // shortest stop at a station
export const UNLOAD_PER_CAR_DAY = 30; // passengers stepping off, per car per day
export const BOARD_PER_CAR_DAY = 20; // passengers boarding, per car per day
export const DISPLAY_MPH = 12; // units/day -> displayed mph
/** A train backing up, its engine pushing, goes at this share of its usual speed. */
export const PUSH_SPEED = 0.35;

export interface EngineType {
  id: string;
  name: string;
  cost: number;
  maxCars: number;
  vmax: number; // units per day on the level
  power: number; // how well it copes with load on grades
  upkeep: number; // per month, standing or running (crew wages, the engine shed)
  /** Running costs for each mile it runs: coal, water, oil, and the crew's mileage pay. */
  perMile: number;
  scale: number; // model size
}

export const ENGINES: EngineType[] = [
  { id: 'light', name: 'Light 4-4-0', cost: 30_000, maxCars: 3, vmax: 2.6, power: 1.0, upkeep: 450, perMile: 35, scale: 1.0 },
  { id: 'mogul', name: 'Mogul 2-6-0', cost: 52_000, maxCars: 5, vmax: 2.85, power: 1.5, upkeep: 700, perMile: 50, scale: 1.12 },
  { id: 'consolidation', name: 'Consolidation 2-8-0', cost: 80_000, maxCars: 8, vmax: 3.15, power: 2.1, upkeep: 1_000, perMile: 70, scale: 1.25 },
];
export const engineById = (id: string) => ENGINES.find((e) => e.id === id) ?? ENGINES[0];
/** Each car's running costs for each mile it runs (grease, wheels and brakes), besides its monthly upkeep. */
export const CAR_PER_MILE = 2;
/** About how far a train runs in a month, for estimating a new train's running costs. */
export const TYPICAL_MILES = 30;

// Wear: engines and track cost more to keep up as they age, until they are renewed.
/** An engine's running costs rise by ENGINE_WEAR a year from ENGINE_WEAR_FROM years old, up to WEAR_MAX times. */
export const ENGINE_WEAR_FROM = 5;
export const ENGINE_WEAR = 0.05;
export const WEAR_MAX = 2;
/** From BREAKDOWN_FROM years old, an engine may break down leaving a station: this chance a trip for each year over, up to BREAKDOWN_MAX. */
export const BREAKDOWN_FROM = 8;
export const BREAKDOWN_PER_YEAR = 0.015;
export const BREAKDOWN_MAX = 0.25;
/** A breakdown lays the train up this many days, and the repairs cost this share of the engine's price. */
export const BREAKDOWN_DAYS = 4;
export const BREAKDOWN_COST = 0.03;
/** An overhaul makes an engine as good as new: this share of its price, and this many days in the shops at its next station. */
export const OVERHAUL_COST = 0.35;
export const OVERHAUL_DAYS = 5;
/** Track costs TRACK_WEAR more a year to keep up from TRACK_WEAR_FROM years old (up to WEAR_MAX times). */
export const TRACK_WEAR_FROM = 10;
export const TRACK_WEAR = 0.04;
/** Relaying worn track (new rails and ties on the old bed): this share of the price of new track, a mile. */
export const RELAY_SHARE = 0.4;
/** How much more an engine or track that is `years` old costs to keep up. */
export const wear = (years: number, from: number, rate: number) => Math.min(WEAR_MAX, 1 + Math.max(0, years - from) * rate);
export const engineWear = (years: number) => wear(years, ENGINE_WEAR_FROM, ENGINE_WEAR);
export const trackWear = (years: number) => wear(years, TRACK_WEAR_FROM, TRACK_WEAR);
export const breakdownChance = (years: number) => Math.min(BREAKDOWN_MAX, Math.max(0, years - BREAKDOWN_FROM) * BREAKDOWN_PER_YEAR);
export const DAYS_PER_YEAR = 365;
/** Each car slows an engine a little: by CAR_DRAG of its top speed when pulling all it can. */
export const CAR_DRAG = 0.15;
/** An engine's top speed on the level with this many cars behind it. */
export const topSpeed = (engineId: string, cars: number) => { const e = engineById(engineId); return e.vmax * (1 - CAR_DRAG * Math.min(cars, e.maxCars) / e.maxCars); };
/** Fare multiplier for an engine's top speed (its rating: a heavier load costs time, not fare). */
export const speedFare = (engineId: string) => (engineById(engineId).vmax / REF_VMAX) ** SPEED_EXP;
/** Cheapest engine that can pull this many cars (null if none can). */
export const engineFor = (cars: number) => ENGINES.find((e) => e.maxCars >= cars) ?? null;

export interface CarType {
  id: string;
  name: string;
  cost: number;
  capacity: number;
  unit: string;
  upkeep: number;
  /** Freight cars built for one cargo: what they carry (passenger cars carry people). */
  cargo?: Cargo;
  /** General cars: each cargo they can take, and how much of it (one cargo at a time). */
  carries?: Partial<Record<Cargo, number>>;
  /** Its own icon (general cars); otherwise its cargo's. */
  icon?: string;
  /** Carries nothing: serves the passengers (the dining car). */
  service?: boolean;
  /** Not built before this year. */
  year?: number;
}

export const CAR_TYPES: CarType[] = [
  { id: 'pax', name: 'Passenger car', cost: 6_000, capacity: 40, unit: 'passengers', upkeep: 150 },
  { id: 'diner', name: 'Dining car', cost: 9_000, capacity: 0, unit: 'tables', upkeep: 250, icon: '🍽️', service: true },
  { id: 'cattle', name: 'Stock car', cost: 5_500, capacity: 20, unit: 'head', upkeep: 110, icon: '🐄', carries: { livestock: 20, hogs: 30 } },
  { id: 'grain', name: 'Grain car', cost: 5_000, capacity: 30, unit: 'tons of grain', upkeep: 100, cargo: 'grain' },
  { id: 'fish', name: 'Fish car', cost: 5_500, capacity: 30, unit: 'tons of fish', upkeep: 110, cargo: 'fish' },
  { id: 'food', name: 'Food car', cost: 6_500, capacity: 40, unit: 'loads', upkeep: 120, icon: '🧺', carries: { food: 40, produce: 35, milk: 40 } },
  // id 'coal' kept for saves: it began as a coal hopper.
  { id: 'coal', name: 'Hopper', cost: 4_500, capacity: 35, unit: 'tons', upkeep: 90, icon: ICONS.hopper, carries: { coal: 35, ore: 30 } },
  { id: 'logs', name: 'Log car', cost: 4_500, capacity: 30, unit: 'tons of timber', upkeep: 90, cargo: 'timber' },
  { id: 'boxcar', name: 'Boxcar', cost: 6_000, capacity: 25, unit: 'loads', upkeep: 110, icon: '📦', carries: { furniture: 25, grain: 22, food: 30, produce: 22 } },
  { id: 'gondola', name: 'Gondola', cost: 5_000, capacity: 26, unit: 'tons', upkeep: 100, icon: ICONS.gondola, carries: { coal: 28, timber: 22, ore: 24, steel: 20 } },
  { id: 'tank', name: 'Tank car', cost: 6_500, capacity: 30, unit: 'tons', upkeep: 110, icon: '🛢️', carries: { oil: 30, lampoil: 40 }, year: 1859 },
];
/** A passenger car (it carries neither one cargo nor several). */
export const isPaxCar = (c: CarType) => !c.cargo && !c.carries && !c.service;
/** What a train's consist does to its fares: a dining car puts them up. */
export const dinerFare = (consist: string[]) => (consist.includes('diner') ? 1 + DINER_FARE : 1);
/** How much of a cargo one car takes (0 if it can't). */
export const carCap = (c: CarType, cargo: Cargo) => (c.cargo === cargo ? c.capacity : c.carries?.[cargo] ?? 0);
/** Cars that can carry a cargo: the one built for it first, then general cars. */
export const carsFor = (cargo: Cargo) => CAR_TYPES.filter((c) => carCap(c, cargo) > 0).sort((a, b) => (a.cargo ? 0 : 1) - (b.cargo ? 0 : 1));
/** Longest name a train can have. */
export const TRAIN_NAME_MAX = 32;
/** Icon for passengers, beside the cargo icons. */
export const PAX_ICON = '👥';
/** A car's icon: what it carries. */
export const carIcon = (id: string) => { const c = carById(id); return c.icon ?? (c.cargo ? CARGO[c.cargo].icon : PAX_ICON); };
/** The cars of a train by kind, in the order they first appear. */
export function carGroups(consist: string[]): { id: string; n: number }[] {
  const out: { id: string; n: number }[] = [];
  for (const id of consist) { const g = out.find((x) => x.id === id); if (g) g.n++; else out.push({ id, n: 1 }); }
  return out;
}
/** The car that carries a cargo. */
export const carFor = (cargo: Cargo) => carsFor(cargo)[0];
export const carById = (id: string) => CAR_TYPES.find((c) => c.id === id) ?? CAR_TYPES[0];

/**
 * The size of everything on the railway (engines, cars, track gauge, double-track spacing,
 * station layouts, signals, bridges) against the map. Trains and track were first drawn at 1.
 */
export const RAIL_SCALE = 0.5;
/**
 * The passenger depot (building, clock tower, forecourt) drawn this much larger than the
 * railway, so a station holds its own among a town's houses. The platform stays at RAIL_SCALE.
 */
export const STATION_SCALE = 1;
export const LOCO_LEN = 1.0 * RAIL_SCALE;
export const TENDER_LEN = 0.6 * RAIL_SCALE;
export const CAR_LEN = 0.9 * RAIL_SCALE;
export const GAP = 0.08 * RAIL_SCALE;
export function trainLength(cars: number, engineId = 'light') {
  const k = engineById(engineId).scale;
  return (LOCO_LEN + TENDER_LEN) * k + GAP + cars * (GAP + CAR_LEN);
}
/** Engine plus tender, front to back. */
export function engineGroupLen(engineId = 'light') {
  const k = engineById(engineId).scale;
  return LOCO_LEN * k + GAP + TENDER_LEN * k;
}
// End-of-line stations: each track runs on a short way past the station point to a buffer stop.
// A train turning back has its engine changed end for end.
export const STUB_STRAIGHT = 2.35 * RAIL_SCALE; // room for a train to pull up an engine's length past the station point
export const STUB_LEN = STUB_STRAIGHT + 0.3 * RAIL_SCALE; // where the buffer stops stand
export const SWAP_DAYS = 1.5; // the engine uncouples and couples on again at the far end

/** Station sidings are sized for a train of this many cars behind a mid-size engine. */
export const SIDING_CARS = 5;
export const SIDING_LEN = trainLength(SIDING_CARS, 'mogul');
/** Platforms fit the longest train calling at them, and are never shorter than the default train. */
export const PLATFORM_MIN = trainLength(3, 'light');
/** Where trains swerve onto a station's loop or across its crossovers: this far beyond the platform end. */
export const XO_START = 0.15 * RAIL_SCALE;
export const XO_END = 1.9 * RAIL_SCALE;
/** Stations closer than this would share passengers and have no room for platforms and crossovers between them. */
export const MIN_STATION_GAP = 2 * CATCHMENT;

// Tunnels: offered in the Lay Track panel. Where a hill stands at least TUNNEL_MIN_COVER above a
// straight grade from one end of new track to the other, the track goes through it instead of over.
export const TUNNEL_PER_UNIT = 14_000;
export const TUNNEL_UPKEEP = 40; // per unit per month

// Surveys: a party walks the ground between two points and flags the best routes for new track.
export const SURVEY_BASE = 1_500;
export const SURVEY_PER_UNIT = 120; // per unit of straight-line distance
export const SURVEY_DAYS = 30; // the party is out for a month, however far it goes
export const SURVEY_MIN_DIST = 6; // shorter than this, just lay it
/** A contract builder lays a surveyed route for its cost, plus this share of it and a flat fee. */
export const BUILDER_SHARE = 0.2;
export const BUILDER_BASE = 2_000;

// ---- Land: the map grows a tile at a time, each dearer than the last.
export const LAND_PRICE = 250_000;
export const LAND_GROWTH = 1.6;
/** Price of the next tile after `bought` have been bought. */
export function landPrice(bought: number): number {
  return Math.round((LAND_PRICE * Math.pow(LAND_GROWTH, bought)) / 10_000) * 10_000;
}
export const TUNNEL_MIN_COVER = 1;
/** Open cuts: where the hill over a tunnel is no deeper than this, dig it out from the top instead, open to the sky. */
export const OPEN_CUT_MAX = 2.4;
export const OPEN_CUT_PER_UNIT = TUNNEL_PER_UNIT / 2;

// Grading: cuttings through humps and embankments across hollows, to hold track to a smoother grade.
/** Grades Lay Track can ease to, in displayed percent. */
export const GRADE_TARGETS = [5, 3];
/** Per unit of track, per unit of cross-section moved (depth times the bed's width plus its sloped sides). */
export const EARTH_PER_UNIT = 3_000;
export const FILL_MAX = 1.6; // taller than this, an embankment gives way to a bridge
export const CUT_MAX = 2.6; // deeper than this, a cutting is too much: tunnel instead
export const CUT_TUNNEL = 1.6; // with tunnelling on, deeper than this goes underground

// Bridges: any water crossing or tall gap needs one.
export interface BridgeType {
  id: string;
  name: string;
  costPerUnit: number;
  speedCap: number; // units/day on the bridge (Infinity = none)
  maxLen: number; // longest single bridge
  upkeep: number; // per unit per month
  blurb: string;
}
export const BRIDGE_TYPES: BridgeType[] = [
  { id: 'trestle', name: 'Timber Trestle', costPerUnit: 6_000, speedCap: 1.4, maxLen: 10, upkeep: 60, blurb: 'Cheap and quick. Trains must slow down, and the timber needs constant repair.' },
  { id: 'stone', name: 'Stone Arch Viaduct', costPerUnit: 13_000, speedCap: 2.3, maxLen: 20, upkeep: 20, blurb: 'Solid masonry that lasts. Gentle speed limit.' },
  { id: 'truss', name: 'Iron Truss', costPerUnit: 19_000, speedCap: Infinity, maxLen: 40, upkeep: 35, blurb: 'Full speed and long spans.' },
  { id: 'steelarch', name: 'Steel Arch', costPerUnit: 30_000, speedCap: Infinity, maxLen: Infinity, upkeep: 30, blurb: 'The showpiece. Crosses anything at full speed.' },
];
export const bridgeById = (id: string) => BRIDGE_TYPES.find((b) => b.id === id) ?? BRIDGE_TYPES[0];

// ---- Farms, mines, forests and the plants in town
export type Cargo = 'grain' | 'livestock' | 'hogs' | 'fish' | 'produce' | 'milk' | 'coal' | 'timber' | 'oil' | 'ore' | 'food' | 'furniture' | 'lampoil' | 'steel';
/** Every cargo, in the order they're listed. */
export const CARGOS: Cargo[] = ['grain', 'livestock', 'hogs', 'fish', 'produce', 'milk', 'coal', 'timber', 'oil', 'ore', 'food', 'furniture', 'lampoil', 'steel'];
/** What farms, fisheries, mines and logging camps produce (and plants take in). */
export const RAW: Cargo[] = ['grain', 'livestock', 'hogs', 'fish', 'produce', 'milk', 'coal', 'timber', 'oil', 'ore'];
/**
 * Raw goods (grain, cattle, fish, coal, timber) come in big lots: a farm, ranch, fishery, mine or
 * camp makes a three-car load in a couple of months, so one short train can clear it. Each unit is
 * worth this many of the old small ones: in price, freight, what plants make of it and what towns use.
 */
export const RAW_SCALE = 4;
export const CARGO: Record<Cargo, { name: string; unit: string; units: string; icon: string; price: number; freight: number }> = {
  // price: what a processor pays for one unit; freight: the railway's rate per unit per mile
  grain: { name: 'Grain', unit: 'ton', units: 'tons', icon: '🌾', price: 45 * RAW_SCALE, freight: 1.0 * RAW_SCALE },
  livestock: { name: 'Cattle', unit: 'head', units: 'head', icon: '🐄', price: 80 * RAW_SCALE, freight: 1.6 * RAW_SCALE },
  // Hogs from a hog farm: cheaper a head than cattle, and they ride in the same stock cars.
  hogs: { name: 'Hogs', unit: 'head', units: 'head', icon: '🐖', price: 50 * RAW_SCALE, freight: 1.4 * RAW_SCALE },
  fish: { name: 'Fish', unit: 'ton', units: 'tons', icon: '🐟', price: 50 * RAW_SCALE, freight: 1.5 * RAW_SCALE },
  // Vegetables and fruit from a market garden: eaten as they are (sold to a town's stores) or tinned at a cannery.
  produce: { name: 'Produce', unit: 'ton', units: 'tons', icon: '🥕', price: 40 * RAW_SCALE, freight: 1.3 * RAW_SCALE },
  // Milk from a dairy farm, in churns: a creamery makes butter and cheese of it.
  milk: { name: 'Milk', unit: 'ton', units: 'tons', icon: '🥛', price: 45 * RAW_SCALE, freight: 1.5 * RAW_SCALE },
  // Bread, flour and meat from the plants, for towns that don't make enough of their own.
  food: { name: 'Food', unit: 'crate', units: 'crates', icon: '🧺', price: 100, freight: 1.4 },
  coal: { name: 'Coal', unit: 'ton', units: 'tons', icon: '⚫', price: 30 * RAW_SCALE, freight: 0.8 * RAW_SCALE },
  timber: { name: 'Timber', unit: 'ton', units: 'tons', icon: '🪵', price: 35 * RAW_SCALE, freight: 1.0 * RAW_SCALE },
  furniture: { name: 'Furniture', unit: 'piece', units: 'pieces', icon: '🪑', price: 220, freight: 2.0 },
  oil: { name: 'Crude oil', unit: 'ton', units: 'tons', icon: '🛢️', price: 40 * RAW_SCALE, freight: 1.2 * RAW_SCALE },
  // Refined for lamps: lights a town (with gas, up to GAS_SHARE of its energy), a barrel a unit of energy.
  lampoil: { name: 'Lamp oil', unit: 'barrel', units: 'barrels', icon: '🪔', price: 140, freight: 1.6 },
  ore: { name: 'Iron ore', unit: 'ton', units: 'tons', icon: '🪨', price: 35 * RAW_SCALE, freight: 1.0 * RAW_SCALE },
  // Rails, beams and plate from the steel mill: towns build with it.
  steel: { name: 'Steel', unit: 'ton', units: 'tons', icon: '🔩', price: 260, freight: 2.2 },
};

/** What a plant in town makes: food and furniture can go by train; gas and power are used where they're made. */
export type Product = 'food' | 'furniture' | 'gas' | 'power' | 'lampoil' | 'steel';
export const PRODUCTS: Record<Product, { name: string; units: string }> = {
  food: { name: 'Food', units: 'crates' },
  furniture: { name: 'Furniture', units: 'pieces' },
  gas: { name: 'Gas', units: 'units' },
  power: { name: 'Power', units: 'units' },
  lampoil: { name: 'Lamp oil', units: 'barrels' },
  steel: { name: 'Steel', units: 'tons' },
};
/** Products that travel by train (as the cargo of the same name). */
export const shipped = (p: Product | undefined): p is 'food' | 'furniture' | 'lampoil' | 'steel' => p === 'food' || p === 'furniture' || p === 'lampoil' || p === 'steel';
export const isEnergy = (p: Product | undefined): p is 'gas' | 'power' => p === 'gas' || p === 'power';

export type IndustryKind = 'grainfarm' | 'ranch' | 'hogfarm' | 'fishery' | 'marketgarden' | 'dairy' | 'coalmine' | 'logging' | 'oilwell' | 'ironmine' | 'mill' | 'packer' | 'creamery' | 'cannery' | 'gasworks' | 'power' | 'furniture' | 'refinery' | 'steelmill' | 'theatre' | 'arena' | 'police';
/**
 * A venue draws people into its town by train. `draw`: its town's stations pull this much more of
 * the travellers boarding elsewhere; `trips`: a station with a train running to it sees this many
 * more travellers (as a share of its usual) turn up bound for the show; `share`: of the other
 * travellers getting off in its town, the share who take in a show; `ticket`: what each visitor
 * pays at the door (up to its `rate` of seats a month).
 */
export interface Venue { draw: number; trips: number; share: number; ticket: number }
/** At most this share of the travellers getting off in a town go to its shows, however many venues it has. */
export const VENUE_SHARE_MAX = 0.8;
export interface IndustryType {
  id: IndustryKind;
  name: string;
  icon: string;
  cost: number;
  upkeep: number; // per month
  /** Farms: what they grow, and how much a month on ideal land. */
  makes?: Cargo;
  /** Processors: what they take, and what they make of it (food per unit, etc.). */
  takes?: Cargo;
  product?: Product;
  /** Not built before this year. */
  year?: number;
  /** Processors: other cargo they take too, and how much of their main input each unit counts as. */
  alsoTakes?: Partial<Record<Cargo, number>>;
  /** Processors: what they make from each input (for their panel). */
  products?: Partial<Record<Cargo, string>>;
  /** Half-width of its footprint (default: farm or plant size). */
  size?: number;
  rate: number;
  /** Processors: product made from each unit of input. */
  yield?: number;
  /** Farms fed by a neighbour: this much more output with one of these within FEED_RANGE (wagons cart the feed over). */
  feed?: Partial<Record<IndustryKind, number>>;
  /** Mines that can string an aerial tramway down to a freight stop (up to TRAM_MAX). */
  tram?: boolean;
  /** Farms: how well each kind of land suits them (land key -> 0..1.2). */
  land?: Record<string, number>;
  /** Venues (no cargo): how they bring in travellers. `rate` is then seats a month. */
  venue?: Venue;
  /** A public building (no cargo, no visitors): it serves its town. */
  civic?: boolean;
  /** Farms: built at the edge of a town (within this far of its edge), not out in open country. */
  nearTown?: number;
  blurb: string;
}
export const INDUSTRIES: IndustryType[] = [
  { id: 'grainfarm', name: 'Grain farm', icon: '🌾', cost: 40_000, upkeep: 700, makes: 'grain', rate: 175 / RAW_SCALE,
    land: { plains: 1, bottomland: 1.15, pasture: 0.45, scrub: 0.2 }, blurb: 'Fields of wheat and corn. Best on open plains and river bottomland.' },
  { id: 'ranch', name: 'Cattle ranch', icon: '🐄', cost: 45_000, upkeep: 800, makes: 'livestock', rate: 95 / RAW_SCALE,
    land: { pasture: 1, plains: 0.55, bottomland: 0.6, scrub: 0.45, marsh: 0.2 }, blurb: 'Fenced grazing and a barn. Best on green pasture.' },
  { id: 'hogfarm', name: 'Hog farm', icon: '🐖', cost: 30_000, upkeep: 550, makes: 'hogs', rate: 120 / RAW_SCALE, size: 2.2, feed: { grainfarm: 0.25, dairy: 0.15 },
    land: { plains: 1, bottomland: 1, pasture: 1, scrub: 0.85, forest: 0.85, marsh: 0.5 },
    blurb: 'Pig sheds, muddy pens and a corn crib. Hogs root almost anywhere dry, even in the woods, and need no special site; they fatten best on corn and skim milk, so a grain farm nearby adds 25% and a dairy 15%. Stock cars take them to a meat packing plant or a cannery.' },
  { id: 'fishery', name: 'Fishery', icon: '🐟', cost: 35_000, upkeep: 650, makes: 'fish', rate: 120 / RAW_SCALE, size: 1.25,
    blurb: 'Boats, a wharf and a smokehouse on the shore. Best by open water, near fishing grounds. Fish go to a packing plant (or, from 1870, a cannery), or straight to the stores in town.' },
  { id: 'marketgarden', name: 'Market garden', icon: '🥬', cost: 28_000, upkeep: 500, makes: 'produce', rate: 120 / RAW_SCALE, size: 2.4, nearTown: 4,
    land: { bottomland: 1.15, plains: 1, pasture: 0.7, scrub: 0.3 }, blurb: 'Rows of cabbages, beans and potatoes, an orchard and a glasshouse at the edge of a town. Carts take some of each harvest straight to its market (it helps feed the town with no train at all); trains carry the rest to other towns\' stores, or to a cannery.' },
  { id: 'dairy', name: 'Dairy farm', icon: '🐮', cost: 38_000, upkeep: 650, makes: 'milk', rate: 110 / RAW_SCALE,
    land: { pasture: 1.1, bottomland: 0.8, plains: 0.6, marsh: 0.3 }, blurb: 'A white milking barn, a dairy house and a herd grazing lush pasture. Food cars take the milk churns to a creamery in town. A livestock site helps it as it does a ranch.' },
  { id: 'coalmine', name: 'Coal mine', icon: '⛏️', cost: 50_000, upkeep: 900, makes: 'coal', rate: 160 / RAW_SCALE, size: 2, tram: true,
    land: { coal: 1, rock: 0.3 }, blurb: 'A pithead with its winding tower, an engine house and the spoil heap. Sunk in dark coal country, best by a known seam; an aerial tramway can carry the coal down to a freight stop.' },
  { id: 'logging', name: 'Logging camp', icon: '🪓', cost: 30_000, upkeep: 600, makes: 'timber', rate: 150 / RAW_SCALE,
    land: { forest: 1, bottomland: 0.2, pasture: 0.1 }, blurb: 'A bunkhouse, a saw shed and log decks in a clearing. Built in thick forest. Towns burn a little timber, and a furniture factory takes far more.' },
  { id: 'oilwell', name: 'Oil well', icon: ICONS.derrick, cost: 55_000, upkeep: 900, makes: 'oil', rate: 120 / RAW_SCALE, year: 1859, size: 2,
    land: { scrub: 1 }, blurb: 'Timber derricks, a steam pump and a row of storage tanks. Drilled on a known oil field in dry scrubland (new fields are found as the years go by). Tank cars take the crude to a refinery, or to burn at a gasworks or power station.' },
  { id: 'ironmine', name: 'Iron mine', icon: ICONS.orecart, cost: 50_000, upkeep: 900, makes: 'ore', rate: 140 / RAW_SCALE, year: 1856, size: 1.3, tram: true,
    land: { rock: 1, coal: 0.2 }, blurb: 'An adit driven into the mountainside, a crusher house and heaps of red ore. Dug in rocky highland, even on steep slopes, best by a known lode. Too high for the track? String an aerial tramway down to a freight stop. Hoppers or gondolas take the ore to a steel mill.' },
  { id: 'mill', name: 'Flour mill & bakery', icon: '🍞', cost: 70_000, upkeep: 1_200, takes: 'grain', rate: 150 / RAW_SCALE, product: 'food', yield: 1 * RAW_SCALE, products: { grain: 'Bread and flour' },
    blurb: 'Grinds grain and bakes bread for the town. Built in a town.' },
  { id: 'packer', name: 'Meat packing plant', icon: '🥩', cost: 80_000, upkeep: 1_400, takes: 'livestock', alsoTakes: { hogs: 0.6, fish: 0.5 }, rate: 85 / RAW_SCALE, product: 'food', yield: 2 * RAW_SCALE, products: { livestock: 'Meat', hogs: 'Pork and bacon', fish: 'Tinned fish' },
    blurb: 'Turns cattle and hogs (and fish) into meat, bacon and tinned fish for the town. Built in a town.' },
  { id: 'creamery', name: 'Creamery', icon: '🧀', cost: 60_000, upkeep: 1_000, takes: 'milk', rate: 110 / RAW_SCALE, product: 'food', yield: 1.2 * RAW_SCALE, products: { milk: 'Butter and cheese' },
    blurb: 'Churns butter and presses cheese from milk: it takes the churns a dairy farm sends in food cars, not cattle from a ranch. Built in a town.' },
  { id: 'cannery', name: 'Cannery', icon: '🥫', cost: 90_000, upkeep: 1_400, takes: 'produce', alsoTakes: { fish: 1, livestock: 1.5, hogs: 1, milk: 0.8 }, rate: 120 / RAW_SCALE, product: 'food', yield: 1.6 * RAW_SCALE, year: 1870,
    products: { produce: 'Tinned vegetables and fruit', fish: 'Tinned fish', livestock: 'Corned beef', hogs: 'Tinned ham', milk: 'Condensed milk' },
    blurb: 'Steam retorts seal vegetables, fruit, fish, beef, ham and milk into tins. It takes nearly anything a farm sends and gets more food from it than any other plant. Built in a town.' },
  { id: 'gasworks', name: 'Gasworks', icon: '🔥', cost: 55_000, upkeep: 700, takes: 'coal', alsoTakes: { oil: 1.25 }, rate: 120 / RAW_SCALE, product: 'gas', yield: 0.5 * RAW_SCALE,
    blurb: 'Bakes coal into gas for street lamps and parlour lights, stored in a round gasholder; crude oil enriches it too. Gas can meet up to half a town\'s need for energy; a lit town grows a little faster. Built in a town.' },
  { id: 'power', name: 'Power station', icon: '⚡', cost: 120_000, upkeep: 1_600, takes: 'coal', alsoTakes: { oil: 1.5 }, rate: 150 / RAW_SCALE, product: 'power', yield: 1 * RAW_SCALE, year: 1882,
    blurb: 'Burns coal, or crude oil, to make electricity for the whole town: lights, trams and workshops. A powered town grows much faster. Built in a town.' },
  { id: 'furniture', name: 'Furniture factory', icon: '🪑', cost: 65_000, upkeep: 1_000, takes: 'timber', rate: 90 / RAW_SCALE, product: 'furniture', yield: 0.5 * RAW_SCALE,
    blurb: 'Saws, planes and joins timber into chairs, tables and wardrobes. Its town buys what it needs; boxcars carry the rest to other towns. Built in a town.' },
  { id: 'refinery', name: 'Oil refinery', icon: '🪔', cost: 85_000, upkeep: 1_300, takes: 'oil', rate: 120 / RAW_SCALE, product: 'lampoil', yield: 1 * RAW_SCALE, year: 1862,
    blurb: 'Stills and tanks that refine crude oil into lamp oil. Lamp oil lights a town as gas does (with gas, up to half its energy), so a town without a gasworks can be lit; its town buys some, and tank cars carry the rest to other towns. Built in a town.' },
  { id: 'steelmill', name: 'Steel mill', icon: '🏭', cost: 110_000, upkeep: 1_600, takes: 'ore', rate: 120 / RAW_SCALE, product: 'steel', yield: 0.5 * RAW_SCALE, year: 1856,
    blurb: 'A blast furnace and a Bessemer converter shed under tall stacks, turning iron ore into steel for rails, bridges and buildings. Its town buys what it builds with; gondolas carry the rest to other towns. Built in a town.' },
  { id: 'theatre', name: 'Theatre', icon: '🎭', cost: 60_000, upkeep: 500, rate: 150, year: 1845, venue: { draw: 0.3, trips: 0.5, share: 0.5, ticket: 15 },
    blurb: 'Plays, concerts and music hall under a gaslit dome. People come by train from the other towns on your lines to see the shows, and buy a ticket at the door. Built in a town; your trains bring the audience.' },
  { id: 'arena', name: 'Sports arena', icon: '🏟️', cost: 140_000, upkeep: 1_100, rate: 400, year: 1888, size: 1.7, venue: { draw: 0.6, trips: 1, share: 0.5, ticket: 10 },
    blurb: 'Grandstands round a field for ball games, races and exhibitions. Crowds pour in by train from all along your lines on match days. Built in a town; your trains bring the crowds.' },
  { id: 'police', name: 'Police station', icon: '👮', cost: 45_000, upkeep: 700, rate: 0, year: 1845, civic: true,
    blurb: 'A constabulary with a lock-up behind it. Halves crime in its town (hunger and idle hands still breed some). Built in a town.' },
];
export const industryById = (id: string) => INDUSTRIES.find((i) => i.id === id) ?? INDUSTRIES[0];

/** Farms judge their land this far around them. Farm buildings and fields fill about this much. */
export const FARM_RADIUS = 5;
export const FARM_SIZE = 3.2; // half-width of a farm's fields
export const PLANT_SIZE = 1.2; // half-width of a mill or packing plant (before TOWN_SCALE)
/** Everything built in a town (plants, venues, the police) stands this much smaller, at every level, so the town's own houses keep their room: about half the ground. */
export const TOWN_SCALE = 0.7;
export const FARM_MIN_SUIT = 0.25; // poorer land than this will not do
/** Half-width of an industry's footprint. */
export const sizeOf = (kind: IndustryKind) => { const t = industryById(kind); return t.makes ? t.size ?? FARM_SIZE : (t.size ?? PLANT_SIZE) * TOWN_SCALE; };
/** A fishery needs at least this share of water around it, and does best with about FISH_GOOD_WATER. */
export const FISH_MIN_WATER = 0.12;
/** A fishery's wharf must reach water within this far of its buildings; farther, up to LIFT_MAX, a funicular hauls the fish up. */
export const FISH_SHORE = 2.5;
export const LIFT_MAX = 7;
/** A funicular: a flat fee, per unit of incline, and per unit it climbs; and a month's upkeep per unit of incline. */
export const LIFT_BASE = 8_000;
export const LIFT_PER_UNIT = 2_500;
export const LIFT_PER_RISE = 4_000;
export const LIFT_UPKEEP = 40;
/** A mine's aerial tramway: buckets on a cable down to a freight stop up to this far away (miles). */
export const TRAM_MAX = 8;
export const TRAM_UPKEEP = 40; // a month, per mile
/** How far off the track, beside a freight stop, a tramway's loading terminal stands. */
export const TRAM_TERMINAL = 0.9;
export const tramCost = (len: number, drop: number) => Math.round((6_000 + 3_000 * len + 1_500 * Math.abs(drop)) / 500) * 500;
/** What a funicular this long, climbing this high, costs to build. */
export const liftCost = (len: number, rise: number) => Math.round((LIFT_BASE + LIFT_PER_UNIT * len + LIFT_PER_RISE * Math.max(0, rise)) / 500) * 500;
export const FISH_GOOD_WATER = 0.45;
/** Fish sold straight to a town's stores: FISH_FOOD units of food a ton, at this price a unit of food. */
export const FISH_STORE_PRICE = 70;
export const FISH_FOOD = RAW_SCALE;
/** Produce, likewise. */
export const PRODUCE_STORE_PRICE = 70;
export const PRODUCE_FOOD = RAW_SCALE;
/** Raw cargo a town's stores sell as food: units of food a unit, and the price of each unit of food. */
export const STORE_FOOD: Partial<Record<Cargo, { food: number; price: number }>> = {
  fish: { food: FISH_FOOD, price: FISH_STORE_PRICE },
  produce: { food: PRODUCE_FOOD, price: PRODUCE_STORE_PRICE },
};
/** Food a unit of this cargo is, sold to a town's stores (1 for anything else). */
export const foodPer = (c: Cargo) => STORE_FOOD[c]?.food ?? 1;
/** A market garden carts this share of its harvest straight to its town's market (as much as the town still wants). */
export const GARDEN_LOCAL = 0.4;
/** A feeding neighbour counts if its land comes this close (miles) to the farm's. */
export const FEED_RANGE = 4;
/** A raw-material site of the right kind nearby: up to this much more (times its richness). */
export const DEPOSIT_BONUS = 0.5;
/** Which kind of site helps the farm that makes this: dairy herds graze the same rich pasture as beef cattle. */
export const siteOf = (c: Cargo): Cargo => (c === 'milk' ? 'livestock' : c);
/**
 * A site is the whole stretch of its own ground (coal country, plains, rock...) joined to where it
 * was found, and helps alike anywhere on it. Where that ground runs on and on (forest, pasture,
 * a river), it takes this many square miles of it nearest the find; fishing grounds less.
 */
export const DEPOSIT_PATCH_MAX = 250;
export const FISH_PATCH_MAX = 80;
/** An oil field is a small patch of its scrubland: a well must be drilled on it. */
export const OIL_PATCH_MAX = 40;
/** Off the patch, its help fades to nothing over this far (miles). */
export const DEPOSIT_FALLOFF = 2.5;
/** A farm stores up to this many months of output for the railway (it opens with that much ready). */
export const FARM_STORE_MONTHS = 2.5;
/** Without a train, wagons take this share of a farm's output to the nearest plant that wants
 *  it (falling to ROAD_SHARE_FAR at ROAD_RANGE, nothing beyond)... */
export const ROAD_SHARE = 0.25;
export const ROAD_SHARE_FAR = 0.08;
export const ROAD_RANGE = 45;
/** ...and what it cannot store or send is sold off locally at this share of the price. */
export const LOCAL_SALE = 0.3;
/** Plants get this share of their capacity from local farmers whatever the railway does (bought at full price). */
export const LOCAL_SUPPLY = 0.2;
/** A plant stores up to this many months of its input. */
export const PLANT_STORE_MONTHS = 2;
export const FOOD_PRICE = 100; // what a unit of food sells for in town
/** Food nobody needs (a plant's surplus with no train to take it, or more than a town can eat) sells at this share. */
export const FOOD_GLUT = 0.5;
/** A kind of car running fuller than this on a leg, on average, isn't counted as running empty. */
export const EMPTY_LEG = 0.1;
/**
 * Prices in town slide with supply (what it's had against what it wants): up to PRICE_SCARCE more
 * when it has none, falling PRICE_GLUT_SLOPE for each 100% over, to no less than PRICE_FLOOR.
 */
export const PRICE_SCARCE = 0.25;
export const PRICE_GLUT_SLOPE = 0.7;
export const PRICE_FLOOR = 0.3;
export const priceFactor = (supply: number) => (supply <= 1 ? 1 + PRICE_SCARCE * (1 - Math.max(0, supply)) : Math.max(PRICE_FLOOR, 1 - PRICE_GLUT_SLOPE * (supply - 1)));
/**
 * Goods (furniture): a plant's own town gets at most this share of what it makes; the rest is
 * kept for boxcars to other towns. Unless no train comes and the store fills: then the town buys
 * that too.
 */
export const LOCAL_GOODS_SHARE = 0.5;
/** A busy plant expands: by this much a month while running above PLANT_BUSY, up to PLANT_MAX_GROWTH times its first size. */
export const PLANT_BUSY = 0.85;
export const PLANT_EXPAND = 0.04;
export const PLANT_MAX_GROWTH = 3;
/** Moving a farm, mine or plant costs this share of what it cost to build (stock, record and upgrade go with it). */
export const MOVE_COST = 0.35;
/** Upgrading a plant: doubles what it can take (and the size it may grow to), for its first cost again. */
export const PLANT_UPGRADE_FACTOR = 2;
/** An upgraded plant's running costs, against its first. */
export const PLANT_UPGRADE_UPKEEP = 1.5;
/** How much bigger an upgraded plant's buildings stand. */
export const PLANT_UPGRADE_SCALE = 1.3;
/**
 * Levels 1 (as built), 2 (upgraded) and 3 (large works: plants in town only). Each: what it makes
 * or takes against level 1, its running costs, how big it stands, and what it cost all told (in
 * first costs: level 3 costs one and a half first costs on top of level 2).
 */
export const LEVEL_OUTPUT = [1, PLANT_UPGRADE_FACTOR, 3];
export const LEVEL_UPKEEP = [1, PLANT_UPGRADE_UPKEEP, 2];
export const LEVEL_SCALE = [1, PLANT_UPGRADE_SCALE, 1.55];
export const LEVEL_COST = [1, 2, 3.5];
export const LEVEL_NAME = ['', 'upgraded', 'large works'];
const lv = (level: number | undefined) => Math.max(1, Math.min(3, level ?? 1)) - 1;
export const levelOutput = (level?: number) => LEVEL_OUTPUT[lv(level)];
export const levelUpkeep = (level?: number) => LEVEL_UPKEEP[lv(level)];
export const levelScale = (level?: number) => LEVEL_SCALE[lv(level)];
export const levelCost = (level?: number) => LEVEL_COST[lv(level)];
/** The highest level a kind can reach: plants that make something go to large works, the rest stop at upgraded (police: not at all). */
export const maxLevel = (kind: IndustryKind) => { const t = industryById(kind); return t.civic ? 1 : t.product ? 3 : 2; };

// ---- Crime
/**
 * Crime in a town (0–1) follows hunger and idle workers. A town's founding folk live off its own
 * fields; the newcomers since (come for your trains, jobs and shows) need food from plants or
 * trains. Hunger is the share of them unfed, counting fully once they make CRIME_NEWCOMERS of
 * the town (less in a town that has grown less); CRIME_HUNGER at worst. Idle workers (more than
 * the jobs left) count by their share of the town, CRIME_IDLE times. A police station takes
 * CRIME_POLICE off it. Crime moves CRIME_PACE of the way toward that each month.
 */
export const CRIME_NEWCOMERS = 0.25;
export const CRIME_HUNGER = 0.8;
export const CRIME_IDLE = 6;
export const CRIME_POLICE = 0.5;
/** A police station hires this share of what a plant with its running costs would (a few dozen constables). */
export const POLICE_JOBS = 0.3;
export const CRIME_PACE = 0.3;
/** At full crime: earnings at its stations (fares, freight, goods sold there) fall by CRIME_EARN, and its plants work CRIME_WORK slower. */
export const CRIME_EARN = 0.25;
export const CRIME_WORK = 0.15;
/** Each month a town with crime above CRIME_THEFT_MIN may see a theft: this chance at full crime, costing about THEFT_COST (times its size, up to twice). */
export const CRIME_THEFT_MIN = 0.25;
export const CRIME_THEFT_CHANCE = 0.12;
export const THEFT_COST = 2_500;
/** A town is warned of once its crime passes this (and again a year on, if still above). */
export const CRIME_WARN = 0.35;
/** Food a town eats, per person per month; well-fed towns grow by up to TOWN_GROWTH a month. */
export const FOOD_PER_POP = 0.025;
export const TOWN_GROWTH = 0.012;
/**
 * A town keeps food beyond what it eats, up to FOOD_KEEP times its need: the spare (a well-stocked
 * town) helps it grow a little faster, up to TOWN_GROWTH_SPARE more a month. Only food past that
 * goes on trains; and only what no train takes sells cheaply. (Energy will be the next big spur.)
 */
export const FOOD_KEEP = 1.25;
export const TOWN_GROWTH_SPARE = 0.004;
/** A food car waiting at a plant's station can buy from the town's own share, down to this much
 *  of what it eats (it still grows, just more slowly). */
export const FOOD_FLOOR = 0.75;
/**
 * Food brought by train to a town that can't feed itself pays a premium on top of the usual price:
 * up to FOOD_RELIEF more for a town whose own plants fed none of it last month, less as they feed
 * more of it. It rewards hauling food out to the towns that need it.
 */
export const FOOD_RELIEF = 0.75;
/**
 * Energy: a town wants ENERGY_PER_POP units per person a month. Gas can meet up to GAS_SHARE of
 * it (lighting); power all of it. Energy sells at ENERGY_PRICE, and a town with all it wants grows
 * up to ENERGY_GROWTH more a month (half that if it is not well fed).
 */
export const ENERGY_PER_POP = 0.03;
export const GAS_SHARE = 0.5;
export const ENERGY_PRICE = 140;
export const ENERGY_GROWTH = 0.008;
/** Towns burn a little timber (firewood, building), and buy some furniture, per person a month. */
export const WOOD_PER_POP = 0.004 / RAW_SCALE;
export const WOOD_STORE_PRICE = 45 * RAW_SCALE;
export const FURNITURE_PER_POP = 0.01;
/** Towns build with steel (from 1856), per person a month. */
export const STEEL_PER_POP = 0.006;
/**
 * Jobs: a plant hires JOBS_PER_UPKEEP workers per dollar of its running costs a month, scaled by how
 * busy it is (a farm, mine or well hires FARM_JOBS of that, for the nearest town). A town with more
 * jobs than workers grows to fill them, by up to JOB_GROWTH of its size a month when fed at least
 * JOB_FED_FULL of what it eats; JOB_UNFED of that rate in a town fed JOB_FED_MIN or less.
 */
export const JOBS_PER_UPKEEP = 0.25;
export const FARM_JOBS = 0.5;
export const JOB_GROWTH = 0.012;
export const JOB_FED_MIN = 0.2;
export const JOB_UNFED = 0.25;
export const JOB_FED_FULL = 0.8;
/** Steel builds towns: one that gets all the steel it wants grows up to STEEL_GROWTH more a month (half that if not well fed). */
export const STEEL_GROWTH = 0.003;
/** Shows draw settlers: each venue adds VENUE_GROWTH × its draw × how full it was, up to VENUE_GROWTH_MAX a month for a town. */
export const VENUE_GROWTH = 0.006;
export const VENUE_GROWTH_MAX = 0.004;
/** A struggling town on your lines gets a notice at most this often (days). */
export const ADVICE_EVERY = 360;
/** Notices kept for the list in the top bar. */
export const NOTICES_KEEP = 60;
/** A station's train list shows what each train has dropped off there within this many days. */
export const DROP_RECENT = 120;
/** Towns buy a little coal for their stoves and grates, per person a month. */
export const COAL_PER_POP = 0.005 / RAW_SCALE;
export const COAL_STORE_PRICE = 40 * RAW_SCALE;
/** Freight loaded or unloaded per car per day. */
export const LOAD_PER_CAR_DAY = 25;
/** Industries count this far from a station (farms reach out to it from their fields). */
export const FREIGHT_REACH = CATCHMENT + 1.5;
/** A freight stop serves farms and plants whose land comes this close to it. */
export const STOP_REACH = 4.5;
/** A farm or mine whose land comes this close to one a freight stop already serves loads there too (next door, sharing the siding). */
export const STOP_NEIGHBOR = 2;
/** Freight stops need only this much room from any other station or stop. */
export const FREIGHT_STOP_GAP = 4;
/** A freight stop can be moved this far along its track (miles), to line it up with its farms. */
export const STOP_MOVE_MAX = 3;

// ---------------------------------------------------------------- rival railroads

/** How a rival railroad plays, set by the difficulty the game was started at. */
export interface RivalStyle {
  /** Most stations it will grow to. */
  stations: number;
  /** What it starts with. */
  cash: number;
  /** Days between its board meetings, where it decides what to build next. */
  think: number;
  /** How much it wants towns the player already serves (1: no more than any other town). */
  target: number;
  /** The chance it cuts fares in a town it is losing to the player, at each meeting. */
  war: number;
  /** The chance it builds a farm, mine or plant for its line, at each meeting. */
  industry: number;
  /** Trains it keeps on a line, at most. */
  trains: number;
}
export const RIVAL_STYLE: Record<string, RivalStyle> = {
  easy: { cash: 300_000, think: 120, target: 0.25, war: 0.1, industry: 0.15, trains: 2, stations: 6 },
  normal: { cash: 400_000, think: 75, target: 1, war: 0.3, industry: 0.25, trains: 2, stations: 10 },
  hard: { cash: 550_000, think: 55, target: 1.8, war: 0.5, industry: 0.3, trains: 3, stations: 14 },
  tycoon: { cash: 700_000, think: 40, target: 3, war: 0.8, industry: 0.35, trains: 3, stations: 18 },
};
export const rivalStyle = (start?: string) => RIVAL_STYLE[start ?? 'normal'] ?? RIVAL_STYLE.normal;
export const MAX_RIVALS = 4;
/** Months of each rival's accounts kept (for the finance report's all-time view). */
export const RIVAL_HISTORY = 600;
/** Names and colours for rival railroads, in the order they are taken. */
export const RIVALS: { name: string; short: string; color: number }[] = [
  { name: 'Bluewater & Western', short: 'B&W', color: 0x2f6db5 },
  { name: 'Copperhill Railway', short: 'CHR', color: 0xc0641e },
  { name: 'Lantern Valley Line', short: 'LVL', color: 0x7b3fa6 },
  { name: 'Northstar Rail Co.', short: 'NRC', color: 0x23857f },
  { name: 'Kestrel & Ashby', short: 'K&A', color: 0xa8323e },
  { name: 'Prairie Express', short: 'PXL', color: 0x8a7a22 },
];
/** Town pairs a rival will join: this far apart at least, and at most. */
export const RIVAL_MIN_LEN = 14;
export const RIVAL_MAX_LEN = 42;
/** A rival keeps this much cash back after building. */
export const RIVAL_RESERVE = 40_000;
/** A rival turns down a line longer than this many times the straight distance between its ends, or with more than RIVAL_MAX_BRIDGE of it on bridges. */
export const RIVAL_MAX_DETOUR = 1.8;
export const RIVAL_MAX_BRIDGE = 0.3;
/** A rival station stands at least this far from any other station. */
export const RIVAL_STATION_GAP = 3;
/** Days a rival train stands at each station. */
export const RIVAL_DWELL = 0.8;
/** Fare levels: standard, cut, deep cut. A cheaper fare wins riders: appeal goes as fare^-FARE_APPEAL. */
export const FARE_LEVELS = [1, 0.85, 0.7];
export const FARE_APPEAL = 2.2;
/** Clearance an overpass leaves above the track it crosses, and how steep its ramps may be. */
export const OVERPASS_CLEAR = 0.75;
export const OVERPASS_SLOPE = 0.14;
/** Steeper ramps where a rival lifts a line it already has over new player track (there's less room). */
export const OVERPASS_RETRO_SLOPE = 0.2;
/** How far either side of a station its loops run: no ramp may reach into them. */
export const RIVAL_LOOP_SPAN = 3.4;
/** A rival this deep in the red for BUST_MONTHS months in a row goes bust. */
export const BUST_CASH = -100_000;
export const BUST_MONTHS = 6;
/** A bust rival's lines stay for sale this long (months), then are torn up. */
export const SALE_MONTHS = 6;
/** What buying out a rival costs, against what it owns: a going concern, and a bust one. */
export const BUYOUT_PREMIUM = 1.3;
export const BUYOUT_BUST = 0.5;
