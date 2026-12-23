import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import * as B from '../src/game/balance';
import { buildDemo } from '../src/dev/demo';
import { yearPaper, NATIONAL, type Paper } from '../src/game/news';
import { serialize, restore } from '../src/game/save';
import { seedRandom, VALLEY } from './helpers';

describe('the year-end newspaper', () => {
  it('comes out once at the end of each year, after the towns have grown', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'Ironhorse Rail Co.', 'fortune');
    buildDemo(g);
    const papers: Paper[] = [];
    g.on((e) => { if (e.type === 'newspaper') papers.push(e.paper); });
    for (let d = 0; d < 365 * 2 + 5; d++) g.tick(1);
    expect(papers.map((p) => p.year)).toEqual([B.START_YEAR, B.START_YEAR + 1]);
    const p = papers[0];
    expect(p.name).toMatch(/^The .+ (Herald|Gazette|Courier|Clarion|Sentinel|Intelligencer)$/);
    expect(p.lead.head.length).toBeGreaterThan(5);
    expect(p.national[0].head).toMatch(/Horse/); // 1830: Tom Thumb
    expect(p.briefs.length).toBe(3);
    expect(p.ads.length).toBe(2);
    // The company's year is reported (its first year of building is a loss, and says why).
    const all = [p.lead, ...p.stories].map((s) => s.head + ' ' + s.body).join(' ');
    expect(all).toMatch(/Ironhorse Rail Co\./);
    // The same year's paper always reads the same.
    expect(JSON.stringify(yearPaper(g, B.START_YEAR + 1))).toBe(JSON.stringify(papers[1]));
  });

  it('leads with what arrives next year', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T');
    const p = yearPaper(g, 1858);
    expect(p.lead.head).toBe('Oil Wells Come to the Valley');
    expect(yearPaper(g, 1861).lead.head).toBe('Oil Refineries Come to the Valley');
    expect(yearPaper(g, 1860).national.map((s) => s.head)).toContain('Lincoln Elected');
  });

  it('carries the elections of every presidential year', () => {
    for (let y = 1832; y <= 1900; y += 4) expect(NATIONAL[y]?.length, `${y}`).toBeGreaterThan(0);
  });

  it('the latest paper and notices are kept (the newest first, up to a limit) and saved', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'Ironhorse Rail Co.', 'fortune');
    buildDemo(g);
    for (let d = 0; d < 365 + 5; d++) g.tick(1);
    expect(g.lastPaper?.year).toBe(B.START_YEAR);
    for (let k = 0; k < B.NOTICES_KEEP + 10; k++) g.message(`note ${k}`, 'info', k === 5 ? undefined : { town: 1 });
    expect(g.notices.length).toBe(B.NOTICES_KEEP);
    expect(g.notices[0].text).toBe(`note ${B.NOTICES_KEEP + 9}`);
    expect(g.notices[0].town).toBe(1);
    const data = JSON.parse(JSON.stringify(serialize(g, '1')));
    const h = new Game(generateWorld(data.config), 'Ironhorse Rail Co.');
    restore(h, data);
    expect(h.lastPaper?.year).toBe(B.START_YEAR);
    expect(h.notices.map((n) => n.text)).toEqual(g.notices.map((n) => n.text));
  });
});

describe('notices that name a town', () => {
  it('link to the town they name, so it can be found on the map', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'Ironhorse Rail Co.', 'fortune');
    const [a, b] = g.world.towns;
    const seen: (number | undefined)[] = [];
    g.on((e) => { if (e.type === 'message') seen.push(e.town); });
    g.message(`${b.name} wants 160 tons of coal; ${a.name} would like some too.`);
    g.message('Nothing about any town here.');
    g.message(`Order for ${a.name}`, 'info', { town: b.id }); // an explicit town wins
    expect(seen).toEqual([b.id, undefined, b.id]);
    expect(g.notices[2].town).toBe(b.id);
    // Only whole words count.
    expect(g.townNamed(`${a.name}ville is not ${a.name.slice(0, -1)}`)).toBeUndefined();
  });
});
