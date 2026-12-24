import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { findFarmSetup, layFarmLine } from '../src/dev/farmDemo';
import { site } from '../src/game/industry';
import * as B from '../src/game/balance';
import { VALLEY, runChecked, seedRandom } from './helpers';

describe('aerial tramways', () => {
  it('carry coal from a mine down to a freight stop out of its reach', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.money += 1e7;
    const s = findFarmSetup(g, 'coalmine');
    const [stop, town] = layFarmLine(g, s, true, () => { g.buildIndustry('gasworks', s.plant.x, s.plant.z); g.buildIndustry('coalmine', s.farm.x, s.farm.z); });
    const st = g.stations.get(stop)!;
    const near = [...g.industries.values()].find((i) => i.kind === 'coalmine')!;
    // The same mine, set down farther off: out of the stop's reach, within a tramway's.
    const dx = near.x - st.x, dz = near.z - st.z, d = Math.hypot(dx, dz) || 1;
    const far = B.sizeOf('coalmine') + B.STOP_REACH + 2;
    near.x = st.x + (dx / d) * far; near.z = st.z + (dz / d) * far;
    expect(g.serves(st, near)).toBe(false);
    const opts = g.tramOptions(near);
    expect(opts.map((o) => o.st.id)).toContain(stop);
    const money = g.money;
    expect(g.buildTram(near.id, stop)).toBe(true);
    expect(g.money).toBeLessThan(money);
    expect(g.serves(st, near)).toBe(true);
    expect(g.stationsFor(near).map((x) => x.id)).toContain(stop);
    g.buyTrain([stop, town], 'mogul', ['coal', 'coal', 'coal']);
    const r = runChecked(g, g.day + 120);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(near.history.reduce((a, m) => a + m.rail, 0)).toBeGreaterThan(0);
    // The stop goes: so does the tramway.
    g.removeStation(stop);
    expect(near.tram).toBeUndefined();
  });

  it('let iron mines stand on steep mountainsides', () => {
    seedRandom(3);
    const w = generateWorld({ kind: 'region', regionId: 'ridge', seed: 42 });
    const g = new Game(w, 'T', 'fortune');
    let spots = 0, ok = 0;
    for (let z = 5; z < 250; z += 3) for (let x = 5; x < 250; x += 3) {
      const r = site(w, 'ironmine', x, z, [], g.net.edges.values());
      if (r.ok || r.why === 'Too steep here') spots++;
      if (r.ok && r.bonus! > 0.05) ok++;
    }
    expect(spots).toBeGreaterThan(0);
    expect(ok).toBeGreaterThan(50);
  });
});
