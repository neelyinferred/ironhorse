import type { Game } from './game';
import * as B from './balance';
import { addUp } from './finance';
import { typeOf, isVenue, upkeepOf } from './industry';
import { townGrowth, mainCauses } from './population';
import type { Town } from '../world/worldgen';

/**
 * The year-end newspaper: the valley's news written from the year just closed (the fastest
 * growing town, the company's year, plants opened, what's coming), news from back East (the real
 * history of the day: elections, inventions, railroad milestones) and some local nonsense.
 * Everything chancy is drawn from a generator seeded by the region and the year, so a year's
 * paper always reads the same.
 */

export interface Story { head: string; deck?: string; body: string }
export interface Ad { head: string; body: string }
export interface Paper {
  name: string;
  year: number;
  volume: number;
  price: string;
  lead: Story;
  stories: Story[];
  national: Story[];
  briefs: string[];
  weather: string;
  ads: Ad[];
}

/** A small seeded generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

const money = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
const num = (v: number) => Math.round(v).toLocaleString('en-US');
const pct = (v: number) => `${(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const title = (s: string) => s.split(' ').map((w) => (['and', 'of', '&'].includes(w) ? w : cap(w))).join(' ');
const plural = (s: string) => (s.endsWith('y') ? `${s.slice(0, -1)}ies` : `${s}s`);

/** News from back East, by year: what a valley paper would have carried on the last day of that year. */
export const NATIONAL: Record<number, Story[]> = {
  1830: [{ head: 'Steam Wagon Races a Horse', body: 'In Maryland, Mr. Peter Cooper\'s little engine "Tom Thumb" raced a horse-drawn car and was winning handsomely until a belt slipped. The horse took the race; the engine, many say, took the argument.' }],
  1831: [{ head: 'The "DeWitt Clinton" Steams Up the Hudson Valley', body: 'A locomotive of that name has carried passengers between Albany and Schenectady. Riders report the sparks set several parasols alight.' }],
  1832: [{ head: 'Jackson Re-Elected', body: 'President Andrew Jackson has won a second term by a wide margin.' }],
  1835: [{ head: 'Halley\'s Comet Returns', body: 'The great comet is visible again after seventy-six years, just as the astronomers said. The almanac makers are insufferable about it.' }],
  1836: [{ head: 'Van Buren Elected President', body: 'Vice President Martin Van Buren will succeed President Jackson.' }, { head: 'Texas Declares Independence', body: 'Texians have won their independence from Mexico at San Jacinto.' }],
  1837: [{ head: 'Panic in the Banks', body: 'Banks back East have stopped paying out in gold and silver, and many have failed. Railroad men are counting their pennies.' }],
  1839: [{ head: 'Pictures Made by Sunlight', body: 'From Paris comes word of Monsieur Daguerre\'s process for fixing an image on a silvered plate. Sitters must hold still for minutes; the valley\'s children are thought unsuitable.' }],
  1840: [{ head: '"Tippecanoe and Tyler Too!"', body: 'General William Henry Harrison has been elected President.' }],
  1841: [{ head: 'President Harrison Dies', body: 'President Harrison died one month after taking office. John Tyler is the first Vice President to take up the presidency.' }],
  1844: [{ head: '"What Hath God Wrought"', body: 'Professor Morse has sent a message by electric telegraph from Washington to Baltimore in an instant. Some here believe the wires will follow the rails.' }, { head: 'Polk Elected', body: 'James K. Polk of Tennessee has won the presidency.' }],
  1845: [{ head: 'Texas Joins the Union', body: 'Texas has been admitted as a state.' }],
  1848: [{ head: 'Gold in California!', body: 'Gold has been found at Sutter\'s Mill. Half the country, it seems, is packing a shovel.' }, { head: 'Taylor Elected', body: 'General Zachary Taylor has been elected President.' }],
  1849: [{ head: 'The Forty-Niners', body: 'Tens of thousands have gone west by wagon and by ship in search of gold. Shovels now cost more than the gold most of them find.' }],
  1850: [{ head: 'President Taylor Dies; Fillmore Takes Office', body: 'President Taylor has died after a short illness. Millard Fillmore is President.' }, { head: 'California a State', body: 'California has been admitted to the Union.' }],
  1851: [{ head: 'A Palace of Glass in London', body: 'Britain\'s Great Exhibition, held in a vast "Crystal Palace", shows off the machines of the age, locomotives among them.' }],
  1852: [{ head: 'Pierce Elected', body: 'Franklin Pierce of New Hampshire has won the presidency.' }, { head: 'A Book on Everyone\'s Lips', body: 'Mrs. Stowe\'s novel "Uncle Tom\'s Cabin" is said to be the best-selling book of the age.' }],
  1856: [{ head: 'Buchanan Elected', body: 'James Buchanan of Pennsylvania has won the presidency.' }, { head: 'A New Way to Make Steel', body: 'Mr. Henry Bessemer of England has shown how to make steel cheaply by blowing air through molten iron. Ironmasters say steel rails will soon outlast iron by years.' }],
  1857: [{ head: 'Another Panic', body: 'A bank failure in Ohio has set off a panic across the country, and railroad shares have fallen hard.' }],
  1858: [{ head: 'A Cable Under the Ocean', body: 'Queen Victoria and President Buchanan exchanged messages by a telegraph cable laid across the Atlantic. It failed within weeks, but the thing has been done.' }],
  1859: [{ head: 'Oil Struck in Pennsylvania', body: 'Mr. Edwin Drake has drilled for oil at Titusville and found it. Rock oil makes a fine lamp oil, and wells are going up all around.' }],
  1860: [{ head: 'Lincoln Elected', body: 'Abraham Lincoln of Illinois has been elected President.' }, { head: 'The Pony Express', body: 'Riders now carry the mail from Missouri to California in about ten days.' }],
  1861: [{ head: 'The Nation at War', body: 'The war between the North and the South began in April at Fort Sumter.' }, { head: 'Telegraph Spans the Continent', body: 'The wires now run coast to coast, and the Pony Express has ridden its last.' }],
  1862: [{ head: 'A Railroad to the Pacific', body: 'President Lincoln has signed the Pacific Railway Act. Two companies will build toward each other, one from the east and one from California.' }],
  1863: [{ head: 'Ground Broken at Sacramento', body: 'The Central Pacific has begun building east from Sacramento toward the mountains.' }, { head: 'The President at Gettysburg', body: 'President Lincoln spoke briefly at the dedication of the soldiers\' cemetery at Gettysburg.' }],
  1864: [{ head: 'Lincoln Re-Elected', body: 'President Lincoln has won a second term.' }],
  1865: [{ head: 'The War Is Over', body: 'General Lee surrendered at Appomattox in April.' }, { head: 'President Lincoln Assassinated', body: 'President Lincoln was shot in April and died the next morning. Andrew Johnson is President.' }],
  1866: [{ head: 'The Atlantic Cable Holds', body: 'A new telegraph cable has been laid across the Atlantic, and this one works.' }],
  1867: [{ head: 'Alaska Bought', body: 'The United States has bought Alaska from Russia for $7.2 million. Critics call it "Seward\'s Folly".' }],
  1868: [{ head: 'Grant Elected', body: 'General Ulysses S. Grant has been elected President.' }],
  1869: [{ head: 'The Golden Spike', body: 'The Union Pacific and the Central Pacific met at Promontory Summit, Utah, on May 10. A train can now cross the continent.' }, { head: 'Air Brakes', body: 'Mr. George Westinghouse has patented a brake worked by compressed air that stops a whole train from the engine.' }],
  1871: [{ head: 'Chicago Burns', body: 'A great fire has destroyed much of Chicago. The city vows to rebuild, in brick.' }],
  1872: [{ head: 'Grant Re-Elected', body: 'President Grant has won a second term.' }, { head: 'Yellowstone a National Park', body: 'Congress has set aside the Yellowstone country as the first national park.' }],
  1873: [{ head: 'Panic of 1873', body: 'The failure of a great banking house has brought on a panic. Railroad building has all but stopped.' }],
  1876: [{ head: 'The Centennial', body: 'The nation turned one hundred, and Philadelphia held a grand exhibition. Among the wonders: Professor Bell\'s "telephone", which carries the voice along a wire.' }, { head: 'Election Undecided', body: 'Mr. Tilden and Governor Hayes both claim the presidency, and the year ends with no winner declared.' }],
  1877: [{ head: 'Hayes Declared President', body: 'A commission has settled last year\'s election for Rutherford B. Hayes.' }, { head: 'Railroad Strike', body: 'Railroad workers walked out across the country in July over wage cuts.' }, { head: 'A Talking Machine', body: 'Mr. Edison has built a machine that records the voice and plays it back.' }],
  1879: [{ head: 'Edison\'s Electric Lamp', body: 'Mr. Edison\'s new lamp burns for many hours. Gasworks men are said to be unconcerned. Mostly.' }],
  1880: [{ head: 'Garfield Elected', body: 'James A. Garfield of Ohio has won the presidency.' }],
  1881: [{ head: 'President Garfield Dies', body: 'President Garfield, shot in July, died in September. Chester A. Arthur is President.' }],
  1883: [{ head: 'Railroads Set the Clocks', body: 'On November 18 the railroads adopted standard time zones. Noon is no longer whenever the sun says.' }, { head: 'The Brooklyn Bridge Opens', body: 'The great suspension bridge over the East River is open.' }],
  1884: [{ head: 'Cleveland Elected', body: 'Grover Cleveland has won the presidency.' }],
  1885: [{ head: 'Washington Monument Dedicated', body: 'The great obelisk in the capital has been dedicated.' }],
  1886: [{ head: 'Liberty Lights the Harbor', body: 'The Statue of Liberty, a gift from France, has been dedicated in New York.' }, { head: 'The South Changes Gauge', body: 'Over two days in May and June, the southern railroads moved their rails to the standard gauge.' }],
  1887: [{ head: 'Railroads Regulated', body: 'Congress has passed the Interstate Commerce Act: rates must be "reasonable and just".' }],
  1888: [{ head: 'Harrison Elected', body: 'Benjamin Harrison, grandson of President William Henry Harrison, has won the presidency.' }],
  1889: [{ head: 'A Tower of Iron in Paris', body: 'Monsieur Eiffel\'s tower, the tallest structure in the world, has opened for the Paris exposition.' }, { head: 'Land Rush', body: 'Settlers raced to claim land in Oklahoma at noon on April 22.' }],
  1892: [{ head: 'Cleveland Returns', body: 'Grover Cleveland has won the presidency again, four years after losing it.' }],
  1893: [{ head: 'The White City', body: 'Chicago\'s World\'s Columbian Exposition dazzled visitors with electric light and Mr. Ferris\'s great wheel.' }, { head: 'Panic of 1893', body: 'Several great railroads have gone bankrupt in a new panic.' }],
  1894: [{ head: 'Pullman Strike', body: 'A strike at the Pullman car works spread to railroads across the country.' }],
  1896: [{ head: 'McKinley Elected', body: 'William McKinley of Ohio has won the presidency.' }, { head: 'Gold in the Klondike', body: 'Gold has been found in the Yukon.' }],
  1900: [{ head: 'McKinley Re-Elected', body: 'President McKinley has won a second term.' }],
};

