import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { findFarmSetup, layFarmLine } from '../src/dev/farmDemo';
import type { Industry } from '../src/game/industry';
import * as B from '../src/game/balance';
import { VALLEY, runChecked, seedRandom } from './helpers';

describe('hog farms', () => {
  it('do better beside a grain farm and a dairy', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.industries.clear();
    const hog = { id: 1, kind: 'hogfarm', x: 0, z: 0, rot: 0, rate: 30 } as unknown as Industry;
    g.industries.set(1, hog);
    expect(g.farmRate(hog)).toBe(30);
    const gap = B.sizeOf('hogfarm') + B.sizeOf('grainfarm') + B.FEED_RANGE;
    g.industries.set(2, { id: 2, kind: 'grainfarm', x: gap + 1, z: 0, rot: 0 } as unknown as Industry);
    expect(g.feedBonus(hog).bonus).toBe(0); // too far
    g.industries.get(2)!.x = gap - 0.5;
    expect(g.farmRate(hog)).toBeCloseTo(30 * 1.25);
    g.industries.set(3, { id: 3, kind: 'dairy', x: 0, z: B.sizeOf('hogfarm') + B.sizeOf('dairy') + 1, rot: 0 } as unknown as Industry);
    expect(g.farmRate(hog)).toBeCloseTo(30 * 1.4);
    // A second grain farm adds nothing more.
    g.industries.set(4, { id: 4, kind: 'grainfarm', x: -gap + 0.5, z: 0, rot: 0 } as unknown as Industry);
    expect(g.feedBonus(hog).bonus).toBeCloseTo(0.4);
  });

  it('send hogs in stock cars to a packing plant, which makes food of them', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e7;
    const s = findFarmSetup(g, 'hogfarm');
    const [stop, town] = layFarmLine(g, s, true, () => { g.buildIndustry('packer', s.plant.x, s.plant.z); g.buildIndustry('hogfarm', s.farm.x, s.farm.z); });
    const t = g.buyTrain([stop, town], 'mogul', ['cattle', 'cattle', 'cattle'])!;
    expect(t).not.toBeNull();
    const hog = [...g.industries.values()].find((i) => i.kind === 'hogfarm')!;
    const packer = [...g.industries.values()].find((i) => i.kind === 'packer')!;
    expect(hog).toBeDefined();
    const r = runChecked(g, g.day + 150);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(hog.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(0);
    expect(packer.history.reduce((a, m) => a + m.made, 0)).toBeGreaterThan(0);
    expect(packer.history.some((m) => (m.side?.hogs?.rail ?? 0) > 0)).toBe(true);
  });
});
