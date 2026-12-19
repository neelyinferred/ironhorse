import { describe, it, expect, beforeAll } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { seedRandom, VALLEY } from './helpers';
import { buildDemo } from '../src/dev/demo';
import * as B from '../src/game/balance';
import { buildFarmDemo } from '../src/dev/farmDemo';
import { serialize, restore } from '../src/game/save';
import { popSummary, popSeries, townGrowth, CAUSES } from '../src/game/population';

describe('population records', () => {
  let g: Game;
  beforeAll(() => {
    seedRandom(7);
    g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'fortune');
    buildFarmDemo(g);
    g.money += 1e6;
    for (let d = 0; d < 400; d++) g.tick(1);
  });

  it('keeps a growth record for every month of every town', () => {
    for (const t of g.world.towns) expect(t.why!.length).toBe(t.history!.length - 1);
  });

  it('splits each town\'s change into causes that add up to it', () => {
    for (const t of g.world.towns) {
      for (const months of [1, 12, 100]) {
        const r = townGrowth(t, months);
        const sum = CAUSES.reduce((a, c) => a + r.causes[c.key], 0);
        expect(sum).toBe(r.change);
        expect(r.causes.unknown).toBe(0);
      }
    }
  });

  it('feeding towns shows up as growth, some of it by train', () => {
    const s = popSummary(g, 'all');
    expect(s.causes.rail + s.causes.local).toBeGreaterThan(0);
    expect(s.towns.some((r) => r.stations.length)).toBe(true);
  });

  it('credits food brought by train to the trains', () => {
    seedRandom(5);
    const h = new Game(generateWorld(VALLEY), 'T', 'fortune');
    h.money += 1e6;
    buildDemo(h);
    for (const t of [...h.trains.keys()]) h.sellTrain(t);
    const [s1, s2] = [...h.stations.values()];
    const pop = (st: typeof s1) => h.world.towns[st.towns[0] - 1].pop;
    const [home, away] = pop(s1) < pop(s2) ? [s1, s2] : [s2, s1];
    let mill = null;
    for (let r = 2.5; r < B.FREIGHT_REACH - 1 && !mill; r += 0.5) for (let k = 0; k < 24 && !mill; k++) {
      const x = home.x + Math.cos((k / 24) * Math.PI * 2) * r, z = home.z + Math.sin((k / 24) * Math.PI * 2) * r;
      if (h.industrySite('mill', x, z).ok) mill = h.buildIndustry('mill', x, z);
    }
    mill!.rate = 450 / B.RAW_SCALE; mill!.stock = 2000 / B.RAW_SCALE;
    expect(h.buyTrain([home.id, away.id], 'mogul', ['food', 'food', 'food', 'pax'])).not.toBeNull();
    for (let d = 0; d < 122; d++) h.tick(1);
    const big = h.world.towns[away.towns[0] - 1], own = h.world.towns[home.towns[0] - 1];
    const b = townGrowth(big, 4), o = townGrowth(own, 4);
    // The big town's food all came by train; the mill town's from its own mill.
    expect(b.causes.rail).toBeGreaterThan(0);
    expect(b.causes.local).toBe(0);
    expect(b.railShare).toBeGreaterThan(0.5);
    expect(o.causes.local).toBeGreaterThan(0);
    expect(o.causes.rail).toBe(0);
  });

  it('totals agree with the towns and the series', () => {
    for (const p of ['lastMonth', 'year', 'all'] as const) {
      const s = popSummary(g, p);
      expect(s.now).toBe(g.world.towns.reduce((a, t) => a + t.pop, 0));
      const causes = CAUSES.reduce((a, c) => a + s.causes[c.key], 0);
      expect(causes).toBe(s.change + s.towns.filter((r) => r.isNew).reduce((a, r) => a + r.change, 0));
    }
    const { all, served } = popSeries(g);
    expect(all[all.length - 1]).toBe(popSummary(g, 'all').now);
    expect(all[0]).toBe(popSummary(g, 'all').then + popSummary(g, 'all').founded);
    expect(served.every((v, i) => v <= all[i])).toBe(true);
  });

  it('survives a save, and old saves without records count their months as unrecorded', () => {
    const d = serialize(g, '1');
    const load = (data: unknown) => { const x = new Game(generateWorld(d.config), 'T', 'fortune'); restore(x, data as typeof d); x.restored(); return x; };
    const g2 = load(JSON.parse(JSON.stringify(d)));
    expect(g2.world.towns.map((t) => t.why)).toEqual(g.world.towns.map((t) => t.why));
    // An old save: no records.
    const old = JSON.parse(JSON.stringify(d));
    for (const t of old.towns) delete t.why;
    const g3 = load(old);
    const start = g3.day;
    while (g3.day < start + 35) g3.tick(1);
    for (const t of g3.world.towns) {
      expect(t.why!.length).toBe(t.history!.length - 1);
      expect(t.why![0]).toBeNull();
      const r = townGrowth(t, 1000);
      expect(CAUSES.reduce((a, c) => a + r.causes[c.key], 0)).toBe(r.change);
    }
  });
});
