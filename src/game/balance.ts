// All the tunable numbers in one place.

export const START_YEAR = 1830;
export const START_MONEY = 300_000; // (tests and dev games)

/** How a new company is founded: sets the money it starts with. */
export interface StartKind { id: string; name: string; tag: string; cash: number; blurb: string }
export const STARTS: StartKind[] = [
  { id: 'fortune', name: 'Family Fortune', tag: 'Easy', cash: 1_000_000, blurb: 'You inherit a fortune. Build as you please; the bank is there if you overreach.' },
  { id: 'shoestring', name: 'Shoestring', tag: 'Hard', cash: 125_000, blurb: 'Just enough for a short line, two small stations and a light engine. Every dollar counts.' },
  { id: 'debt', name: 'Deep in Debt', tag: 'Tycoon', cash: -25_000, blurb: 'You start owing your backers. Borrow from the bank to lay your first track, and earn your way out.' },
];
export const startById = (id: string | undefined) => STARTS.find((s) => s.id === id);

// Construction
export const TRACK_PER_UNIT = 1_000;
export const EARTHWORK_PER_UNIT_RISE = 2_500;
export const BRIDGE_PER_UNIT = 5_000;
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
export const FARE_PER_UNIT = 4; // $ per passenger per unit of distance (on time, no stops on the way, reference speed)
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

export interface EngineType {
  id: string;
  name: string;
  cost: number;
  maxCars: number;
  vmax: number; // units per day on the level
  power: number; // how well it copes with load on grades
  upkeep: number; // per month
  scale: number; // model size
}

export const ENGINES: EngineType[] = [
  { id: 'light', name: 'Light 4-4-0', cost: 30_000, maxCars: 3, vmax: 2.6, power: 1.0, upkeep: 900, scale: 1.0 },
  { id: 'mogul', name: 'Mogul 2-6-0', cost: 52_000, maxCars: 5, vmax: 2.85, power: 1.5, upkeep: 1_400, scale: 1.12 },
  { id: 'consolidation', name: 'Consolidation 2-8-0', cost: 80_000, maxCars: 8, vmax: 3.15, power: 2.1, upkeep: 2_000, scale: 1.25 },
];
export const engineById = (id: string) => ENGINES.find((e) => e.id === id) ?? ENGINES[0];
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
  /** Freight cars: what they carry (passenger cars carry people). */
  cargo?: Cargo;
}

export const CAR_TYPES: CarType[] = [
  { id: 'pax', name: 'Passenger car', cost: 6_000, capacity: 40, unit: 'passengers', upkeep: 150 },
  { id: 'cattle', name: 'Cattle car', cost: 5_500, capacity: 20, unit: 'head of cattle', upkeep: 110, cargo: 'livestock' },
  { id: 'grain', name: 'Grain car', cost: 5_000, capacity: 30, unit: 'tons of grain', upkeep: 100, cargo: 'grain' },
  { id: 'fish', name: 'Fish car', cost: 5_500, capacity: 30, unit: 'tons of fish', upkeep: 110, cargo: 'fish' },
  { id: 'food', name: 'Food car', cost: 6_500, capacity: 40, unit: 'crates of food', upkeep: 120, cargo: 'food' },
];
/** The car that carries a cargo. */
export const carFor = (cargo: Cargo) => CAR_TYPES.find((c) => c.cargo === cargo)!;
export const carById = (id: string) => CAR_TYPES.find((c) => c.id === id) ?? CAR_TYPES[0];

export const LOCO_LEN = 1.0;
export const TENDER_LEN = 0.6;
export const CAR_LEN = 0.9;
export const GAP = 0.08;
export function trainLength(cars: number, engineId = 'light') {
  const k = engineById(engineId).scale;
  return (LOCO_LEN + TENDER_LEN) * k + GAP + cars * (GAP + CAR_LEN);
}
/** Engine plus tender, front to back. */
export function engineGroupLen(engineId = 'light') {
  const k = engineById(engineId).scale;
  return LOCO_LEN * k + GAP + TENDER_LEN * k;
}
// End-of-line stations: the tracks run on past the station point, then draw together into a
// turntable where engines turn for the trip back.
export const STUB_STRAIGHT = 2.35; // room for a train to pull up an engine's length past the station point
export const STUB_CONVERGE = 1.4; // where the tracks draw together into the turntable
export const TURNTABLE_R = 1.15; // fits the longest engine and tender
export const RUNAROUND_SPEED = 6; // a light engine on its own, units per day
export const TURN_DAYS = 0.6; // half a turn of the table
export const SWAP_DAYS = 1.5; // no room to run round: the engine is uncoupled and a fresh one couples on the far end

