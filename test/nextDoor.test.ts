import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import type { Industry } from '../src/game/industry';
import * as B from '../src/game/balance';
import { VALLEY, seedRandom } from './helpers';

describe('a freight stop and the farm next door', () => {
  it('serves a farm or mine right beside one it reaches, one step only', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    g.industries.clear();
    const half = (k: B.IndustryKind) => B.sizeOf(k);
    const put = (id: number, kind: B.IndustryKind, x: number) => {
      const ind = { id, kind, x, z: 0, rot: 0 } as unknown as Industry;
      g.industries.set(id, ind);
      return ind;
    };
    const st = { x: 0, z: 0, freight: true };
    // A ranch just inside the stop's reach, a coal mine right beside it, and a farm beside that.
    const ranch = put(1, 'ranch', half('ranch') + B.STOP_REACH - 0.5);
    const mine = put(2, 'coalmine', ranch.x + half('ranch') + half('coalmine') + B.STOP_NEIGHBOR - 0.5);
    const farm = put(3, 'grainfarm', mine.x + half('coalmine') + half('grainfarm') + 1);
    expect(Math.hypot(mine.x, mine.z)).toBeGreaterThan(half('coalmine') + B.STOP_REACH); // out of reach on its own
    expect(g.serves(st, ranch)).toBe(true);
    expect(g.nextDoor(st, ranch)).toBeNull();
    expect(g.serves(st, mine)).toBe(true);
    expect(g.nextDoor(st, mine)).toBe(ranch);
    expect(g.serves(st, farm)).toBe(false); // no chains
    // A passenger station's reach is unchanged.
    expect(g.serves({ x: 0, z: 0 }, mine)).toBe(Math.hypot(mine.x, mine.z) <= B.FREIGHT_REACH);
    // Not a neighbour once there's a gap between them.
    mine.x += 1;
    expect(g.serves(st, mine)).toBe(false);
    mine.x -= 1;
    // And not once the ranch has gone.
    g.industries.delete(1);
    expect(g.serves(st, mine)).toBe(false);
  });
});
