import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { buildOilDemo } from '../src/dev/farmDemo';
import { depositStrength } from '../src/game/industry';
import { seedRandom, VALLEY } from './helpers';

const inYear = (g: Game, year: number) => { g.day = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

describe('oil', () => {
  it('an oil well comes in 1859, on an oil field that has been found', () => {
    seedRandom(2);
    const g = new Game(generateWorld(VALLEY), 'T');
    const d = g.world.deposits.find((x) => x.kind === 'oil')!;
    expect(d).toBeTruthy();
    expect(g.industrySite('oilwell', d.x, d.z).why).toMatch(/1859/);
    inYear(g, 1860);
    d.foundYear = 1900;
    expect(g.industrySite('oilwell', d.x, d.z).ok).toBe(false); // not found yet
    d.foundYear = 1858;
    // Somewhere on the field there's ground to drill (not on a town or the water).
    let ok = false;
    for (let r = 0; r < 4 && !ok; r += 0.5) for (let a = 0; a < 12 && !ok; a++) {
      const x = d.x + Math.cos(a) * r, z = d.z + Math.sin(a) * r;
      if (depositStrength(g.world, d, x, z) >= 0.5 && g.industrySite('oilwell', x, z).ok) ok = true;
    }
    expect(ok).toBe(true);
    // Away from any field: no.
    const far = g.world.towns[0];
    expect(g.industrySite('oilwell', far.x + 12, far.z + 12).ok).toBe(false);
  });

  it('tank cars carry crude to the refinery; its lamp oil lights the town', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    buildOilDemo(g);
    const well = [...g.industries.values()].find((i) => i.kind === 'oilwell');
    const ref = [...g.industries.values()].find((i) => i.kind === 'refinery');
    expect(well && ref).toBeTruthy();
    const town = g.world.towns[ref!.town! - 1];
    expect([...g.trains.values()][0].consist).toEqual(['tank', 'tank', 'tank']);
    for (let d = 0; d < 120; d++) g.tick(1);
    const sum = (k: 'rail' | 'made' | 'eaten') => ref!.history.reduce((a, m) => a + (m[k] ?? 0), 0);
    expect(well!.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(0);
    expect(sum('rail')).toBeGreaterThan(0);
    expect(sum('made')).toBeGreaterThan(0);
    expect(sum('eaten')).toBeGreaterThan(0); // its town bought lamp oil
    expect(town.energy?.lamp ?? 0).toBeGreaterThan(0);
    expect(town.why!.at(-1)!.lit).toBeGreaterThan(0);
  });

  it('lamp oil brought in takes from the room for gas: together they light at most half a town', () => {
    seedRandom(4);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    const t = g.world.towns[0];
    const need = g.energyNeed(t);
    expect(g.townWant(t, 'lampoil')).toBeCloseTo(need * B.GAS_SHARE);
    (t.got ??= {}).lampoil = need * 0.3;
    // Gas may make up only the rest of the half.
    expect(g.energyRoom(t, 'gas')).toBeLessThanOrEqual(Math.max(0, need * g.monthFrac() * B.GAS_SHARE - need * 0.3) + 1e-9);
    (t.got ??= {}).gas = need * 0.2;
    expect(g.townWant(t, 'lampoil')).toBeCloseTo(need * 0.3); // what lamp oil may still fill of the half
  });

  it('with no refinery on the route, crude is left at the well, and the train says why', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    buildOilDemo(g);
    const ref = [...g.industries.values()].find((i) => i.kind === 'refinery')!;
    g.removeIndustry(ref.id);
    const t = [...g.trains.values()].find((x) => x.consist.includes('tank'))!;
    for (let d = 0; d < 40; d++) g.tick(1);
    expect((t.freight ?? []).filter((l) => l.cargo === 'oil').length).toBe(0);
    const s = g.stranded(t);
    expect(s.map((x) => x.cargo)).toContain('oil');
    expect(s.find((x) => x.cargo === 'oil')!.takers.map((ty) => ty.id)).toEqual(['gasworks', 'power', 'refinery']);
  });

  it('a gasworks or power station burns crude: a ton counts as 1.25 or 1.5 tons of coal', () => {
    expect(B.industryById('gasworks').alsoTakes?.oil).toBe(1.25);
    expect(B.industryById('power').alsoTakes?.oil).toBe(1.5);
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    buildOilDemo(g);
    g.money += 1e6;
    const ref = [...g.industries.values()].find((i) => i.kind === 'refinery')!;
    const town = g.world.towns[ref.town! - 1];
    g.removeIndustry(ref.id);
    // A gasworks where the refinery stood, with only crude to burn.
    const gas = g.buildIndustry('gasworks', ref.x, ref.z, ref.rot)!;
    expect(gas).toBeTruthy();
    const t = [...g.trains.values()].find((x) => x.consist.includes('tank'))!;
    expect(g.stranded(t).map((x) => x.cargo)).not.toContain('oil'); // the gasworks takes it
    for (let d = 0; d < 90; d++) g.tick(1);
    const side = gas.history.reduce((a, m) => a + (m.side?.oil?.rail ?? 0), 0);
    const used = gas.history.reduce((a, m) => a + (m.side?.oil?.used ?? 0), 0);
    expect(side).toBeGreaterThan(0); // tank cars brought it crude
    expect(used).toBeGreaterThan(0); // and it burned it
    expect(town.energy?.gas ?? 0).toBeGreaterThan(0); // lighting the town
  });

  it('a refinery out of the route\'s reach (past the station ring in a grown town) is named, with how far it is', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    buildOilDemo(g);
    const ref = [...g.industries.values()].find((i) => i.kind === 'refinery')!;
    const t = [...g.trains.values()].find((x) => x.consist.includes('tank'))!;
    const st = t.stops.map((id) => g.stations.get(id)!).find((s) => g.serves(s, ref))!;
    // Move the refinery out past the station's reach, as if built at the edge of a grown town.
    const dx = ref.x - st.x, dz = ref.z - st.z, d = Math.hypot(dx, dz) || 1;
    ref.x = st.x + (dx / d) * (B.FREIGHT_REACH + 3); ref.z = st.z + (dz / d) * (B.FREIGHT_REACH + 3);
    const oil = g.stranded(t).find((x) => x.cargo === 'oil')!;
    expect(oil).toBeTruthy();
    expect(oil.plants[0].ind.id).toBe(ref.id);
    expect(oil.plants[0].dist).toBeGreaterThan(B.FREIGHT_REACH);
  });

  it('a route with a refinery strands nothing', () => {
    seedRandom(5);
    const g = new Game(generateWorld(VALLEY), 'T');
    inYear(g, 1865);
    buildOilDemo(g);
    const t = [...g.trains.values()].find((x) => x.consist.includes('tank'))!;
    expect(g.stranded(t)).toEqual([]);
  });

  it('a tank car carries crude or lamp oil, one at a time, and comes in 1859', () => {
    const tank = B.carById('tank');
    expect(B.carCap(tank, 'oil')).toBeGreaterThan(0);
    expect(B.carCap(tank, 'lampoil')).toBeGreaterThan(0);
    expect(tank.year).toBe(1859);
    expect(B.carFor('lampoil').id).toBe('tank');
  });
});
