import { fmtMoney } from './core/util';
import * as THREE from 'three';
import { towardWater } from './game/industry';
import * as B from './game/balance';
import { showFinance } from './ui/finance';
import { showPopulation } from './ui/population';
import { showRivals } from './ui/rivals';
import './style.css';
import { showMenu } from './ui/menu';
import type { MapConfig } from './world/regions';
import { generateWorld } from './world/worldgen';
import { Game } from './game/game';
import { GameView } from './render/gameView';
import { Hud } from './ui/hud';
import { Controller } from './ui/controller';
import { buildDemo } from './dev/demo';
import { buildFarmDemo, buildEnergyDemo, buildVenueDemo, buildOilDemo, buildSteelDemo } from './dev/farmDemo';
import { Guide } from './ui/guide';
import { restore, readSlot, writeSlot, queueLoad, takeQueuedLoad, type SaveData, type Slot } from './game/save';
import { showSaveDialog } from './ui/saves';
import { showNewspaper } from './ui/newspaper';
import { openManual } from './ui/manual';
import { setHelpOpener } from './ui/help';
import { yearPaper, type Paper } from './game/news';

const app = document.getElementById('app')!;

function start(cfg: MapConfig, company: string, save?: SaveData | string) {
  const world = generateWorld(cfg);
  const kind = typeof save === 'string' ? save : undefined;
  if (typeof save === 'string') save = undefined;
  const game = new Game(world, company, kind);
  if (save) restore(game, save);
  const view = new GameView(app, game);
  const hud = new Hud(game, app);
  const ctrl = new Controller(game, view, hud);
  // ?dev=1 exposes the game to the console (and to scripted browser checks).
  if (new URLSearchParams(location.search).get('dev')) (window as unknown as { ih: unknown }).ih = { game, view, ctrl, THREE };
  const dev = !!new URLSearchParams(location.search).get('demo');
  // The guide: hints for a first game (not in dev scenes unless asked for with ?guide=1).
  const guide = dev && !new URLSearchParams(location.search).get('guide') ? null : new Guide(app, game, !save);
  if (!save && game.money < 0) game.message(`${company} starts ${fmtMoney(-game.money)} in debt to its backers. Open Finances (click the balance, or F) and borrow from the bank to lay your first line.`, 'info');
  if (save) {
    game.restored(); // draws the saved network now that the view is listening
    const st = [...game.stations.values()][0];
    if (st) {
      const c = view.view.controls;
      const off = view.view.camera.position.clone().sub(c.target).setLength(30);
      c.target.set(st.x, st.y, st.z);
      view.view.camera.position.copy(c.target).add(off);
    }
    game.message(`Welcome back! Loaded ${save.company}, ${game.dateLabel()}.`, 'good');
  }

  // Saving: autosave at each month end, and the save window from the top bar or Ctrl+S.
  if (!dev) game.on((e) => { if (e.type === 'monthEnd') void writeSlot(game, 'auto').then((ok) => { if (!ok) game.message('Autosave failed: browser storage is full', 'bad'); }); });
  let dialogOpen = false;
  const openSaves = () => {
    if (dialogOpen) return;
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0); // hold the clock while the window is open
    showSaveDialog(app, {
      canSave: true,
      onSave: (slot) => writeSlot(game, slot),
      onLoad: (slot) => { queueLoad(slot); location.reload(); },
      onClose: () => { dialogOpen = false; hud.setSpeed(resume); },
    });
  };
  hud.onSaves = openSaves;
  // The finance report: click the balance, or press F. The clock holds while it is open.
  const openFinance = (start?: Parameters<typeof showFinance>[3]) => {
    if (dialogOpen) return;
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0);
    showFinance(app, game, () => { dialogOpen = false; hud.setSpeed(resume); }, start);
  };
  hud.onFinance = () => openFinance();
  // The population report: click the population, or press P.
  const openPopulation = (start?: Parameters<typeof showPopulation>[3]) => {
    if (dialogOpen) return;
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0);
    showPopulation(app, game, () => { dialogOpen = false; hud.setSpeed(resume); }, { ...start, onTown: (id) => ctrl.focusTown(id) });
  };
  hud.onPopulation = () => openPopulation();
  // The Rivals report: the Rivals button.
  const openRivals = () => {
    if (dialogOpen) return;
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0);
    showRivals(app, game, () => { dialogOpen = false; hud.setSpeed(resume); }, {
      onTown: (id) => ctrl.focusTown(id),
      onRival: (id) => ctrl.focusRival(id),
    });
  };
  hud.onRivals = openRivals;
  ctrl.onRivals = openRivals;
  // The Player's Guide: the Guide button, or press H. The clock holds while it is open.
  const openGuide = (to?: string) => {
    // Over another window (the finance report, say), whose clock is already held: just open it.
    if (dialogOpen) { openManual(to); return; }
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0);
    openManual(to, () => { dialogOpen = false; hud.setSpeed(resume); });
  };
  hud.onGuide = () => openGuide();
  setHelpOpener(openGuide); // the ? links in panels
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (e.ctrlKey || e.metaKey || e.altKey || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key.toLowerCase() === 'f') openFinance();
    if (e.key.toLowerCase() === 'p') openPopulation();
    if (e.key.toLowerCase() === 'h' || e.key === 'F1') { e.preventDefault(); openGuide(); }
  });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); openSaves(); }
  });

  if (dev) {
    buildDemo(game, Number(new URLSearchParams(location.search).get('demo')) || 1, new URLSearchParams(location.search).get('bridge') ?? 'trestle', new URLSearchParams(location.search).get('engine') ?? 'light', Number(new URLSearchParams(location.search).get('far')) || 15); // ?far=N: towns at least N apart
    // ?double=all doubles the whole demo line, ?double=half only the first stretch.
    const dbl = new URLSearchParams(location.search).get('double');
    if (dbl) {
      game.money += 1e6;
      const edges = [...game.net.edges.values()];
      for (const e of dbl === 'half' ? edges.slice(0, 1) : edges) game.upgradeEdge(e.id);
      // ?xover=1 adds a crossover halfway along the double-track section farthest from any station.
      if (new URLSearchParams(location.search).get('xover')) {
        const far = (x: { pts: THREE.Vector3[] }) => { const m = x.pts[x.pts.length >> 1]; return Math.min(...[...game.stations.values()].map((s) => Math.hypot(s.x - m.x, s.z - m.z))); };
        const e = [...game.net.edges.values()].filter((x) => x.double).sort((x, y) => far(y) - far(x))[0];
        const i = e ? e.pts.length >> 1 : 0;
        if (e) game.buildCrossover({ kind: 'edge', edgeId: e.id, index: i, x: e.pts[i].x, z: e.pts[i].z });
      }
      // ?platforms=N gives every double-track station N platform tracks.
      const plat = Number(new URLSearchParams(location.search).get('platforms')) || 0;
      for (const sid of game.stations.keys()) for (let k = 2; k < plat; k++) game.addPlatformTrack(sid);
      // ?trains=N adds N more trains, alternating directions.
      const extra = Number(new URLSearchParams(location.search).get('trains')) || 0;
      const ids = [...game.stations.keys()];
      for (let i = 0; i < extra && ids.length >= 2; i++) game.buyTrain(i % 2 ? [ids[0], ids[1]] : [ids[1], ids[0]]);
      game.money -= 1e6;
    }
    // ?farms=1 adds a grain line and a cattle line, each with its farm, plant and train.
    if (new URLSearchParams(location.search).get('farms')) buildFarmDemo(game);
    // ?year=1885 jumps the calendar ahead (to see what arrives later); ?energy=1 adds a coal line and a timber line.
    const jump = Number(new URLSearchParams(location.search).get('year'));
    if (jump > B.START_YEAR) game.day = (Date.UTC(jump, 0, 1) - Date.UTC(B.START_YEAR, 0, 1)) / 86_400_000;
    if (new URLSearchParams(location.search).get('energy')) buildEnergyDemo(game);
    // ?oil=1 (from 1862: &year=1865) adds an oil well, a refinery in town and a train of tank cars.
    if (new URLSearchParams(location.search).get('oil')) buildOilDemo(game);
    // ?steel=1 (from 1856: &year=1860) adds an iron mine, a steel mill in town and a train of gondolas.
    if (new URLSearchParams(location.search).get('steel')) buildSteelDemo(game);
    // ?mixed=1 puts general cars to work: the coal train refitted with gondolas, and passengers with boxcars on the first line.
    if (new URLSearchParams(location.search).get('mixed')) {
      game.money += 1e6;
      const coal = [...game.trains.values()].find((t) => t.consist.includes('coal'));
      if (coal) { game.changeConsist(coal.id, coal.engine, ['gondola', 'gondola', 'coal', 'gondola']); game.renameTrain(coal.id, 'Black Diamond'); }
      const first = [...game.trains.values()][0];
      if (first) game.buyTrain(first.stops.slice(), 'mogul', ['pax', 'pax', 'boxcar', 'boxcar'], [], 'Mixed Local');
      game.money -= 1e6;
    }
    // ?venues=1 builds a theatre (and from 1888 an arena) in the first station towns.
    if (new URLSearchParams(location.search).get('venues')) buildVenueDemo(game);
    // ?foodcar=1 adds a train of food cars on the first line (to look at them).
    if (new URLSearchParams(location.search).get('foodcar')) {
      const ids = [...game.stations.keys()];
      game.money += 1e6; game.buyTrain([ids[1], ids[0]], 'mogul', ['food', 'food', 'food', 'pax']); game.money -= 1e6;
    }
    // ?upgrade=N upgrades the Nth farm or plant (to look at the bigger model).
    const upg = new URLSearchParams(location.search).get('upgrade');
    if (upg !== null) {
      const ind = [...game.industries.values()][Number(upg)];
      if (ind) { game.money += 1e6; game.upgradeIndustry(ind.id); game.money -= 1e6; }
    }
    let st: { x: number; y: number; z: number } | undefined = [...game.stations.values()][0];
    // ?focus=indN aims at the Nth farm or plant.
    const fi = new URLSearchParams(location.search).get('focus')?.match(/^ind(\d+)$/);
    const fInd = fi ? [...game.industries.values()][Number(fi[1])] : undefined;
    if (fInd) st = { x: fInd.x, y: game.world.hm.get(fInd.x, fInd.z), z: fInd.z };
    // ?lay=x1,z1,x2,z2 lays a stretch of track there (with &tunnel=1, through hills); ?focus=tunnel aims at its first portal.
    const lay = new URLSearchParams(location.search).get('lay')?.split(',').map(Number);
    if (lay?.length === 4) {
      game.money += 1e6;
      const a = { kind: 'free' as const, x: lay[0], z: lay[1] }, b = { kind: 'free' as const, x: lay[2], z: lay[3] };
      game.buildTrack(a, b, game.net.plan(a, b, 'truss', !!new URLSearchParams(location.search).get('tunnel')));
      game.money -= 1e6;
    }
    if (new URLSearchParams(location.search).get('focus') === 'tunnel') {
      const e = [...game.net.edges.values()].find((x) => x.tunnels.length);
      if (e) st = e.pts[e.tunnels[0].from];
    }
    // ?focus=bridge aims the camera at the first bridge instead of the first station.
    if (new URLSearchParams(location.search).get('focus') === 'bridge') {
      const e = [...game.net.edges.values()].sort((a, b) => b.bridges.reduce((s, x) => s + x.to - x.from, 0) - a.bridges.reduce((s, x) => s + x.to - x.from, 0))[0];
      const br = e?.bridges.reduce((m, x) => (x.to - x.from > m.to - m.from ? x : m), e.bridges[0]);
      if (br) st = e.pts[(br.from + br.to) >> 1];
    }
    if (new URLSearchParams(location.search).get('focus') === 'xover') st = [...game.net.nodes.values()].find((n) => n.crossover) ?? st;
    // ?focus=N aims at the Nth station (0-based).
    const fs = new URLSearchParams(location.search).get('focus');
    if (fs && /^\d+$/.test(fs)) st = [...game.stations.values()][Number(fs)] ?? st;
    // ?focus=tableN aims at the end of the line past the Nth station.
    const tm = fs?.match(/^table(\d+)$/);
    const ts = tm ? [...game.stations.values()][Number(tm[1])] : undefined;
    const tn = ts && game.net.nodes.get(ts.nodeId);
    const te = tn && game.net.edges.get(tn.edges[0]);
    if (ts && tn && te) {
      const q = te.a === tn.id ? te.pts[1] : te.pts[te.pts.length - 2];
      const ux = tn.x - q.x, uz = tn.z - q.z, l = Math.hypot(ux, uz) || 1, w = B.STUB_LEN;
      st = { x: tn.x + (ux / l) * w, y: tn.y, z: tn.z + (uz / l) * w };
    }
    if (st) {
      const c = view.view.controls;
      const off = view.view.camera.position.clone().sub(c.target).setLength(Number(new URLSearchParams(location.search).get('dist')) || 28);
      c.target.set(st.x, st.y, st.z);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), Number(new URLSearchParams(location.search).get('rot')) || 0);
      view.view.camera.position.copy(c.target).add(off);
    }
  }

  // Handy for poking at the game from the browser console.
  (window as unknown as { ironhorse: unknown }).ironhorse = { game, view };

  // Dev: ?days=N runs the simulation ahead N days (&borrow=N borrows partway), ?saveslot=1 then saves into that slot.
  const days = Number(new URLSearchParams(location.search).get('days')) || 0;
  // &borrow=N takes N loans halfway through those days.
  const loans = Number(new URLSearchParams(location.search).get('borrow')) || 0;
  // &rivals=N founds N rival railroads first.
  for (let k = Number(new URLSearchParams(location.search).get('rivals')) || 0; k > 0; k--) game.rivals.add();
  for (let d = 0; d < days; d++) { if (d === Math.floor(days / 2)) for (let k = 0; k < loans; k++) game.borrow(); game.tick(1); }
  const slotParam = new URLSearchParams(location.search).get('saveslot') as Slot | null;
  if (slotParam) void writeSlot(game, slotParam);

  // The year-end newspaper: pops up and holds the clock until folded away, then it's gone. (Set
  // up after any dev fast-forward, so skipping ahead doesn't stack papers.) If another window is
  // open it waits for that to close.
  let paperWaiting: Paper | null = null;
  const openPaper = (paper: Paper) => {
    if (dialogOpen) { paperWaiting = paper; return; }
    dialogOpen = true;
    const resume = game.paused ? 0 : game.speed;
    hud.setSpeed(0);
    showNewspaper(app, paper, () => { dialogOpen = false; hud.setSpeed(resume); });
  };
  game.on((e) => { if (e.type === 'newspaper') openPaper(e.paper); });
  hud.onPaper = () => { if (game.lastPaper) openPaper(game.lastPaper); };
  // ?notices=1 opens the notices list (dev).
  if (new URLSearchParams(location.search).get('notices')) setTimeout(() => hud.toggleNotices(true), 300);
  setInterval(() => { if (paperWaiting && !dialogOpen) { const p = paperWaiting; paperWaiting = null; openPaper(p); } }, 400);
  // ?paper=1 shows this year's paper so far, ?paper=1860 that year's (dev).
  const paperP = Number(new URLSearchParams(location.search).get('paper'));
  if (paperP) openPaper(yearPaper(game, paperP > 1000 ? paperP : game.year()));

  // ?follow=N follows the Nth train (1-based).
  const fol = Number(new URLSearchParams(location.search).get('follow'));
  const folT = fol ? [...game.trains.values()][fol - 1] : undefined;
  if (folT) (ctrl as unknown as { follow: number | null }).follow = folT.id;
  // ?survey=Wexley,Millbrook sends a survey party between two towns ('peak' crosses the highest ground);
  // &surveyed=1 has it report at once, &route=N picks its Nth route.
  const svq = new URLSearchParams(location.search).get('survey');
  if (svq) {
    game.money += 1e7;
    let a: { x: number; z: number } | undefined, b: { x: number; z: number } | undefined;
    if (svq === 'peak') {
      let top = { x: 0, z: 0, h: -1 };
      for (let x = 10; x < 150; x += 2) for (let z = 10; z < 150; z += 2) { const h = game.world.hm.get(x, z); if (h > top.h) top = { x, z, h }; }
      for (const [dx, dz] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]]) {
        const p = { x: top.x - dx * 25, z: top.z - dz * 25 }, q = { x: top.x + dx * 25, z: top.z + dz * 25 };
        if (game.world.hm.inside(p.x, p.z, 3) && game.world.hm.inside(q.x, q.z, 3)) { a = p; b = q; break; }
      }
    } else {
      const [ta, tb] = svq.split(',').map((n) => game.world.towns.find((t) => t.name === n));
      if (ta && tb) { a = { x: ta.x + 3, z: ta.z }; b = { x: tb.x + 3, z: tb.z }; }
    }
    if (a && b) game.commissionSurvey({ kind: 'free', ...a }, { kind: 'free', ...b });
    if (game.survey && new URLSearchParams(location.search).get('surveyed')) game.survey.ready = game.day;
    const pick = Number(new URLSearchParams(location.search).get('route'));
    if (pick) game.pickSurveyRoute(pick);
    if (game.survey && !new URLSearchParams(location.search).get('look')) {
      const c = view.view.controls, sv = game.survey;
      const mid = new THREE.Vector3((sv.from.x + sv.to.x) / 2, 0, (sv.from.z + sv.to.z) / 2);
      mid.y = game.world.hm.get(mid.x, mid.z);
      // &svzoom=K: close in on flag K instead (1-based).
      const zk = Number(new URLSearchParams(location.search).get('svzoom'));
      const st = zk ? sv.routes[sv.pick].steps[zk - 1] : undefined;
      if (st) mid.set(st.x, game.world.hm.get(st.x, st.z), st.z);
      const off = view.view.camera.position.clone().sub(c.target).setLength(st ? 7 : Math.hypot(sv.to.x - sv.from.x, sv.to.z - sv.from.z) * 1.1);
      c.target.copy(mid); view.view.camera.position.copy(mid).add(off);
    }
    // &svbuild=1 hires the builder to lay the picked route.
    if (game.survey && new URLSearchParams(location.search).get('svbuild')) game.hireBuilder();
  }
  // ?fishdemo=1 builds a fishery up a hill, with its funicular down to the wharf (the highest such spot), and looks at it.
  if (new URLSearchParams(location.search).get('fishdemo')) {
    game.money += 1e7;
    let best: { x: number; z: number; rot: number; rise: number } | null = null;
    for (let x = 6; x < 154; x += 2) for (let z = 6; z < 154; z += 2) {
      const w = towardWater(game.world, x, z), rot = Math.atan2(-w.z, w.x), s = game.industrySite('fishery', x, z, rot);
      const shore = new URLSearchParams(location.search).get('fishdemo') === 'shore';
      if (s.ok && shore && !s.lift && (!best || s.suit! > best.rise)) best = { x, z, rot, rise: s.suit! };
      if (s.ok && !shore && s.lift && (!best || s.lift.rise > best.rise)) best = { x, z, rot, rise: s.lift.rise };
    }
    if (best) {
      const ind = game.buildIndustry('fishery', best.x, best.z, best.rot)!;
      const c = view.view.controls, len = ind.lift?.len ?? 1.5;
      const mid = new THREE.Vector3(best.x + Math.cos(best.rot) * len / 2, ind.lift ? ind.lift.rise / 2 : 0.3, best.z - Math.sin(best.rot) * len / 2);
      const off = view.view.camera.position.clone().sub(c.target);
      if (new URLSearchParams(location.search).get('flip')) { off.x *= -1; off.z *= -1; }
      off.setLength(Number(new URLSearchParams(location.search).get('dist')) || 11);
      c.target.copy(mid); view.view.camera.position.copy(mid).add(off);
    }
  }
  // ?gradedemo=1 lays two lines across rough ground side by side: one eased to 5%, one following the ground.
  if (new URLSearchParams(location.search).get('gradedemo') === 'cut') {
    // ?gradedemo=cut: an open cut through a shallow hill.
    game.money += 1e7;
    let done = false;
    for (let x = 15; x < 145 && !done; x += 5) for (let z = 15; z < 145 && !done; z += 5) for (const [dx, dz] of [[16, 0], [0, 16], [12, 10]]) {
      const a = { kind: 'free' as const, x, z }, b = { kind: 'free' as const, x: x + dx, z: z + dz };
      const bored = game.net.plan(a, b, 'trestle', true);
      if (!bored.valid || bored.tunnelLen === 0 || bored.bridgeLen > 0) continue;
      const cut = game.net.plan(a, b, 'trestle', 'cut');
      if (!cut.valid || !cut.cutLen) continue;
      game.buildTrack(a, b, cut);
      const c = cut.cuts![0], p = cut.pts[(c.from + c.to) >> 1];
      const ctl = view.view.controls, mid = new THREE.Vector3(p.x, p.y, p.z);
      const off = view.view.camera.position.clone().sub(ctl.target); off.y *= 2.5; if (new URLSearchParams(location.search).get('flip')) { off.x *= -1; off.z *= -1; } off.setLength(Number(new URLSearchParams(location.search).get('dist')) || 14);
      ctl.target.copy(mid); view.view.camera.position.copy(mid).add(off);
      done = true; break;
    }
  } else if (new URLSearchParams(location.search).get('gradedemo')) {
    game.money += 1e7;
    const five = 5 / 20;
    let done = false;
    for (let x = 20; x < 140 && !done; x += 7) for (let z = 20; z < 140 && !done; z += 7) {
      const a = { kind: 'free' as const, x, z }, b = { kind: 'free' as const, x: x + 14, z: z + 5 };
      const a2 = { kind: 'free' as const, x: x - 1.5, z: z + 5 }, b2 = { kind: 'free' as const, x: x + 12.5, z: z + 10 };
      const plain = game.net.plan(a2, b2), eased = game.net.plan(a, b, 'trestle', false, undefined, five);
      const rough = game.net.plan(a, b);
      if (!rough.valid || rough.maxSlope < five * 1.4 || !eased.valid || eased.bridgeLen > 0 || !plain.valid || plain.bridgeLen > 0) continue;
      game.buildTrack(a, b, eased); game.buildTrack(a2, b2, plain);
      const c = view.view.controls, mid = new THREE.Vector3(x + 6.5, game.world.hm.get(x + 6.5, z + 5), z + 5);
      const off = view.view.camera.position.clone().sub(c.target).setLength(Number(new URLSearchParams(location.search).get('dist')) || 16);
      c.target.copy(mid); view.view.camera.position.copy(mid).add(off);
      done = true;
    }
  }
  // ?warm=2.5 fast-forwards that many seconds of animation before starting (for screenshots).
  const warm = Number(new URLSearchParams(location.search).get('warm')) || 0;
  for (let t = 0; t < warm; t += 1 / 30) { game.tick(1 / 30); ctrl.update(1 / 30); view.frame(1 / 30, false); }
  // ?sel=N opens the Nth train's panel (for screenshots).
  const sel = Number(new URLSearchParams(location.search).get('sel'));
  const selT = sel ? [...game.trains.values()][sel - 1] : undefined;
  const town = Number(new URLSearchParams(location.search).get('town'));
  const c = ctrl as unknown as { selection: unknown; chartHover: number | null; renderPanel(force: boolean): void };
  if (selT) c.selection = { kind: 'train', id: selT.id };
  if (town) { c.selection = { kind: 'town', id: town }; c.chartHover = Number(new URLSearchParams(location.search).get('hover')) || null; }
  // ?land=x,z shows what the ground is like there.
  const landAtParam = new URLSearchParams(location.search).get('land')?.split(',').map(Number);
  if (landAtParam?.length === 2) c.selection = { kind: 'land', x: landAtParam[0], z: landAtParam[1] };
  // ?buy=1,0;0,-1 buys those tracts of land (dev money); ?buysel=tx,tz opens the offer for one; ?landtip=N shows the Nth marker's tip.
  const P = new URLSearchParams(location.search);
  for (const b of (P.get('buy') ?? '').split(';').filter(Boolean)) {
    const [bx, bz] = b.split(',').map(Number);
    const p = game.landPrice();
    game.money += p; game.buyLand(bx, bz) || (game.money -= p);
  }
  const buySel = P.get('buysel')?.split(',').map(Number);
  if (buySel?.length === 2) c.selection = { kind: 'buy', tx: buySel[0], tz: buySel[1] };
  if (P.get('landtip')) setTimeout(() => document.querySelectorAll('.land-marker')[Number(P.get('landtip')) - 1]?.classList.add('show'), 300);
  // ?look=x,z[,dist] aims the camera there from above.
  const look = P.get('look')?.split(',').map(Number);
  if (look && look.length >= 2) {
    const ctl = view.view.controls;
    const off = view.view.camera.position.clone().sub(ctl.target).setLength(look[2] || 120);
    // A blank x/z (look=,,14) keeps the current target and sets only the distance.
    if (P.get('look')!.split(',')[0] !== '') ctl.target.set(look[0], Math.max(0, game.world.hm.get(look[0], look[1])), look[1]);
    view.view.camera.position.copy(ctl.target).add(off);
  }
  // ?plan=x1,z1,x2,z2 shows the track tool's preview for track between those points.
  const planAt = P.get('plan')?.split(',').map(Number);
  if (planAt?.length === 4) {
    const pl = game.net.plan({ kind: 'free', x: planAt[0], z: planAt[1] }, { kind: 'free', x: planAt[2], z: planAt[3] });
    view.track.showPreview(pl.pts, pl.valid, pl);
  }
  // ?seldep=N picks the Nth known raw-material site (0-based), as if its icon were clicked.
  const selDep = P.get('seldep');
  if (selDep !== null) { const d = game.knownDeposits()[Number(selDep)]; if (d) { c.selection = { kind: 'deposit', id: d.id }; c.renderPanel(true); } }
  // ?foot=kind,x,z,deg shows where that farm, mine or plant would stand there, turned deg degrees.
  const foot = P.get('foot')?.split(',');
  if (foot?.length === 4) {
    const [kind, fx, fz, deg] = [foot[0] as B.IndustryKind, Number(foot[1]), Number(foot[2]), Number(foot[3])];
    const rot = (deg * Math.PI) / 180;
    if (B.industryById(kind).makes) (c as unknown as { rawKind: string }).rawKind = kind;
    c.renderPanel(true);
    setTimeout(() => view.showFootprint({ kind, x: fx, z: fz, rot, ok: game.industrySite(kind, fx, fz, rot).ok }), 800); // after the first hover pass
  }
  const selInd = P.get('selind');
  if (selInd !== null) { const ind = [...game.industries.values()][Number(selInd)]; if (ind) c.selection = { kind: 'industry', id: ind.id }; }
  // ?flow=year|all sets the span a farm or plant panel's "where it went" figures cover.
  const flow = P.get('flow');
  if (flow) (c as unknown as { flowSpan: string }).flowSpan = flow;
  // ?selst=N opens the Nth station's panel (0-based).
  const selSt = P.get('selst');
  if (selSt !== null) { const st = [...game.stations.values()][Number(selSt)]; if (st) c.selection = { kind: 'station', id: st.id }; }
  const tool = P.get('tool');
  if (tool) (ctrl as unknown as { setTool(t: string): void }).setTool(tool);
  if (selT || town || landAtParam || buySel || selInd !== null || selSt !== null) c.renderPanel(true);
  if (new URLSearchParams(location.search).get('saves')) openSaves();
  // ?finance=year (or month, lastMonth, lastYear, all) opens the report there; &finhover=N points at month N.
  const fin = new URLSearchParams(location.search).get('finance');
  if (fin) openFinance({ period: (['month', 'lastMonth', 'year', 'lastYear', 'all'].includes(fin) ? fin : 'year') as never, hover: Number(new URLSearchParams(location.search).get('finhover')) || undefined, open: !!new URLSearchParams(location.search).get('finopen') });
  // ?pop=year (or lastMonth, all) opens the population report there; &pophover=N points at the Nth month.
  const popP = new URLSearchParams(location.search).get('pop');
  if (popP && !fin) openPopulation({ period: (['lastMonth', 'year', 'all'].includes(popP) ? popP : 'year') as never, hover: Number(new URLSearchParams(location.search).get('pophover')) || undefined });

  let last = performance.now();
  // Each part runs on its own: a fault in one (a panel that can't be drawn, say) is reported once
  // and never stops the clock, the trains or the camera.
  const reported = new Set<string>();
  const safely = (what: string, f: () => void) => {
    try { f(); } catch (err) {
      const key = `${what}: ${err instanceof Error ? err.message : String(err)}`;
      if (!reported.has(key)) { reported.add(key); console.error(`Ironhorse ${what} failed`, err); }
    }
  };
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    safely('game', () => game.tick(dt));
    safely('controls', () => ctrl.update(dt));
    safely('view', () => view.frame(dt));
    safely('hud', () => hud.update());
    safely('guide', () => guide?.update());
  };
  requestAnimationFrame(loop);
}

// ?map=valley&seed=123 skips the menu (handy while developing).
const params = new URLSearchParams(location.search);
const quick = params.get('map');
const loadSave = async (slot: Slot) => {
  const d = await readSlot(slot);
  if (d) start(d.config, d.company, d);
  else { alert('That save could not be read. It may be from an older version of the game.'); showMenu(app, start, loadSave); }
};
const queued = takeQueuedLoad() ?? (params.get('load') as Slot | null); // ?load=1 for testing
if (queued) void loadSave(queued);
else if (quick) start({ kind: 'region', regionId: quick, seed: Number(params.get('seed')) || 1 }, 'Ironhorse Rail Co.', params.get('start') ?? undefined);
else showMenu(app, start, loadSave);