/** Station sidings are sized for a train of this many cars behind a mid-size engine. */
export const SIDING_CARS = 5;
export const SIDING_LEN = trainLength(SIDING_CARS, 'mogul');
/** Platforms fit the longest train calling at them, and are never shorter than the default train. */
export const PLATFORM_MIN = trainLength(3, 'light');
/** Where trains swerve onto a station's loop or across its crossovers: this far beyond the platform end. */
export const XO_START = 0.15;
export const XO_END = 1.9;
/** Stations closer than this would share passengers and have no room for platforms and crossovers between them. */
export const MIN_STATION_GAP = 2 * CATCHMENT;

// Tunnels: offered in the Lay Track panel. Where a hill stands at least TUNNEL_MIN_COVER above a
// straight grade from one end of new track to the other, the track goes through it instead of over.
export const TUNNEL_PER_UNIT = 14_000;
export const TUNNEL_UPKEEP = 40; // per unit per month

// ---- Land: the map grows a tile at a time, each dearer than the last.
export const LAND_PRICE = 250_000;
export const LAND_GROWTH = 1.6;
/** Price of the next tile after `bought` have been bought. */
export function landPrice(bought: number): number {
  return Math.round((LAND_PRICE * Math.pow(LAND_GROWTH, bought)) / 10_000) * 10_000;
}
export const TUNNEL_MIN_COVER = 1;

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
  { id: 'trestle', name: 'Timber Trestle', costPerUnit: 3_000, speedCap: 1.4, maxLen: 10, upkeep: 60, blurb: 'Cheap and quick. Trains must slow down, and the timber needs constant repair.' },
  { id: 'stone', name: 'Stone Arch Viaduct', costPerUnit: 6_500, speedCap: 2.3, maxLen: 20, upkeep: 20, blurb: 'Solid masonry that lasts. Gentle speed limit.' },
  { id: 'truss', name: 'Iron Truss', costPerUnit: 9_500, speedCap: Infinity, maxLen: 40, upkeep: 35, blurb: 'Full speed and long spans.' },
  { id: 'steelarch', name: 'Steel Arch', costPerUnit: 15_000, speedCap: Infinity, maxLen: Infinity, upkeep: 30, blurb: 'The showpiece. Crosses anything at full speed.' },
];
export const bridgeById = (id: string) => BRIDGE_TYPES.find((b) => b.id === id) ?? BRIDGE_TYPES[0];

// ---- Farms and food industries
export type Cargo = 'grain' | 'livestock' | 'fish' | 'food';
/** What farms and fisheries produce (and plants take in). */
export const RAW: Cargo[] = ['grain', 'livestock', 'fish'];
export const CARGO: Record<Cargo, { name: string; unit: string; units: string; icon: string; price: number; freight: number }> = {
  // price: what a processor pays for one unit; freight: the railway's rate per unit per mile
  grain: { name: 'Grain', unit: 'ton', units: 'tons', icon: '🌾', price: 45, freight: 1.0 },
  livestock: { name: 'Cattle', unit: 'head', units: 'head', icon: '🐄', price: 80, freight: 1.6 },
  fish: { name: 'Fish', unit: 'ton', units: 'tons', icon: '🐟', price: 50, freight: 1.5 },
  // Bread, flour and meat from the plants, for towns that don't make enough of their own.
  food: { name: 'Food', unit: 'crate', units: 'crates', icon: '🧺', price: 100, freight: 1.4 },
};

