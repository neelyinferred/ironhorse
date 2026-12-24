import { describe, it, expect } from 'vitest';
import { newGame, longLine, runChecked, seedRandom } from './helpers';

describe('backing a train up', () => {
  it('takes it back to the station it left, and it carries on from there', () => {
    seedRandom(5);
    const g = newGame(undefined, 1e7);
    const [a, b] = longLine(g, 18, false);
    const t = g.buyTrain([a, b], 'light', ['pax', 'pax'])!;
    // Out on the line, well clear of both stations.
    for (let i = 0; i < 400 && !(t.state === 'running' && t.leg && t.d > 6 && t.d < t.leg.len - 6); i++) g.tick(0.05);
    expect(t.state).toBe('running');
    expect(t.target).toBe(b);
    const along = t.d;
    expect(g.reverseTrain(t.id)).toBe(true);
    expect(t.target).toBe(a);
    expect(t.pushing).toBe(true);
    expect(t.leg!.len - t.d).toBeCloseTo(along - g.trainLen(t), 1); // its tail is now its front, where it was
    // Back at the station it left, then off again the right way.
    let backAt = false;
    for (let i = 0; i < 4000 && !backAt; i++) { g.tick(0.05); if (t.state !== 'running' && t.at.station === a) backAt = true; }
    expect(backAt).toBe(true);
    let left = false;
    for (let i = 0; i < 4000 && !left; i++) { g.tick(0.05); if (t.state === 'running' && t.target === b) left = true; }
    expect(left).toBe(true);
    expect(t.pushing).toBe(false);
    const r = runChecked(g, g.day + 60);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(t.earnings).toBeGreaterThan(0);
  });

  it('is refused with another train on the track behind it', () => {
    seedRandom(5);
    const g = newGame(undefined, 1e7);
    const [a, b] = longLine(g, 18, false);
    const t1 = g.buyTrain([a, b], 'light', ['pax'])!;
    // A second train following the first out of the same station.
    let t2 = null;
    for (let i = 0; i < 2000; i++) {
      g.tick(0.05);
      if (!t2 && t1.state === 'running' && t1.d > 3) t2 = g.buyTrain([a, b], 'light', ['pax'])!;
      if (t2 && t2.state === 'running' && t2.d > 1 && t1.d - t2.d > 1) break;
    }
    expect(t2?.state).toBe('running');
    const before = t1.target;
    expect(g.reverseTrain(t1.id)).toBe(false);
    expect(t1.target).toBe(before);
    expect(t1.pushing).toBeFalsy();
    const r = runChecked(g, g.day + 40);
    expect(r.collisions, r.first.join('; ')).toBe(0);
  });
});