const FIRST = ['Abner', 'Agnes', 'Amos', 'Beulah', 'Cyrus', 'Delia', 'Eben', 'Elijah', 'Ephraim', 'Hattie', 'Hezekiah', 'Ida', 'Jedediah', 'Josiah', 'Lavinia', 'Lemuel', 'Mabel', 'Mehitabel', 'Obadiah', 'Orville', 'Prudence', 'Silas', 'Thaddeus', 'Zebulon'];
const LAST = ['Applegate', 'Biddle', 'Crumb', 'Dinwiddie', 'Fairweather', 'Gristle', 'Haskins', 'Higginbottom', 'Kettleby', 'Lumley', 'Muggeridge', 'Pettibone', 'Quigley', 'Rumbold', 'Snodgrass', 'Thimble', 'Tuttle', 'Underhill', 'Whipple', 'Woolsey'];
const VEG = ['pumpkin', 'turnip', 'cabbage', 'squash', 'marrow', 'beet'];
const ANIMAL = ['goat', 'mule', 'goose', 'hog', 'rooster', 'cow'];

type Pick = <T>(a: T[]) => T;

/** Local nonsense: each a function of chance and two towns. */
const BRIEFS: ((p: Pick, r: () => number, a: string, b: string, who: string) => string)[] = [
  (p, r, a) => `A ${p(VEG)} weighing ${180 + Math.floor(r() * 400)} pounds took first prize at the ${a} fair. The judges needed a wagon.`,
  (p, r, a, _b, who) => `${who} of ${a} won the pie-eating contest with ${9 + Math.floor(r() * 14)} pies, and regrets nothing.`,
  (p, _r, a) => `A ${p(ANIMAL)} in ${a} has been made honorary fire chief. Response times are said to be unchanged.`,
  (_p, _r, a, b) => `Lost: one black umbrella, left on a train from ${a} to ${b}. Reward offered. Owner is very attached to it.`,
  (_p, _r, a) => `The ${a} brass band has learned a second tune.`,
  (p, _r, a) => `Two ${a} men are disputing ownership of a ${p(['goose', 'mule', 'hog'])}. The judge has asked the animal; it has declined to comment.`,
  (_p, r, a) => `The ${a} spelling bee ended in a tie after both finalists misspelled "locomotive". Round ${10 + Math.floor(r() * 30)} was declared the last.`,
  (_p, _r, a, _b, who) => `${who} of ${a} reports seeing a sea serpent in the river. The river there is three feet deep.`,
  (_p, _r, a) => `A cow wandered onto the line near ${a} and was escorted home, slowly, by the morning train.`,
  (_p, _r, a) => `The census taker in ${a} counted his own horse. The figures have been corrected.`,
  (p, _r, a, b) => `${a} and ${b} have agreed to settle their long feud with a tug-of-war. Rope has been ordered from back East.`,
  (_p, r, a, _b, who) => `${who} of ${a} turned ${96 + Math.floor(r() * 9)} this year and credits her long life to "minding my own business and other people's".`,
  (_p, _r, a) => `The mayor of ${a} has declared Tuesdays to be "Railroad Day". Nobody is sure what that means, including the mayor.`,
  (p, _r, a) => `A ${p(ANIMAL)} got into the ${a} schoolhouse and has been, by most accounts, the best-behaved pupil this term.`,
  (_p, _r, a, b) => `A ${a} man walked to ${b} on a wager, arriving just as the train he could have taken pulled in.`,
  (_p, r, a) => `Snow in ${a} drifted ${5 + Math.floor(r() * 8)} feet in February. One resident reports finding his barn in April.`,
  (_p, _r, a, _b, who) => `${who} of ${a} has invented a machine for peeling apples. It also peels fingers; work continues.`,
  (_p, _r, a) => `The ${a} debating society argued "Resolved: that the railroad is a passing fancy". The motion failed by one vote.`,
];