export type IndustryKind = 'grainfarm' | 'ranch' | 'fishery' | 'mill' | 'packer';
export interface IndustryType {
  id: IndustryKind;
  name: string;
  icon: string;
  cost: number;
  upkeep: number; // per month
  /** Farms: what they grow, and how much a month on ideal land. */
  makes?: Cargo;
  /** Processors: what they take, how much a month they can handle when built, and food per unit. */
  takes?: Cargo;
  /** Processors: other cargo they take too, and how much of their main input each unit counts as. */
  alsoTakes?: Partial<Record<Cargo, number>>;
  /** Processors: what they make from each input (for their panel). */
  products?: Partial<Record<Cargo, string>>;
  /** Half-width of its footprint (default: farm or plant size). */
  size?: number;
  rate: number;
  food?: number;
  /** Farms: how well each kind of land suits them (land key -> 0..1.2). */
  land?: Record<string, number>;
  blurb: string;
}
export const INDUSTRIES: IndustryType[] = [
  { id: 'grainfarm', name: 'Grain farm', icon: '🌾', cost: 40_000, upkeep: 700, makes: 'grain', rate: 175,
    land: { plains: 1, bottomland: 1.15, pasture: 0.45, scrub: 0.2 }, blurb: 'Fields of wheat and corn. Best on open plains and river bottomland.' },
  { id: 'ranch', name: 'Cattle ranch', icon: '🐄', cost: 45_000, upkeep: 800, makes: 'livestock', rate: 95,
    land: { pasture: 1, plains: 0.55, bottomland: 0.6, scrub: 0.45, marsh: 0.2 }, blurb: 'Fenced grazing and a barn. Best on green pasture.' },
  { id: 'fishery', name: 'Fishery', icon: '🐟', cost: 35_000, upkeep: 650, makes: 'fish', rate: 120, size: 1.6,
    blurb: 'Boats, a wharf and a smokehouse on the shore. Best by open water, near fishing grounds. Fish go to a packing plant, or straight to the stores in town.' },
  { id: 'mill', name: 'Flour mill & bakery', icon: '🍞', cost: 70_000, upkeep: 1_200, takes: 'grain', rate: 150, food: 1, products: { grain: 'Bread and flour' },
    blurb: 'Grinds grain and bakes bread for the town. Built in a town.' },
  { id: 'packer', name: 'Meat packing plant', icon: '🥩', cost: 80_000, upkeep: 1_400, takes: 'livestock', alsoTakes: { fish: 0.5 }, rate: 85, food: 2, products: { livestock: 'Meat', fish: 'Tinned fish' },
    blurb: 'Turns cattle (and fish) into meat and tinned fish for the town. Built in a town.' },
];
export const industryById = (id: string) => INDUSTRIES.find((i) => i.id === id) ?? INDUSTRIES[0];

/** Farms judge their land this far around them. Farm buildings and fields fill about this much. */
export const FARM_RADIUS = 5;
export const FARM_SIZE = 3.2; // half-width of a farm's fields
export const PLANT_SIZE = 1.2; // half-width of a mill or packing plant
export const FARM_MIN_SUIT = 0.25; // poorer land than this will not do
/** Half-width of an industry's footprint. */
export const sizeOf = (kind: IndustryKind) => { const t = industryById(kind); return t.size ?? (t.makes ? FARM_SIZE : PLANT_SIZE); };
/** A fishery needs at least this share of water around it, and does best with about FISH_GOOD_WATER. */
export const FISH_MIN_WATER = 0.12;
export const FISH_GOOD_WATER = 0.45;
/** Fishing grounds help a fishery this far off (they lie out in open water). */
export const FISH_REACH = 14;
/** Fish sold straight to a town's stores: a unit of food per ton, at this price. */
export const FISH_STORE_PRICE = 70;
/** A raw-material site of the right kind nearby: up to this much more (times its richness). */
export const DEPOSIT_BONUS = 0.5;
export const DEPOSIT_REACH = 9;
/** A farm stores up to this many months of output for the railway. */
export const FARM_STORE_MONTHS = 3;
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
/** A busy plant expands: by this much a month while running above PLANT_BUSY, up to PLANT_MAX_GROWTH times its first size. */
export const PLANT_BUSY = 0.85;
export const PLANT_EXPAND = 0.04;
export const PLANT_MAX_GROWTH = 3;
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
/** Freight loaded or unloaded per car per day. */
export const LOAD_PER_CAR_DAY = 25;
/** Industries count this far from a station (farms reach out to it from their fields). */
export const FREIGHT_REACH = CATCHMENT + 1.5;
/** A freight stop serves farms and plants whose land comes this close to it. */
export const STOP_REACH = 4.5;
/** Freight stops need only this much room from any other station or stop. */
export const FREIGHT_STOP_GAP = 4;
