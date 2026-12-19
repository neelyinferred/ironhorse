import { describe, it, expect, beforeEach } from 'vitest';
import { newGame, longLine, runChecked, seedRandom } from './helpers';
import { SECTION } from '../src/game/blocks';

describe('trains following each other', () => {
  beforeEach(() => seedRandom(1));

  it('a second train follows the first down single track a section behind, not a whole line behind', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = longLine(g, 35, false);
    const t1 = g.buyTrain([a, b])!, t2 = g.buyTrain([a, b])!;
    let together = 0, minGap = Infinity;
    for (let i = 0; i < 400; i++) {
      g.tick(0.1);
      if (t1.state === 'running' && t2.state === 'running' && t1.target === b && t2.target === b && t1.leg && t2.leg) {
        together++;
        minGap = Math.min(minGap, Math.abs(t1.d - t2.d));
      }
    }
    // Both out on the line at once, going the same way…
    expect(together).toBeGreaterThan(10);
    // …and never closer than a train length (nor much more than a couple of sections apart).
    expect(minGap).toBeGreaterThan(g.trainLen(t1));
    expect(minGap).toBeLessThan(SECTION * 3 + g.trainLen(t1));
  });

  it('followers on single track and trains the other way never collide', () => {
    const g = newGame(undefined, 1e8);
    const [a, b] = longLine(g, 35, false);
    for (const r of [[a, b], [a, b], [a, b], [b, a]]) g.buyTrain(r);
    const r = runChecked(g, 300);
    expect(r.collisions, r.first.join('; ')).toBe(0);
    expect(r.blockConflicts).toBe(0);
    expect(r.earned).toBeGreaterThan(0);
  });
});
