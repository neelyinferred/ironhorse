import { describe, it, expect } from 'vitest';
import { Game } from '../src/game/game';
import { generateWorld } from '../src/world/worldgen';
import { addUp, monthsIn } from '../src/game/finance';
import * as B from '../src/game/balance';
import { isVenue } from '../src/game/industry';
import { buildDemo } from '../src/dev/demo';
import { findTownSite } from '../src/dev/farmDemo';
import { seedRandom, VALLEY } from './helpers';

/** The demo line in 1850, with a theatre in the second station's town if asked. */
function line(theatre: boolean) {
  seedRandom(3);
  const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
  g.day = (Date.UTC(1850, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000;
  buildDemo(g);
  const st = [...g.stations.values()].filter((s) => s.towns.length)[1];
  const town = g.world.towns[st.towns[0] - 1];
  let venue = null;
  if (theatre) {
    g.money += 1e6;
    const at = findTownSite(g, 'theatre', town)!;
    venue = g.buildIndustry('theatre', at.x, at.z);
    g.money -= 1e6;
  }
  return { g, st, venue };
}

describe('theatres and arenas', () => {
  it('not before their year, and only in a town', () => {
    seedRandom(3);
    const g = new Game(generateWorld(VALLEY), 'T', 'fortune');
    const town = g.world.towns[0];
    expect(g.industrySite('theatre', town.x, town.z).why).toMatch(/1845/);
    g.day = (Date.UTC(1890, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000;
    expect(findTownSite(g, 'arena', town)).not.toBeNull();
    // Far out in the country: no town, no theatre.
    const far = g.world.towns.reduce((best, t) => (Math.hypot(t.x - 40, t.z - 40) < Math.hypot(best.x - 40, best.z - 40) ? t : best));
    const lone = { x: far.x + far.radius + 12, z: far.z };
    if (g.world.towns.every((t) => Math.hypot(t.x - lone.x, t.z - lone.z) > t.radius + 3)) expect(g.industrySite('theatre', lone.x, lone.z).ok).toBe(false);
  });

  it('a theatre brings more travellers along the line, and sells tickets', () => {
    const plain = line(false), show = line(true);
    expect(show.venue).not.toBeNull();
    expect(isVenue(show.venue!)).toBe(true);
    // The other end of the line sees more travellers turn up; the theatre's town pulls harder.
    const other = [...show.g.stations.values()].find((s) => s.towns.length && s.id !== show.st.id)!;
    expect(show.g.venueTrips().get(other.id)?.get(show.st.id)).toBeCloseTo(B.industryById('theatre').venue!.trips, 6);
    expect(show.g.stationDraw(show.st)).toBeGreaterThan(plain.g.stationDraw(plain.st) * 1.25);
    for (let d = 0; d < 365; d++) { plain.g.tick(1); show.g.tick(1); }
    const fares = (g: Game) => addUp(monthsIn(g.books, 'all')).fares;
    expect(fares(show.g)).toBeGreaterThan(fares(plain.g) * 1.1);
    const tot = addUp(monthsIn(show.g.books, 'all'));
    expect(tot.tickets).toBeGreaterThan(0);
    expect(show.venue!.history.length).toBeGreaterThan(6);
    expect(show.venue!.history.every((m) => m.made <= show.venue!.rate + 1e-6)).toBe(true);
    // The books still balance with tickets in them.
    expect(show.g.books.startCash + tot.profit + tot.borrowed - tot.repaid).toBeCloseTo(show.g.money, 0);
  });

  it('half the travellers getting off go to a show, plus those who came for it', () => {
    const { g, venue } = line(true);
    for (let d = 0; d < 200; d++) g.tick(1);
    const share = B.industryById('theatre').venue!.share;
    for (const m of venue!.history.slice(1)) {
      if (!m.arrived || m.made >= venue!.rate - 1e-6) continue; // no trains in, or sold out
      const shows = m.shows ?? 0;
      expect(shows).toBeGreaterThanOrEqual(0);
      expect(m.made).toBeCloseTo(shows + (m.arrived - shows) * share, 3);
    }
    expect(venue!.history.some((m) => (m.arrived ?? 0) > 0)).toBe(true);
  });

  it('its first month is judged on the days it was open', () => {
    const { g, venue } = line(false);
    // Opened with three days of the month to go, and full for them: not 'Empty seats'.
    const d = g.date(), dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    while (g.date().getUTCDate() < dim - 2) g.tick(0.5);
    g.money += 1e6;
    const st = [...g.stations.values()].filter((s) => s.towns.length)[1];
    const at = findTownSite(g, 'theatre', g.world.towns[st.towns[0] - 1])!;
    const v = g.buildIndustry('theatre', at.x, at.z)!;
    v.month.made = v.rate * 0.09; // three days' worth of a full house
    const m0 = g.date().getUTCMonth();
    while (g.date().getUTCMonth() === m0) g.tick(0.25);
    expect(v.use).toBeGreaterThan(0.5);
    void venue;
  });

  it('upgraded: twice the seats and twice the pull', () => {
    const { g, venue } = line(true);
    const other = [...g.stations.values()].find((s) => s.towns.length && !g.venuesAt(s).length)!;
    const st = [...g.stations.values()].find((s) => g.venuesAt(s).length)!;
    const trips = g.venueTrips().get(other.id)!.get(st.id)!, seats = venue!.rate;
    g.money += 1e6;
    expect(g.upgradeIndustry(venue!.id)).toBe(true);
    expect(venue!.rate).toBe(seats * 2);
    expect(g.venueTrips().get(other.id)!.get(st.id)).toBeCloseTo(trips * 2, 6);
  });
});
