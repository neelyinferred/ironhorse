import * as B from '../game/balance';
import { el } from '../core/util';

/**
 * The Player's Guide: a book-style window that opens over the menu or the game. A contents
 * sidebar, linked pages with Back and Forward, pictures from the game, and cost tables read
 * straight from the game's own numbers so they never go stale.
 */

// ---------- helpers for writing pages ----------

const IMG = (name: string) => `${import.meta.env.BASE_URL}guide/${name}.jpg`;
const money = (n: number) => (n < 0 ? '−' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const k = (n: number) => (n >= 1000 ? `$${+(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : `$${n}`);
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** A link to another page (and optionally a heading on it): `go('track', 'bridges', 'bridges')`. */
const go = (page: string, text: string, anchor = '') => `<a class="m-link" data-go="${page}${anchor ? '#' + anchor : ''}">${text}</a>`;
/** A figure: wide fills the column, side floats to the right of the text beside it. */
const fig = (name: string, caption: string, cls: 'wide' | 'side' | 'ui' = 'wide') =>
  `<figure class="m-fig ${cls}"><img src="${IMG(name)}" alt="${caption.replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}"><figcaption>${caption}</figcaption></figure>`;
const tip = (html: string) => `<aside class="m-call tip"><b>Tip</b>${html}</aside>`;
const warn = (html: string) => `<aside class="m-call warn"><b>Watch out</b>${html}</aside>`;
const note = (html: string) => `<aside class="m-call note"><b>How it works</b>${html}</aside>`;
const kbd = (s: string) => `<kbd>${s}</kbd>`;
const h2 = (id: string, text: string) => `<h2 id="m-${id}">${text}</h2>`;
const see = (...links: string[]) => `<div class="m-see"><span>See also</span>${links.join('')}</div>`;
const steps = (items: string[]) => `<ol class="m-steps">${items.map((s) => `<li>${s}</li>`).join('')}</ol>`;
const table = (head: string[], rows: string[][], cls = '') =>
  `<div class="m-table ${cls}"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const cards = (items: [string, string, string, string][]) =>
  `<div class="m-cards">${items.map(([page, icon, title, text]) => `<a class="m-card" data-go="${page}"><i>${icon}</i><b>${title}</b><span>${text}</span></a>`).join('')}</div>`;
const yearNote = (y?: number) => (y ? `<small class="m-year">from ${y}</small>` : '');

// ---------- the pages ----------

interface Page { id: string; title: string; icon: string; body: () => string }
interface Chapter { title: string; pages: Page[] }

const ind = (id: B.IndustryKind) => B.industryById(id);
const prod = (id: B.IndustryKind) => {
  const t = ind(id);
  return t.makes ? `${B.CARGO[t.makes].icon} ${B.CARGO[t.makes].name}` : '';
};
const takes = (id: B.IndustryKind) => {
  const t = ind(id);
  const all = [t.takes!, ...Object.keys(t.alsoTakes ?? {})] as B.Cargo[];
  return all.map((c) => `${B.CARGO[c].icon} ${B.CARGO[c].name}`).join(', ');
};
const carsFor = (c: B.Cargo) => B.CAR_TYPES.filter((t) => t.cargo === c || (t.carries && c in t.carries)).map((t) => t.name).join(' or ');

const CHAPTERS: Chapter[] = [
  { title: 'Getting started', pages: [
    { id: 'home', title: 'Welcome', icon: '🚂', body: () => `
      <div class="m-hero">
        <img src="${IMG('truss')}" alt="An iron truss bridge carrying the line over a river">
        <div class="m-hero-text"><h1>The Player's Guide</h1><p>Lay track. Run trains. Build an empire.</p></div>
      </div>
      <p class="m-lead">Ironhorse puts you in charge of a young railroad company in 1830. You lay the track, build the stations, buy the engines and choose where they run. Passengers pay fares; farms, mines and mills pay for freight. Towns your trains feed and supply grow, and bigger towns mean more business.</p>
      <p>This guide covers everything from your first stretch of track to running a network of steel mills and sports arenas. Jump to any chapter below, or follow the links inside each page. ${kbd('◀')} Back and ${kbd('▶')} Forward at the top take you through the pages you've visited, the way a web browser does.</p>
      ${cards([
        ['first-line', '🛤️', 'Your first line', 'A step-by-step walk-through: two towns, a train, your first fares.'],
        ['laying-track', '⚒️', 'Track', 'Laying track, hills, tunnels, bridges, surveys and double track.'],
        ['stations', '🚉', 'Stations', 'Passenger stations, freight stops, reach and platforms.'],
        ['trains', '🚃', 'Trains', 'Engines, cars, routes, fares and keeping traffic moving.'],
        ['freight', '🌾', 'Freight & industry', 'Farms, mines and the plants that turn their goods into food and power.'],
        ['towns', '🏘️', 'Towns', 'What makes towns grow, crime and police, theatres and arenas.'],
        ['rivals', '⚑', 'Rival railroads', 'Competitors you bring in: shares, fare wars, crossings and buyouts.'],
        ['finance', '💰', 'Money', 'The finance report, the bank and what everything costs.'],
        ['tips', '💡', 'Tips & strategy', 'Advice for a strong start and a growing company.'],
      ])}
      ${tip(`You can open this guide any time: the <b>Guide</b> button at the top of the screen, or press ${kbd('H')}. The game pauses while it's open.`)}
    ` },
    { id: 'new-game', title: 'Starting a game', icon: '🗺️', body: () => `
      <p class="m-lead">The opening screen sets up your game: where you build, how much money you start with, and your company's name.</p>
      ${fig('menu', 'The opening screen: pick a region on the left, a start below it, then name your company and press <b>Start game</b>.')}
      ${h2('regions', 'Regions')}
      <dl class="m-dl">
        <dt>Twin Rivers Valley</dt><dd>Two rivers meet in broad farmland ringed by wooded hills. Easy grades along the water, harder country between. The friendliest place to learn.</dd>
        <dt>Granite Ridge</dt><dd>High, rocky country. Expensive to cross, but rich in iron ore and coal, with ${go('tunnels', 'tunnels')} and ${go('freight-sources', 'aerial tramways', 'tramways')} to master.</dd>
        <dt>Saltwater Coast</dt><dd>A long shore with harbour towns. Good fishing, and flat ground along the coast.</dd>
        <dt>Lake Country</dt><dd>Lakes everywhere: lots of ${go('track', 'bridges', 'bridges')} to build, and good fisheries.</dd>
        <dt>Fictional Map</dt><dd>A map made from sliders you set yourself: hills, water, forest, how many towns.</dd>
      </dl>
      <p>Each region has many <b>variations</b>. Type a number or press <b>New</b> to get a different layout of the same kind of country; the small map shows what you'll get.</p>
      ${h2('starts', 'Difficulty')}
      <p>Every company starts with <b>${money(B.START_CASH)}</b>. The difficulty sets how dear it is to <b>run</b> a railroad: every running cost (engines, cars, track, bridges, stations, farms and plants) is multiplied, and the bank adds or takes off points of interest. Building costs are the same on every level. It also sets how pushy ${go('rivals', 'rival railroads', 'temper')} are, if you bring any in.</p>
      ${table(['Level', '', 'Running costs', 'Interest', 'What it means'], B.STARTS.map((s) => [`<b>${s.name}</b>`, s.tag, pct(s.costs), s.rate ? `${s.rate > 0 ? '+' : '−'}${Math.abs(s.rate * 100)} point${Math.abs(s.rate) > 0.01 ? 's' : ''}` : `${pct(B.RATE_MIN)}–${pct(B.RATE_MAX)}`, s.blurb]))}
      ${tip(`On <b>Hard</b> and <b>Tycoon</b> a half-empty train loses money. Build where the traffic is, keep trains full, and use ${go('finance', 'the bank', 'bank')} to build the busy line now instead of a cheap one.`)}
      ${h2('saving', 'Saving and loading')}
      <p>Press <b>Save</b> at the top of the screen (or ${kbd('Ctrl')}+${kbd('S')}) to save into a slot or load another. <b>Load game</b> and <b>Continue</b> on the opening screen pick up where you left off. <b>Menu</b> returns to the opening screen; anything since your last save is lost.</p>
    ` },
    { id: 'screen', title: 'The screen & camera', icon: '🖥️', body: () => `
      <p class="m-lead">Everything happens on one screen: the map in the middle, your tools down the left, the company's numbers across the top and a details panel on the right.</p>
      <div class="m-annot">
        <img src="${IMG('overview')}" alt="The game screen">
        <span class="pin" style="left:3%;top:3%">1</span>
        <span class="pin" style="left:29.5%;top:3%">2</span>
        <span class="pin" style="left:42%;top:3%">3</span>
        <span class="pin" style="left:53%;top:3%">4</span>
        <span class="pin" style="left:4%;top:22%">5</span>
        <span class="pin" style="left:43%;top:36%">6</span>
        <span class="pin" style="left:45%;top:93%">7</span>
      </div>
      <ol class="m-legend">
        <li><b>Company and region.</b></li>
        <li><b>Population</b> of the towns: click it (or ${kbd('P')}) for the ${go('finance', 'population report', 'population')}.</li>
        <li><b>Cash</b>: click it (or ${kbd('F')}) for the ${go('finance', 'finance report')}.</li>
        <li><b>Date</b> with a bar for the month, then <b>speed</b> (pause, 1×, 2×, 4×), the ${go('finance', 'newspaper and notices', 'news')}, <b>⚑ Rivals</b> for ${go('rivals', 'rival railroads')}, <b>Guide</b>, <b>Save</b> and <b>Menu</b>.</li>
        <li><b>Tools</b>: Inspect, Tracks, Station, Trains, Commodities and Industry. The letter in the corner is its key.</li>
        <li><b>Towns</b> show their name and population. Click one for its panel.</li>
        <li><b>Hint bar</b>: what the current tool does and how to use it.</li>
      </ol>
      ${h2('camera', 'Moving around')}
      ${table(['To…', 'Mouse', 'Keys'], [
        ['Pan', 'Drag', 'Arrow keys'],
        ['Rotate', 'Right-drag', `${kbd('Q')} / ${kbd('E')}`],
        ['Zoom', 'Scroll wheel', ''],
        ['Pick something', 'Click it with Inspect', `${kbd('?')} for Inspect`],
        ['Stop what you\'re doing', 'Right-click', kbd('Esc')],
      ])}
      ${h2('panels', 'Panels')}
      <p>Click a train, station, town, farm or plant to open its <b>panel</b> on the right. Panels show what it's doing and the buttons to change it. Many panels have a <b>Show on map</b> or <b>Follow</b> button to bring the camera to it.</p>
      ${tip(`The <b>Map key</b> button at the bottom right explains the map's colours: kinds of land, known coal seams, ore lodes and oil fields.`)}
      ${see(go('shortcuts', 'All keyboard shortcuts'), go('glossary', 'Glossary'))}
    ` },
    { id: 'first-line', title: 'Your first line', icon: '🛤️', body: () => `
      <p class="m-lead">A walk-through of your first ten minutes: join two towns, build stations, buy a train and watch the fares roll in.</p>
      ${h2('pick', '1. Pick two towns')}
      <p>Look for two good-sized towns (the number under each name is its population) not too far apart, with easy ground between. Bigger towns send more passengers. Flat ground and no river keep the first line cheap.</p>
      ${h2('lay', '2. Lay the track')}
      ${fig('plan', 'Hovering with Lay Track shows the cost of each stretch and the kind of ground it crosses. The orange tag warns of a steep grade.', 'side')}
      <p>Press ${kbd('R')} for <b>Tracks</b> and pick <b>Lay Track</b>. Click near the first town, then click toward the second. Each click lays a section, so you can steer around hills and water; keep clicking to carry on. Right-click or ${kbd('Esc')} stops.</p>
      <p>Before you click, the preview shows the price of each part and any warnings. Forest, steep slopes and water cost more. See ${go('laying-track', 'Laying track')} for all the options.</p>
      <div class="m-clear"></div>
      ${h2('stations', '3. A station at each end')}
      ${fig('station-3d', 'A new station beside its town, with signals and buffer stops at the end of the line.', 'side')}
      <p>Press ${kbd('S')} for <b>Station</b> and click on your track near a town. The circle shows which towns it will serve: make sure the town is inside it. Build one at each end.</p>
      <div class="m-clear"></div>
      ${h2('train', '4. Buy a train')}
      ${fig('newtrain', 'Building a new train: its route at the top, then the engine and cars.', 'ui')}
      <p>Press ${kbd('T')} and choose <b>New train</b>. Click your two stations on the map to make its route. Pick an engine (the Light 4-4-0 is cheapest) and add two or three <b>passenger cars</b> with <b>+</b>. Press <b>Buy train</b> at the bottom of the panel.</p>
      <p>The train leaves at once. It picks up passengers at each station, carries them to the other end, and is paid when they get off.</p>
      <div class="m-clear"></div>
      ${h2('watch', '5. Watch and adjust')}
      <p>Click the train to follow it, or click a station to see how many are waiting. If passengers pile up, add cars or a second train. If the train runs mostly empty, take a car off. Keep an eye on your cash at the top.</p>
      ${tip(`The first time you play, a small <b>tour card</b> in the corner walks you through these same steps and moves on as you do each one. You can hide it, and bring it back with <b>Show guide</b>.`)}
      ${see(go('trains', 'Running trains well'), go('freight', 'Adding freight'), go('tips', 'Tips & strategy'))}
    ` },
  ] },

  { title: 'Track', pages: [
    { id: 'laying-track', title: 'Laying track', icon: '⚒️', body: () => `
      <p class="m-lead">Track is the backbone of the railroad. The ${kbd('R')} key opens the Tracks tools; press it again to step through them.</p>
      ${table(['Tool', 'What it does'], [
        ['<b>Lay Track</b>', 'Click to start, click to lay each section. Start on existing track to branch off it.'],
        [`<b>${go('survey', 'Survey')}</b>`, 'Send a party to find good routes through hard country, or hire a builder to lay it for you.'],
        [`<b>${go('double', 'Double Track')}</b>`, 'Lay a second track beside a single line so trains can pass anywhere.'],
        [`<b>${go('double', 'Crossover', 'crossovers')}</b>`, 'Add a crossover with signals on double track.'],
        ['<b>Bulldoze</b>', 'Remove a section or crossover, with half its cost back.'],
      ])}
      ${h2('costs', 'What track costs')}
      <p>Plain track costs <b>${money(B.TRACK_PER_UNIT)}</b> a mile on easy ground, plus earthwork where it climbs and extra through forest. The preview shows each part's price and the ground it crosses before you commit. Every mile of track costs <b>${money(B.TRACK_MAINT)}</b> a month to keep up, more as it ages (see ${go('laying-track', 'Track wear', 'wear')}).</p>
      ${fig('plan', 'The hover preview breaks the route into stretches, each with its price and ground: forest, pasture, plains.')}
      ${h2('wear', 'Track wear and relaying')}
      <p>Track wears out. For its first <b>${B.TRACK_WEAR_FROM} years</b> it costs the plain maintenance; after that, upkeep on each stretch rises by ${pct(B.TRACK_WEAR)} a year, up to double. The <b>Track</b> row under the bank in the ${go('finance', 'finance report')} shows how much track is that old and how far over new its upkeep runs.</p>
      <p><b>Relay worn track</b> puts new rails and ties on the old bed for every stretch ${B.TRACK_WEAR_FROM} or more years old, at ${pct(B.RELAY_SHARE)} of the price of new track. Its upkeep goes back to that of new track.</p>
      ${h2('hills', 'Hills and grades')}
      <p>Engines slow down on steep track, and heavy trains slow most. The preview warns of steep grades in orange. You have three ways over a hill:</p>
      <div class="m-grid3">
        <div>${fig('grade', 'Climb it: the line follows the ground. Cheapest, but slow on the steep parts.')}</div>
        <div>${fig('cut', 'Cut through it: an open cut slices the hilltop away for a level line.')}</div>
        <div>${fig('tunnel', 'Tunnel under it: costly, but flat and fast. See <a class="m-link" data-go="tunnels">Tunnels</a>.')}</div>
      </div>
      ${h2('easing', 'Grade easing')}
      <p>When laying track, you can ask for the grade to be eased to <b>${B.GRADE_TARGETS.join('%</b> or <b>')}%</b>. The builders fill low spots with embankments and cut through rises (the more earth to move, the dearer; rock costs most), so the line keeps to a gentle slope. Very tall embankments give way to a bridge; very deep cuttings become a tunnel instead.</p>
      ${tip(`A gentle grade matters most on busy freight lines: a long coal train crawling up a 6% hill holds up everything behind it.`)}
      ${h2('branch', 'Branching and joining')}
      <p>Start a new stretch on existing track to make a junction, or end it on existing track to join two lines. Trains choose their own way through junctions to reach each stop on their route.</p>
      ${h2('remove', 'Removing track')}
      <p>The <b>Bulldoze</b> tool removes a section of track or a crossover and refunds <b>${pct(B.REFUND)}</b> of what it cost. Stations, farms and plants have a <b>Demolish</b> button in their own panels instead.</p>
      ${see(go('bridges', 'Bridges'), go('tunnels', 'Tunnels'), go('survey', 'Surveys'), go('land', 'Buying land'))}
    ` },
    { id: 'bridges', title: 'Bridges', icon: '🌉', body: () => `
      <p class="m-lead">Track that crosses water or a deep valley goes over a bridge. You choose the kind of bridge in the Lay Track panel before you lay it; each kind has its own price, speed limit and longest span.</p>
      <div class="m-grid2">
        <div>${fig('trestle', '<b>Timber Trestle</b>: cheap and quick to build, but trains must slow down.')}</div>
        <div>${fig('bridge', '<b>Stone Arch Viaduct</b>: solid masonry that lasts, with a gentle speed limit.')}</div>
        <div>${fig('truss', '<b>Iron Truss</b>: full speed and long spans.')}</div>
        <div>${fig('steelarch', '<b>Steel Arch</b>: the showpiece, crossing anything at full speed.')}</div>
      </div>
      ${table(['Bridge', 'Cost / mi', 'Speed limit', 'Longest', 'Upkeep / mi'], B.BRIDGE_TYPES.map((b) => [
        `<b>${b.name}</b>`, money(b.costPerUnit), b.speedCap === Infinity ? 'Full speed' : `${Math.round(b.speedCap * B.DISPLAY_MPH)} mph`, b.maxLen === Infinity ? 'Any length' : `${b.maxLen} mi`, `${money(b.upkeep)}/mo`,
      ]))}
      ${tip(`Click an existing bridge with Inspect to open its panel, where you can rebuild it as a better kind without relaying the track.`)}
      ${warn(`A trestle's speed limit slows every train that crosses it. On a busy main line, a slow bridge can hold up a whole queue of trains.`)}
      ${see(go('laying-track', 'Laying track'), go('tunnels', 'Tunnels'))}
    ` },
    { id: 'tunnels', title: 'Tunnels & cuttings', icon: '⛰️', body: () => `
      ${fig('tunnel', 'A tunnel portal on Granite Ridge: the line runs level under the mountain instead of climbing over it.', 'side')}
      <p class="m-lead">When a hill is too steep to climb, go through it.</p>
      <p>Pick <b>Tunnel through hills</b> in the Lay Track panel and the planner bores under any ground that rises well above the line. Tunnels cost <b>${money(B.TUNNEL_PER_UNIT)}</b> a mile to dig and <b>${money(B.TUNNEL_UPKEEP)}</b> a mile a month to keep up.</p>
      <div class="m-clear"></div>
      ${h2('opencut', 'Open cuts')}
      <p>Where the hill is thin, pick <b>Open cut where shallow</b>: the hilltop is dug away instead of bored through, at half a tunnel's price (${money(B.OPEN_CUT_PER_UNIT)} a mile) and with no upkeep. Deeper hills still get a tunnel.</p>
      ${fig('cut', 'An open cut through a low hill: you can see the layers of rock in its walls.')}
      ${tip(`A short tunnel through a ridge can save miles of winding track, and the trains that use it every day earn back the cost.`)}
      ${see(go('laying-track', 'Hills and grades', 'hills'), go('survey', 'Let a survey find the route'))}
    ` },
    { id: 'survey', title: 'Surveys & builders', icon: '🚩', body: () => `
      <p class="m-lead">In hard country, let the experts find the way. A survey party walks the ground and reports back with routes to choose from.</p>
      ${fig('survey', 'A finished survey across Granite Ridge: numbered flags mark each route the party found, and the panel compares them.')}
      ${steps([
        `Press ${kbd('R')} until <b>Survey</b> is picked.`,
        'Click where the new line should start (on existing track to branch off it), then where it should end.',
        `Pay the fee: <b>${money(B.SURVEY_BASE)}</b> plus <b>${money(B.SURVEY_PER_UNIT)}</b> a mile of distance. The party is out for about <b>${B.SURVEY_DAYS} days</b>.`,
        'When they report back, compare the routes: length, cost, steepest grade, bridges and tunnels.',
        `Pick one. Then either follow its flags yourself with Lay Track, or <b>hire a builder</b> to lay it for you.`,
      ])}
      ${note(`A builder charges the cost of the track plus a fee of <b>${pct(B.BUILDER_SHARE)}</b> and <b>${money(B.BUILDER_BASE)}</b>. You save time and get exactly the surveyed route.`)}
      <p>Surveys aren't needed for short hops: under ${B.SURVEY_MIN_DIST} miles, just lay the track.</p>
      ${see(go('laying-track', 'Laying track'), go('tunnels', 'Tunnels'))}
    ` },
    { id: 'double', title: 'Double track & crossovers', icon: '⏸️', body: () => `
      <p class="m-lead">One train at a time can use a stretch of single track. When traffic grows, double it.</p>
      ${h2('single', 'Single track')}
      <p>On single track, trains pass each other only at <b>stations</b>, where each station has a loop. Signals divide the line into sections between stations, and a train waits for the section ahead to clear before it enters. With two or three trains this works fine; with more, trains spend a lot of time waiting.</p>
      ${h2('doubling', 'Double track')}
      ${fig('station-panel', 'A station panel explains how trains pass there, and what doubling the track would do.', 'ui')}
      <p>Pick <b>Double Track</b> and click a single-track section to lay a second track beside it. Trains keep right, so they can pass each other anywhere along it. Stations on double track get two platforms and crossovers at each end.</p>
      <p>You can double just the busiest stretch first: a few miles of double track in the middle of a long line acts as a long passing place.</p>
      <div class="m-clear"></div>
      ${h2('crossovers', 'Crossovers')}
      <p>Pick <b>Crossover</b> and click double track to add one, with a signal each way, for <b>${money(B.CROSSOVER_COST)}</b>. It splits a long stretch into shorter sections, so trains following each other can run closer together.</p>
      ${h2('platforms', 'More platforms')}
      <p>A busy station or freight stop on double track can take extra <b>platform tracks</b> (${money(B.PLATFORM_TRACK_COST)} each, up to ${B.MAX_PLATFORM_TRACKS} in all) from its panel, so more trains can stand there at once. The new tracks are laid on the far side from the depot or dock. A single-track station or stop has just its loop: double the track through it first, which gives it two platforms, then add more.</p>
      ${tip(`A freight stop where trains wait for full loads holds a platform for a long time. If trains queue outside it or jam, double the track through it and add a platform track.`)}
      ${see(go('traffic', 'Signals and jams'), go('stations', 'Stations'))}
    ` },
    { id: 'land', title: 'Buying land', icon: '🧭', body: () => `
      <p class="m-lead">Your map can grow. Markers along its edges offer the land beyond for sale, a tile at a time.</p>
      ${fig('land', 'The whole map zoomed out. The ⊕ markers at its edges (top and bottom here) offer the land beyond; click one and its offer opens on the right. This one is a city tract to the east.')}
      <p>Click a <b>⊕ land marker</b> at the edge of the map to see what lies beyond: its kind of country (coast, highlands, prairie, forest, lakes, or a busy metro area), its towns and what grows or lies under it. Buy it from that panel and the new tile joins on, with its hills, rivers and coast carrying on across the join.</p>
      ${table(['Tile', 'Price'], [1, 2, 3, 4].map((n) => [`${['First', 'Second', 'Third', 'Fourth'][n - 1]} tile`, money(B.landPrice(n - 1))]))}
      <p>Each tile costs <b>${B.LAND_GROWTH}×</b> the one before. A tile's character is picked to fill what your map is short of, so new land often brings what you need. The map can grow to three tracts a side. Land counts toward your company's worth at what you paid for it.</p>
      ${tip(`Buy land when your lines have run out of good towns to join, or when you need something the map lacks, such as iron ore or oil.`)}
    ` },
  ] },

  { title: 'Stations', pages: [
    { id: 'stations', title: 'Passenger stations', icon: '🚉', body: () => `
      ${fig('station-3d', 'A station by its town: platform, station house, signals and buffer stops.', 'side')}
      <p class="m-lead">A station puts a town on your line. Passengers gather on its platform, and your trains carry them to other stations.</p>
      <p>Press ${kbd('S')} and click on your track. The circle shows the station's <b>catchment</b>, ${B.CATCHMENT} miles in radius: every town inside it can use the station. A station costs <b>${money(B.STATION_COST)}</b> and <b>${money(B.STATION_MAINT)}</b> a month.</p>
      <div class="m-clear"></div>
      ${h2('passengers', 'Where passengers come from')}
      ${fig('station-panel', 'The station panel: how many are waiting, how many new travellers arrive each month, and the prices goods fetch here.', 'ui')}
      <p>New travellers turn up each month in proportion to the population the station serves. They choose where to go by each station's size and growth: a big or fast-growing town draws more of them. A station that a train actually visits has riders waiting; one that no train stops at has none.</p>
      <p>The panel also lists the <b>towns served</b>, the <b>trains stopping</b> here, and the prices goods fetch in town.</p>
      <div class="m-clear"></div>
      ${h2('spacing', 'Spacing')}
      <p>Passenger stations must stand at least ${B.MIN_STATION_GAP} miles apart, so their catchments don't overlap too much. ${go('freight-stops', 'Freight stops')} can go much closer.</p>
      ${h2('ends', 'End of the line')}
      <p>A station at the end of a line has buffer stops. A train arriving there uncouples, runs its engine round to the other end and sets off back the way it came.</p>
      ${see(go('freight-stops', 'Freight stops'), go('double', 'Platforms and double track', 'platforms'), go('towns', 'Towns'))}
    ` },
    { id: 'freight-stops', title: 'Freight stops', icon: '📦', body: () => `
      ${fig('farm-stop', 'Kingsferry Freight: a freight stop with its grain elevator, serving the grain farm beside the line.', 'side')}
      <p class="m-lead">A freight stop is a cheap loading dock out in the country, beside the farms and mines it serves.</p>
      <p>Open the <b>Station</b> tool and pick <b>Freight stop</b> in its panel, then click your track. It costs <b>${money(B.FREIGHT_STOP_COST)}</b> and <b>${money(B.FREIGHT_STOP_MAINT)}</b> a month, and it can go as close as ${B.FREIGHT_STOP_GAP} miles to another station.</p>
      <div class="m-clear"></div>
      ${h2('reach', 'Reach')}
      <p>A freight stop loads goods from any farm or mine within <b>${B.STOP_REACH}</b> miles of it. (A full passenger station reaches farther, ${B.FREIGHT_REACH} miles, and can load freight too.) The tooltip when placing a stop lists what it would serve.</p>
      ${h2('next-door', 'The next-door rule')}
      <p>Farms and mines often cluster. If a producer is within <b>${B.STOP_NEIGHBOR}</b> miles of one the stop already serves, it loads there too, even if it's a little outside the stop's reach. So you can pack a ranch, a hog farm and a grain farm side by side and serve all three from one stop.</p>
      ${h2('moving', 'Moving a stop')}
      <p>Placed a stop in slightly the wrong spot? Its panel has a <b>Move</b> button: slide it up to ${B.STOP_MOVE_MAX} miles along its track, to bring another farm into reach, for a fraction of a new one's price.</p>
      ${h2('tramways', 'Tramways')}
      <p>Mines high on a mountainside can be served from a stop far below, by an ${go('freight-sources', 'aerial tramway', 'tramways')}.</p>
      ${tip(`One freight stop can serve several kinds of farm. Run one train with mixed cars, say grain cars and stock cars, and it collects all of them.`)}
      ${see(go('freight', 'How freight works'), go('freight-sources', 'Farms and mines'))}
    ` },
  ] },

  { title: 'Trains', pages: [
    { id: 'trains', title: 'Engines & cars', icon: '🚂', body: () => `
      ${fig('train-panel', 'A train panel: its consist at the top, then speed, load, earnings and route.', 'ui')}
      <p class="m-lead">A train is an engine and the cars it pulls. Press ${kbd('T')} for the list of trains and the <b>New train</b> button.</p>
      <p>The train's panel shows where it's going, its speed, its load, what it earned on the last stop and in total, and how its fares compare with the standard. <b>Engine &amp; cars</b> changes the consist, <b>Edit route</b> changes where it runs, <b>Follow</b> keeps the camera on it and <b>Sell</b> sells it.</p>
      <div class="m-clear"></div>
      ${h2('engines', 'Engines')}
      ${table(['Engine', 'Price', 'Pulls', 'Top speed', 'Running costs'], B.ENGINES.map((e) => [
        `<b>${e.name}</b>`, money(e.cost), `${e.maxCars} cars`, `${Math.round(e.vmax * B.DISPLAY_MPH)} mph`, `${money(e.upkeep)}/mo + ${money(e.perMile)} a mile`,
      ]))}
      <p>Each car slows the engine a little, and so do hills. A stronger engine keeps its speed with a longer train. Faster trains earn higher fares.</p>
      <p>A train costs money standing still and more for every mile it runs: coal, water, crews and wear. Each car also costs ${money(B.CAR_PER_MILE)} a mile on top of its monthly upkeep. A train that runs full earns its miles back; one that runs empty only spends. The train's panel shows last month's running costs and the miles behind them. Prices here are for Normal; ${go('new-game', 'the difficulty', 'starts')} raises or lowers them.</p>
      ${h2('wear', 'Engine age, breakdowns and overhauls')}
      <p>Engines wear out. After <b>${B.ENGINE_WEAR_FROM} years</b> an engine's running costs rise by ${pct(B.ENGINE_WEAR)} a year, up to double. From <b>${B.BREAKDOWN_FROM} years</b> it may <b>break down</b> as it leaves a station: it spends ${B.BREAKDOWN_DAYS} days in the shops and the repairs cost ${pct(B.BREAKDOWN_COST)} of a new engine. The older it gets, the more often it happens.</p>
      ${fig('trains-list', 'The Trains list: a light for each engine, its breakdowns and repair bills, and a count of engines overdue.', 'side')}
      <p>The <b>Trains</b> list (${kbd('T')}) gives every engine a light: <span class="m-cond good"></span> green while it's in good order, <span class="m-cond due"></span> yellow from ${B.ENGINE_WEAR_FROM} years as it starts to wear, and <span class="m-cond overdue"></span> red from ${B.BREAKDOWN_FROM} years, when it may break down. Each row shows the engine's age and how many times it has broken down and what the repairs have cost; the top of the list counts the engines overdue and totals the repairs across your fleet.</p>
      <p>The train's panel shows the engine's age and condition. <b>Overhaul engine</b> costs ${pct(B.OVERHAUL_COST)} of the engine's price and makes it as good as new. A train at a station goes into the shops straight away; one on the road goes in at its next stop. The overhaul takes ${B.OVERHAUL_DAYS} days. Changing a train to a different engine type in <b>Engine &amp; cars</b> also gives it a new engine.</p>
      <div class="m-clear"></div>
      ${tip(`Overhaul an engine while its light is yellow, before it turns red at ${B.BREAKDOWN_FROM} years and breakdowns start. It costs about a third of a new engine and pays for itself in lower running costs.`)}
      ${h2('cars', 'Cars')}
      ${table(['Car', 'Price', 'Carries', ''], B.CAR_TYPES.map((c) => [
        `${c.icon ? `<span class="m-ico">${c.icon.startsWith('<') ? '' : c.icon}</span>` : ''}<b>${c.name}</b>`, money(c.cost),
        c.service ? 'Serves riders: fares +' + pct(B.DINER_FARE) : c.carries ? Object.entries(c.carries).map(([cg, n]) => `${n} ${B.CARGO[cg as B.Cargo].units} of ${B.CARGO[cg as B.Cargo].name.toLowerCase()}`).join(', ') : c.cargo ? `${c.capacity} ${B.CARGO[c.cargo].units} of ${B.CARGO[c.cargo].name.toLowerCase()}` : `${c.capacity} ${c.unit}`,
        yearNote(c.year),
      ]))}
      ${fig('freightcars', 'Fish cars loaded at the station, ready to leave.')}
      ${see(go('routes', 'Routes and stops'), go('fares', 'Fares'), go('freight', 'Freight'))}
    ` },
    { id: 'routes', title: 'Routes & stops', icon: '🧭', body: () => `
      ${fig('newtrain', 'A route of two stations. Each stop has a tag: <b>Don\'t wait</b>, or wait until full.', 'ui')}
      <p class="m-lead">A route is the list of stations a train calls at, in order. When it reaches the last, it loops back to the first.</p>
      ${steps([
        `In <b>New train</b> (or <b>Edit route</b> on a train), click stations on the map to add them.`,
        'Click a stop\'s name to insert the next station after it instead of at the end. Use the arrows to reorder, and × to remove.',
        'Click a stop\'s tag to choose what the train does there: <b>Don\'t wait</b> (leave once everyone waiting has boarded) or <b>Wait for a full load</b>.',
      ])}
      <p>Trains find their own way along your track between stops, through junctions and over double track. If there's no track between two stops, the route can't be saved until you lay some.</p>
      <div class="m-clear"></div>
      ${h2('wait', 'Waiting for a full load')}
      <p>Freight trains usually earn most when they leave full. Set <b>wait for a full load</b> at the farm's stop, and <b>don't wait</b> at the plant where they unload. Passenger trains should rarely wait: riders don't like a late train.</p>
      ${h2('consist', 'Changing the consist')}
      <p><b>Engine &amp; cars</b> on a train's panel opens the same picker as a new train. Change the engine or the cars, and a running train is refitted at its next station. You pay the difference (or get some back for cars you drop). Engines can be upgraded but not downgraded.</p>
      ${see(go('trains', 'Engines and cars'), go('traffic', 'Signals and jams'))}
    ` },
    { id: 'fares', title: 'Fares & earnings', icon: '🎟️', body: () => `
      <p class="m-lead">Passengers pay when they get off. The fare depends on how far they rode, how fast and how punctually they got there, and how many stops they sat through.</p>
      ${table(['What', 'Effect'], [
        ['<b>Distance</b>', 'Longer trips pay more: fares are charged per mile.'],
        ['<b>Speed</b>', 'A faster train earns more than the standard; a slow one less. A faster engine pays for itself on long lines.'],
        ['<b>Punctuality</b>', 'A train that keeps time earns full fares. Trains that wait or get stuck build a bad name, and a few clean trips win it back.'],
        ['<b>Stops on the way</b>', `Each stop a rider sits through takes ${pct(B.STOP_DISCOUNT)} off their fare, down to ${pct(B.STOP_FARE_MIN)}.`],
        ['<b>Dining car</b>', `Riders pay ${pct(B.DINER_FARE)} more on a train with a diner. It's worth it from about four full coaches.`],
      ])}
      <p>Freight earns a rate per unit per mile when it's delivered. Each cargo has its own rate: furniture and steel pay well, coal pays little but comes in bulk. Empty legs cost running money and earn nothing, so routes that carry goods both ways earn most.</p>
      ${note(`The train panel's <b>Fares</b> line shows its fares against the standard, with the speed and punctuality adjustments beneath it in small print.`)}
      ${see(go('finance', 'The finance report'), go('tips', 'Tips'))}
    ` },
    { id: 'traffic', title: 'Signals, jams & backing up', icon: '🚦', body: () => `
      <p class="m-lead">Signals keep trains apart. Each section of track between stations (or crossovers) holds one train at a time, and a train waits at a red signal until the section ahead is clear.</p>
      ${h2('passing', 'Passing')}
      <p>On single track, trains going opposite ways pass at stations. On double track they pass anywhere. ${go('double', 'Crossovers', 'crossovers')} split long double-track sections so trains following each other can run closer.</p>
      ${h2('jams', 'When trains get stuck')}
      <p>It should be rare, but on a busy network trains can end up waiting on each other with none able to move: a <b>jam</b>. The classic case is a junction or a crowded station on single track. Train A waits at a signal for the section ahead, which train B holds; B waits for a section held by C; and C waits for the one A is sitting in. Every train is obeying its signals, but each is waiting for another to move first, so nobody moves.</p>
      <p>When trains deadlock anywhere on the map, a red <b>⚠ Deadlock</b> alert appears in the top bar, next to the date, and stays there until they're moving again. Click it to fly to the stuck trains and open one's panel. If trains are stuck in more than one place, each click goes to the next place.</p>
      <p>Other signs of a jam:</p>
      <ul class="m-ticks">
        <li>Several trains stand still near the same junction or station for a long time while the clock runs.</li>
        <li>Their panels each say they're waiting, and each names a section or train held by another of them.</li>
        <li>Their punctuality, and so their fares, keeps dropping, and the 🔔 notices warn of stuck trains.</li>
      </ul>
      <p>Adding platforms or track <i>after</i> the trains are locked won't free them, because the trains are already inside the sections they hold. One of them has to give way.</p>
      ${h2('backup', 'Back up')}
      <p>A stuck train's panel offers <b>↶ Back up to …</b>, naming the station it last left. The train reverses slowly back down the line to that station, then carries on with its route. It can only back up if the track behind it is clear; if not, the panel says which trains are in the way. Back up the train at the edge of the knot first, usually the last to arrive. Once it has moved, the others can often follow on their own.</p>
      ${tip(`To prevent jams: double the track near busy junctions, add crossovers on long stretches, add platform tracks at busy stations, and don't run more trains than a single-track line can pass.`)}
      ${see(go('double', 'Double track'), go('routes', 'Routes'))}
    ` },
  ] },

  { title: 'Freight & industry', pages: [
    { id: 'freight', title: 'How freight works', icon: '🌾', body: () => `
      <p class="m-lead">Farms, mines and wells produce raw goods. Plants in town turn them into food, energy and goods that make towns grow. Your trains carry everything in between, and you're paid by the mile.</p>
      <div class="m-chain">
        <div class="m-chain-col"><h4>Producers</h4>${(['grainfarm', 'ranch', 'hogfarm', 'dairy', 'marketgarden', 'fishery', 'coalmine', 'logging', 'oilwell', 'ironmine'] as B.IndustryKind[]).map((i) => `<a class="m-chip" data-go="freight-sources#${i}">${ind(i).icon.startsWith('<') ? '' : ind(i).icon} ${ind(i).name}</a>`).join('')}</div>
        <div class="m-chain-arrow">→<small>by train</small></div>
        <div class="m-chain-col"><h4>Plants in town</h4>${(['mill', 'packer', 'creamery', 'cannery', 'gasworks', 'power', 'furniture', 'refinery', 'steelmill'] as B.IndustryKind[]).map((i) => `<a class="m-chip" data-go="plants#${i}">${ind(i).icon} ${ind(i).name}</a>`).join('')}</div>
        <div class="m-chain-arrow">→</div>
        <div class="m-chain-col"><h4>Towns get</h4><a class="m-chip" data-go="towns#needs">🧺 Food</a><a class="m-chip" data-go="towns#needs">🔥 Gas & ⚡ power</a><a class="m-chip" data-go="towns#needs">🪔 Lamp oil</a><a class="m-chip" data-go="towns#needs">🪑 Furniture</a><a class="m-chip" data-go="towns#needs">🔩 Steel</a></div>
      </div>
      ${h2('steps', 'Setting up a freight line')}
      ${steps([
        `Build a producer with ${kbd('C')} (<b>Commodities</b>). The map shades the land by how well it suits what you're placing.`,
        `Build the plant that takes its goods in a town with ${kbd('I')} (<b>Industry</b>).`,
        `Put a ${go('freight-stops', 'freight stop')} beside the producer, and make sure a station's reach covers the plant.`,
        'Run a train between them with the right cars, waiting for a full load at the producer.',
      ])}
      ${h2('road', 'Without a train')}
      <p>Some goods move anyway. Wagons cart a share (from ${pct(B.ROAD_SHARE)} close by, falling to ${pct(B.ROAD_SHARE_FAR)} at ${B.ROAD_RANGE} miles) of a farm's output to the nearest plant that takes it, by road. What neither a train nor wagons take is stored for a while, then sold off locally for ${pct(B.LOCAL_SALE)} of its worth. Trains are always the big earner.</p>
      ${h2('which-cars', 'Which cars carry what')}
      ${table(['Cargo', 'Cars', 'Rate per mile'], B.RAW.concat(['food', 'furniture', 'lampoil', 'steel'] as B.Cargo[]).map((c) => [`${B.CARGO[c].icon} ${B.CARGO[c].name}`, carsFor(c), `$${(B.CARGO[c].freight).toFixed(1)} per ${B.CARGO[c].unit}`]))}
      ${see(go('freight-sources', 'Farms and mines'), go('plants', 'Plants'), go('freight-stops', 'Freight stops'))}
    ` },
    { id: 'freight-sources', title: 'Farms, mines & wells', icon: '⛏️', body: () => `
      ${fig('commodities', 'The Commodities panel. Click ⓘ beside any entry for its description; greyed entries arrive in a later year.', 'ui')}
      <p class="m-lead">Press ${kbd('C')} for <b>Commodities</b>. Pick what to build, then move over the map: the land is shaded by how well it suits that producer, and the tooltip gives a figure for the spot under the cursor. Turn it with ${kbd('[')} and ${kbd(']')} before you click.</p>
      <p>Most producers care about the <b>kind of land</b> (pasture, plains, river bottomland, scrub, forest, marsh, rock). Mines and wells do best on a <b>known deposit</b>: coal seams, ore lodes and oil fields show on the map, and the ${go('screen', 'Map key', 'panels')} explains them.</p>
      <div class="m-clear"></div>
      ${table(['Producer', 'Makes', 'Cost', 'Upkeep', 'Best on'], (['grainfarm', 'ranch', 'hogfarm', 'dairy', 'marketgarden', 'fishery', 'coalmine', 'logging', 'oilwell', 'ironmine'] as B.IndustryKind[]).map((i) => {
        const t = ind(i);
        const best = t.land ? Object.entries(t.land).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 0.85).map(([l]) => l).join(', ') : i === 'fishery' ? 'shore, by open water' : '';
        return [`<a class="m-link" href="#" data-go="freight-sources#${i}">${t.icon.startsWith('<') ? '' : t.icon} <b>${t.name}</b></a>${yearNote(t.year)}`, prod(i), k(t.cost), `${k(t.upkeep)}/mo`, best];
      }))}
      ${h2('grainfarm', '🌾 Grain farm')}
      ${fig('grainfarm', 'A grain farm: barn, silo and strips of wheat and corn.', 'side')}
      <p>${ind('grainfarm').blurb} Grain goes in grain cars or boxcars to a <a class="m-link" data-go="plants#mill">flour mill</a>.</p>
      <div class="m-clear"></div>
      ${h2('ranch', '🐄 Cattle ranch')}
      ${fig('ranch', 'A cattle ranch: fenced range, barn and the herd.', 'side')}
      <p>${ind('ranch').blurb} Stock cars take the cattle to a <a class="m-link" data-go="plants#packer">meat packing plant</a> or, from 1870, a cannery.</p>
      <div class="m-clear"></div>
      ${h2('hogfarm', '🐖 Hog farm')}
      ${fig('hogfarm', 'A hog farm: long pig sheds, muddy pens with troughs, a corn crib and the farmhouse.', 'side')}
      <p>${ind('hogfarm').blurb}</p>
      ${note(`<b>Feed bonus.</b> A hog farm within ${B.FEED_RANGE} miles of a grain farm makes ${pct(ind('hogfarm').feed!.grainfarm!)} more; one near a dairy, ${pct(ind('hogfarm').feed!.dairy!)} more. Its panel shows which neighbours feed it.`)}
      <div class="m-clear"></div>
      ${h2('dairy', '🐮 Dairy farm')}
      <p>${ind('dairy').blurb}</p>
      ${h2('marketgarden', '🥬 Market garden')}
      <p>${ind('marketgarden').blurb}</p>
      ${h2('fishery', '🐟 Fishery')}
      <p>${ind('fishery').blurb} On a high shore it can have a small <b>funicular</b> that lifts the catch up to the line (you'll see its cost when placing it).</p>
      ${h2('coalmine', '⛏️ Coal mine')}
      ${fig('coalmine', 'A coal mine: winding tower, engine house and spoil heap.', 'side')}
      <p>${ind('coalmine').blurb} Coal goes in hoppers or gondolas to a <a class="m-link" data-go="plants#gasworks">gasworks</a> or <a class="m-link" data-go="plants#power">power station</a>. Towns also burn a little coal of their own.</p>
      <div class="m-clear"></div>
      ${h2('logging', '🪓 Logging camp')}
      ${fig('logging', 'A logging camp in a forest clearing: bunkhouse, saw shed and log decks.', 'side')}
      <p>${ind('logging').blurb} Log cars or gondolas take the timber to a <a class="m-link" data-go="plants#furniture">furniture factory</a>.</p>
      <div class="m-clear"></div>
      ${h2('oilwell', '🛢️ Oil well')}
      ${fig('oilwell', 'An oil well: derricks, a steam pump and storage tanks.', 'side')}
      <p>${ind('oilwell').blurb}</p>
      <div class="m-clear"></div>
      ${h2('ironmine', '🪨 Iron mine')}
      <p>${ind('ironmine').blurb}</p>
      ${h2('tramways', '🚡 Aerial tramways')}
      ${fig('tramway', 'An aerial tramway: ore buckets ride the cable from the mine down to a bin beside the freight stop.')}
      <p>Coal and iron mines are often high up where track can't reach. An <b>aerial tramway</b> strings a cable from the mine down to a freight stop up to <b>${B.TRAM_MAX}</b> miles away, and the stop then loads the mine's output as if it were next door.</p>
      ${steps([
        'Build the mine, and a freight stop on a line below it.',
        'Open the mine\'s panel. The <b>Aerial tramway</b> section lists the stops in range with the price of each.',
        'Press <b>Build</b> beside the stop you want.',
      ])}
      <p>A tramway costs more the longer it is and the farther it drops, and ${money(B.TRAM_UPKEEP)} a month a mile to run. It comes down if its stop is removed.</p>
      ${h2('upgrades', 'Upgrades and moving')}
      <p>A producer's panel has an <b>Upgrade</b> button: twice the size and output, for its price again and higher running costs. <b>Move</b> picks it up and sets it down somewhere better for ${pct(B.MOVE_COST)} of its price. <b>Demolish</b> refunds half.</p>
      ${fig('farm-panel', 'A farm\'s panel: how much it grows, what\'s waiting, its station and road share, and where last month\'s harvest went.', 'ui')}
      <p>The panel's <b>Where it went</b> bar shows how much of the output left by train, by wagon or was sold off cheaply. If much is sold off, a train isn't calling often enough.</p>
      <div class="m-clear"></div>
      ${see(go('plants', 'Plants in town'), go('freight-stops', 'Freight stops'), go('freight', 'How freight works'))}
    ` },
    { id: 'plants', title: 'Plants in town', icon: '🏭', body: () => `
      ${fig('industry-panel', 'The Industry panel: plants, then entertainment and public works.', 'ui')}
      <p class="m-lead">Press ${kbd('I')} for <b>Industry</b>, pick a plant and click inside a town. Each town can have one of each kind. A station whose reach covers the plant brings its raw materials in by train.</p>
      <p>Plants also employ people, which helps their town grow (see ${go('towns', 'Towns', 'jobs')}).</p>
      <div class="m-clear"></div>
      ${table(['Plant', 'Takes', 'Makes', 'Cost', 'Upkeep'], (['mill', 'packer', 'creamery', 'cannery', 'gasworks', 'power', 'furniture', 'refinery', 'steelmill'] as B.IndustryKind[]).map((i) => {
        const t = ind(i);
        return [`<b id="m-${i}">${t.icon} ${t.name}</b>${yearNote(t.year)}`, takes(i), B.PRODUCTS[t.product!].name, k(t.cost), `${k(t.upkeep)}/mo`];
      }))}
      <div class="m-grid2">
        <div>${fig('plants', 'A flour mill &amp; bakery in Calder, by the station and the bridge that brings the grain in.')}</div>
        <div>${fig('packer', 'A meat packing plant, with its stock pens out front.')}</div>
      </div>
      ${h2('food-plants', 'Food')}
      <p>The <b>flour mill</b>, <b>meat packing plant</b>, <b>creamery</b> and <b>cannery</b> all make food. The town eats what it needs first; <b>food cars</b> or boxcars can carry the rest to towns that are short. The cannery (from 1870) takes almost anything a farm sends and gets the most food from it.</p>
      ${h2('energy', 'Energy')}
      ${fig('gasworks', 'A gasworks at Calder with its round gasholder. A coal train from the mine is on its way in.', 'side')}
      <p>The <b>gasworks</b> bakes coal (or oil) into gas, which can meet up to ${pct(B.GAS_SHARE)} of a town's energy. The <b>power station</b> (from 1882) burns coal or oil to power the whole town. <b>Lamp oil</b> from a refinery lights a town as gas does. Energy is used where it's made: gas and power don't travel by train.</p>
      <div class="m-clear"></div>
      ${h2('goods', 'Goods')}
      <p>The <b>furniture factory</b> turns timber into furniture, and the <b>steel mill</b> turns iron ore into steel. Their own town buys what it needs; boxcars and gondolas carry the rest to other towns, which pay well for it.</p>
      ${h2('busy', 'Busy plants grow')}
      <p>A plant running more than ${pct(B.PLANT_BUSY)} busy expands a little each month, up to ${B.PLANT_MAX_GROWTH}× its first size. You can also <b>Upgrade</b> it from its panel: two levels, to an upgraded plant and then a large works, each larger and more productive than the last.</p>
      <div class="m-clear"></div>
      ${see(go('freight-sources', 'Farms and mines'), go('towns', 'What towns need', 'needs'))}
    ` },
  ] },

  { title: 'Towns', pages: [
    { id: 'towns', title: 'Towns & growth', icon: '🏘️', body: () => `
      ${fig('town-panel', 'A town panel: how it could grow, its population over time, and how well each need is met.', 'ui')}
      <p class="m-lead">Towns grow when they're well fed, lit, busy and supplied. A growing town sends more passengers and buys more goods, so helping towns grow is how a railroad grows.</p>
      <p>Click a town for its panel. <b>How it could grow</b> at the top gives the most useful next step for that town in plain words.</p>
      <div class="m-clear"></div>
      ${h2('needs', 'What makes towns grow')}
      ${table(['Need', 'How to meet it', 'Effect'], [
        ['🧺 <b>Food</b>', 'A food plant in town, or food brought by train. Market gardens and fisheries feed their town directly.', 'A town fed at least 40% starts to grow; fully fed, it grows fastest. A hungry town shrinks.'],
        ['🔥 <b>Energy</b>', 'Gas (up to half), lamp oil (with gas, up to half), or power from a power station.', 'Lit and powered towns grow faster.'],
        ['👷 <b>Jobs</b>', 'Busy plants in town, and farms, mines and wells nearby.', 'A town with work for its people grows; idle hands cause crime.'],
        ['🔩 <b>Steel</b>', 'From a steel mill in town or by train.', 'Towns build with it and grow a little faster.'],
        ['🎭 <b>Venues</b>', 'A busy theatre or sports arena.', 'Draws visitors and a little growth.'],
        ['🚆 <b>People moving in</b>', 'Your passenger trains.', 'Towns you connect draw newcomers.'],
      ])}
      <p>Without any of these, a town only drifts a few percent either side of its starting size.</p>
      ${h2('shops', 'Goods in the shops')}
      <p>Towns also buy coal, timber, furniture and lamp oil for their shops. These don't make a town grow, but they pay well: the station panel shows what each fetches there, and the price rises when a town is short.</p>
      ${h2('jobs', 'Jobs')}
      <p>Every farm, mine and plant employs workers, who live in the nearest town. The town panel's <b>Jobs</b> line shows who's hiring. Workers need feeding too: a town full of jobs but short of food grows slowly.</p>
      ${h2('crime', 'Crime and police')}
      <p>Hunger and idleness breed crime. A town with a lot of it grows more slowly, and thieves may hit your stations (the notices tell you). A <b>police station</b> (from 1845) halves crime in its town. Better still, feed the town and give it work.</p>
      ${see(go('venues', 'Theatres and arenas'), go('plants', 'Plants'), go('finance', 'Population report', 'population'))}
    ` },
    { id: 'venues', title: 'Theatres & arenas', icon: '🎭', body: () => `
      ${fig('venues', 'A theatre with its dome beside the station at Granton.')}
      <p class="m-lead">Entertainment brings passengers. People from the other towns on your lines ride in to see the shows, and buy a ticket at the door.</p>
      ${table(['Venue', 'Cost', 'Upkeep', 'Seats a month', 'Ticket'], (['theatre', 'arena'] as B.IndustryKind[]).map((i) => {
        const t = ind(i);
        return [`<b>${t.icon} ${t.name}</b>${yearNote(t.year)}`, money(t.cost), `${money(t.upkeep)}/mo`, String(t.rate), money(t.venue!.ticket)];
      }))}
      <p>A venue makes its town's stations draw more travellers from elsewhere, and stations with trains running to it see extra riders bound for the show. The arena (from 1888) draws twice the crowd. Build them in towns on busy lines, where plenty of trains bring audiences.</p>
      ${see(go('towns', 'Towns'), go('fares', 'Fares'))}
    ` },
  ] },

  { title: 'Competition', pages: [
    { id: 'rivals', title: 'Rival railroads', icon: '⚑', body: () => `
      <p class="m-lead">You don't have the country to yourself for long, if you choose. Rival railroads build their own lines between the towns, fight you for travellers, haul goods from farms and plants (yours included), and can be bought out when you're big enough, or when they go bust.</p>
      ${fig('rivals', 'The Rivals report: found a rival, see how each company is doing and which of your towns it is contesting, and buy one out.')}
      ${h2('found', 'Founding a rival')}
      <p>Rivals never turn up on their own. Press <b>⚑ Rivals</b> at the top of the screen and <b>Found a rival railroad</b> whenever you want more competition, from the first day or years in. Up to <b>${B.MAX_RIVALS}</b> can run at once, each in its own colour: its stations wear it on the roof and flag, its track has ballast tinted to match, and its trains carry its livery. Its station names end with its initials, such as <i>Wexley (B&amp;W)</i>.</p>
      <p>A new rival starts at once: it picks two towns, surveys a line between them and opens it with a train. Rivals pay the same as you for track and bridges, so they keep to fairly direct routes and pass up lines that would run mostly on bridges. Every so often its board meets and decides what to do next: more trains on a busy line, a new line from one of its towns, a farm by one of its stations, or a fare cut.</p>
      ${h2('temper', 'How pushy they are')}
      <p>${go('new-game', 'The difficulty', 'starts')} you chose sets how hard rivals push. On Easy they mostly keep to towns you don't serve; on Tycoon they go straight for your best towns and start fare wars at once.</p>
      ${table(['Level', 'Starts with', 'Meets every', 'Interest in your towns', 'Fare-war chance', 'Grows to'], B.STARTS.map((st) => { const r = B.rivalStyle(st.id); return [`<b>${st.name}</b>`, money(r.cash), `~${r.think} days`, r.target < 1 ? 'avoids them' : r.target === 1 ? 'like any town' : `${r.target}× keener`, pct(r.war), `${r.stations} stations`]; }))}
      ${h2('compete', 'Winning travellers')}
      <p>Where you and a rival both serve a town, its travellers are split between you. Each railroad's share goes by its <b>service</b>: how many trains call, how fast and how punctual they are, and how cheap the fare is. A rival's trains keep time a little less well than a well-run line, so frequent, fast, punctual trains are the way to win.</p>
      ${fig('competition', 'A station in a town a rival also serves shows the split, and a fare cut to fight back.', 'side')}
      <p>The station's panel shows the split under <b>Competition</b>, and the town's panel lists the rival stations there. As a last resort you can <b>cut the fare</b> at that station by ${pct(1 - B.FARE_LEVELS[1])} or ${pct(1 - B.FARE_LEVELS[2])}: it wins a good part of the town's travellers, but everyone boarding there pays that much less. Rivals do the same: a rival losing a town to you may cut its fares there, and put them back once it's winning. The notices tell you when.</p>
      <p>Passengers a rival brings into town still visit its theatres and arenas, whoever owns them.</p>
      <div class="m-clear"></div>
      ${h2('goods', 'Goods and who owns them')}
      <p>Goods belong to whoever owns the farm, mine, well or plant. Anyone's trains may load there, but the loader <b>buys</b> the goods from the owner:</p>
      <ul class="m-ticks">
        <li>A rival hauling grain from <b>your</b> farm pays you the price of the grain, then earns the freight for carrying it.</li>
        <li>Your trains loading at a <b>rival's</b> farm pay the rival for the goods. You keep the freight and what the goods sell for.</li>
        <li>A plant that takes goods in pays whoever brought them, as it always does.</li>
      </ul>
      <p>So a rival line through your farms isn't all bad: it buys what they make. Rivals build farms and fisheries of their own beside their stations; their panels say who owns them, and you can't move, upgrade or demolish them.</p>
      ${h2('crossing', 'Crossing their lines')}
      ${fig('rival-line', 'Where your new track crosses a rival line, the rival carries its line over yours: iron truss over the crossing, stone arches on the ramps.')}
      <p>Your track may <b>cross</b> a rival line anywhere its line can climb over yours: the rival builds the bridge and pays for it, and its trains run over the top. You can't run track <b>alongside</b> a rival line or through its stations, and you can't cross so close to a rival station that the ramp would reach it: the track preview turns red and says to cross further out. Rivals bridge over your lines and each other's in the same way when they build.</p>
      ${h2('bust', 'Going bust')}
      <p>A rival that stays more than ${money(-B.BUST_CASH)} in debt for ${B.BUST_MONTHS} months in a row goes <b>bust</b>. Its trains run only now and then, and its lines go up for sale in the Rivals report for ${B.SALE_MONTHS} months at a bargain price. If nobody buys them by then, they're torn up: track, stations, trains and its farms all go.</p>
      ${h2('buyout', 'Buying a rival out')}
      <p>Any rival can be bought from the Rivals report. The price is what its track, stations, trains and industries cost to build, plus ${pct(B.BUYOUT_PREMIUM - 1)}, plus its cash (or less its debts). A bust rival goes for ${pct(B.BUYOUT_BUST)} of what it owns. Everything becomes yours at once: its track joins your network, its stations are renamed as yours, its trains run its old routes under your name, and its farms and plants pay you.</p>
      ${tip(`A rival that has built a good line into your territory can be cheaper to buy than to beat, especially once a fare war has drained its cash. Watch its <b>Status</b> in the report.`)}
      ${see(go('fares', 'Fares & earnings'), go('freight', 'How freight works'), go('finance', 'How rivals are doing', 'rival-books'))}
    ` },
  ] },

  { title: 'Money', pages: [
    { id: 'finance', title: 'Finance & the bank', icon: '💰', body: () => `
      <p class="m-lead">Click your cash at the top of the screen (or press ${kbd('F')}) for the finance report.</p>
      ${fig('finance', 'The finance report: net worth and cash, the bank, a chart of income and expenses, and every line of the accounts.')}
      <p>The tabs choose the period: this month, last month, this year, last year or all time. The cards along the top show your <b>net worth</b>, <b>cash</b>, profit or loss, best train and busiest station. Below, the chart tracks your money month by month, and the tables list income and expenses by kind and every train's profit.</p>
      ${h2('bank', 'The bank')}
      <p><b>Borrow</b> and <b>Repay</b> work in steps of <b>${money(B.LOAN_STEP)}</b>. The bank lends up to ${pct(B.CREDIT_SHARE)} of what your company owns, and at least ${money(B.CREDIT_MIN)}. Interest runs from ${pct(B.RATE_MIN)} a year when you've borrowed little up to ${pct(B.RATE_MAX)} at your limit, charged monthly. ${go('new-game', 'The difficulty', 'starts')} adds to or takes from that rate.</p>
      <p>A well-run line on Normal keeps about <b>a third</b> of what it takes in, so growth comes from building more, and borrowing lets you build sooner. A loan pays its way when the line it builds makes more than the interest.</p>
      ${warn(`If your cash goes below zero, the top bar shows it in red. Borrow or sell something before it gets worse: running costs keep coming every month.`)}
      ${h2('upkeep', 'Running costs')}
      <p>These are the Normal prices. ${go('new-game', 'The difficulty', 'starts')} multiplies all of them: ${B.STARTS.map((s) => `${s.name} ${pct(s.costs)}`).join(', ')}.</p>
      ${table(['Item', 'Monthly upkeep'], [
        ['Track', `${money(B.TRACK_MAINT)} a mile, rising after ${B.TRACK_WEAR_FROM} years (${go('laying-track', 'relay it', 'wear')})`],
        ['Tunnels', `${money(B.TUNNEL_UPKEEP)} a mile`],
        ['Bridges', B.BRIDGE_TYPES.map((b) => `${b.name.split(' ').slice(-1)[0]} ${money(b.upkeep)}`).join(' · ') + ' a mile'],
        ['Station', money(B.STATION_MAINT)],
        ['Freight stop', money(B.FREIGHT_STOP_MAINT)],
        ['Engines', B.ENGINES.map((e) => `${e.name.split(' ')[0]} ${money(e.upkeep)} + ${money(e.perMile)}/mi`).join(' · ') + ` (${go('trains', 'more as they age', 'wear')})`],
        ['Cars', `${money(Math.min(...B.CAR_TYPES.map((c) => c.upkeep)))}–${money(Math.max(...B.CAR_TYPES.map((c) => c.upkeep)))} each + ${money(B.CAR_PER_MILE)} a mile`],
        ['Farms, mines & plants', 'Shown in their panels'],
      ])}
      ${h2('rival-books', 'Rival railroads')}
      ${fig('finance-rivals', 'The bottom of the finance report: your company beside each rival, with a profit bar for each.')}
      <p>Once you have ${go('rivals', 'rivals')}, the bottom of the finance report sets your company beside theirs for the chosen period: <b>takings</b>, <b>running costs</b>, <b>profit</b> with a bar, what each <b>spent building</b>, then <b>cash less debt</b>, <b>net worth</b>, miles of <b>track</b>, <b>stations</b> and <b>trains</b> as they stand now. A ★ marks whoever is worth most, and a railroad that has gone bust is tagged.</p>
      <p>Profit there is takings less running costs, before building and interest, so you can compare like with like. Your takings include fares, freight and what your farms, plants and venues sold.</p>
      ${h2('population', 'The population report')}
      ${fig('population', 'The population report: how the towns are growing, what\'s driving it, and a table of every town on your lines.')}
      <p>Click the population at the top (or press ${kbd('P')}). It charts growth across all towns and those on your lines, breaks down <b>why it changed</b> (food, energy, jobs, steel, venues, newcomers), and lists every town you serve with its main causes. Click a town's name to fly to it.</p>
      ${h2('news', 'The newspaper and notices')}
      ${fig('paper', 'The year-end newspaper reports the year\'s boomtowns, hard times and news from back east.', 'side')}
      <p>Each December the local paper prints a <b>year-end edition</b> about your region. It holds the clock until you fold it away; the 📰 button reads the latest one again.</p>
      <p>The 🔔 button lists recent <b>notices</b>: trains stuck, stations robbed, plants expanding, towns going hungry, new things to build. A red badge counts the unread ones.</p>
      <div class="m-clear"></div>
      ${see(go('tips', 'Tips for making money'), go('towns', 'Towns'))}
    ` },
  ] },

  { title: 'Tips & reference', pages: [
    { id: 'tips', title: 'Tips & strategy', icon: '💡', body: () => `
      <p class="m-lead">Some advice for a strong start and a company that keeps growing.</p>
      ${h2('start', 'Starting out')}
      <ul class="m-ticks">
        <li><b>Start between two big towns</b> on easy ground. Short, cheap and busy beats long and empty.</li>
        <li><b>Don't overbuild.</b> One train with three coaches can earn more than two half-empty ones. Watch the station's waiting count before adding trains.</li>
        <li><b>Borrow to grow.</b> Profits come slowly, so a loan that builds a busy line now beats waiting years to save for it. Interest is lowest when you owe little.</li>
        <li><b>Run full trains.</b> Every mile costs money, so a train that runs half empty can lose it, especially on Hard and Tycoon.</li>
        <li><b>Hold off on fancy bridges.</b> A trestle is fine on a quiet branch. Upgrade it when traffic grows.</li>
      </ul>
      ${h2('growing', 'Growing')}
      <ul class="m-ticks">
        <li><b>Feed your towns.</b> A fed town grows, and grows its traffic. A grain farm, a freight stop and a mill is the classic first freight line.</li>
        <li><b>Cluster farms</b> around one ${go('freight-stops', 'freight stop', 'next-door')}: grain beside a hog farm adds 25% to the hogs.</li>
        <li><b>Wait for full loads</b> at farms, not at plants.</li>
        <li><b>Carry goods both ways.</b> Between two towns, take food from one town's mill one way and furniture from the other town's factory back. Food and furniture sell in any town but the one that made them.</li>
        <li><b>Use dual-purpose cars on two-way runs.</b> A <b>boxcar</b> carries furniture, grain or food, and a <b>gondola</b> carries coal, timber, ore or steel, so one car can be full in both directions. They hold a little less than a car built for one load: a boxcar takes ${B.carById('boxcar').carries!.food} loads of food to a food car's ${B.carById('food').carries!.food}, and a gondola ${B.carById('gondola').carries!.coal} tons of coal to a hopper's ${B.carById('coal').carries!.coal}. On a one-way run, the dedicated car wins.</li>
        <li><b>Send surplus food on.</b> A town with spare food can feed its neighbours by food car, and a town with no food plant pays a premium.</li>
      </ul>
      ${h2('busy', 'Busy networks')}
      <ul class="m-ticks">
        <li><b>Double the busiest stretches</b> first, especially near junctions and big stations.</li>
        <li><b>Add crossovers</b> on long double-track runs so trains can follow closely.</li>
        <li><b>Use faster engines</b> on long passenger runs: speed raises every fare.</li>
        <li><b>Add a dining car</b> to long-distance trains with four or more full coaches.</li>
        <li>If trains do jam, <b>${go('traffic', 'Back up', 'backup')}</b> one to untangle them, then fix the bottleneck.</li>
      </ul>
      ${h2('rivals', 'Against rivals')}
      <ul class="m-ticks">
        <li><b>Get there first.</b> A town you serve well is hard for a newcomer to win: rivals go where the service is thin.</li>
        <li><b>Run more trains, not cheaper ones.</b> Frequency, speed and punctuality win travellers without costing you fares. Cut fares only to save a town you're losing.</li>
        <li><b>Let them haul your goods.</b> A rival loading at your farm pays you for every load.</li>
        <li><b>Buy the good ones.</b> A rival with a busy line into your country, short of cash, is worth buying out. A bust one is a bargain.</li>
      </ul>
      ${h2('later', 'Later years')}
      <ul class="m-ticks">
        <li><b>${go('trains', 'Overhaul engines', 'wear')}</b> at about ${B.BREAKDOWN_FROM} years, before they start to break down.</li>
        <li><b>${go('laying-track', 'Relay track', 'wear')}</b> once the finance report shows its upkeep well over new. The oldest lines cost the most.</li>
      </ul>
      <p>New industries arrive as the years pass: theatres and police (1845), steel mills and iron mines (1856), oil (1859), refineries (1862), canneries (1870), power stations (1882) and sports arenas (1888). Greyed entries in the build panels say when each arrives, and the notices tell you when it does.</p>
    ` },
    { id: 'shortcuts', title: 'Keyboard shortcuts', icon: '⌨️', body: () => `
      ${table(['Key', 'Does'], [
        [kbd('?'), 'Inspect: click things for their panels'],
        [kbd('R'), 'Tracks (press again to step through Lay Track, Survey, Double Track, Crossover, Bulldoze)'],
        [kbd('S'), 'Station'],
        [kbd('T'), 'Trains'],
        [kbd('C'), 'Commodities: farms, mines and wells'],
        [kbd('I'), 'Industry: plants, venues and police'],
        [`${kbd('[')} ${kbd(']')}`, 'Turn what you\'re placing'],
        [kbd('Space'), 'Pause and resume'],
        [kbd('F'), 'Finance report'],
        [kbd('P'), 'Population report'],
        [`${kbd('Ctrl')}+${kbd('S')}`, 'Save or load'],
        [kbd('H'), 'This guide'],
        [kbd('Esc'), 'Stop what you\'re doing; close a window'],
        ['Arrow keys', 'Pan the map'],
        [`${kbd('Q')} ${kbd('E')}`, 'Rotate the map'],
      ])}
      <p>In this guide: ${kbd('Alt')}+${kbd('←')} goes back, ${kbd('Alt')}+${kbd('→')} goes forward, ${kbd('Esc')} closes it.</p>
    ` },
    { id: 'glossary', title: 'Glossary', icon: '📖', body: () => `
      <dl class="m-dl">
        <dt>Catchment</dt><dd>The circle around a station: towns inside it can use the station. ${go('stations', 'More')}</dd>
        <dt>Consist</dt><dd>A train's engine and the cars it pulls, in order. ${go('trains', 'More')}</dd>
        <dt>Crossover</dt><dd>Points joining the two tracks of a double line, with signals each way. ${go('double', 'More', 'crossovers')}</dd>
        <dt>Deposit</dt><dd>A known coal seam, ore lode or oil field, marked on the map. Mines and wells there produce more.</dd>
        <dt>Freight stop</dt><dd>A cheap loading dock for farms and mines. ${go('freight-stops', 'More')}</dd>
        <dt>Difficulty</dt><dd>Sets how much running costs and interest are, not your starting cash. ${go('new-game', 'More', 'starts')}</dd>
        <dt>Fare cut</dt><dd>A lower fare at one station, to win travellers from a rival. ${go('rivals', 'More', 'compete')}</dd>
        <dt>Grade</dt><dd>How steep the track is, as a percentage: 3% rises 3 feet in every 100.</dd>
        <dt>Next-door rule</dt><dd>A producer right beside one a stop serves loads there too. ${go('freight-stops', 'More', 'next-door')}</dd>
        <dt>Overhaul</dt><dd>A few days in the shops that make an old engine as good as new. ${go('trains', 'More', 'wear')}</dd>
        <dt>Open cut</dt><dd>A trench dug through a low hill for a level line. ${go('tunnels', 'More', 'opencut')}</dd>
        <dt>Overpass</dt><dd>A bridge carrying a rival's line over yours where they cross. ${go('rivals', 'More', 'crossing')}</dd>
        <dt>Plant</dt><dd>A mill, factory or works in a town that turns raw goods into products. ${go('plants', 'More')}</dd>
        <dt>Platform track</dt><dd>An extra track at a station, so more trains can stand there. ${go('double', 'More', 'platforms')}</dd>
        <dt>Producer</dt><dd>A farm, mine, well, fishery or logging camp. ${go('freight-sources', 'More')}</dd>
        <dt>Rival</dt><dd>Another railroad company, which you found from the Rivals report. ${go('rivals', 'More')}</dd>
        <dt>Reach</dt><dd>How far from a station its trains can load freight. ${go('freight-stops', 'More', 'reach')}</dd>
        <dt>Relay</dt><dd>Lay new rails and ties on old track, so its upkeep drops back to that of new track. ${go('laying-track', 'More', 'wear')}</dd>
        <dt>Running costs</dt><dd>What the railroad pays every month: a standing charge, plus engines and cars by the mile. ${go('finance', 'More', 'upkeep')}</dd>
        <dt>Section</dt><dd>A stretch of track between signals; one train at a time. ${go('traffic', 'More')}</dd>
        <dt>Survey</dt><dd>A party sent to find routes through hard country. ${go('survey', 'More')}</dd>
        <dt>Tramway</dt><dd>An aerial cableway carrying a mine's output to a freight stop. ${go('freight-sources', 'More', 'tramways')}</dd>
      </dl>
    ` },
  ] },
];

const PAGES = CHAPTERS.flatMap((c) => c.pages);
const pageById = (id: string) => PAGES.find((p) => p.id === id);
const chapterOf = (id: string) => CHAPTERS.find((c) => c.pages.some((p) => p.id === id))!;

// ---------- the window ----------

interface Spot { page: string; anchor: string; scroll: number }
let open: { close: () => void; goTo: (to: string) => void } | null = null;
/** Remembered between openings, so the guide reopens where it was left. */
let lastSpot: Spot | null = null;

export function isManualOpen() { return !!open; }

/** Where the guide is, in the address bar of the standalone page: `#freight-stops/next-door`. */
const toHash = (s: Spot) => '#' + s.page + (s.anchor ? '/' + s.anchor : '');
const fromHash = (h: string) => h.replace(/^#/, '').replace('/', '#');

/**
 * Opens the guide (at a page, `page#anchor`, if given). `onClose` runs once it's closed.
 * `standalone`: the guide is the whole web page (guide/index.html), not a window over the game:
 * it can't be closed, keeps its page in the address bar, and offers a link to play instead.
 */
export function openManual(to?: string, onClose?: () => void, standalone = false) {
  if (open) { if (to) open.goTo(to); return; }
  const wrap = el('div', standalone ? 'manual-overlay standalone' : 'manual-overlay');
  wrap.innerHTML = `
    <div class="manual" role="dialog" aria-label="Player's Guide">
      <header class="m-top">
        <div class="m-nav">
          <button class="btn small m-back" title="Back (Alt+←)" aria-label="Back">◀</button>
          <button class="btn small m-fwd" title="Forward (Alt+→)" aria-label="Forward">▶</button>
          <button class="btn small m-homebtn" title="Contents">⌂ Contents</button>
        </div>
        <div class="m-crumb"></div>
        <input class="m-search" type="search" placeholder="Search the guide…" aria-label="Search the guide">
        ${standalone ? `<a class="btn small primary m-play" href="${import.meta.env.BASE_URL}">▶ Play Ironhorse</a>` : '<button class="m-close" title="Close (Esc)" aria-label="Close">×</button>'}
      </header>
      <div class="m-body">
        <nav class="m-toc"></nav>
        <div class="m-main"><article class="m-page"></article></div>
      </div>
    </div>
    <div class="m-zoom" hidden><img alt=""><p></p></div>`;
  document.body.appendChild(wrap);
  const $ = <T extends HTMLElement>(s: string) => wrap.querySelector(s) as T;
  const toc = $('.m-toc'), main = $('.m-main'), page = $('.m-page'), crumb = $('.m-crumb');
  const back = $<HTMLButtonElement>('.m-back'), fwd = $<HTMLButtonElement>('.m-fwd'), search = $<HTMLInputElement>('.m-search');
  const zoom = $('.m-zoom');

  toc.innerHTML = CHAPTERS.map((c, i) => `
    <div class="m-toc-ch"><h4>${i + 1}. ${c.title}</h4>
    ${c.pages.map((p) => `<a data-go="${p.id}" data-toc="${p.id}"><i>${p.icon}</i>${p.title}</a>`).join('')}</div>`).join('');

  const past: Spot[] = [], ahead: Spot[] = [];
  let here: Spot = { page: 'home', anchor: '', scroll: 0 };

  const show = (s: Spot, useScroll: boolean) => {
    const p = pageById(s.page) ?? PAGES[0];
    here = { ...s, page: p.id };
    const ch = chapterOf(p.id), list = PAGES, at = list.indexOf(p);
    const prev = list[at - 1], next = list[at + 1];
    page.innerHTML = `
      ${p.id === 'home' ? '' : `<div class="m-kicker">${ch.title}</div><h1 class="m-title"><i>${p.icon}</i>${p.title}</h1>`}
      ${p.body()}
      <footer class="m-pager">
        ${prev ? `<a class="m-prev" data-go="${prev.id}"><small>Previous</small>${prev.icon} ${prev.title}</a>` : '<span></span>'}
        ${next ? `<a class="m-next" data-go="${next.id}"><small>Next</small>${next.icon} ${next.title}</a>` : '<span></span>'}
      </footer>`;
    crumb.innerHTML = p.id === 'home' ? '<b>Player\'s Guide</b>' : `<a data-go="home">Guide</a> › <span>${ch.title}</span> › <b>${p.title}</b>`;
    toc.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.toc === p.id));
    toc.querySelector('a.on')?.scrollIntoView({ block: 'nearest' });
    back.disabled = !past.length; fwd.disabled = !ahead.length;
    if (standalone) { history.replaceState(null, '', toHash(here)); document.title = p.id === 'home' ? "Ironhorse: Player's Guide" : `${p.title} · Ironhorse Player's Guide`; }
    const target = s.anchor ? page.querySelector(`#m-${CSS.escape(s.anchor)}`) as HTMLElement | null : null;
    requestAnimationFrame(() => {
      if (useScroll) main.scrollTop = s.scroll;
      else if (target) {
        // Pictures above the heading may still be loading: keep it in place as they arrive,
        // until the reader scrolls for themselves.
        const align = () => { main.scrollTop += target.getBoundingClientRect().top - main.getBoundingClientRect().top - 12; };
        align();
        let held = true;
        const release = () => { held = false; };
        main.addEventListener('wheel', release, { once: true });
        main.addEventListener('pointerdown', release, { once: true });
        page.querySelectorAll('img').forEach((im) => { if (!im.complete) im.addEventListener('load', () => { if (held && here.page === p.id) align(); }, { once: true }); });
        target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1400);
      }
      else main.scrollTop = 0;
    });
  };
  const goTo = (to: string) => {
    const [pg, anchor = ''] = to.split('#');
    if (!pageById(pg)) return;
    if (pg === here.page && !anchor) { main.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    past.push({ ...here, scroll: main.scrollTop });
    ahead.length = 0;
    search.value = ''; filter('');
    show({ page: pg, anchor, scroll: 0 }, false);
  };
  const step = (dir: -1 | 1) => {
    const from = dir < 0 ? past : ahead, to = dir < 0 ? ahead : past;
    const s = from.pop(); if (!s) return;
    to.push({ ...here, scroll: main.scrollTop });
    show(s, true);
  };

  // Search: filters the contents to pages that mention every word typed.
  const text = new Map<string, string>();
  const filter = (q: string) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length && !text.size) for (const p of PAGES) { const d = document.createElement('div'); d.innerHTML = p.title + ' ' + p.body(); text.set(p.id, (d.textContent ?? '').toLowerCase()); }
    let any = false;
    toc.querySelectorAll<HTMLAnchorElement>('a[data-toc]').forEach((a) => {
      const hit = !words.length || words.every((w) => text.get(a.dataset.toc!)!.includes(w));
      a.hidden = !hit; any ||= hit;
    });
    toc.querySelectorAll<HTMLElement>('.m-toc-ch').forEach((c) => (c.hidden = ![...c.querySelectorAll('a')].some((a) => !a.hidden)));
    toc.classList.toggle('searching', !!words.length);
    toc.dataset.none = any ? '' : 'No pages match';
  };
  search.addEventListener('input', () => filter(search.value));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const a = toc.querySelector<HTMLAnchorElement>('a[data-toc]:not([hidden])'); if (a) goTo(a.dataset.go!); }
  });

  wrap.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const link = t.closest<HTMLElement>('[data-go]');
    if (link) { e.preventDefault(); goTo(link.dataset.go!); return; }
    const img = t.closest('.m-fig img, .m-annot img') as HTMLImageElement | null;
    if (img) {
      zoom.querySelector('img')!.src = img.src;
      zoom.querySelector('p')!.innerHTML = img.closest('figure')?.querySelector('figcaption')?.innerHTML ?? '';
      zoom.hidden = false; return;
    }
    if (t.closest('.m-zoom')) { zoom.hidden = true; return; }
    if (t === wrap && !standalone) close();
  });
  back.onclick = () => step(-1);
  fwd.onclick = () => step(1);
  $('.m-homebtn').onclick = () => goTo('home');
  if (!standalone) $('.m-close').onclick = () => close();
  // A link to the guide pasted into the address bar of the open page.
  if (standalone) window.addEventListener('hashchange', () => { const h = fromHash(location.hash); if (h && h !== fromHash(toHash(here))) goTo(h); });

  // While the guide is open it has the keyboard: the game behind it sees nothing.
  const keys = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (!zoom.hidden) zoom.hidden = true; else if (search.value) { search.value = ''; filter(''); } else if (!standalone) close(); return; }
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault();
  };
  window.addEventListener('keydown', keys, true);

  const close = () => {
    if (!open) return;
    lastSpot = { ...here, scroll: main.scrollTop };
    window.removeEventListener('keydown', keys, true);
    wrap.remove();
    open = null;
    onClose?.();
  };
  open = { close, goTo };
  if (standalone && !to && location.hash) to = fromHash(location.hash);
  if (to) { const [pg, anchor = ''] = to.split('#'); show({ page: pg, anchor, scroll: 0 }, false); }
  else show(lastSpot ?? here, !!lastSpot);
}
