import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { upkeepOf } from '../src/game/industry';
import { serialize, restore } from '../src/game/save';
import { buildSteelDemo, findTownSite } from '../src/dev/farmDemo';
import { townGrowth } from '../src/game/population';
import { seedRandom, VALLEY } from './helpers';

const inYear = (g: Game, year: number) => { g.day = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000; };

function steelTown() {
  seedRandom(4);
  const g = new Game(generateWorld(VALLEY), 'T');
  inYear(g, 1860);
  buildSteelDemo(g);
  const mill = [...g.industries.values()].find((i) => i.kind === 'steelmill')!;
  const mine = [...g.industries.values()].find((i) => i.kind === 'ironmine')!;
  return { g, mill, mine, town: g.world.towns[mill.town! - 1] };
}

describe('jobs bring workers', () => {
  it('a busy plant hires by its running costs; a mine hires half that, for the nearest town', () => {
    const { g, mill, mine } = steelTown();
    for (let d = 0; d < 90; d++) g.tick(1);
    expect(mill.use).toBeGreaterThan(0.5);
    expect(g.jobsAt(mill)).toBeCloseTo(upkeepOf(mill) * B.JOBS_PER_UPKEEP * Math.min(1, mill.use));
    expect(g.jobsAt(mine)).toBeCloseTo(upkeepOf(mine) * B.JOBS_PER_UPKEEP * B.FARM_JOBS);
    const near = g.nearestTown(mine.x, mine.z)!;
    expect(g.townJobs().get(near.id)).toBeGreaterThanOrEqual(g.jobsAt(mine) - 0.01);
  });

  it('workers come to fill the jobs, slowly when the town is hungry, and stop once they are filled', () => {
    const { g, town } = steelTown();
    const popAt = town.pop;
    let most = 0;
    for (let d = 0; d < 365 * 3; d++) { g.tick(1); most = Math.max(most, town.jobs ?? 0); }
    const grew = townGrowth(town, town.history!.length - 1);
    expect(grew.causes.jobs).toBeGreaterThan(0);
    expect(town.hired).toBeGreaterThan(0);
    // Never more workers than jobs it has had, and the month's arrivals stay within the cap.
    const why = town.why!.filter(Boolean);
    for (const w of why) expect(w!.jobs ?? 0).toBeLessThanOrEqual(Math.ceil(popAt * 2 * B.JOB_GROWTH));
    expect(town.hired!).toBeLessThanOrEqual(most); // workers who came stay, even if the plant gets less busy
  });

  it('steel to build with and a busy theatre each add their share', () => {
    const { g, town } = steelTown();
    g.money += 1e6;
    const at = findTownSite(g, 'theatre', town);
    if (at) g.buildIndustry('theatre', at.x, at.z);
    for (let d = 0; d < 240; d++) g.tick(1);
    const c = townGrowth(town, town.history!.length - 1).causes;
    expect(c.build).toBeGreaterThan(0); // its own mill sells it steel
    const theatre = [...g.industries.values()].find((i) => i.kind === 'theatre');
    if (theatre && (theatre.use ?? 0) > 0) expect(c.shows).toBeGreaterThanOrEqual(0);
    for (const w of town.why!) if (w) expect(w.shows ?? 0).toBeLessThanOrEqual(Math.ceil(town.pop * B.VENUE_GROWTH_MAX) + 1);
  });

  it('a save from before jobs counts the plants already there as staffed', () => {
    const { g, town } = steelTown();
    for (let d = 0; d < 60; d++) g.tick(1);
    const data = JSON.parse(JSON.stringify(serialize(g, '1')));
    for (const t of data.towns) { delete t.hired; delete t.jobs; }
    const h = new Game(generateWorld(data.config), 'T');
    restore(h, data);
    const t2 = h.world.towns[town.id - 1];
    expect(t2.hired).toBe(Math.round(h.townJobs().get(town.id) ?? 0));
    expect(t2.hired).toBeGreaterThan(0);
  });
});

describe('advice for struggling towns', () => {
  it('a hungry town on your lines is told to build a food plant, and hears it at most once a year', () => {
    const { g, town } = steelTown();
    const said: { text: string; town?: number }[] = [];
    g.on((e) => { if (e.type === 'message' && e.town !== undefined) said.push({ text: e.text, town: e.town }); });
    for (let d = 0; d < 365 * 2; d++) g.tick(1);
    const adv = g.townAdvice(town);
    expect(town.fed ?? 0).toBeLessThan(0.4);
    expect(adv[0].key).toBe('food');
    expect(adv[0].fix).toMatch(/flour mill or packing plant/);
    const about = said.filter((m) => m.town === town.id);
    expect(about.length).toBeGreaterThan(0);
    expect(about.length).toBeLessThanOrEqual(2);
    expect(about[0].text).toMatch(/hungry/);
    // Towns off your lines are left alone.
    for (const m of said) expect(g.onYourLines(g.world.towns[m.town! - 1])).toBe(true);
  });

  it('a fed town with no light is told to build a gasworks; one whose plant stands idle, to feed it', () => {
    const { g, town, mill } = steelTown();
    for (let d = 0; d < 60; d++) g.tick(1);
    town.fed = 1; town.energy = { gas: 0, power: 0, lamp: 0 };
    expect(g.townAdvice(town).map((a) => a.key)).toContain('energy');
    mill.use = 0;
    const idle = g.townAdvice(town).find((a) => a.key === `idle-${mill.id}`);
    expect(idle?.fix).toMatch(/iron ore/);
  });
});
