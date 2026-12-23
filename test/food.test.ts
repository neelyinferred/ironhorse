import { describe, it, expect } from 'vitest';
import { spotBonus } from '../src/game/industry';
import { Game } from '../src/game/game';
import { generateWorld, type Town } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { findTownSite, findFarmSetup } from '../src/dev/farmDemo';
import { buildDemo } from '../src/dev/demo';
import { serialize, restore } from '../src/game/save';
import { seedRandom, VALLEY } from './helpers';

const inYear = (g: Game, year: number) => { g.day = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

/** A spot just outside a town for a market garden (or null). */
function gardenSite(g: Game, town: Town): { x: number; z: number } | null {
  const half = B.sizeOf('marketgarden');
  for (let r = town.radius + half + 0.6; r <= town.radius + half + B.industryById('marketgarden').nearTown!; r += 0.25) {
    for (let a = 0; a < Math.PI * 2; a += 0.1) {
      const x = town.x + Math.cos(a) * r, z = town.z + Math.sin(a) * r;
      if (g.industrySite('marketgarden', x, z).ok) return { x, z };
    }
  }
  return null;
}

function world(seed = 5) {
  seedRandom(seed);
  const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
  g.money += 2e6;
  return g;
}

describe('new food: market gardens, dairies, creameries, canneries and large works', () => {
  it('a market garden goes at the edge of a town, and feeds it by cart with no train at all', () => {
    const g = world();
    const towns = [...g.world.towns].sort((a, b) => b.pop - a.pop);
    let town: Town | undefined, at: { x: number; z: number } | null = null;
    for (const t of towns) { at = gardenSite(g, t); if (at) { town = t; break; } }
    expect(at).not.toBeNull();
    // Not out in open country, nor in the town itself.
    const far = g.industrySite('marketgarden', town!.x + town!.radius + 15, town!.z);
    expect(far.ok).toBe(false);
    expect(g.industrySite('marketgarden', town!.x, town!.z).ok).toBe(false);
    const garden = g.buildIndustry('marketgarden', at!.x, at!.z)!;
    expect(garden.town).toBeUndefined(); // a farm: it has no plant's town
    expect(g.gardenTown(garden)?.id).toBe(town!.id);
    for (let d = 0; d < 65; d++) g.tick(1);
    expect(town!.fed).toBeGreaterThan(0);
    const month = garden.history[garden.history.length - 1];
    expect(month.road).toBeGreaterThan(0); // carted to market
    expect(month.road).toBeLessThanOrEqual(month.made * B.GARDEN_LOCAL + 1e-6);
    expect(garden.stock).toBeGreaterThan(0); // the rest waits for a train
  });

  it('produce and fish sell to any town\'s stores as food; food cars and boxcars carry produce', () => {
    expect(B.foodPer('produce')).toBe(B.PRODUCE_FOOD);
    expect(B.foodPer('fish')).toBe(B.FISH_FOOD);
    expect(B.carCap(B.carById('food'), 'produce')).toBeGreaterThan(0);
    expect(B.carCap(B.carById('food'), 'milk')).toBeGreaterThan(0);
    expect(B.carCap(B.carById('boxcar'), 'produce')).toBeGreaterThan(0);
    const g = world();
    buildDemo(g);
    const st = [...g.stations.values()].find((s) => s.towns.length)!;
    expect(g.freightDemand(st, 'produce')).toBeGreaterThan(0);
  });

  it('a creamery makes food of milk; a cannery waits for 1870 and takes nearly anything', () => {
    const g = world();
    const town = [...g.world.towns].sort((a, b) => b.pop - a.pop)[0];
    const at = findTownSite(g, 'creamery', town)!;
    const cr = g.buildIndustry('creamery', at.x, at.z)!;
    cr.stock = 100;
    for (let d = 0; d < 31; d++) g.tick(1);
    expect(cr.history[0].made).toBeGreaterThan(0);
    expect(B.industryById('creamery').product).toBe('food');
    const spot = findTownSite(g, 'mill', town);
    expect(g.industrySite('cannery', spot?.x ?? town.x, spot?.z ?? town.z).why).toMatch(/1870/);
    inYear(g, 1871);
    const c = findTownSite(g, 'cannery', town)!;
    const can = g.buildIndustry('cannery', c.x, c.z)!;
    expect(can).toBeTruthy();
    const ty = B.industryById('cannery');
    for (const k of ['fish', 'livestock', 'milk'] as const) expect(ty.alsoTakes![k]).toBeGreaterThan(0);
    // More food from a ton than a packing plant or mill gets.
    expect(ty.yield!).toBeGreaterThan(B.industryById('mill').yield!);
  });

  it('a plant can go on to large works: three times its first size, for one and a half times its cost', () => {
    const g = world();
    const town = [...g.world.towns].sort((a, b) => b.pop - a.pop)[0];
    const at = findTownSite(g, 'mill', town)!;
    const mill = g.buildIndustry('mill', at.x, at.z)!;
    const ty = B.industryById('mill'), first = mill.rate;
    expect(g.upgradeIndustry(mill.id)).toBe(true);
    const blocked = g.upgradeBlocked(mill);
    if (blocked) { expect(blocked).toMatch(/No room/); return; } // hemmed in where it stands: Move & upgrade
    const before = g.money;
    expect(g.upgradeIndustry(mill.id)).toBe(true);
    expect(mill.level).toBe(3);
    expect(mill.rate).toBeCloseTo(first * 3, 6);
    expect(before - g.money).toBeCloseTo(ty.cost * 1.5, 0);
    expect(g.upgradeBlocked(mill)).toMatch(/as big as it gets/);
    // Farms and venues stop at upgraded; police can't be upgraded.
    expect(B.maxLevel('grainfarm')).toBe(2);
    expect(B.maxLevel('theatre')).toBe(2);
    expect(B.maxLevel('police')).toBe(1);
  });
});

describe('crime', () => {
  /** A town grown well past its founding size, with nothing to feed the newcomers. */
  function grownTown(g: Game) {
    const t = [...g.world.towns].sort((a, b) => b.pop - a.pop)[0];
    t.history = [Math.round(t.pop * 0.6), t.pop];
    t.base = t.pop;
    t.fed = 0;
    return t;
  }

  it('follows hungry newcomers and idle workers; the founding folk feed themselves', () => {
    const g = world();
    const t = grownTown(g);
    let c = g.crimeCauses(t);
    expect(c.newcomers).toBeCloseTo(0.4, 2);
    expect(c.hunger).toBeCloseTo(1, 6);
    expect(c.target).toBeCloseTo(B.CRIME_HUNGER, 6);
    // Feeding the newcomers is enough.
    t.fed = 0.4;
    expect(g.crimeCauses(t).hunger).toBeCloseTo(0, 6);
    // A town that hasn't grown has no hunger to speak of, fed or not.
    t.history = [t.pop]; t.base = t.pop; t.fed = 0;
    expect(g.crimeCauses(t).hunger).toBe(0);
    // Idle workers: more hired than jobs left.
    t.hired = Math.round(t.pop * 0.05); t.jobs = 0;
    c = g.crimeCauses(t);
    expect(c.idle).toBeCloseTo(0.05, 2);
    expect(c.target).toBeCloseTo(B.CRIME_IDLE * c.idle, 6);
  });

  it('rises month by month, takes a share of earnings there, and a police station halves it', () => {
    const g = world();
    const t = grownTown(g);
    const crimeAfter = (months: number) => {
      for (let m = 0; m < months; m++) { t.history = [Math.round(t.pop * 0.6), t.pop]; (g as any).updateCrime(t); }
      return t.crime!;
    };
    const a = crimeAfter(1), b = crimeAfter(5);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThanOrEqual(B.CRIME_HUNGER + 1e-6);
    // Earnings in the town lose CRIME_EARN times its crime.
    t.crime = 0.5; t.lost = 0;
    const kept = (g as any).crimeTakeTown(t, 1000);
    expect(kept).toBeCloseTo(1000 * (1 - B.CRIME_EARN * 0.5), 6);
    expect(t.lost).toBeCloseTo(1000 * B.CRIME_EARN * 0.5, 6);
    // A police station (from 1845) halves where it's heading.
    const before = g.crimeCauses(t).target;
    expect(g.industrySite('police', t.x, t.z).why ?? '').toMatch(/1845|town/);
    inYear(g, 1846);
    const at = findTownSite(g, 'police', t)!;
    const police = g.buildIndustry('police', at.x, at.z)!;
    expect(police.town).toBe(t.id);
    expect(g.policed(t)).toBe(true);
    expect(g.crimeCauses(t).target).toBeCloseTo(before * (1 - B.CRIME_POLICE), 6);
    expect(g.jobsAt(police)).toBeGreaterThan(0);
    // It takes no freight.
    expect(g.townJobs().get(t.id)).toBeGreaterThan(0);
  });

  it('thieves strike towns with a station and bad crime, and the town is warned of', () => {
    const g = world();
    buildDemo(g);
    const st = [...g.stations.values()].find((s) => s.towns.length)!;
    const t = g.world.towns[st.towns[0] - 1];
    t.history = [Math.round(t.pop * 0.6), t.pop]; t.base = t.pop; t.fed = 0;
    t.crime = 0.8;
    const money = g.money;
    let warned = 0;
    g.on((e) => { if (e.type === 'message' && e.town === t.id) warned++; });
    for (let m = 0; m < 40; m++) { t.history = [Math.round(t.pop * 0.6), t.pop]; t.fed = 0; (g as any).updateCrime(t); }
    expect(warned).toBeGreaterThan(0);
    expect(g.money).toBeLessThan(money); // at least one theft in 40 months at this level
    expect(g.books.open.upkeep.theft).toBeGreaterThan(0);
    expect(g.townAdvice(t).some((a) => a.key === 'crime')).toBe(true);
  });

  it('survives a save', () => {
    const g = world();
    const t = grownTown(g);
    t.crime = 0.42; t.lostLast = 1234; t.crimeWarned = 99;
    const data = JSON.parse(JSON.stringify(serialize(g, '1')));
    const h = new Game(generateWorld(data.config), 'T');
    restore(h, data);
    const t2 = h.world.towns[t.id - 1];
    expect(t2.crime).toBe(0.42);
    expect(t2.lostLast).toBe(1234);
    expect(t2.crimeWarned).toBe(99);
  });
});

describe('what a town needs, on its map label', () => {
  it('lists hunger, crime without police, the dark, and idle plants\' inputs, most pressing first', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 2e6;
    const t = [...g.world.towns].sort((a, b) => b.pop - a.pop)[0];
    t.history = [Math.round(t.pop * 0.6), t.pop]; t.base = t.pop; t.fed = 0; t.crime = 0.6;
    inYear(g, 1850);
    let keys = g.townNeeds(t).map((n) => n.key);
    expect(keys.slice(0, 2)).toEqual(['food', 'police']);
    expect(keys).toContain('energy');
    expect(g.townNeeds(t)[1].urgent).toBe(true);
    // Fed and policed: those go.
    t.fed = 1;
    const at = findTownSite(g, 'police', t)!;
    g.buildIndustry('police', at.x, at.z);
    keys = g.townNeeds(t).map((n) => n.key);
    expect(keys).not.toContain('food');
    expect(keys).not.toContain('police');
    // A steel mill standing idle wants ore.
    inYear(g, 1860);
    const s = findTownSite(g, 'steelmill', t);
    if (s) {
      const mill = g.buildIndustry('steelmill', s.x, s.z)!;
      mill.history.push({ made: 0, rail: 0, road: 0, local: 0 }); mill.use = 0;
      expect(g.townNeeds(t).map((n) => n.key)).toContain('ore');
    }
  });

  it('leaves out goods a town only buys in its shops, short of them or not', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 2e6;
    const s = findFarmSetup(g, 'logging', new Set(), 'furniture', 0.3);
    g.buildIndustry('logging', s.farm.x, s.farm.z);
    const t = g.world.towns.find((x) => g.townWant(x, 'timber') > 0)!;
    t.supply = { ...(t.supply ?? {}), timber: 0 };
    expect(g.suppliable(t).some((x) => x.good === 'timber')).toBe(true);
    expect(g.supplyRatio(t, 'timber')).toBeLessThan(0.3);
    expect(g.townNeeds(t).map((n) => n.key)).not.toContain('timber');
  });
});

describe('dairy farms', () => {
  it('do better on a livestock site, as a ranch does', () => {
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const d = g.world.deposits.find((x) => x.kind === 'livestock')!;
    expect(d).toBeDefined();
    expect(spotBonus(g.world, 'dairy', d.x, d.z)).toBeGreaterThan(0);
    expect(spotBonus(g.world, 'dairy', d.x, d.z)).toBeCloseTo(spotBonus(g.world, 'ranch', d.x, d.z), 5);
  });
});