const WEATHER = [
  'The almanac promises a mild winter and an early spring. The almanac has been wrong before.',
  'Old-timers predict a hard winter, judging by the thickness of the onion skins.',
  'A wet spring is expected. Farmers are advised to plant early and pray often.',
  'The woolly bears are unusually woolly this year. Make of that what you will.',
  'A dry summer is forecast. Mind the sparks from the engines.',
  'Fair weather is expected for the harvest, the almanac being in a generous mood.',
];

const ADS: ((town: string, company: string) => Ad)[] = [
  () => ({ head: 'Dr. Halloway\'s Celebrated Tonic', body: 'Cures dyspepsia, gout, melancholy and squeaky boots. 50¢ a bottle.' }),
  (t) => ({ head: `Mercer & Sons, Hatters`, body: `The finest hats in ${t}. Stovepipes, bowlers, bonnets. Trimmings extra.` }),
  (t) => ({ head: 'Lightning Rods Installed', body: `Why wait to be struck? Enquire at the ${t} hardware store.` }),
  (_t, c) => ({ head: `Ride the ${c}`, body: 'Fast, punctual and seldom on fire. Tickets at any station.' }),
  () => ({ head: 'Patent Corsets', body: 'Steel-boned, for the modern figure. Now with fewer pinches.' }),
  (t) => ({ head: 'Wanted: Strong Lads', body: `Steady work laying track. Apply at the ${t} depot. Must own boots.` }),
  () => ({ head: 'Painless Dentistry', body: 'Teeth drawn while you wait. Laughing gas on request.' }),
  (t) => ({ head: 'Rooms to Let', body: `Clean beds, hot suppers, only one cat. Mrs. Haskins, ${t}.` }),
];

