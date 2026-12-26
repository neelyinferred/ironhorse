import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { serialize, restore } from '../src/game/save';
import { generateWorld, type World } from '../src/world/worldgen';
import { addTile, buyable, canBuy, surveyTile, TILE_KINDS, type TileKind } from '../src/world/expand';
import { TILE, SEA } from '../src/world/heightmap';
import { landAt } from '../src/world/land';
import * as B from '../src/game/balance';

/** Every shared side between two tiles has the same heights on both. */
function seamsMatch(w: World) {
  const T = w.hm.tiles;
  for (const { tx, tz, item } of T.list) {
    const n = item.n;
    const east = T.get(tx + 1, tz), south = T.get(tx, tz + 1);
    for (let i = 0; i < n; i++) {
      if (east) expect(east.h[i * n]).toBeCloseTo(item.h[i * n + n - 1], 5);
      if (south) expect(south.h[i]).toBeCloseTo(item.h[(n - 1) * n + i], 5);
    }
  }
}

describe('buying land', () => {
  it('grows the map up to three tiles a side, seamlessly', () => {
    const w = generateWorld({ kind: 'region', regionId: 'valley', seed: 42 });
    expect(buyable(w).length).toBe(4);
    let guard = 0;
    while (buyable(w).length && guard++ < 20) {
      const { tx, tz } = buyable(w)[0];
      addTile(w, tx, tz, surveyTile(w, tx, tz));
    }
    expect(w.hm.tiles.list.length).toBe(9);
    expect((w.hm.tiles.x1 - w.hm.tiles.x0) / TILE).toBe(3);
    expect(canBuy(w, 5, 0)).toBe(false);
    seamsMatch(w);
    // Some variety came of it.
    expect(new Set(w.bought.map((b) => b.kind)).size).toBeGreaterThanOrEqual(3);
    // Each new tile has towns and trees, with ids and names unused before.
    const ids = w.towns.map((t) => t.id), names = w.towns.map((t) => t.name);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
    for (const { tx, tz } of w.bought) {
      const inTile = (x: number, z: number) => x >= tx * TILE && x < (tx + 1) * TILE && z >= tz * TILE && z < (tz + 1) * TILE;
      expect(w.towns.some((t) => inTile(t.x, t.z))).toBe(true);
      expect(w.trees.some((t) => inTile(t.x, t.z))).toBe(true);
    }
    // Towns stand on dry land; raw materials on their own ground; ids unique.
    for (const t of w.towns) expect(w.hm.get(t.x, t.z)).toBeGreaterThan(SEA);
    expect(new Set(w.deposits.map((d) => d.id)).size).toBe(w.deposits.length);
    for (const d of w.deposits) expect(w.hm.inside(d.x, d.z)).toBe(true);
    void landAt;
  });

  it('every kind of country can be made, and makes what it promises', () => {
    for (const kind of Object.keys(TILE_KINDS) as TileKind[]) {
      const w = generateWorld({ kind: 'region', regionId: 'lakes', seed: 7 });
      const before = w.towns.length;
      const towns = addTile(w, 1, 0, kind);
      expect(towns.length, kind).toBeGreaterThanOrEqual(Math.min(2, TILE_KINDS[kind].towns));
      expect(w.towns.length).toBe(before + towns.length);
      seamsMatch(w);
      if (kind === 'metro') expect(Math.max(...towns.map((t) => t.pop))).toBeGreaterThanOrEqual(14000);
      if (kind === 'coast') expect(towns.some((t) => t.port)).toBe(true);
      if (kind === 'highlands') expect(w.deposits.some((d) => d.kind === 'ore' && d.x > TILE)).toBe(true);
    }
  });

  it('costs more each time, counts as an asset, and comes back from a save', () => {
    const g = new Game(generateWorld({ kind: 'region', regionId: 'valley', seed: 42 }), 'T', 'normal');
    g.money = 5_000_000;
    const p0 = g.landPrice();
    expect(p0).toBe(B.LAND_PRICE);
    const worth = g.netWorth();
    expect(g.buyLand(1, 0)).toBe(true);
    expect(g.money).toBe(5_000_000 - p0);
    expect(g.netWorth()).toBeCloseTo(worth, 0);
    expect(g.landPrice()).toBeGreaterThan(p0);
    expect(g.books.open.build.land).toBe(p0);
    expect(g.buyLand(5, 5)).toBe(false);
    expect(g.buyLand(0, -1)).toBe(true);
    for (let i = 0; i < 40; i++) g.tick(1);

    const json = JSON.stringify(serialize(g, '1'));
    const b = new Game(generateWorld(JSON.parse(json).config), 'T');
    restore(b, JSON.parse(json));
    b.restored();
    expect(b.world.bought).toEqual(g.world.bought);
    expect(b.world.towns.map((t) => [t.id, t.name, t.pop])).toEqual(g.world.towns.map((t) => [t.id, t.name, t.pop]));
    expect(b.world.deposits.length).toBe(g.world.deposits.length);
    expect(b.landPrice()).toBe(g.landPrice());
    // Track can be laid across the join, and not off the map's edge.
    let laid = false;
    for (let z = 20; z < 140 && !laid; z += 4) {
      const a = { kind: 'free' as const, x: TILE - 6, z }, c = { kind: 'free' as const, x: TILE + 6, z };
      const p = b.net.plan(a, c, 'truss');
      if (p.valid) { b.money += p.cost; laid = b.buildTrack(a, c, p) !== null; }
    }
    expect(laid).toBe(true);
    expect(b.net.plan({ kind: 'free', x: 2 * TILE - 6, z: 80 }, { kind: 'free', x: 2 * TILE + 6, z: 80 }, 'truss').valid).toBe(false);
  });
});
