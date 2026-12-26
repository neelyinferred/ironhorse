# Ironhorse

A 3D railroad strategy game for the browser: lay track across hand-shaped or
generated territories, build stations, run trains, and grow a rail company.

## Run it

```sh
npm install
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

Every new game starts with $400,000. The difficulty (**Easy**, **Normal**, **Hard**,
**Tycoon**) scales running costs (80%, 100%, 115%, 130%) and the interest rate. Trains
pay by the mile, engines and track wear with age, and overhauls and relaying renew them.
Loans are in the finance report.

Dev shortcuts: `?map=valley&seed=42` skips the menu (maps: valley, ridge,
coast, lakes); add `&start=hard` (or easy, normal, tycoon) to pick the difficulty, or
`&demo=1` to start with a line and a train already running. With `&demo=1`, `&farms=1` adds food lines, `&energy=1` adds a coal line and a timber line, and `&year=1885` starts the calendar later (so the energy demo builds a power station).

## Tests

```sh
npm test            # everything, a few seconds
npm run test:watch  # re-run on change
npx vitest run test/sim   # just the long busy-line runs: no collisions, no deadlocks
```

The tests drive the game headless (no browser) on fixed random seeds, so a run
is repeatable. Shared setup (demo lines, double track, collision checks) lives in
`test/helpers.ts`.

## Controls

| Action | Input |
| --- | --- |
| Pan / rotate / zoom | Left-drag / right-drag / scroll (or arrow keys, Q/E) |
| Guide | A new game opens a hint card (bottom left): a first line (track, stations, a train, watching demand), then farms and food. Steps tick themselves off as you do them, in any order; Next skips, × hides it, and **Show guide** brings it back |
| Tools | ? Inspect, R Tracks (rails), S Station (or a Freight stop, picked in the side panel), T Trains, C Commodities (farms, fisheries, mines and logging camps), I Industry (mills, plants and factories in town). **Tracks** opens Lay Track (pick a bridge style in the side panel), Double Track, Crossover and Bulldoze beside it; press R again to step through them. Bulldoze removes track only: stations, farms and plants have a Demolish button in their panels |
| Save / load | Save button in the top bar, or Ctrl/Cmd+S. Three slots plus an autosave every month; Continue and Load game on the main menu |
| Finance report | Click the balance in the top bar, or F. Cash and net worth over time, income and expenses, and earnings by train, station and route for this month, last month, this year, last year or all time. Borrow from or repay the bank here |
| Land | Click open ground with Inspect to see what it is, what it costs to build on and what raw materials are near. **Map key** (bottom right) explains the colours and markers |
| Buying land | Click a **+** off the edge of the map: hover shows the price and a survey of the country there (coast, highlands, prairie, timberland, lakes or a city). The map grows up to three tracts a side; each tract costs more than the last |
| Farms and food | With **Commodities** (C), build grain farms and cattle ranches on good open land, and **fisheries** on a lake or sea shore (better with more open water and fishing grounds nearby), and with **Industry** (I) a flour mill & bakery or a meat packing plant in a town. Plants turn grain and cattle into food, and a well-fed town grows. Without the railway, wagons carry a share of a farm's crop to a plant within reach and local farmers supply a little. Put a **freight stop** by the farm (a cheap loading dock: a grain elevator or stock pens, freight only, so it can stand as close as 4 mi to another stop) and a station in town, and run a train with **grain cars** or **cattle cars** between them: it carries everything, and a busy plant expands. A plant's town keeps what it eats plus a quarter to spare (food to spare makes it grow a little faster); **food cars** (yellow insulated vans) carry the surplus to other towns on the line, where it sells at full price and feeds them too. A food car waiting at a plant can also buy some of its town's share (down to 75% of what the town eats) to fill up, slowing that town's growth. Unshipped surplus sells at half price. **Fish cars** (slate blue, with iced barrels) take fish to a packing plant, or straight to the stores of any town, where they're eaten |
| Coal, timber and energy | A **coal mine** goes in dark coal country and a **logging camp** in thick forest; a freight stop by each becomes a coal tipple or a log dock, loaded by **coal hoppers** and **log cars**. In town, a **gasworks** (from the start) turns coal into gas lighting, which can meet up to half a town's energy; a **power station** (from 1882) can meet all of it. Each burns only what its town uses. A lit town grows faster, and more so if it's also well fed. Towns burn a little coal and timber themselves (hoppers and log cars sell it to the stores), and a **furniture factory** turns timber into furniture: its town buys what it needs, and **boxcars** carry the rest to other towns |
| Tunnels | In Lay Track, pick **Tunnel through hills**: track then runs through any hill standing well above a straight grade, with a portal at each end |
| Cancel | Esc or right-click |
| Pause | Space |

## Layout

- `src/world`: heightmap, region recipes, towns, land types and raw materials (`land.ts`), buying more land (`expand.ts`), forests
- `src/game`: track network and route-finding (`track.ts`), economy and trains (`game.ts`), farms, mines, camps and the plants in town (`industry.ts`), tunable numbers (`balance.ts`)
- `src/render`: Three.js scene: terrain, scatter (trees/houses), track, stations, trains, effects
- `src/ui`: main menu, HUD, and the input controller
- `test`: headless game tests (Vitest); `test/sim` holds the slow simulations

## Roadmap

1. ~~Map, track laying, stations, a train on a route~~
2. ~~Passenger fares and money~~ (basic)
3. Cargo types, supply/demand pricing, industries and production chains
4. Locomotive models by era, timeline, upgrades; in the early 1900s, roads and motor trucks arrive to compete for short-haul freight
5. Rival railroads, stock market, buyouts
6. Scenarios with goals, save/load, map editor