/** The paper for the year just closed (`year`: the calendar year, e.g. 1860). Call at the year's end, after towns have grown. */
export function yearPaper(game: Game, year: number): Paper {
  const r = rng(hash(`${game.world.name}|${year}`));
  const pick: Pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const towns = game.world.towns.filter((t) => (t.history?.length ?? 0) > 0);
  const yi = year - B.START_YEAR;
  const titles = ['Herald', 'Gazette', 'Courier', 'Clarion', 'Sentinel', 'Intelligencer'];
  const name = `The ${game.world.name} ${titles[hash(game.world.name) % titles.length]}`;
  const stories: Story[] = [];

  // Towns: the year's growth (the last twelve months of history).
  const months = (t: Town) => Math.min(12, (t.history?.length ?? 1) - 1);
  const rows = towns.filter((t) => months(t) > 0).map((t) => townGrowth(t, months(t)))
    .filter((g) => !g.isNew && g.then > 0);
  const boom = rows.filter((g) => g.now >= 300).sort((a, b) => b.change / b.then - a.change / a.then)[0];
  const biggest = [...towns].sort((a, b) => b.pop - a.pop)[0];
  const total = towns.reduce((a, t) => a + t.pop, 0);

  // The company's year.
  const of = (y: number) => game.books.months.filter((m) => Math.floor(m.i / 12) === y);
  const now = of(yi).length ? addUp(of(yi)) : null;
  const before = of(yi - 1).length ? addUp(of(yi - 1)) : null;
  const best = now ? [...now.trains].sort((a, b) => b[1].profit - a[1].profit)[0] : undefined;
  const bestName = best ? game.books.trains[best[0]]?.name : undefined;
  const busiest = now ? [...now.stations].sort((a, b) => b[1] - a[1])[0] : undefined;
  const busiestSt = busiest ? game.stations.get(busiest[0]) : undefined;
  const miles = game.trackLength();

  // Plants opened this year, and what arrives next.
  const start = (Date.UTC(year, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000;
  const opened = [...game.industries.values()].filter((i) => (i.opened ?? -1) >= start && (i.opened ?? -1) < start + 366);
  const coming = B.INDUSTRIES.filter((t) => t.year === year + 1);

  // The lead: news of the year that matters most to a railroad man.
  let lead: Story;
  if (coming.length) {
    const c = coming[0];
    lead = { head: `${title(plural(c.name.toLowerCase()))} Come to the Valley`, deck: `Available from ${year + 1}`, body: `${c.blurb} Investors are already scouting for sites${coming.length > 1 ? `, and the ${coming.slice(1).map((x) => plural(x.name.toLowerCase())).join(' and ')} come with them` : ''}.` };
  } else if (boom && boom.change / boom.then > 0.06) {
    lead = boomStory(boom, true);
  } else if (now && now.income > 0) {
    lead = companyStory(true);
  } else if (boom && boom.change > 0) {
    lead = boomStory(boom, true);
  } else {
    lead = { head: 'A Quiet Year in the Valley', body: `Some ${num(total)} souls now live in the towns of ${game.world.name}. ${game.stations.size ? `Talk in the general stores is of the ${game.company}, and where it will build next.` : 'Talk in the general stores is of railroads, and when one might come.'}` };
  }

  function boomStory(g: NonNullable<typeof boom>, isLead = false): Story {
    const why = mainCauses(g.causes, 1)[0];
    const reason: Record<string, string> = {
      rail: 'Food brought in by rail is credited with the boom',
      local: 'Its mills and packing plants keep the larders full',
      energy: 'Gas lamps on Main Street have drawn newcomers',
      jobs: 'New jobs at its works have drawn workers from far and wide',
      build: 'Steel for building has put up whole new streets',
      shows: 'Its theatre is said to be the envy of the valley',
      moved: 'Nobody can quite say why',
      unknown: 'Nobody can quite say why',
    };
    return { head: `${g.town.name}: Boomtown of ${year}`, deck: isLead ? `Grew ${pct(g.change / g.then)} in a year` : undefined, body: `${g.town.name} grew from ${num(g.then)} to ${num(g.now)} this year, ${pct(g.change / g.then)}, the fastest in the valley. ${why && why.v > 0 ? reason[why.key] : reason.moved}.` };
  }
  function companyStory(isLead = false): Story {
    const n = now!;
    const up = before ? n.profit - before.profit : 0;
    const head = n.profit >= 0 ? (before && up > 0 ? `${game.company} Has Its Best Year Yet` : `${game.company} Turns a Profit`) : `${game.company} Ends the Year in the Red`;
    const bits = [
      `The company closed ${year} with a ${n.profit >= 0 ? 'profit' : 'loss'} of ${money(n.profit)} on ${money(n.income)} taken in${before ? `, ${up >= 0 ? 'up' : 'down'} ${money(up)} on last year` : ''}.`,
      `It runs ${game.trains.size} train${game.trains.size === 1 ? '' : 's'} on ${num(miles)} miles of track.`,
      bestName && best![1].profit > 0 ? `Its best earner was ${bestName}, at ${money(best![1].profit)}.` : '',
      busiestSt ? `${busiestSt.name} was its busiest station.` : '',
      n.profit < 0 && n.construction > 0 ? `Of that, ${money(n.construction)} went on building track, stations and trains, which the directors call "an investment".` : '',
      n.profit < 0 && n.construction <= 0 ? 'Directors were seen pacing.' : '',
    ];
    return { head, deck: isLead ? `${money(n.profit)} ${n.profit >= 0 ? 'profit' : 'loss'}` : undefined, body: bits.filter(Boolean).join(' ') };
  }

  if (boom && !lead.head.includes(boom.town.name) && boom.change > 0) stories.push(boomStory(boom));
  if (now && now.income > 0 && !lead.head.includes(game.company)) stories.push(companyStory());
  for (const i of opened.slice(0, 2)) {
    const t = i.town !== undefined ? game.world.towns[i.town - 1] : game.nearestTown(i.x, i.z);
    const ty = typeOf(i);
    const jobs = Math.round(upkeepOf(i) * B.JOBS_PER_UPKEEP * (typeOf(i).makes ? B.FARM_JOBS : 1));
    stories.push({ head: `New ${title(ty.name)} ${isVenue(i) ? 'Opens Its Doors' : 'Opens'}${t ? ` at ${t.name}` : ''}`, body: isVenue(i) ? `${t?.name ?? 'The town'} turned out in its Sunday best for opening night.` : `${cap(ty.blurb.split('.')[0])}.${jobs > 0 ? ` It will employ some ${num(jobs)} hands when busy.` : ''}` });
  }
  // Hard times: the hungriest sizeable town on your lines.
  const hungry = towns.filter((t) => game.onYourLines(t) && (t.fed ?? 0) < 0.4 && t.pop > 800 && t !== boom?.town).sort((a, b) => b.pop - a.pop)[0];
  if (hungry) stories.push({ head: `Lean Times in ${hungry.name}`, body: `Shopkeepers in ${hungry.name} report empty shelves; ${(hungry.fed ?? 0) < 0.05 ? 'hardly any of the food the town ate came from a mill, a packing plant or a train' : `the town got only ${pct(hungry.fed ?? 0)} of the food it needs from mills, packing plants and trains`}. "Send us a flour mill," said one, "or a train full of bread. We are not fussy."` });
  // Crime: the worst town on your lines, if it's bad.
  const lawless = towns.filter((t) => game.onYourLines(t) && (t.crime ?? 0) >= B.CRIME_WARN && t !== hungry).sort((a, b) => (b.crime ?? 0) - (a.crime ?? 0))[0];
  if (lawless) {
    const c = game.crimeCauses(lawless);
    const why = c.hunger > 0.2 && c.idle > 0.01 ? 'hungry bellies and idle hands' : c.hunger > 0.2 ? 'hungry bellies' : 'idle hands';
    stories.push({ head: `Crime Wave Grips ${lawless.name}`, body: `Burglaries, brawls and a daring robbery at the depot have ${lawless.name} on edge. The mayor blames ${why}${c.police ? '; the constables, he says, are doing what they can' : `, and calls for a police station "before the whole town walks off with the freight"`}. Railway takings there are down ${pct(B.CRIME_EARN * (lawless.crime ?? 0))}.` });
  }
  stories.push({ head: 'The Census', body: `${num(total)} people now live in the towns of ${game.world.name}. ${biggest ? `${biggest.name} remains the largest, at ${num(biggest.pop)}.` : ''}` });

  // Local nonsense: three briefs, each about different towns.
  const names = towns.map((t) => t.name);
  const briefs: string[] = [];
  const used = new Set<number>();
  while (briefs.length < 3 && names.length && used.size < BRIEFS.length) {
    const k = Math.floor(r() * BRIEFS.length);
    if (used.has(k)) continue;
    used.add(k);
    const a = pick(names), b = pick(names.filter((x) => x !== a)) ?? a;
    briefs.push(BRIEFS[k](pick, r, a, b, `${pick(FIRST)} ${pick(LAST)}`));
  }

  const adTown = biggest?.name ?? game.world.name;
  const adKs = new Set<number>();
  while (adKs.size < 2) adKs.add(Math.floor(r() * ADS.length));

  return {
    name, year, volume: yi + 1, price: 'One Cent',
    lead, stories: stories.slice(0, 4),
    national: NATIONAL[year] ?? [],
    briefs,
    weather: pick(WEATHER),
    ads: [...adKs].map((k) => ADS[k](adTown, game.company)),
  };
}
