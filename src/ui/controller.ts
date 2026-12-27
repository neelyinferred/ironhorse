import { help, helpText } from './help';
import { consistViewHtml, consistStripHtml } from './consistView';
import { popChartHtml, chartIndexAt } from './popChart';
import * as THREE from 'three';
import { Game, type Station, type Train } from '../game/game';
import { MARKETS, GROWTH_GOODS, type Market, type Town } from '../world/worldgen';
import type { GameView } from '../render/gameView';
import { Hud, TRACK_TOOLS, escapeHtml, type Tool } from './hud';
import { GRADE_DISPLAY, bridgeLength, type Endpoint, type Plan } from '../game/track';
import * as B from '../game/balance';
import { landAt, landInfo, LAND, RESOURCES } from '../world/land';
import { canBuy, surveyTile, TILE_KINDS } from '../world/expand';
import { typeOf, isFarm, cargoOf, status, towardWater, baseRate, upkeepOf, isVenue, isCivic, noCargo, builtCost, venueOf, sumMonths, type Industry, type MonthRecord } from '../game/industry';
import { fmtMoney } from '../core/util';
import { MAX_ROUTES, type SurveyStep } from '../game/survey';

/** With its article: "a steel mill", "an oil refinery". */
const a = (noun: string) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;

type Selection = { kind: 'train' | 'station' | 'town' | 'consist' | 'industry' | 'deposit' | 'rivalTrain' | 'rivalStation'; id: number } | { kind: 'buy'; tx: number; tz: number } | { kind: 'bridge'; id: number; idx: number } | { kind: 'land'; x: number; z: number } | { kind: 'trains' } | null;

/** Turns mouse/keyboard input into game actions for the active tool. */
/** The town a plant stands in. */
function g2town(game: Game, ind: Industry): string {
  return ind.town !== undefined ? game.world.towns[ind.town - 1]?.name ?? 'town' : 'town';
}

const TRACK_PREFS_KEY = 'ironhorse.trackPrefs';
/** The Lay Track choices last picked, or the defaults. */
const TRACK_PREFS: { bridgeType: string; tunnels: import('../game/track').Bore; grade: number | null } = (() => {
  const d = { bridgeType: 'trestle', tunnels: false as import('../game/track').Bore, grade: null as number | null };
  try {
    const p = JSON.parse(localStorage.getItem(TRACK_PREFS_KEY) ?? '{}') as Partial<typeof d>;
    return {
      bridgeType: B.BRIDGE_TYPES.some((b) => b.id === p.bridgeType) ? p.bridgeType! : d.bridgeType,
      tunnels: p.tunnels === true || p.tunnels === 'cut' ? p.tunnels : false,
      grade: typeof p.grade === 'number' && B.GRADE_TARGETS.includes(p.grade) ? p.grade : null,
    };
  } catch { return d; }
})();

export class Controller {
  tool: Tool = 'inspect';
  private trackStart: Endpoint | null = null;
  /** Survey tool: where the line should start, once clicked. */
  private surveyStart: Endpoint | null = null;
  private plan: Plan | null = null;
  private hoverEp: Endpoint | null = null;
  private routeDraft: number[] = [];
  private routeFull: boolean[] = []; // parallel to routeDraft: wait for a full load there
  /** Train whose route is being edited (null = planning a new train). */
  private editingTrain: number | null = null;
  /** Map clicks insert after this stop index; null appends. */
  private insertAfter: number | null = null;
  /** Engine and car counts being chosen (new train or refit). */
  private draftEngine = 'light';
  /** The name typed for the train being bought, or edited. */
  private draftName = '';
  private draftCounts: Record<string, number> = {};
  /** Descriptions opened in the build panels (an industry's id, or a section's key). */
  private infoOpen = new Set<string>();
  /** What the Commodities and Industry tools build: the last picked in each. */
  private rawKind: B.IndustryKind = 'grainfarm';
  /** How a farm, mine, camp or plant being placed is turned ([ and ] turn it). */
  private placeRot = 0;
  /** A fishery's turn away from facing the water straight on. */
  private fishTurn = 0;
  private townKind: B.IndustryKind = 'mill';
  private get industryKind(): B.IndustryKind {
    const moving = this.moving && this.game.industries.get(this.moving.id);
    if (moving) return moving.kind;
    return this.tool === 'industry' ? this.townKind : this.rawKind;
  }
  /** A farm, mine or plant being moved (and upgraded on the way, if asked): placed with the build tool. */
  private moving: { id: number; upgrade: boolean } | null = null;
  /** Moving this freight stop along its track (the Station tool, picking the new spot). */
  private movingStop: number | null = null;
  /** The Station tool builds freight stops instead of stations. */
  private freightStop = false;
  private consistNote = '';
  /** The span the farm and plant panels' "where it went" figures cover. */
  private flowSpan: 'month' | 'year' | 'all' = 'month';
  /** Bridge style used when new track needs a bridge. */
  private bridgeType = TRACK_PREFS.bridgeType;
  /** Lay Track: go through big hills instead of over them. */
  private tunnels: import('../game/track').Bore = TRACK_PREFS.tunnels;
  /** Lay Track: ease to this grade (displayed percent) with cuttings and embankments; null follows the ground. */
  private grade: number | null = TRACK_PREFS.grade;
  private selection: Selection = null;
  /** Remember the Lay Track choices (bridge, hills, grade) for next time, across games and reloads. */
  private saveTrackPrefs() {
    try { localStorage.setItem(TRACK_PREFS_KEY, JSON.stringify({ bridgeType: this.bridgeType, tunnels: this.tunnels, grade: this.grade })); } catch { /* storage off: they reset next time */ }
  }
  private follow: number | null = null;
  /** The pointer is on a need icon of a town's map label (its tooltip is showing). */
  private overNeed = false;
  /** Where the camera is gliding to (a town picked from a notice or a link), and how far back it ends up. */
  private flyTo: { p: THREE.Vector3; dist: number } | null = null;
  private down: { x: number; y: number; button: number } | null = null;
  private mouse = { x: 0, y: 0, inside: false };
  private panelTimer = 0;
  private chartHover: number | null = null;
  private hoverDirty = true;

  constructor(private game: Game, private gv: GameView, private hud: Hud) {
    const canvas = gv.view.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY, button: e.button }; this.flyTo = null; });
    canvas.addEventListener('wheel', () => { this.flyTo = null; }, { passive: true });
    canvas.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
      if (e.button === 0) this.click(e.clientX, e.clientY);
      if (e.button === 2) this.cancel();
    });
    canvas.addEventListener('pointermove', (e) => { this.mouse = { x: e.clientX, y: e.clientY, inside: true }; this.hoverDirty = true; });
    canvas.addEventListener('pointerleave', () => { this.mouse.inside = false; this.hoverDirty = true; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    gv.view.controls.addEventListener('change', () => (this.hoverDirty = true));

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === '?' || k === '/') this.setTool('inspect'); // ? (the same key unshifted works too)
      else if (k === 'r') {
        // Tracks: the last track tool used, then each press steps to the next.
        const i = TRACK_TOOLS.indexOf(this.tool);
        this.setTool(i >= 0 ? TRACK_TOOLS[(i + 1) % TRACK_TOOLS.length] : this.hud.lastTrack);
      }
      else if (k === 's') this.setTool('station');
      else if (k === 'c') this.setTool('commodities');
      else if (k === 'i') this.setTool('industry');
      else if (k === 't') this.openTrains();
      else if (k === 'escape') this.cancel();
      else if (k === ' ') { e.preventDefault(); this.hud.togglePause(); }
      else if ((k === '[' || k === ']') && (this.tool === 'commodities' || this.tool === 'industry')) {
        // Turn what's being placed, 15° a press (a fishery from facing the water).
        const step = (k === ']' ? 1 : -1) * (Math.PI / 12);
        if (this.industryKind === 'fishery') this.fishTurn = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.fishTurn + step));
        else this.placeRot = (this.placeRot + step + Math.PI * 2) % (Math.PI * 2);
        this.hoverDirty = true;
      }
    });

    gv.onLandMarker = (tx, tz) => {
      if (this.tool !== 'inspect') this.setTool('inspect');
      this.selection = { kind: 'buy', tx, tz };
      this.renderPanel(true);
    };
    game.on((e) => {
      if (e.type === 'tileAdded' && this.selection?.kind === 'buy') { this.selection = null; this.renderPanel(true); }
    });

    hud.onTool = (t) => this.setTool(t);
    hud.onNoticeTown = (id) => this.focusTown(id);
    hud.onDeadlock = (id) => this.focusTrain(id);
    // The need icons on a town's map label: the game's tooltip on hover (one line for the icon under
    // the pointer, with a hint), and a click opens the town.
    document.addEventListener('pointermove', (e) => {
      const i = (e.target as Element).closest?.('.town-label .needs i[data-tip]') as HTMLElement | null;
      if (i) { this.overNeed = true; hud.tooltip(`${i.dataset.tip}<br><span class="muted">Click to open the town</span>`, e.clientX, e.clientY); }
      else if (this.overNeed) { this.overNeed = false; hud.tooltip(null); }
    });
    document.addEventListener('click', (e) => {
      const row = (e.target as Element).closest?.('.town-label .needs[data-town]') as HTMLElement | null;
      if (!row) return;
      this.overNeed = false; hud.tooltip(null);
      this.focusTown(Number(row.dataset.town));
    });
    hud.onTrains = () => this.openTrains();
    hud.panel.addEventListener('click', (e) => this.panelAction(e));
    // A raw-material site's icon: show where it helps (placing a farm or mine there, place it instead).
    gv.onDepositClick = (id) => {
      if (this.tool !== 'inspect') return;
      this.selection = { kind: 'deposit', id };
      this.renderPanel(true);
    };
    // Typing a train's name: keep it as typed (the panel isn't redrawn while the field has focus).
    hud.panel.addEventListener('input', (e) => {
      const f = e.target as HTMLInputElement;
      if (f.dataset?.field === 'train-name') this.draftName = f.value;
    });
    hud.panel.addEventListener('keydown', (e) => {
      const f = e.target as HTMLInputElement;
      if (f.dataset?.field !== 'train-name') return;
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') f.blur();
    });
    // Hover readout on the town population chart.
    hud.panel.addEventListener('pointermove', (e) => {
      const svg = (e.target as Element).closest?.('svg.popchart') as SVGSVGElement | null;
      const i = svg ? chartIndexAt(svg, e.clientX) : null;
      if (i !== this.chartHover) { this.chartHover = i; this.renderPanel(true); }
    });
    hud.panel.addEventListener('pointerleave', () => { if (this.chartHover !== null) { this.chartHover = null; this.renderPanel(true); } });
    game.on((e) => { if (e.type === 'message') hud.toast(e.text, e.kind, e.town !== undefined ? () => this.focusTown(e.town!) : undefined); });
    game.on((e) => { if (e.type === 'survey') { this.hoverDirty = true; this.renderPanel(true); } });
    this.setTool('inspect');
    if (game.trains.size === 0 && game.net.edges.size === 0) hud.toast('Welcome! Lay track (R) between two towns, add a station (S) at each, then buy a train (T).', 'info');
  }

  /** Open a town's panel and glide the camera over it. */
  focusTown(id: number) {
    const t = this.game.world.towns[id - 1];
    if (!t) return;
    if (this.tool !== 'inspect') this.setTool('inspect');
    this.selection = { kind: 'town', id };
    this.follow = null;
    const cur = this.gv.view.camera.position.distanceTo(this.gv.view.controls.target);
    const far = Math.max(45, t.radius * 6);
    this.flyTo = { p: new THREE.Vector3(t.x, Math.max(this.game.world.hm.get(t.x, t.z), 0), t.z), dist: THREE.MathUtils.clamp(cur, 25, far) };
    this.renderPanel(true);
  }

  /** Glide the camera over a rival's line and open its first station. */
  focusRival(id: number) {
    const r = this.game.rivals.get(id);
    const sts = r ? [...r.stations.values()] : [];
    if (!sts.length) return;
    if (this.tool !== 'inspect') this.setTool('inspect');
    const x0 = Math.min(...sts.map((s) => s.x)), x1 = Math.max(...sts.map((s) => s.x));
    const z0 = Math.min(...sts.map((s) => s.z)), z1 = Math.max(...sts.map((s) => s.z));
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.selection = { kind: 'rivalStation', id: sts[0].id };
    this.follow = null;
    this.flyTo = { p: new THREE.Vector3(cx, Math.max(this.game.world.hm.get(cx, cz), 0), cz), dist: THREE.MathUtils.clamp(Math.max(x1 - x0, z1 - z0) * 1.3, 30, 160) };
    this.renderPanel(true);
  }

  /** Open a train's panel and glide the camera over it. */
  focusTrain(id: number) {
    const t = this.game.trains.get(id);
    if (!t) return;
    if (this.tool !== 'inspect') this.setTool('inspect');
    this.selection = { kind: 'train', id };
    this.follow = null;
    let p: THREE.Vector3 | null = null;
    if (t.leg) {
      const leg = t.leg, i = Math.min(leg.pts.length - 1, Math.max(0, Math.round((t.d / leg.len) * (leg.pts.length - 1))));
      p = leg.pts[i].clone();
    } else {
      const st = t.at.station !== null ? this.game.stations.get(t.at.station) : undefined;
      if (st) p = new THREE.Vector3(st.x, Math.max(this.game.world.hm.get(st.x, st.z), 0), st.z);
    }
    if (p) this.flyTo = { p, dist: 22 };
    this.renderPanel(true);
  }

  setTool(t: Tool) {
    this.moving = null; this.movingStop = null; // (a move sets it again after picking the tool)
    this.tool = t;
    // Site icons are clickable when inspecting; when building, clicks go through them to the map.
    document.body.classList.toggle('placing', t !== 'inspect');
    this.trackStart = null;
    this.surveyStart = null;
    this.plan = null;
    if (t !== 'route') { this.routeDraft = []; this.routeFull = []; this.editingTrain = null; this.insertAfter = null; }
    this.hud.setTool(t);
    this.gv.track.showPreview(null, true);
    this.gv.track.showHighlight(null);
    this.gv.setRing(null);
    this.gv.showFootprint(null);
    this.gv.refreshTownLabels();
    this.hoverDirty = true;
    if (t === 'route') this.selection = null;
    this.renderPanel(true);
  }

  private cancel() {
    if (this.moving) { const id = this.moving.id; this.setTool('inspect'); this.selection = { kind: 'industry', id }; this.renderPanel(true); return; }
    if (this.movingStop !== null) { const id = this.movingStop; this.setTool('inspect'); this.selection = { kind: 'station', id }; this.renderPanel(true); return; }
    if (this.tool === 'survey' && this.surveyStart) { this.surveyStart = null; this.hoverDirty = true; this.renderPanel(true); return; }
    if (this.tool === 'track' && this.trackStart) { this.trackStart = null; this.plan = null; this.gv.track.showPreview(null, true); this.hoverDirty = true; return; }
    if (this.tool !== 'inspect') { this.setTool('inspect'); return; }
    this.selection = null; this.follow = null;
    this.renderPanel(true);
  }

  private openTrains() {
    if (this.tool !== 'inspect') this.setTool('inspect');
    this.selection = { kind: 'trains' };
    this.renderPanel(true);
  }

  // ------------------------------------------------------------- snapping

  private snapRadius() { return THREE.MathUtils.clamp(this.gv.cameraDistance() / 55, 0.8, 2.5); }

  private snap(p: THREE.Vector3): Endpoint {
    const r = this.snapRadius(), net = this.game.net;
    const node = net.nearestNode(p.x, p.z, r);
    if (node) return { kind: 'node', nodeId: node.id, x: node.x, z: node.z };
    // Laying track: the survey's flags (one at existing track is left to the track itself).
    const sv = this.game.survey;
    if (this.tool === 'track' && sv && this.game.surveyDone()) {
      const steps = sv.routes[sv.pick].steps;
      let best: SurveyStep | null = null, bd = r;
      steps.forEach((st, k) => {
        if (k === steps.length - 1 && sv.end.kind !== 'free') return;
        const d = Math.hypot(st.x - p.x, st.z - p.z);
        if (d < bd) { bd = d; best = st; }
      });
      if (best) return { kind: 'free', x: (best as SurveyStep).x, z: (best as SurveyStep).z };
    }
    const ep = net.nearestEdgePoint(p.x, p.z, r * 0.8);
    if (ep) { const q = ep.edge.pts[ep.index]; return { kind: 'edge', edgeId: ep.edge.id, index: ep.index, x: q.x, z: q.z }; }
    return { kind: 'free', x: p.x, z: p.z };
  }

  private epPos(ep: Endpoint): THREE.Vector3 {
    const net = this.game.net;
    if (ep.kind === 'node') { const n = net.nodes.get(ep.nodeId)!; return new THREE.Vector3(n.x, n.y, n.z); }
    if (ep.kind === 'edge') return net.edges.get(ep.edgeId)!.pts[ep.index].clone();
    return new THREE.Vector3(ep.x, Math.max(this.game.world.hm.get(ep.x, ep.z), 0), ep.z);
  }

  /** The surveyed piece ending at this endpoint, if any: Lay Track builds it as surveyed. */
  private surveyStep(ep: Endpoint): { k: number; n: number; step: SurveyStep } | null {
    const g = this.game, sv = g.survey;
    if (!sv || !g.surveyDone()) return null;
    const steps = sv.routes[sv.pick].steps, p = this.epPos(ep);
    const k = steps.findIndex((st, i) => Math.hypot(st.x - p.x, st.z - p.z) < (i === steps.length - 1 && ep.kind !== 'free' ? 0.6 : 0.05));
    return k < 0 ? null : { k, n: steps.length, step: steps[k] };
  }

  /** A piece of track from the start to here: as surveyed, when it ends at a survey flag. */
  private trackPlan(start: Endpoint, ep: Endpoint): Plan {
    const st = this.surveyStep(ep)?.step;
    return this.game.rivals.checkPlayerPlan(this.game.net.plan(start, ep, st ? this.game.surveyBridge(st) : this.bridgeType, st ? st.tunnels : this.tunnels, undefined, this.grade === null ? null : this.grade / GRADE_DISPLAY));
  }

  // ---------------------------------------------------------------- hover

  update(dt: number) {
    if (this.flyTo) {
      const c = this.gv.view.controls, cam = this.gv.view.camera;
      const k = Math.min(1, dt * 5);
      const off = cam.position.clone().sub(c.target);
      off.setLength(off.length() + (this.flyTo.dist - off.length()) * k);
      c.target.add(this.flyTo.p.clone().sub(c.target).multiplyScalar(k));
      cam.position.copy(c.target).add(off);
      if (c.target.distanceTo(this.flyTo.p) < 0.2 && Math.abs(off.length() - this.flyTo.dist) < 0.2) this.flyTo = null;
    }
    if (this.follow !== null) {
      const t = this.game.trains.get(this.follow);
      if (!t?.leg) this.follow = t ? this.follow : null;
      else {
        const p = new THREE.Vector3();
        const leg = t.leg;
        const i = Math.min(leg.pts.length - 1, Math.max(0, Math.round((t.d / leg.len) * (leg.pts.length - 1))));
        p.copy(leg.pts[i]);
        const c = this.gv.view.controls, cam = this.gv.view.camera;
        const delta = p.sub(c.target).multiplyScalar(Math.min(1, dt * 4));
        c.target.add(delta); cam.position.add(delta);
      }
    }
    if (this.hoverDirty) { this.hoverDirty = false; this.hover(); }
    this.panelTimer -= dt;
    if (this.panelTimer <= 0) { this.panelTimer = 0.4; this.renderPanel(false); }
  }

  private hover() {
    const gv = this.gv, hud = this.hud, game = this.game;
    gv.track.showHighlight(null);
    if (!this.mouse.inside) { gv.setCursor(null); gv.showFootprint(null); if (!this.overNeed) hud.tooltip(null); return; }
    const { x, y } = this.mouse;

    if (this.tool === 'inspect' || this.tool === 'route') {
      gv.setCursor(null);
      const sid = gv.pickStation(x, y);
      if (this.tool === 'route' && sid !== null) {
        const st = game.stations.get(sid)!;
        const where = this.insertAfter !== null && this.insertAfter < this.routeDraft.length - 1 ? ` after stop ${this.insertAfter + 1}` : '';
        hud.tooltip(`Add stop${where}: <b>${escapeHtml(st.name)}</b>`, x, y);
        gv.setRing(st.x, st.z, st.freight ? B.STOP_REACH : B.CATCHMENT);
      } else if (this.tool === 'inspect' && sid === null && gv.pickTrain(x, y) === null) {
        const hit = this.bridgeAt(x, y);
        if (hit) {
          gv.track.showHighlight(hit.edge, true, hit.edge.bridges[hit.idx]);
          hud.tooltip(`${B.bridgeById(hit.edge.bridges[hit.idx].type).name}: click for details`, x, y);
        } else hud.tooltip(null);
      } else {
        hud.tooltip(null);
        if (this.tool === 'route') gv.setRing(null);
      }
      return;
    }

    const p = gv.pickGround(x, y);
    if (!p) { gv.setCursor(null); gv.showFootprint(null); hud.tooltip(null); gv.track.showPreview(null, true); return; }

    if (this.tool === 'double') {
      gv.setCursor(null);
      const ep = game.net.nearestEdgePoint(p.x, p.z, this.snapRadius()) ?? this.nearestEdgeAny(p);
      if (!ep) { hud.tooltip(null); return; }
      if (ep.edge.double) {
        gv.track.showHighlight(ep.edge, true);
        hud.tooltip('Already double track', x, y);
        return;
      }
      const cost = game.upgradeCost(ep.edge);
      const ok = cost <= game.money;
      gv.track.showHighlight(ep.edge, ok);
      hud.tooltip(`Upgrade to double track: <b>${fmtMoney(cost)}</b> &middot; ${ep.edge.len.toFixed(1)} mi${ok ? '' : '<br><span class="err">Not enough money</span>'}`, x, y, !ok);
      return;
    }

    if (this.tool === 'crossover') {
      const ep = game.net.nearestEdgePoint(p.x, p.z, this.snapRadius());
      if (!ep) { gv.setCursor(p, 0xffffff, 0.6); gv.track.showHighlight(null); hud.tooltip('Click on double track', x, y); return; }
      const q = ep.edge.pts[ep.index];
      const why = game.crossoverProblem(q.x, q.z, ep.edge);
      const ok = !why && B.CROSSOVER_COST <= game.money;
      gv.setCursor(q, ok ? 0x7cf07c : 0xff6b5b, 1);
      gv.track.showHighlight(null);
      hud.tooltip(why ? escapeHtml(why) : `Add crossover and signals: <b>${fmtMoney(B.CROSSOVER_COST)}</b>${ok ? '' : '<br><span class="err">Not enough money</span>'}`, x, y, !ok);
      return;
    }

    if (this.tool === 'bulldoze') {
      const xo = this.crossoverAt(p);
      if (xo) {
        gv.setCursor(new THREE.Vector3(xo.x, xo.y, xo.z), 0xff6b5b, 1);
        gv.track.showHighlight(null);
        hud.tooltip(`Remove crossover (refund ${fmtMoney(B.CROSSOVER_COST * B.REFUND)})`, x, y, true);
        return;
      }
      const ep = game.net.nearestEdgePoint(p.x, p.z, this.snapRadius()) ?? this.nearestEdgeAny(p);
      if (ep) {
        gv.track.showHighlight(ep.edge);
        gv.setCursor(null);
        const orphan = [ep.edge.a, ep.edge.b].map((id) => game.net.nodes.get(id)).find((n) => n && n.edges.length === 1 && n.stationId);
        const also = orphan ? `<br>Also demolishes <b>${escapeHtml(game.stations.get(orphan.stationId!)?.name ?? 'the station')}</b>: nothing left to stand on` : '';
        hud.tooltip(`Remove track (refund ${fmtMoney(ep.edge.cost * B.REFUND)})${also}`, x, y, true);
      } else { gv.setCursor(p, 0xffffff, 0.6); hud.tooltip(null); }
      return;
    }

    if (this.tool === 'commodities' || this.tool === 'industry') {
      gv.track.showHighlight(null);
      const ty = B.industryById(this.industryKind);
      const rot = this.placeRotAt(p.x, p.z);
      const where = game.industrySite(this.industryKind, p.x, p.z, rot);
      const farm = !!ty.makes;
      gv.setCursor(null);
      if (this.moving) { this.moveHover(p, rot, x, y); return; }
      gv.showFootprint({ kind: this.industryKind, x: p.x, z: p.z, rot, ok: where.ok });
      if (!where.ok) { hud.tooltip(`${ty.name}: ${escapeHtml(where.why ?? 'cannot build here')}<br><span class="muted">[ ] to turn it</span>`, x, y, true); return; }
      const lines: string[] = [`Build ${ty.name.toLowerCase()}: <b>${fmtMoney(ty.cost + (where.lift?.cost ?? 0))}</b> <span class="muted">&middot; [ ] to turn</span>`];
      if (where.lift) lines.push(`Up the hill: a funicular ${where.lift.len.toFixed(1)} mi down to the wharf, climbing ${where.lift.rise.toFixed(1)} (${fmtMoney(where.lift.cost)}, ${fmtMoney(Math.round(where.lift.len * B.LIFT_UPKEEP))} a month)`);
      if (ty.venue) {
        const town = where.town!;
        const sts = [...game.stations.values()].filter((s) => !s.freight && s.towns.includes(town.id));
        lines.push(`In <b>${escapeHtml(town.name)}</b> &middot; ${ty.rate.toLocaleString('en-US')} seats a month`);
        lines.push(sts.length ? `Visitors arrive at ${sts.map((s) => escapeHtml(s.name)).join(', ')}` : `<i>No station in ${escapeHtml(town.name)} yet: visitors come by train</i>`);
        hud.tooltip(lines.join('<br>'), x, y);
        return;
      }
      if (ty.civic) {
        const town = where.town!;
        const cr = town.crime ?? 0;
        lines.push(`In <b>${escapeHtml(town.name)}</b> &middot; crime there now ${game.crimeLabel(cr)} (${Math.round(cr * 100)}%), halved once it opens`);
        hud.tooltip(lines.join('<br>'), x, y);
        return;
      }
      const cargo = B.CARGO[(ty.makes ?? ty.takes)!];
      if (farm) {
        const fake = { kind: this.industryKind, x: p.x, z: p.z } as Industry;
        lines.push(`About <b>${Math.round(where.rate! * (1 + game.feedBonus(fake).bonus))} ${cargo.units}</b> a month &middot; ${this.industryKind === 'fishery' ? 'water' : 'land'} ${Math.round(where.suit! * 100)}%${where.bonus ? ` &middot; +${Math.round(where.bonus * 100)}% from the ${B.CARGO[B.siteOf(ty.makes!)].name.toLowerCase()} site` : ''}${this.feedNote(fake)}`);
        const buyer = game.roadBuyer(fake);
        const plants = B.INDUSTRIES.filter((it) => it.takes === ty.makes || it.alsoTakes?.[ty.makes!] !== undefined).map((it) => it.name.toLowerCase());
        if (ty.nearTown && where.town) lines.push(`Carts take up to ${Math.round(B.GARDEN_LOCAL * 100)}% to market in <b>${escapeHtml(where.town.name)}</b> (as much as it still wants to eat)`);
        if (!(ty.nearTown && !buyer)) lines.push(buyer ? `Wagons take ${Math.round(B.ROAD_SHARE * 100 - (B.ROAD_SHARE - B.ROAD_SHARE_FAR) * 100 * buyer.dist / B.ROAD_RANGE)}% to the ${typeOf(buyer.plant).name.toLowerCase()} in ${escapeHtml(g2town(game, buyer.plant))}, ${buyer.dist.toFixed(0)} mi` : `<span class="err">No ${plants.join(' or ')} within ${B.ROAD_RANGE} mi by road</span>`);
        const st = [...game.stations.values()].find((s) => game.serves(s, fake));
        const via = st && game.nextDoor(st, fake);
        lines.push(st ? `Trains can collect at ${escapeHtml(st.name)}${via ? `, next door to your ${typeOf(via).name.toLowerCase()}` : ''}` : ty.tram ? `<i>No station in reach: put a freight stop by it, or string an aerial tramway down to one up to ${B.TRAM_MAX} mi away</i>` : `<i>No station in reach: for trains, put a freight stop by the fields, or right next to a farm or mine that has one</i>`);
      } else {
        lines.push(`In <b>${escapeHtml(where.town!.name)}</b> &middot; takes up to ${Math.round(where.rate!)} ${cargo.units} a month`);
        const farms = [...game.industries.values()].filter((f) => isFarm(f) && (cargoOf(f) === ty.takes || ty.alsoTakes?.[cargoOf(f)] !== undefined) && Math.hypot(f.x - p.x, f.z - p.z) <= B.ROAD_RANGE).length;
        const makers = B.INDUSTRIES.filter((it) => it.makes && (it.makes === ty.takes || ty.alsoTakes?.[it.makes] !== undefined)).map((it) => it.name.toLowerCase() + 's').join(' and ');
        lines.push(farms ? `${farms} of your ${makers} within reach by road` : `<i>Local suppliers bring a little; your own ${makers} supply far more</i>`);
        // Trains deliver only to a station whose reach takes it in: a town station's ring is measured from the station, not the town.
        const fake = { kind: this.industryKind, x: p.x, z: p.z } as Industry;
        const st = [...game.stations.values()].find((s) => game.serves(s, fake));
        const near = [...game.stations.values()].filter((s) => !s.freight).sort((a1, b1) => Math.hypot(a1.x - p.x, a1.z - p.z) - Math.hypot(b1.x - p.x, b1.z - p.z))[0];
        lines.push(st ? `Trains deliver at ${escapeHtml(st.name)}`
          : `<span class="err">No station reaches here: trains can't bring it ${B.CARGO[ty.takes!].name.toLowerCase()}.</span> Put a freight stop beside it${near ? `, or build within ${B.FREIGHT_REACH.toFixed(0)} mi of ${escapeHtml(near.name)} (${Math.hypot(near.x - p.x, near.z - p.z).toFixed(0)} mi away)` : ''}`);
      }
      hud.tooltip(lines.join('<br>'), x, y);
      return;
    }

    const ep = this.snap(p);
    this.hoverEp = ep;
    const snapped = ep.kind !== 'free';
    gv.setCursor(this.epPos(ep), snapped ? 0x7cf07c : 0xffffff, snapped ? 1 : 0.7);

    if (this.tool === 'station' && this.movingStop !== null) {
      const st = game.stations.get(this.movingStop);
      if (!st) { this.setTool('inspect'); return; }
      const pos = this.epPos(ep);
      gv.setRing(pos.x, pos.z, B.STOP_REACH);
      if (!snapped) { hud.tooltip(`Click on ${escapeHtml(st.name)}'s track, up to ${B.STOP_MOVE_MAX} mi either way`, x, y, true); return; }
      const ok = game.stopMoveCheck(st.id, ep);
      if ('why' in ok) { hud.tooltip(escapeHtml(ok.why), x, y, true); return; }
      const inds = [...game.industries.values()].filter((i) => game.serves({ x: pos.x, z: pos.z, freight: true }, i));
      hud.tooltip(`Move ${escapeHtml(st.name)} ${ok.dist.toFixed(1)} mi along the track: <b>${fmtMoney(ok.cost)}</b><br>${inds.length ? 'Loads at ' + inds.map((i) => `${typeOf(i).icon} ${typeOf(i).name.toLowerCase()}`).join(', ') : `<i>No farm or plant within ${B.STOP_REACH} mi here</i>`}`, x, y, !inds.length);
      return;
    }

    if (this.tool === 'station') {
      const pos = this.epPos(ep);
      const freight = this.freightStop;
      const near = game.stationTooClose(pos.x, pos.z, freight);
      if (freight) {
        // Ring: the stop reaches farms whose fields come within STOP_REACH of it.
        gv.setRing(pos.x, pos.z, B.STOP_REACH);
        gv.refreshTownLabels(new Set());
        const inds = [...game.industries.values()].filter((i) => game.serves({ x: pos.x, z: pos.z, freight: true }, i));
        if (!snapped) hud.tooltip('Freight stops go on track', x, y, true);
        else if (near) hud.tooltip(`Too close to <b>${escapeHtml(near.st.name)}</b>: needs ${near.gap} mi between them`, x, y, true);
        else hud.tooltip(`Build freight stop: <b>${fmtMoney(B.FREIGHT_STOP_COST)}</b><br>${inds.length ? 'Loads at ' + inds.map((i) => `${typeOf(i).icon} ${typeOf(i).name.toLowerCase()}`).join(', ') : `<i>No farm or plant within ${B.STOP_REACH} mi</i>`}`, x, y, !inds.length);
        return;
      }
      const towns = game.servedTowns(pos.x, pos.z);
      gv.setRing(pos.x, pos.z, B.CATCHMENT);
      gv.refreshTownLabels(new Set(towns.map((t) => t.id)));
      if (!snapped) hud.tooltip('Stations go on track', x, y, true);
      else if (near) hud.tooltip(`Too close to <b>${escapeHtml(near.st.name)}</b>: needs ${near.gap} mi between them${near.gap > B.FREIGHT_STOP_GAP ? '. For farm freight, a freight stop can go closer' : ''}`, x, y, true);
      else hud.tooltip(`Build station: <b>${fmtMoney(B.STATION_COST)}</b><br>${towns.length ? 'Serves ' + towns.map((t) => escapeHtml(t.name)).join(', ') : '<i>No towns in range</i>'}`, x, y, !towns.length);
      return;
    }

    if (this.tool === 'survey') {
      if (!this.surveyStart) {
        hud.tooltip(snapped ? 'Click to survey a line branching off here' : 'Click where the new line should start', x, y);
        return;
      }
      const c = game.surveyCost(this.surveyStart, ep);
      const short = c.dist < B.SURVEY_MIN_DIST, poor = c.fee > game.money;
      hud.tooltip([
        `Survey to here: <b>${fmtMoney(c.fee)}</b> &middot; ${c.days} days`,
        `${c.dist.toFixed(0)} mi as the crow flies`,
        game.survey ? '<i>Replaces the survey you have</i>' : '',
        short ? '<span class="err">Too close to need a survey</span>' : poor ? '<span class="err">Not enough money</span>' : '',
      ].filter(Boolean).join('<br>'), x, y, short || poor);
      return;
    }

    if (this.tool === 'track') {
      if (!this.trackStart) {
        gv.track.showPreview(null, true);
        hud.tooltip(snapped ? 'Click to start from this track' : 'Click to start laying track', x, y);
        return;
      }
      const plan = this.trackPlan(this.trackStart, ep);
      const flagged = this.surveyStep(ep);
      this.plan = plan;
      const afford = plan.cost <= game.money;
      const ok = plan.valid && afford;
      gv.track.showPreview(plan.pts, ok, plan);
      const grade = (plan.maxSlope * GRADE_DISPLAY).toFixed(1);
      const lines = [
        `<b>${fmtMoney(plan.cost)}</b> &middot; ${(plan.len).toFixed(1)} mi &middot; grade ${grade}%`,
        flagged ? `<i>Surveyed piece ${flagged.k + 1} of ${flagged.n}${flagged.step.tunnels ? ', tunnelling' : ''}</i>` : '',
        plan.bridgeLen > 0 ? `Includes ${plan.bridgeLen.toFixed(1)} mi of ${B.bridgeById(flagged ? game.surveyBridge(flagged.step) : this.bridgeType).name.toLowerCase()}` : '',
        plan.tunnelLen > 0 ? `Includes ${plan.tunnelLen.toFixed(1)} mi of tunnel (${fmtMoney(plan.tunnelLen * B.TUNNEL_PER_UNIT)})` : '',
        plan.cutLen ? `Includes ${plan.cutLen.toFixed(1)} mi of open cut (${fmtMoney(plan.cutCost ?? 0)})` : '',
        plan.earth && plan.earth.cost > 0 ? `Cuttings ${plan.earth.cut.toFixed(1)} mi, embankments ${plan.earth.fill.toFixed(1)} mi: ${fmtMoney(plan.earth.cost)}` : '',
        plan.landExtra >= 500 ? `${fmtMoney(plan.landExtra)} extra for the ground${plan.landWhy ? ` (mostly ${plan.landWhy.toLowerCase()})` : ''}` : '',
        !plan.valid ? `<span class="err">${escapeHtml(plan.reason ?? '')}</span>` : !afford ? '<span class="err">Not enough money</span>' : '',
      ].filter(Boolean);
      hud.tooltip(lines.join('<br>'), x, y, !ok);
    }
  }

  /** The bridge under the mouse, if any. */
  private bridgeAt(x: number, y: number): { edge: import('../game/track').TEdge; idx: number } | null {
    const p = this.gv.pickGround(x, y);
    if (!p) return null;
    let best: { edge: import('../game/track').TEdge; idx: number; d: number } | null = null;
    const r = this.snapRadius() * 0.8;
    for (const e of this.game.net.edges.values()) {
      e.bridges.forEach((br, idx) => {
        for (let i = br.from; i <= br.to; i++) {
          const d = Math.hypot(e.pts[i].x - p.x, e.pts[i].z - p.z);
          if (d < r && (!best || d < best.d)) best = { edge: e, idx, d };
        }
      });
    }
    return best;
  }

  /** A crossover near the cursor. */
  private crossoverAt(p: THREE.Vector3) {
    const r = this.snapRadius();
    let best: { id: number; x: number; y: number; z: number; d: number } | null = null;
    for (const n of this.game.net.nodes.values()) {
      if (!n.crossover) continue;
      const d = Math.hypot(n.x - p.x, n.z - p.z);
      if (d < r && (!best || d < best.d)) best = { id: n.id, x: n.x, y: n.y, z: n.z, d };
    }
    return best;
  }

  private nearestEdgeAny(p: THREE.Vector3) {
    // Allow picking a track end region too (nearestEdgePoint skips ends).
    let best: { edge: import('../game/track').TEdge; dist: number } | null = null;
    const r = this.snapRadius() * 0.8;
    for (const e of this.game.net.edges.values()) {
      for (const q of e.pts) {
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (d < r && (!best || d < best.dist)) best = { edge: e, dist: d };
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- click

  private click(x: number, y: number) {
    const game = this.game, gv = this.gv;
    switch (this.tool) {
      case 'inspect': {
        const tid = gv.pickTrain(x, y);
        if (tid !== null) { this.selection = { kind: 'train', id: tid }; break; }
        const sid = gv.pickStation(x, y);
        if (sid !== null) { this.selection = { kind: 'station', id: sid }; break; }
        const rt = gv.pickRivalTrain(x, y);
        if (rt) { this.selection = { kind: 'rivalTrain', id: rt.train }; break; }
        const rs = gv.pickRivalStation(x, y);
        if (rs) { this.selection = { kind: 'rivalStation', id: rs.station }; break; }
        const bridge = this.bridgeAt(x, y);
        if (bridge) { this.selection = { kind: 'bridge', id: bridge.edge.id, idx: bridge.idx }; break; }
        const iid = gv.pickIndustry(x, y);
        if (iid !== null) { this.selection = { kind: 'industry', id: iid }; break; }
        const p = gv.pickGround(x, y);
        const town = p && game.world.towns.find((t) => Math.hypot(t.x - p.x, t.z - p.z) < t.radius + 0.5);
        this.selection = town ? { kind: 'town', id: town.id } : p ? { kind: 'land', x: p.x, z: p.z } : null;
        if (!town) this.follow = null;
        break;
      }
      case 'route': {
        const sid = gv.pickStation(x, y);
        if (sid === null) break;
        const d = this.routeDraft;
        const at = this.insertAfter !== null ? Math.min(this.insertAfter + 1, d.length) : d.length;
        if (d[at - 1] === sid || d[at] === sid) break; // no back-to-back repeats
        d.splice(at, 0, sid);
        this.routeFull.splice(at, 0, false);
        if (this.insertAfter !== null) this.insertAfter = at;
        break;
      }
      case 'track': {
        if (!this.hoverEp) this.hover();
        const ep = this.hoverEp;
        if (!ep) break;
        if (!this.trackStart) { this.trackStart = ep; this.hoverDirty = true; break; }
        const end = game.buildTrack(this.trackStart, ep, this.trackPlan(this.trackStart, ep));
        if (end !== null) {
          const n = game.net.nodes.get(end)!;
          this.trackStart = { kind: 'node', nodeId: end, x: n.x, z: n.z };
        }
        this.hoverDirty = true;
        break;
      }
      case 'survey': {
        if (!this.hoverEp) this.hover();
        const ep = this.hoverEp;
        if (!ep) break;
        if (!this.surveyStart) { this.surveyStart = ep; this.hoverDirty = true; this.renderPanel(true); break; }
        if (game.commissionSurvey(this.surveyStart, ep)) this.surveyStart = null;
        this.hoverDirty = true;
        this.renderPanel(true);
        break;
      }
      case 'commodities':
      case 'industry': {
        const p = gv.pickGround(x, y);
        if (p && this.moving) {
          const { id, upgrade } = this.moving;
          if (game.moveIndustry(id, p.x, p.z, this.placeRotAt(p.x, p.z), upgrade)) { this.setTool('inspect'); this.selection = { kind: 'industry', id }; this.renderPanel(true); }
        } else if (p) { const ind = game.buildIndustry(this.industryKind, p.x, p.z, this.placeRotAt(p.x, p.z)); if (ind) { this.selection = { kind: 'industry', id: ind.id }; } }
        this.hoverDirty = true;
        break;
      }
      case 'station': {
        if (this.movingStop !== null) {
          const id = this.movingStop;
          if (this.hoverEp && game.moveStation(id, this.hoverEp)) { this.setTool('inspect'); this.selection = { kind: 'station', id }; this.renderPanel(true); }
          this.hoverDirty = true;
          break;
        }
        if (this.hoverEp) game.buildStation(this.hoverEp, this.freightStop);
        this.hoverDirty = true;
        break;
      }
      case 'double': {
        const p = gv.pickGround(x, y);
        if (!p) break;
        const ep = game.net.nearestEdgePoint(p.x, p.z, this.snapRadius()) ?? this.nearestEdgeAny(p);
        if (ep && !ep.edge.double) game.upgradeEdge(ep.edge.id);
        this.hoverDirty = true;
        break;
      }
      case 'crossover': {
        const p = gv.pickGround(x, y);
        const ep = p && game.net.nearestEdgePoint(p.x, p.z, this.snapRadius());
        if (ep) {
          const q = ep.edge.pts[ep.index];
          if (game.buildCrossover({ kind: 'edge', edgeId: ep.edge.id, index: ep.index, x: q.x, z: q.z })) game.message('Crossover and signals added', 'good');
        }
        this.hoverDirty = true;
        break;
      }
      case 'bulldoze': {
        const p = gv.pickGround(x, y);
        if (!p) break;
        const xo = this.crossoverAt(p);
        if (xo) { game.removeCrossover(xo.id); this.hoverDirty = true; break; }
        const ep = game.net.nearestEdgePoint(p.x, p.z, this.snapRadius()) ?? this.nearestEdgeAny(p);
        if (ep) game.removeEdge(ep.edge.id);
        this.hoverDirty = true;
        break;
      }
    }
    this.renderPanel(true);
  }

  // ---------------------------------------------------------------- panel

  private panelAction(e: MouseEvent) {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn) return;
    if (btn.tagName === 'A') e.preventDefault();
    const act = btn.dataset.act!, id = Number(btn.dataset.id);
    const game = this.game;
    switch (act) {
      case 'new-train':
        this.routeDraft = []; this.routeFull = []; this.editingTrain = null;
        this.draftEngine = 'light'; this.draftCounts = {}; this.consistNote = ''; this.draftName = '';
        this.setTool('route');
        break;
      case 'pick-engine': {
        const eng = B.ENGINES[id];
        if (eng && eng.maxCars >= this.draftTotal()) { this.draftEngine = eng.id; this.consistNote = ''; }
        break;
      }
      case 'car-plus': case 'car-minus': {
        const ct = B.CAR_TYPES[id];
        if (!ct || (act === 'car-plus' && ct.year && game.year() < ct.year)) break;
        const total = this.draftTotal() + (act === 'car-plus' ? 1 : -1);
        if (total < 0) break;
        const cur = B.engineById(this.draftEngine);
        if (total > cur.maxCars) {
          const need = B.engineFor(total);
          if (!need) break;
          const extra = need.cost - cur.cost;
          this.draftEngine = need.id;
          this.consistNote = `Switched to the ${need.name} to pull ${total} cars (+${fmtMoney(extra)})`;
        } else this.consistNote = '';
        this.draftCounts[ct.id] = (this.draftCounts[ct.id] ?? 0) + (act === 'car-plus' ? 1 : -1);
        break;
      }
      case 'refit': {
        const t = game.trains.get(id);
        if (!t) break;
        const cur = t.pending ?? t;
        this.draftEngine = cur.engine;
        this.draftCounts = {};
        for (const c of cur.consist) this.draftCounts[c] = (this.draftCounts[c] ?? 0) + 1;
        this.consistNote = ''; this.draftName = t.name;
        this.selection = { kind: 'consist', id };
        break;
      }
      case 'apply-refit': {
        if (game.changeConsist(id, this.draftEngine, this.draftList())) { game.renameTrain(id, this.draftName); this.selection = { kind: 'train', id }; }
        break;
      }
      case 'pick-tunnel': { this.tunnels = id === 2 ? 'cut' : id === 1; this.saveTrackPrefs(); this.hoverDirty = true; break; }
      case 'pick-grade': { this.grade = id < 0 ? null : B.GRADE_TARGETS[id] ?? null; this.saveTrackPrefs(); this.hoverDirty = true; break; }
      case 'pick-route': game.pickSurveyRoute(id); break;
      case 'pick-svbridge': game.setSurveyBridge(id < 0 ? null : B.BRIDGE_TYPES[id]?.id ?? null); break;
      case 'survey-clear': game.clearSurvey(); break;
      case 'survey-build': game.hireBuilder(); break;
      case 'survey-lay': {
        // Lay Track, starting where the survey does.
        const sv = game.survey;
        if (!sv) break;
        this.setTool('track');
        this.trackStart = this.surveyFrom();
        this.hoverDirty = true;
        break;
      }
      case 'pick-stop': this.freightStop = id === 1; this.hoverDirty = true; break;
      case 'pick-bridge': { const bt = B.BRIDGE_TYPES[id]; if (bt) this.bridgeType = bt.id; this.saveTrackPrefs(); this.hoverDirty = true; break; }
      case 'upgrade-bridge': {
        const bt = B.BRIDGE_TYPES[Number(btn.dataset.bt)];
        if (bt) game.upgradeBridge(id, Number(btn.dataset.ix), bt.id);
        break;
      }
      case 'cancel-refit': this.selection = { kind: 'train', id }; break;
      case 'edit-route': {
        const t = game.trains.get(id);
        if (!t) break;
        this.routeDraft = t.stops.slice(); this.routeFull = t.stops.map((_, i) => !!t.waitFull[i]);
        this.editingTrain = id; this.insertAfter = null; this.draftName = t.name;
        this.setTool('route');
        break;
      }
      case 'save-route': {
        const tid = this.editingTrain;
        if (tid !== null && game.setRoute(tid, this.routeDraft, this.routeFull)) {
          game.renameTrain(tid, this.draftName);
          const t = game.trains.get(tid)!;
          game.message(`${t.name}: route updated${t.state === 'running' ? ' (after its current trip)' : ''}`, 'good');
          this.setTool('inspect'); this.selection = { kind: 'train', id: tid };
        }
        break;
      }
      case 'move-up': case 'move-down': {
        const d = this.routeDraft, j = act === 'move-up' ? id - 1 : id + 1;
        if (j < 0 || j >= d.length) break;
        [d[id], d[j]] = [d[j], d[id]];
        const f = this.routeFull;
        [f[id], f[j]] = [!!f[j], !!f[id]];
        if (this.insertAfter === id) this.insertAfter = j;
        break;
      }
      case 'toggle-full': this.routeFull[id] = !this.routeFull[id]; break;
      case 'train-full': {
        const t = game.trains.get(id);
        const ix = Number(btn.dataset.ix);
        if (t) game.setStopMode(id, ix, !t.waitFull[ix]);
        break;
      }
      case 'insert-here': this.insertAfter = this.insertAfter === id ? null : id; break;
      case 'buy': {
        const t = game.buyTrain(this.routeDraft, this.draftEngine, this.draftList(), this.routeFull, this.draftName);
        if (t) { this.setTool('inspect'); this.selection = { kind: 'train', id: t.id }; game.message(`${t.name} is on the line!`, 'good'); }
        break;
      }
      case 'cancel-route': {
        const tid = this.editingTrain;
        this.setTool('inspect');
        this.selection = tid !== null && game.trains.has(tid) ? { kind: 'train', id: tid } : { kind: 'trains' };
        break;
      }
      case 'drop-stop':
        this.routeDraft.splice(id, 1);
        this.routeFull.splice(id, 1);
        if (this.insertAfter !== null && this.insertAfter >= id) this.insertAfter = this.insertAfter > 0 ? this.insertAfter - 1 : null;
        break;
      case 'select-train': this.selection = { kind: 'train', id }; break;
      case 'select-station': this.selection = { kind: 'station', id }; break;
      case 'focus-town': this.focusTown(id); return;
      case 'follow': this.follow = this.follow === id ? null : id; break;
      case 'sell': {
        const t = game.trains.get(id);
        if (t && confirm(`Sell ${t.name} for ${fmtMoney(game.consistCost(t.engine, t.consist) * B.REFUND)}?`)) {
          game.sellTrain(id); this.selection = { kind: 'trains' }; if (this.follow === id) this.follow = null;
        }
        break;
      }
      case 'demolish-station': game.removeStation(id); this.selection = null; break;
      case 'cancel-move-stop': { const sid = this.movingStop; this.setTool('inspect'); if (sid !== null) this.selection = { kind: 'station', id: sid }; this.renderPanel(true); return; }
      case 'move-stop': this.setTool('station'); this.freightStop = true; this.movingStop = id; this.renderPanel(true); return;
      case 'add-platform': game.addPlatformTrack(id); break;
      case 'fare': game.setFare(id, Number(btn.dataset.ix)); break;
      case 'select-rival-station': this.selection = { kind: 'rivalStation', id }; break;
      case 'rivals': this.onRivals(); return;
      case 'close': this.selection = null; this.follow = null; break;
      case 'cancel-move': this.cancel(); break;
      case 'move-industry': case 'move-upgrade': {
        const ind = game.industries.get(id);
        if (!ind) break;
        this.setTool(isFarm(ind) ? 'commodities' : 'industry');
        this.moving = { id, upgrade: act === 'move-upgrade' };
        this.placeRot = ind.rot; this.fishTurn = 0;
        this.selection = null;
        this.hoverDirty = true;
        break;
      }
      case 'overhaul': game.overhaulEngine(id); break;
      case 'reverse-train': game.reverseTrain(id); break;
      case 'build-tram': game.buildTram(id, Number(btn.dataset.st)); break;
      case 'remove-tram': game.removeTram(id); break;
      case 'toggle-info': { const k = btn.dataset.key!; if (!this.infoOpen.delete(k)) this.infoOpen.add(k); break; }
      case 'pick-industry': this.moving = null; if (B.INDUSTRIES[id].makes) this.rawKind = B.INDUSTRIES[id].id; else this.townKind = B.INDUSTRIES[id].id; break;
      case 'select-industry': this.selection = { kind: 'industry', id }; break;
      case 'flow-span': this.flowSpan = btn.dataset.span as 'month' | 'year' | 'all'; break;
      case 'demolish-industry': {
        const ind = game.industries.get(id);
        if (ind && confirm(`Demolish the ${typeOf(ind).name.toLowerCase()}? Half its cost (${fmtMoney(builtCost(ind) * B.REFUND)}) comes back.`)) { game.removeIndustry(id); this.selection = null; }
        break;
      }
      case 'upgrade-industry': game.upgradeIndustry(id); break;
      case 'buy-land': {
        const sel = this.selection;
        if (sel?.kind === 'buy') game.buyLand(sel.tx, sel.tz);
        break;
      }
      case 'open-finance': this.hud.onFinance(); break;
      case 'build-at-deposit': { const it = B.INDUSTRIES[id]; if (it?.makes) { this.rawKind = it.id; this.setTool('commodities'); } break; }
    }
    this.renderPanel(true);
  }

  /** Show the Rivals report (set by main). */
  onRivals: () => void = () => {};

  private swatch(c: number) { return `<span class="swatch" style="background:#${c.toString(16).padStart(6, '0')}"></span>`; }

  /** A rival's train: whose it is, where it's going, what it carries and earns. */
  private rivalTrainHtml(id: number, close: string): string | null {
    const g = this.game, hit = g.rivals.trainById(id);
    if (!hit) return null;
    const { rival: r, train: t } = hit;
    const line = g.rivals.lineOf(r, t);
    const stName = (sid: number | null) => escapeHtml(sid !== null ? r.stations.get(sid)?.name ?? '?' : '?');
    const where = t.state === 'running' ? `Running to ${stName(t.target)}` : `At ${stName(t.at.station)}`;
    const mph = t.state === 'running' ? Math.round(t.v * B.DISPLAY_MPH) : 0;
    const fill = Math.min(1, t.pax / Math.max(1, t.capacity));
    const freight = t.freight.map((l) => `${B.CARGO[l.cargo].icon} ${Math.floor(l.n)} ${B.CARGO[l.cargo].units} for ${stName(l.to)}`).join('<br>');
    const here = t.state === 'running' ? t.target : t.at.station;
    const stops = (line?.stops ?? []).map((sid) => `<li class="${sid === here ? 'here' : ''} clickable" data-act="select-rival-station" data-id="${sid}"><span>${stName(sid)}</span></li>`).join('');
    return `${close}<h3>${this.swatch(r.color)}${escapeHtml(t.name)} ${help('rivals')}</h3>
      <p class="rv-owned">A train of <b>${escapeHtml(r.name)}</b>, a rival railroad.</p>
      <p><b>${where}</b></p>
      <dl><dt>Speed</dt><dd>${mph} mph</dd>
      <dt>Passengers</dt><dd>${Math.floor(t.pax)} / ${t.capacity}<span class="gauge"><i style="width:${(fill * 100).toFixed(0)}%" class="${fill >= 1 ? 'full' : ''}"></i></span></dd>
      ${freight ? `<dt>Freight</dt><dd>${freight}</dd>` : ''}
      <dt>Takings</dt><dd>${fmtMoney(t.lastMonth)} last month &middot; ${fmtMoney(t.earned)} in all</dd>
      <dt>Engine</dt><dd>${B.engineById(t.engine).name}</dd>
      <dt>Cars</dt><dd>${this.carsLabel(t.consist)}</dd></dl>
      <h4>Its line</h4><ol class="stops">${stops}</ol>
      <div class="row"><button class="btn" data-act="rivals">Rivals report</button></div>`;
  }

  /** A rival's station: its towns, who it's winning travellers from, its fare. */
  private rivalStationHtml(id: number, close: string): string | null {
    const g = this.game, hit = g.rivals.stationById(id);
    if (!hit) return null;
    const { rival: r, station: st } = hit;
    const towns = st.towns.map((tid) => g.world.towns[tid - 1]).filter(Boolean).map((t) => {
      const c = g.rivals.contest(t.id);
      const mine = c ? Math.round(c.player * 100) : 0;
      const theirs = c ? Math.round((c.rivals.find((x) => x.rival.id === r.id)?.share ?? 0) * 100) : 100;
      return `<li class="clickable" data-act="focus-town" data-id="${t.id}">📍 ${escapeHtml(t.name)} <small>${t.pop.toLocaleString('en-US')} &middot; ${c ? `${escapeHtml(r.short)} ${theirs}%, you ${mine}%` : `all ${escapeHtml(r.short)}`}</small></li>`;
    }).join('');
    const trains = [...r.trains.values()].filter((t) => g.rivals.lineOf(r, t)?.stops.includes(st.id));
    return `${close}<h3>${this.swatch(r.color)}${escapeHtml(st.name)} ${help('rivals')}</h3>
      <p class="rv-owned">A station of <b>${escapeHtml(r.name)}</b>, a rival railroad.</p>
      <dl><dt>Waiting</dt><dd>${Math.floor(st.waiting)} passengers</dd>
      <dt>Fares</dt><dd>${st.fare ? `<span class="neg">cut ${Math.round((1 - B.FARE_LEVELS[st.fare]) * 100)}%</span> to win travellers` : 'standard'}</dd>
      <dt>Trains calling</dt><dd>${trains.length}</dd></dl>
      <h4>Towns served</h4><ul class="list plain">${towns || '<li class="muted">None</li>'}</ul>
      <div class="row"><button class="btn" data-act="rivals">Rivals report</button></div>`;
  }

  /** On a passenger station in a town a rival also serves: who has how many of its travellers, and a fare cut to fight back. */
  private competitionHtml(st: Station): string {
    const g = this.game;
    const towns = st.towns.map((id) => ({ id, c: g.rivals.contest(id) })).filter((x) => x.c);
    if (!towns.length) return '';
    const rows = towns.map(({ id, c }) => {
      const t = g.world.towns[id - 1];
      const bar = `<span class="rv-bar"><i style="width:${Math.round(c!.player * 100)}%;background:var(--green)"></i>${c!.rivals.map((x) => `<i style="width:${Math.round(x.share * 100)}%;background:#${x.rival.color.toString(16).padStart(6, '0')}" title="${escapeHtml(x.rival.name)}"></i>`).join('')}</span>`;
      return `<dt>${escapeHtml(t.name)}</dt><dd>${bar}<small>you ${Math.round(c!.player * 100)}%${c!.rivals.map((x) => ` &middot; ${escapeHtml(x.rival.short)} ${Math.round(x.share * 100)}%`).join('')}</small></dd>`;
    }).join('');
    const level = st.fare ?? 0;
    const labels = ['Standard', 'Cut 15%', 'Cut 30%'];
    const btns = B.FARE_LEVELS.map((_, i) => `<button class="fin-tab${i === level ? ' on' : ''}" data-act="fare" data-id="${st.id}" data-ix="${i}" ${i === level ? 'aria-pressed="true"' : ''}>${labels[i] ?? `Level ${i}`}</button>`).join('');
    return `<h4>Competition ${help('rivals#compete')}</h4>
      <dl>${rows}</dl>
      <div class="fin-tabs rv-fares" role="group" aria-label="Fares here">${btns}</div>
      <p class="muted small">Travellers split between railroads by how many trains call, how fast and punctual they are, and the fare. A cut wins riders here, but everyone boarding here pays that much less.</p>`;
  }

  /** In a town's panel: rival railroads serving it too. */
  private townRivalsHtml(townId: number): string {
    const g = this.game, c = g.rivals.contest(townId);
    const sts = g.rivals.list.flatMap((r) => [...r.stations.values()].filter((s) => s.towns.includes(townId)).map((s) => ({ r, s })));
    if (!sts.length) return '';
    return `<h4>Rival railroads ${help('rivals')}</h4><ul class="list plain">${sts.map(({ r, s }) => {
      const share = c ? c.rivals.find((x) => x.rival.id === r.id)?.share : 1;
      return `<li class="clickable" data-act="select-rival-station" data-id="${s.id}">${this.swatch(r.color)}${escapeHtml(s.name)} <small>${share !== undefined ? `${Math.round(share * 100)}% of travellers` : ''}</small></li>`;
    }).join('')}</ul>${c ? `<p class="small">You carry <b>${Math.round(c.player * 100)}%</b> of its travellers.</p>` : ''}`;
  }

  private renderPanel(force: boolean) {
    if (!force && this.hud.panelPressed) return;
    if (!force && (document.activeElement as HTMLElement | null)?.dataset?.field === 'train-name') return;
    const html = this.panelHtml();
    this.hud.showPanel(html);
    const k = this.selection?.kind;
    this.hud.setTrainsActive(this.tool === 'route' || (this.tool === 'inspect' && (k === 'trains' || k === 'train' || k === 'consist')));
    this.updateRouteOverlay();
    // Ring + town highlight for the selected station.
    if (this.tool === 'inspect') {
      const sel = this.selection;
      if (sel?.kind === 'station') {
        const st = this.game.stations.get(sel.id);
        if (st) { this.gv.setRing(st.x, st.z, st.freight ? B.STOP_REACH : B.CATCHMENT); this.gv.refreshTownLabels(new Set(st.towns)); }
      } else if (force) { this.gv.setRing(null); this.gv.refreshTownLabels(); }
    }
  }

  /** The train's name, to type over: blank keeps the name shown greyed out. */
  private nameField(placeholder: string): string {
    return `<label class="name-field"><span>Name</span><input type="text" data-field="train-name" maxlength="${B.TRAIN_NAME_MAX}" spellcheck="false" autocomplete="off"
      value="${escapeHtml(this.draftName)}" placeholder="${escapeHtml(placeholder)}"></label>`;
  }

  /** Which way what's being placed would stand: as turned with [ and ] (a fishery from facing the water). */
  private placeRotAt(x: number, z: number): number {
    if (this.industryKind !== 'fishery') return this.placeRot;
    const w = towardWater(this.game.world, x, z);
    return Math.atan2(-w.z, w.x) + this.fishTurn;
  }

  private draftTotal() { return Object.values(this.draftCounts).reduce((a, b) => a + b, 0); }
  private draftList(): string[] {
    const out: string[] = [];
    for (const ct of B.CAR_TYPES) for (let i = 0; i < (this.draftCounts[ct.id] ?? 0); i++) out.push(ct.id);
    return out;
  }
  private carsLabel(consist: string[]) {
    return B.CAR_TYPES.map((ct) => [ct, consist.filter((c) => c === ct.id).length] as const)
      .filter(([, n]) => n > 0).map(([ct, n]) => `${n} &times; ${ct.name.toLowerCase()}`).join(', ');
  }

  /** One line on a farm or plant for a station's list: what's waiting, or what it takes. */
  private industryNote(i: Industry): string {
    const c = B.CARGO[cargoOf(i)], ty = typeOf(i);
    if (isFarm(i)) return `${Math.floor(i.stock)} ${c.units} waiting`;
    const takes = [c.name, ...Object.keys(ty.alsoTakes ?? {}).map((k) => B.CARGO[k as B.Cargo].name)].join(' and ').toLowerCase();
    const prod = ty.product ?? 'food';
    return `takes ${takes}${B.shipped(prod) && (i.out ?? 0) >= 1 ? ` &middot; ${Math.floor(i.out ?? 0)} ${B.PRODUCTS[prod].units} of ${prod} waiting` : ''}`;
  }

  /** A town's energy last month: the share of its needs met by gas and by power. */
  /** The goods towns buy, as far as they're about yet (steel and lamp oil once there are mills and refineries). */
  private markets(): typeof MARKETS {
    const y = this.game.year();
    return MARKETS.filter((g) => (g !== 'lampoil' || y >= B.industryById('refinery').year!) && (g !== 'steel' || y >= B.industryById('steelmill').year!));
  }

  private energyLabel(t: Town): string {
    const e = t.energy;
    const lamp = e?.lamp ?? 0, y = this.game.year();
    if (!e || e.gas + e.power + lamp < 0.005) return `<span class="muted">none: a gasworks${y >= B.industryById('power').year! ? ' or power station' : ''} in town${y >= B.industryById('refinery').year! ? ', or lamp oil by train,' : ''} would light it</span>`;
    const parts = [e.power > 0.005 ? `power ${Math.round(e.power * 100)}%` : '', e.gas > 0.005 ? `gas ${Math.round(e.gas * 100)}%` : '', lamp > 0.005 ? `lamp oil ${Math.round(lamp * 100)}%` : ''].filter(Boolean);
    const all = Math.min(1, e.gas + e.power + lamp);
    return `${Math.round(all * 100)}% of what it uses <small class="muted">${parts.join(', ')}</small>${all > 0.2 ? ' <small class="good">growing faster</small>' : ''}`;
  }

  private jobsLabel(t: Town): string {
    const jobs = t.jobs ?? 0;
    if (!jobs) return '<span class="muted">none yet: busy plants here, and farms, mines and wells nearby, hire workers</span>';
    const open = Math.max(0, jobs - (t.hired ?? 0));
    const r = (n: number) => Math.round(n).toLocaleString('en-US');
    const note = !open ? '<small class="muted">all filled</small>'
      : (t.fed ?? 0) < B.JOB_FED_FULL ? '<small class="good">workers moving in</small> <small class="muted">(faster if fed)</small>'
      : '<small class="good">workers moving in</small>';
    return `${r(jobs)} at plants and farms${open ? `, ${r(open)} open` : ''} ${note}`;
  }

  private fedLabel(fed: number | undefined): string {
    if (!fed) return '<span class="muted">none from your plants or trains</span>';
    const pct = Math.round(fed * 100);
    return `${pct}% of what it eats${fed > 1.02 ? ' <small class="good">food to spare: growing faster</small>' : fed > 0.4 ? ' <small class="good">growing</small>' : ' <small class="muted">not enough to grow</small>'}`;
  }

  /** Freight aboard a train, by cargo. */
  private freightRows(t: Train): string {
    const out: string[] = [];
    for (const cargo of B.CARGOS) {
      // Its cars built for it and the general cars set to it now.
      const cap = this.game.freightCap(t, cargo, false);
      if (!cap) continue;
      const n = this.game.aboard(t, cargo), c = B.CARGO[cargo], f = Math.min(1, n / cap);
      const where = this.game.routeTakes(t, cargo) ? '' : `<br><small class="err">Nowhere on its route takes ${c.name.toLowerCase()}: ${B.RAW.includes(cargo) ? `add a stop serving a ${B.INDUSTRIES.filter((it) => it.takes === cargo || it.alsoTakes?.[cargo] !== undefined).map((it) => it.name.toLowerCase()).join(' or ')}${['fish', 'produce', 'timber', 'coal'].includes(cargo) ? ', or a town' : ''}` : 'add a station in another town'}</small>`;
      out.push(`<dt>${c.icon} ${c.name}</dt><dd>${Math.floor(n)} / ${cap} ${c.units}<span class="gauge"><i style="width:${(f * 100).toFixed(0)}%" class="${f >= 1 ? 'full' : ''}"></i></span>${where}</dd>`);
    }
    // General cars still empty: what they'll take.
    for (const g of B.carGroups(t.consist)) {
      const ct = B.carById(g.id);
      if (!ct.carries) continue;
      const empty = t.consist.filter((id, i) => id === g.id && !(t.carLoad?.[i])).length;
      if (!empty) continue;
      const kinds = (Object.keys(ct.carries) as B.Cargo[]);
      const none = kinds.every((k) => !this.game.routeTakes(t, k));
      out.push(`<dt>${ct.icon ?? ''} ${ct.name}s</dt><dd>${empty} of ${g.n} empty <small class="muted">take ${this.orList(kinds.map((k) => B.CARGO[k].name.toLowerCase()))}</small>${none ? `<br><small class="err">Nowhere on its route takes any of them</small>` : ''}</dd>`);
    }
    return out.join('');
  }

  /** A train in a station's list, with icons of what it brings there. */
  private stoppingHtml(t: Train, st: Station): string {
    const brings = this.game.trainBrings(t, st);
    const name = (k: B.Cargo | 'pax') => (k === 'pax' ? 'passengers' : B.CARGO[k].name.toLowerCase());
    const icons = brings.length
      ? ` <span class="brings" title="Brings ${escapeHtml(this.orList(brings.map(name)))} here">${brings.map((k) => (k === 'pax' ? B.PAX_ICON : B.CARGO[k].icon)).join(' ')}</span>`
      : '';
    return `<li class="clickable" data-act="select-train" data-id="${t.id}"><span>${escapeHtml(t.name)}${icons}</span></li>`;
  }

  /** Stopped out on the line (held at a signal, or deadlocked): back it up to the station it last left. */
  /** A train's running costs: last month's (or an estimate), standing and by the mile. */
  private runningCostRows(t: Train): string {
    const g = this.game, k = g.costScale(), e = B.engineById(t.engine), w = B.engineWear(g.engineAge(t));
    const fixed = (e.upkeep * w + t.consist.reduce((a, c) => a + B.carById(c).upkeep, 0)) * k;
    const perMile = (e.perMile * w + B.CAR_PER_MILE * t.consist.length) * k;
    const last = t.lastRun;
    return `<dt>Running costs</dt><dd>${last ? `${fmtMoney(last.cost)} last month` : `~${fmtMoney(g.trainUpkeep(t))}/mo`}<small>${fmtMoney(fixed)} a month + ${fmtMoney(perMile)} a mile${last ? ` &middot; ran ${Math.round(last.miles)} mi` : ''}</small></dd>`;
  }

  /** The engine's age and wear, and the overhaul that renews it. */
  private engineCareHtml(t: Train): string {
    const g = this.game, age = g.engineAge(t), w = B.engineWear(age), p = B.breakdownChance(age);
    const state = age < B.ENGINE_WEAR_FROM ? 'in good order' : w < 1.25 ? 'showing its age' : w < 1.6 ? 'worn' : 'badly worn';
    const effects = [w > 1.005 ? `running costs +${Math.round((w - 1) * 100)}%` : '', p > 0 ? `a ${Math.round(p * 100)}% chance of breaking down at each stop` : ''].filter(Boolean).join(', ');
    const cost = g.overhaulCost(t), busy = t.overhaul || !!t.shop;
    const btn = age >= 1 ? `<div class="row"><button class="btn" data-act="overhaul" data-id="${t.id}" ${busy || cost > g.money ? 'disabled' : ''} title="As good as new: ${B.OVERHAUL_DAYS} days in the shops at ${t.state === 'loading' ? 'this' : 'its next'} station">${t.overhaul ? 'Overhaul booked for the next station' : t.shop?.why === 'overhaul' ? 'In the shops for an overhaul' : `Overhaul engine &middot; ${fmtMoney(cost)}`}</button></div>` : '';
    const c = g.engineCondition(t);
    const repairs = t.breakdowns ? ` It has broken down ${t.breakdowns} time${t.breakdowns === 1 ? '' : 's'}, costing ${fmtMoney(t.repairs ?? 0)} in repairs.` : '';
    return `<p class="small engine-age"><i class="cond ${c.level}" title="${escapeHtml(c.label)}"></i>Engine ${Math.floor(age)} year${Math.floor(age) === 1 ? '' : 's'} old, ${state}${effects ? `: ${effects}` : ''}.${repairs} ${helpText('trains#wear', 'Why?')}</p>${btn}`;
  }

  private reverseHtml(t: Train): string {
    if (t.state !== 'running' || t.waitSince === null || t.pushing || t.at.station === null || t.at.station === t.target) return '';
    const st = this.game.stations.get(t.at.station);
    if (!st) return '';
    return `<div class="row"><button class="btn" data-act="reverse-train" data-id="${t.id}" title="The engine pushes it back the way it came; it carries on to its next stop once the way is clear">&#8630; Back up to ${escapeHtml(st.name)}</button>${helpText('traffic#jams', 'Why is it stuck?')}</div>`;
  }

  /** A mine's aerial tramway: the one it has, or the freight stops it could string one down to. */
  private tramHtml(ind: Industry): string {
    if (!typeOf(ind).tram) return '';
    const g = this.game, c = B.CARGO[cargoOf(ind)].name.toLowerCase();
    const to = ind.tram && g.stations.get(ind.tram.stationId);
    const opts = g.tramOptions(ind).slice(0, 3);
    const btns = opts.map((o) => `<button class="btn" data-act="build-tram" data-id="${ind.id}" data-st="${o.st.id}" ${o.plan.cost > g.money ? 'disabled' : ''}>${ind.tram ? 'Move it to' : 'Tramway to'} ${escapeHtml(o.st.name)} &middot; ${o.plan.len.toFixed(1)} mi &middot; ${fmtMoney(o.plan.cost)}</button>`).join('');
    if (to) return `<h4>Aerial tramway ${help('freight-sources#tramways')}</h4>
      <p class="small">Buckets carry the ${c} ${ind.tram!.len.toFixed(1)} mi ${ind.tram!.drop >= 0 ? 'down' : 'across'} to <span class="clickable" data-act="select-station" data-id="${to.id}">${escapeHtml(to.name)}</span>, where it loads as if the mine stood by the track. <span class="muted">${fmtMoney(Math.round(ind.tram!.len * B.TRAM_UPKEEP))} a month.</span></p>
      <div class="row wrap">${btns}<button class="btn danger" data-act="remove-tram" data-id="${ind.id}">Take it down</button></div>`;
    const now = g.stationsFor(ind);
    return `<h4>Aerial tramway ${help('freight-sources#tramways')}</h4>
      <p class="small muted">${now.length ? `It already loads at ${now.map((x) => escapeHtml(x.name)).join(', ')}. ` : 'No track can climb up here? '}String a cable of ore buckets down to a freight stop up to ${B.TRAM_MAX} mi away${opts.length ? '' : ': none in reach yet, so build one on a line below first'}. ${fmtMoney(Math.round(B.TRAM_UPKEEP))} a month a mile.</p>
      ${opts.length ? `<div class="row wrap">${btns}</div>` : ''}`;
  }

  /** A fed farm's neighbours (a hog farm by a grain farm or a dairy), or what it is missing. */
  private feedNote(ind: { kind: B.IndustryKind; x: number; z: number; level?: number; id?: number }): string {
    const feed = B.industryById(ind.kind).feed;
    if (!feed) return '';
    const fb = this.game.feedBonus(ind);
    const have = fb.from.map((o) => `+${Math.round(feed[o.kind]! * 100)}% fed from the ${typeOf(o).name.toLowerCase()}`);
    const miss = (Object.keys(feed) as B.IndustryKind[]).filter((k) => !fb.from.some((o) => o.kind === k))
      .map((k) => `a ${B.industryById(k).name.toLowerCase()} within ${B.FEED_RANGE} mi would add ${Math.round(feed[k]! * 100)}%`);
    return `<br><small>${[...have.map((h) => `<span class="good">${h}</span>`), ...miss.map((m) => `<span class="muted">${m}</span>`)].join(' &middot; ')}</small>`;
  }

  /** A freight stop: what it loads, and the trains that call. */
  /** Platform tracks at a double-track station (passenger or freight), and how to get them on single track. */
  private platformHtml(st: Station): string {
    const g = this.game;
    if (!g.stationDouble(st)) return `<p class="muted small">Single-track ${st.freight ? 'stop' : 'station'}: trains pass in its loop. Double the track here (Tracks &rsaquo; Double Track) for two platforms, then add more. ${helpText('double#platforms', 'How?')}</p>`;
    const n = g.stationTracks(st), cost = g.platformTrackCost(st);
    return `<dl><dt>Platform tracks</dt><dd>${n} of ${B.MAX_PLATFORM_TRACKS}</dd></dl>
      ${n < B.MAX_PLATFORM_TRACKS ? `<div class="row"><button class="btn" data-act="add-platform" data-id="${st.id}" ${cost > g.money ? 'disabled' : ''}>Add platform track (${fmtMoney(cost)})</button></div>
      <p class="muted small">More platforms let more trains stand here at once, so they don't queue outside or jam.</p>` : ''}`;
  }

  private freightStopHtml(st: Station): string {
    const g = this.game;
    const inds = g.industriesAt(st);
    const trains = [...g.trains.values()].filter((t) => t.stops.includes(st.id))
      .map((t) => this.stoppingHtml(t, st)).join('');
    const kind = g.stopKind(st);
    const what = kind === 'grain' ? 'Grain elevator' : kind === 'livestock' ? 'Stock pens' : kind === 'both' ? 'Grain elevator and stock pens' : kind === 'fish' ? 'Fish house' : kind === 'coal' ? 'Coal tipple' : kind === 'timber' ? 'Log dock' : 'Goods dock';
    return `<h3>${escapeHtml(st.name)} ${help('freight-stops')}</h3>
      <p class="muted">${what}: a freight stop. Trains load and unload freight here; no passengers.</p>
      <h4>Businesses served</h4>
      ${inds.length ? `<ul class="list plain">${inds.map((i) => {
        const c = B.CARGO[cargoOf(i)];
        const via = g.nextDoor(st, i);
        const note = this.industryNote(i) + (via ? ` &middot; next door to the ${typeOf(via).name.toLowerCase()}` : '');
        return `<li class="clickable" data-act="select-industry" data-id="${i.id}">${typeOf(i).icon} ${typeOf(i).name} <small>${note}</small></li>`;
      }).join('')}</ul>` : `<p class="muted small">None yet. Build a farm, mine or logging camp (or a plant) within ${B.STOP_REACH} mi.</p>`}
      ${this.platformHtml(st)}
      <h4>Trains stopping</h4><ul class="list plain">${trains || '<li class="muted">None. Add this stop to a train\'s route, with freight cars to match.</li>'}</ul>
      <div class="row"><button class="btn" data-act="move-stop" data-id="${st.id}">Move along the track &middot; ${fmtMoney(this.game.stopMoveCost(st))}</button><button class="btn danger" data-act="demolish-station" data-id="${st.id}">Demolish</button></div>`;
  }

  /**
   * The months the "where it went" figures cover, added up, with the switch between them: last
   * month, the past twelve, or since it opened.
   */
  private flowHtml(ind: Industry): { rec: MonthRecord | undefined; whose: string; tabs: string; none: string } {
    const h = ind.history, n = h.length, all = ind.months ?? n;
    const span = this.flowSpan;
    const rec = !n ? undefined : span === 'month' ? h[n - 1] : span === 'year' ? sumMonths(h.slice(-12)) : (ind.total ?? sumMonths(h));
    const months = span === 'month' ? 1 : span === 'year' ? Math.min(12, n) : all;
    const whose = span === 'month' ? "last month's" : span === 'year' ? "the past year's" : 'all its';
    const tab = (k: typeof span, label: string) => `<button class="fin-tab${span === k ? ' on' : ''}" data-act="flow-span" data-span="${k}">${label}</button>`;
    const note = span === 'month' ? '' : span === 'all' || months < 12 ? `${months} month${months === 1 ? '' : 's'}${span === 'all' ? '' : ' so far'}` : '';
    const tabs = n ? `<div class="flow-tabs"><span class="fin-tabs" role="group" aria-label="Period">${tab('month', 'Last month')}${tab('year', '12 months')}${tab('all', 'All time')}</span>${note ? `<small class="muted">${note}</small>` : ''}</div>` : '';
    return { rec, whose, tabs, none: '<p class="muted small">Its first month is under way.</p>' };
  }

  /** A farm or plant: what it does, how it is doing, where its goods go. */
  private industryHtml(ind: Industry): string {
    if (isVenue(ind)) return this.venueHtml(ind);
    if (isCivic(ind)) return this.civicHtml(ind);
    const g = this.game, ty = typeOf(ind), c = B.CARGO[cargoOf(ind)], st = status(ind);
    const last = ind.history[ind.history.length - 1];
    const r = (n: number) => Math.round(n).toLocaleString('en-US');
    const stations = g.stationsFor(ind);
    const served = stations.length
      ? stations.map((s) => `<span class="clickable" data-act="select-station" data-id="${s.id}">${escapeHtml(s.name)}</span>`).join(', ')
      : `<span class="muted">none yet: build a freight stop by it, or a station within ${B.FREIGHT_REACH.toFixed(0)} mi</span>`;
    const profit = (ind.lastIncome ?? ind.income) - (ind.lastCosts ?? ind.costs);
    const money = `<dt>Last month</dt><dd>${ind.lastIncome === undefined ? '<span class="muted">first month</span>' : `${profit >= 0 ? '' : '&minus;'}${fmtMoney(Math.abs(profit))} <small class="muted">${fmtMoney(ind.lastIncome ?? 0)} in &middot; ${fmtMoney(ind.lastCosts ?? 0)} out</small>`}</dd>`;
    if (isFarm(ind)) {
      const buyer = g.roadBuyer(ind);
      const verb = ({ coalmine: 'Digs', logging: 'Cuts', fishery: 'Lands', ranch: 'Raises', hogfarm: 'Raises', oilwell: 'Pumps', ironmine: 'Digs', dairy: 'Produces' } as Record<string, string>)[ind.kind] ?? 'Grows';
      const fl = this.flowHtml(ind), f = fl.rec;
      const split = f ? (() => {
        const tot = Math.max(1, f.rail + f.road + f.local);
        return `<div class="split"><i class="rail" style="width:${(f.rail / tot) * 100}%"></i><i class="road" style="width:${(f.road / tot) * 100}%"></i><i class="local" style="width:${(f.local / tot) * 100}%"></i></div>
          <p class="small"><span class="key rail"></span>by train ${r(f.rail)} &middot; <span class="key road"></span>by wagon ${r(f.road)} &middot; <span class="key local"></span>sold off cheap ${r(f.local)}</p>`;
      })() : fl.none;
      return `<h3>${ty.icon} ${ty.name} ${help(`freight-sources#${ind.kind}`)}</h3>
        <p class="tone-${st.tone}"><b>${st.label}</b></p>
        <dl><dt>${verb}</dt><dd>${r(g.farmRate(ind))} ${c.units} a month${this.levelTag(ind)}${this.feedNote(ind)}</dd>
        <dt>Waiting for a train</dt><dd>${r(ind.stock)} ${c.units} <small class="muted">(stores ${r(ind.rate * B.FARM_STORE_MONTHS)})</small></dd>
        <dt>Workers</dt><dd>~${r(g.jobsAt(ind))} <small class="muted">living in ${escapeHtml(g.nearestTown(ind.x, ind.z)?.name ?? 'the nearest town')}</small></dd>
        <dt>Station</dt><dd>${served}</dd>
        ${ty.nearTown ? (() => { const m = g.gardenTown(ind); return `<dt>Market</dt><dd>${m ? `up to ${Math.round(B.GARDEN_LOCAL * 100)}% by cart to ${escapeHtml(m.name)} <small class="muted">(what it still wants to eat)</small>` : '<span class="muted">no town close enough</span>'}</dd>`; })() : ''}
        <dt>By road</dt><dd>${buyer ? `${Math.round((B.ROAD_SHARE + (B.ROAD_SHARE_FAR - B.ROAD_SHARE) * buyer.dist / B.ROAD_RANGE) * 100)}% to ${escapeHtml(g2town(g, buyer.plant))}, ${buyer.dist.toFixed(0)} mi` : '<span class="muted">no plant in reach</span>'}</dd>
        ${ind.lift ? `<dt>Funicular</dt><dd>${ind.lift.len.toFixed(1)} mi up from the wharf <small class="muted">${fmtMoney(Math.round(ind.lift.len * B.LIFT_UPKEEP))} a month</small></dd>` : ''}
        ${money}</dl>
        ${fl.tabs}<h4>Where ${fl.whose} ${c.name.toLowerCase()} went</h4>${split}
        <p class="muted small">${ty.blurb} What a train doesn't collect and wagons can't take is stored, then sold off locally for ${Math.round(B.LOCAL_SALE * 100)}% of its worth.</p>
        ${this.tramHtml(ind)}
        ${(ind.level ?? 1) >= B.maxLevel(ind.kind) ? '' : this.upgradeHtml(ind, `Twice the size: it ${verb.toLowerCase()} ${r(ind.rate * B.PLANT_UPGRADE_FACTOR)} ${c.units} a month, and stores twice as much.`)}
        ${this.ownRow(ind)}`;
    }
    const town = ind.town !== undefined ? g.world.towns[ind.town - 1] : undefined;
    const busy = Math.round(ind.use * 100);
    const prod = ty.product ?? 'food', P = B.PRODUCTS[prod], per = ty.yield ?? 1;
    const energy = B.isEnergy(prod), lname = P.name.toLowerCase();
    const suppliers = c.name === 'Coal' ? 'local pits' : c.name === 'Timber' ? 'local woodcutters' : cargoOf(ind) === 'oil' ? 'local wells' : cargoOf(ind) === 'ore' ? 'local diggings' : 'local farmers';
    const fl = this.flowHtml(ind), f = fl.rec;
    const split = f ? (() => {
      const tot = Math.max(1, f.rail + f.road + f.local);
      return `<div class="split"><i class="rail" style="width:${(f.rail / tot) * 100}%"></i><i class="road" style="width:${(f.road / tot) * 100}%"></i><i class="local" style="width:${(f.local / tot) * 100}%"></i></div>
        <p class="small"><span class="key rail"></span>by train ${r(f.rail)} &middot; <span class="key road"></span>by wagon ${r(f.road)} &middot; <span class="key local"></span>${suppliers} ${r(f.local)}</p>`;
    })() : fl.none;
    // Other inputs (fish at a packing plant), and what each input made.
    const sides = Object.keys(ty.alsoTakes ?? {}) as B.Cargo[];
    const products = last && ty.products ? (() => {
      const sideEq = sides.reduce((a, sc) => a + (last.side?.[sc]?.used ?? 0) * (ty.alsoTakes![sc] ?? 0), 0);
      const rows = [[ty.takes!, Math.max(0, last.made - sideEq)] as const, ...sides.map((sc) => [sc, (last.side?.[sc]?.used ?? 0) * (ty.alsoTakes![sc] ?? 0)] as const)]
        .filter(([k]) => ty.products![k]).map(([k, eq]) => `${ty.products![k]} ${r(eq * per)}`);
      return rows.length > 1 ? `<br><small class="muted">${rows.join(' &middot; ')}</small>` : '';
    })() : '';
    const where = town ? escapeHtml(town.name) : 'the town';
    const outSplit = energy ? '' : f ? (() => {
      const e = f.eaten ?? 0, sh = f.shipped ?? 0, gl = f.glut ?? 0, tot = Math.max(1, e + sh + gl);
      return `<div class="split"><i class="eaten" style="width:${(e / tot) * 100}%"></i><i class="rail" style="width:${(sh / tot) * 100}%"></i><i class="local" style="width:${(gl / tot) * 100}%"></i></div>
        <p class="small"><span class="key eaten"></span>${prod === 'food' ? 'eaten' : 'sold'} in town ${r(e)} &middot; <span class="key rail"></span>by train ${r(sh)} &middot; <span class="key local"></span>sold off cheap ${r(gl)}</p>
        <p class="muted small">So far this month: ${prod === 'food' ? 'eaten' : 'sold'} in town ${r(Math.max(0, ind.month.eaten ?? 0))} &middot; by train ${r(ind.month.shipped ?? 0)} &middot; sold off cheap ${r(ind.month.glut ?? 0)}</p>`;
    })() : fl.none;
    const car = B.shipped(prod) ? B.carFor(prod).name.toLowerCase() : '';
    const about = prod === 'food'
      ? `Its food feeds ${where} first, with up to ${Math.round((B.FOOD_KEEP - 1) * 100)}% more kept to spare: a well-fed town grows, a little faster with food to spare. What the town doesn't keep waits for a ${car} to carry it to another town on the line (full price, and it feeds that town too), or sells for ${Math.round(B.FOOD_GLUT * 100)}% once the store is full. A food car waiting here can also buy some of the town's own share (down to ${Math.round(B.FOOD_FLOOR * 100)}% of what it eats), so it fills; the town then grows more slowly.`
      : prod === 'lampoil'
        ? `${where} buys up to ${Math.round(B.LOCAL_GOODS_SHARE * 100)}% of its lamp oil, for the lighting its gas and power don't give it; the rest waits for a ${car} to carry it to other towns on the line, where it lights them as gas does (with gas, up to ${Math.round(B.GAS_SHARE * 100)}% of a town's energy) and helps them grow. If none comes and the store fills, ${where} buys that too, and any it can't use sells for ${Math.round(B.FOOD_GLUT * 100)}%.`
      : prod === 'furniture' || prod === 'steel'
        ? `${where} buys up to ${Math.round(B.LOCAL_GOODS_SHARE * 100)}% of what it makes${prod === 'steel' ? ' to build with' : ''}; the rest waits for a ${car} to carry it to other towns on the line (full price). If none comes and the store fills, ${where} buys that too, and any it can't use sells for ${Math.round(B.FOOD_GLUT * 100)}%.`
        : `It burns only what ${where} uses: ${prod === 'gas' ? `gas can meet up to ${Math.round(B.GAS_SHARE * 100)}% of a town's energy (a power station, from ${B.industryById('power').year}, can meet all of it)` : 'power can meet all of a town\'s energy, and a gasworks makes up any shortfall'}. A lit town grows faster, and wants more as it grows.`;
    return `<h3>${ty.icon} ${ty.name} ${help(`plants#${ind.kind}`)}</h3>
      <p class="tone-${st.tone}"><b>${st.label}</b>${town ? ` &middot; ${escapeHtml(town.name)}` : ''}</p>
      <dl><dt>Takes</dt><dd>${[ty.takes!, ...sides].map((k) => {
        const makers = B.INDUSTRIES.filter((it) => it.makes === k);
        return `${B.CARGO[k].icon} ${B.CARGO[k].name} <small class="muted">from ${makers.map((it) => `${it.name.toLowerCase()}s ${it.icon}`).join(' or ')}<br>by ${B.carsFor(k).map((ct) => ct.name.toLowerCase()).join(' or ')}</small>`;
      }).join('<br>')}</dd>
      <dt>Capacity</dt><dd>${r(ind.rate)} ${c.units} a month${this.levelTag(ind)}${ind.rate > baseRate(ind) + 0.5 ? ` <small class="good">grown from ${r(baseRate(ind))}</small>` : ''}${sides.map((sc) => `<br><small class="muted">a ${B.CARGO[sc].unit} of ${B.CARGO[sc].name.toLowerCase()} counts as ${ty.alsoTakes![sc]} ${ty.alsoTakes![sc] === 1 ? c.unit : c.units} of ${c.name.toLowerCase()}</small>`).join('')}</dd>
      <dt>${energy ? 'Meeting demand' : 'Busy'}</dt><dd>${busy}%<span class="gauge"><i style="width:${busy}%" class="${busy >= B.PLANT_BUSY * 100 ? 'full' : ''}"></i></span></dd>
      <dt>${P.name} made</dt><dd>${last ? `${r(last.made * per)} ${P.units} a month` : '&ndash;'}${products}</dd>
      <dt>In store</dt><dd>${r(ind.stock)} ${c.units}${sides.map((sc) => ` &middot; ${r(ind.extra?.[sc] ?? 0)} ${B.CARGO[sc].units} of ${B.CARGO[sc].name.toLowerCase()}`).join('')}</dd>
      ${B.shipped(prod) ? `<dt>${P.name} waiting</dt><dd>${r(ind.out ?? 0)} ${P.units} <small class="muted">for a ${car}</small></dd>` : ''}
      <dt>Workers</dt><dd>~${r(g.jobsAt(ind))} <small class="muted">of ${r(upkeepOf(ind) * B.JOBS_PER_UPKEEP)} when fully busy</small></dd>
      <dt>Station</dt><dd>${served}</dd>
      ${town ? `<dt>${escapeHtml(town.name)}</dt><dd>${energy ? this.energyLabel(town) : prod === 'food' ? this.fedLabel(town.fed) : `wants ${r(g.townWant(town, prod))} ${P.units} a month${B.shipped(prod) ? ` <small class="muted">(gets up to ${Math.round(B.LOCAL_GOODS_SHARE * 100)}% of what's made)</small>` : ''}`}</dd>` : ''}
      ${money}</dl>
      ${fl.tabs}<h4>Where ${fl.whose} ${c.name.toLowerCase()} came from</h4>${split}
      ${sides.map((sc) => {
        const sd = f?.side?.[sc], tot = Math.max(1, (sd?.rail ?? 0) + (sd?.road ?? 0));
        return `<h4>Where ${fl.whose} ${B.CARGO[sc].name.toLowerCase()} came from</h4>${sd && sd.rail + sd.road > 0
          ? `<div class="split"><i class="rail" style="width:${(sd.rail / tot) * 100}%"></i><i class="road" style="width:${(sd.road / tot) * 100}%"></i></div>
            <p class="small"><span class="key rail"></span>by train ${r(sd.rail)} &middot; <span class="key road"></span>by wagon ${r(sd.road)} ${B.CARGO[sc].units}</p>`
          : `<p class="muted small">None ${this.flowSpan === 'month' ? 'last month' : this.flowSpan === 'year' ? 'in the past year' : 'yet'}. A fishery with a train (or wagons) brings ${B.CARGO[sc].name.toLowerCase()} here.</p>`}`;
      }).join('')}
      ${energy ? '' : `<h4>Where ${fl.whose} ${lname} went</h4>${outSplit}`}
      <p class="muted small">Running above ${Math.round(B.PLANT_BUSY * 100)}% busy, it expands a little each month (up to ${B.PLANT_MAX_GROWTH}&times; its first size). ${about}</p>
      ${(() => {
        const lvl = ind.level ?? 1;
        if (lvl >= B.maxLevel(ind.kind)) return '';
        const k = B.levelOutput(lvl + 1) / B.levelOutput(lvl), base = typeOf(ind).rate * B.levelOutput(lvl + 1);
        return this.upgradeHtml(ind, lvl === 1
          ? `Twice the size: it takes up to ${r(ind.rate * k)} ${c.units} a month (and makes twice as much), and can grow to ${r(base * B.PLANT_MAX_GROWTH)}.`
          : `Large works, three times its first size: it takes up to ${r(ind.rate * k)} ${c.units} a month (and makes half as much again as now), and can grow to ${r(base * B.PLANT_MAX_GROWTH)}.${prod === 'food' ? ' Enough to feed its town and send plenty down the line.' : ''}`, lvl === 1 ? 'Upgrade' : 'Rebuild as large works');
      })()}
      ${this.ownRow(ind)}`;
  }

  /** A theatre or arena: its crowds, its takings, and the stations and trains that bring them. */
  private venueHtml(ind: Industry): string {
    const g = this.game, ty = typeOf(ind), st = status(ind), ve = venueOf(ind)!;
    const r = (n: number) => Math.round(n).toLocaleString('en-US');
    const last = ind.history[ind.history.length - 1];
    const town = ind.town !== undefined ? g.world.towns[ind.town - 1] : undefined;
    const sts = [...g.stations.values()].filter((s) => g.venuesAt(s).includes(ind));
    const trips = g.venueTrips();
    const from = [...g.stations.values()].filter((s) => !s.freight && !sts.includes(s) && trips.has(s.id));
    const fill = Math.round(ind.use * 100);
    const profit = (ind.lastIncome ?? ind.income) - (ind.lastCosts ?? ind.costs);
    const link = (s: { id: number; name: string }) => `<span class="clickable" data-act="select-station" data-id="${s.id}">${escapeHtml(s.name)}</span>`;
    return `<h3>${ty.icon} ${ty.name} ${help('venues')}</h3>
      <p class="tone-${st.tone}"><b>${st.label}</b>${town ? ` &middot; ${escapeHtml(town.name)}` : ''}</p>
      <dl><dt>Seats</dt><dd>${r(ind.rate)} a month${this.levelTag(ind)} &middot; ${fmtMoney(ve.ticket)} a ticket</dd>
      <dt>Visitors</dt><dd>${last ? `${r(last.made)} last month` : '&ndash;'} <small class="muted">${r(ind.month.made)} so far this month</small></dd>
      ${last?.arrived !== undefined ? `<dt>Off the trains</dt><dd>${r(last.arrived)} last month <small class="muted">${r(last.shows ?? 0)} came for the show, ${r(Math.max(0, last.made - (last.shows ?? 0)))} more went</small></dd>` : ''}
      <dt>Full</dt><dd>${fill}%<span class="gauge"><i style="width:${fill}%" class="${fill >= 80 ? 'full' : ''}"></i></span></dd>
      <dt>Arrive at</dt><dd>${sts.length ? sts.map(link).join(', ') : `<span class="muted">no station in ${town ? escapeHtml(town.name) : 'town'} yet</span>`}</dd>
      <dt>Brings travellers from</dt><dd>${from.length ? from.map(link).join(', ') : '<span class="muted">nowhere yet: run a train between here and other towns</span>'}</dd>
      <dt>Last month</dt><dd>${ind.lastIncome === undefined ? '<span class="muted">first month</span>' : `${profit >= 0 ? '' : '&minus;'}${fmtMoney(Math.abs(profit))} <small class="muted">${fmtMoney(ind.lastIncome ?? 0)} in tickets &middot; ${fmtMoney(ind.lastCosts ?? 0)} out</small>`}</dd></dl>
      ${last && ind.use < 0.4 && sts.length ? `<p class="small tone-warn">Its seats fill with travellers off your trains: run more trains here, or lines from bigger towns.</p>` : ''}
      <p class="muted small">${ty.blurb} About ${Math.round(ve.share * 100)}% of travellers getting off here take in a show. Travellers on your trains are ${Math.round(ve.draw * 100)}% more likely to choose ${town ? escapeHtml(town.name) : 'its town'}, and stations with a train running here see ${Math.round(ve.trips * 100)}% more travellers, bound for the show. The fares are the railway's; the tickets are the ${ty.name.toLowerCase()}'s.</p>
      ${(ind.level ?? 1) >= B.maxLevel(ind.kind) ? '' : this.upgradeHtml(ind, `Twice the size: ${r(ind.rate * B.PLANT_UPGRADE_FACTOR)} seats a month, and twice the pull on travellers.`)}
      ${this.ownRow(ind)}`;
  }

  /** "upgraded" or "large works" beside its size. */
  private levelTag(ind: Industry): string {
    const n = B.LEVEL_NAME[(ind.level ?? 1) - 1];
    return n ? ` <small class="good">${n}</small>` : '';
  }

  /** A police station: the crime in its town, and what it costs. */
  private civicHtml(ind: Industry): string {
    const g = this.game, ty = typeOf(ind);
    const town = ind.town !== undefined ? g.world.towns[ind.town - 1] : undefined;
    const c = town ? g.crimeCauses(town) : null;
    return `<h3>${ty.icon} ${ty.name} ${help('towns#crime')}</h3>
      <p>${town ? escapeHtml(town.name) : ''}</p>
      <dl>${town && c ? `<dt>Crime</dt><dd>${this.crimeLabel(town)}</dd>
        <dt>Without it</dt><dd>${Math.round((c.target / (1 - B.CRIME_POLICE)) * 100)}% <small class="muted">it would head for</small></dd>` : ''}
      <dt>Constables</dt><dd>~${Math.round(g.jobsAt(ind))} <small class="muted">jobs in town</small></dd>
      <dt>Running costs</dt><dd>${fmtMoney(upkeepOf(ind) * g.costScale())}/mo</dd></dl>
      <p class="muted small">${ty.blurb} Crime grows where newcomers go hungry or workers stand idle: feeding and employing the town works best, and the police halve what is left.</p>
      ${this.ownRow(ind)}`;
  }

  /** How bad a town's crime is, and what it costs you, for its panel. */
  private crimeLabel(t: Town): string {
    const g = this.game, cr = t.crime ?? 0, c = g.crimeCauses(t);
    const word = g.crimeLabel(cr);
    const tone = cr < 0.1 ? 'good' : cr < 0.25 ? 'warn' : 'err';
    const cost = (t.lostLast ?? 0) >= 1 ? ` <small class="muted">cost you ${fmtMoney(t.lostLast!)} last month</small>` : '';
    const trend = c.target > cr + 0.03 ? ' &uarr;' : c.target < cr - 0.03 ? ' &darr;' : '';
    return `<span class="${tone}">${word} (${Math.round(cr * 100)}%)${trend}</span>${cost}${c.police ? ' <small class="muted">👮 policed</small>' : ''}`;
  }

  /** The Move button: pick it up and put it down somewhere else. */
  private moveButton(ind: Industry): string {
    const cost = this.game.moveCost(ind);
    return `<button class="btn" data-act="move-industry" data-id="${ind.id}" ${cost > this.game.money ? 'disabled' : ''} title="Pick it up and put it somewhere else: its stock, record${(ind.level ?? 1) > 1 ? ', upgrade' : ''} and size go with it">Move &middot; ${fmtMoney(cost)}</button>`;
  }

  /** Hovering where a farm, mine or plant being moved would go: its footprint, the cost, and what changes. */
  private moveHover(p: { x: number; z: number }, rot: number, x: number, y: number) {
    const g = this.game, ind = this.moving && g.industries.get(this.moving.id);
    if (!ind) { this.moving = null; return; }
    const up = this.moving!.upgrade, ty = typeOf(ind), where = g.moveSite(ind, p.x, p.z, rot, up);
    const toLevel = (ind.level ?? 1) + (up ? 1 : 0);
    this.gv.showFootprint({ kind: ind.kind, x: p.x, z: p.z, rot, ok: where.ok, scale: B.levelScale(toLevel) });
    const verb = up ? 'Move and upgrade' : 'Move';
    if (!where.ok) { this.hud.tooltip(`${verb} ${ty.name.toLowerCase()}: ${escapeHtml(where.why ?? 'cannot go here')}<br><span class="muted">[ ] to turn &middot; Esc to cancel</span>`, x, y, true); return; }
    const lines = [`${verb} ${ty.name.toLowerCase()} here: <b>${fmtMoney(where.cost!)}</b> <span class="muted">&middot; [ ] to turn &middot; Esc to cancel</span>`];
    const r = (n: number) => Math.round(n).toLocaleString('en-US');
    if (isFarm(ind)) lines.push(`About <b>${r(where.rate!)} ${B.CARGO[ty.makes!].units}</b> a month here <span class="muted">(${r(ind.rate)} where it stands)</span>`);
    else if (where.town) lines.push(`In <b>${escapeHtml(where.town.name)}</b>${noCargo(ind) ? '' : ` &middot; takes up to ${r(where.rate!)} ${B.CARGO[ty.takes!].units} a month`}`);
    if (!noCargo(ind)) {
      const fake = { ...ind, x: p.x, z: p.z, level: toLevel };
      const st = [...g.stations.values()].find((s) => g.serves(s, fake));
      lines.push(st ? `Trains ${isFarm(ind) ? 'collect' : 'deliver'} at ${escapeHtml(st.name)}` : `<span class="err">No station reaches here</span>: put a freight stop beside it`);
    }
    this.hud.tooltip(lines.join('<br>'), x, y);
  }

  /** Move and demolish for the player's own industries; whose it is for a rival's. */
  private ownRow(ind: Industry): string {
    const owner = this.game.rivals.ownerName(ind);
    if (owner) return `<p class="rv-owned small">Owned by <b>${escapeHtml(owner)}</b>, which sells what it makes. Your trains may haul from it too, paying ${escapeHtml(owner)} the price of the goods. ${help('rivals#goods')}</p>`;
    return `<div class="row">${this.moveButton(ind)}<button class="btn danger" data-act="demolish-industry" data-id="${ind.id}">Demolish</button></div>`;
  }

  /** The upgrade offer for a farm, mine or plant: what it gains, its cost, and why not if it can't. */
  private upgradeHtml(ind: Industry, gain: string, label = 'Upgrade'): string {
    if (ind.owner !== undefined) return '';
    const why = this.game.upgradeBlocked(ind), price = this.game.upgradePrice(ind), lvl = ind.level ?? 1;
    const block = why && !/money/.test(why) ? why : null;
    // No room where it stands: offer to move it somewhere with room, and upgrade it there.
    const room = !!block && block.startsWith('No room');
    const both = price + this.game.moveCost(ind);
    const upkeep = (typeOf(ind).upkeep * B.levelUpkeep(lvl + 1) + (ind.lift ? Math.round(ind.lift.len * B.LIFT_UPKEEP) : 0)) * this.game.costScale();
    return `<h4>${label} ${help(typeOf(ind).makes ? 'freight-sources#upgrades' : 'plants#busy')}</h4><p class="small">${gain} Running costs ${fmtMoney(upkeep)}/mo.</p>
      <div class="row"><button class="btn" data-act="upgrade-industry" data-id="${ind.id}" ${why ? `disabled title="${escapeHtml(why)}"` : ''}>${label} &middot; ${fmtMoney(price)}</button>
      ${room ? `<button class="btn" data-act="move-upgrade" data-id="${ind.id}" ${both > this.game.money ? 'disabled' : ''}>Move &amp; upgrade &middot; ${fmtMoney(both)}</button>` : ''}</div>
      ${block ? `<p class="muted small">${escapeHtml(block)}${room ? '. Move it somewhere with room and upgrade it there in one go.' : ''}</p>` : ''}`;
  }

  /**
   * A town's markets: for each good, how well supplied it is against what it wants (past 100% is a
   * glut), and the price that fetches there now.
   */
  private demandHtml(t: Town): string {
    const g = this.game, r = (n: number) => Math.round(n).toLocaleString('en-US');
    const row = (good: Market) => {
      const want = g.townWant(t, good), ratio = g.supplyRatio(t, good), f = B.priceFactor(ratio);
      const had = g.townHas(t, good) + (t.extra?.[good] ?? 0);
      const c = B.CARGO[good], pct = Math.round(ratio * 100);
      const tone = ratio > 1.15 ? 'glut' : ratio < 0.5 ? 'short' : 'ok';
      const change = Math.round((f - 1) * 100);
      return `<tr class="${tone}" title="${escapeHtml(`${c.name}: ${r(had)} of the ${r(want)} ${c.units} it wants this month so far`)}">
        <td>${c.icon} ${c.name}</td>
        <td class="num">${pct}%</td>
        <td class="gauge2"><span><i style="width:${Math.min(100, pct / 2)}%"></i><b></b></span></td>
        <td class="num">${fmtMoney(Math.round(Game.basePrice(good) * f))}<small class="${change > 0 ? 'up' : change < 0 ? 'down' : ''}">${change > 0 ? '+' : change < 0 ? '&minus;' : '±'}${Math.abs(change)}%</small></td></tr>`;
    };
    const ms = this.markets(), grow = ms.filter((m) => GROWTH_GOODS.includes(m)), shops = ms.filter((m) => !GROWTH_GOODS.includes(m));
    const rows = `<tr class="group"><th colspan="4">Helps it grow</th></tr>${grow.map(row).join('')}<tr class="group"><th colspan="4">Sold in its shops <small>no effect on growth</small></th></tr>${shops.map(row).join('')}`;
    const relief = g.foodRelief(t), home = Math.round(g.homeFed(t) * 100);
    const reliefNote = relief >= 0.01
      ? `<p class="small relief">🧺 Food brought by train earns <b>+${Math.round(relief * 100)}%</b> here: the town's own plants made ${home ? `only ${home}%` : 'none'} of the food it ate last month.</p>`
      : `<p class="muted small">🧺 This town feeds itself, so food brought by train earns no premium here.</p>`;
    return `<h4>Demand <small class="muted">supplied, and the price now</small> ${help('towns#needs')}</h4>
      <table class="demand">${rows}</table>${reliefNote}
      <p class="muted small">Supplied against what the town wants a month (the mark is 100%). Short of a good, it pays up to ${Math.round(B.PRICE_SCARCE * 100)}% more; past 100% it's a glut, and the price falls, to as little as ${Math.round(B.PRICE_FLOOR * 100)}%. A town that can't feed itself pays up to ${Math.round(B.FOOD_RELIEF * 100)}% more again for food that comes by train.</p>`;
  }

  /** Freight waiting on the route that no stop on it takes: why the cars for it stay empty, and what would fix it. */
  private strandedHtml(t: Train): string {
    const g = this.game, year = g.year();
    const name = (sid: number) => escapeHtml(g.stations.get(sid)?.name ?? '?');
    const items = g.stranded(t).map((x) => {
      const c = B.CARGO[x.cargo];
      const who = x.takers.map((ty) => `${a(ty.name.toLowerCase())}${ty.year && ty.year > year ? ` (from ${ty.year})` : ''}`);
      const fix = who.length
        ? `It goes to ${this.orList(who)}: add a stop that serves one${x.takers.every((ty) => ty.year && ty.year > year) ? ' once they come' : ''}.`
        : x.stores ? 'Add a stop in a town that buys it.' : '';
      // You have a plant for it, but out of this route's reach: say which, and how far.
      const p = x.plants.sort((a1, b1) => a1.dist - b1.dist)[0];
      const plantFix = p
        ? `Your ${typeOf(p.ind).name.toLowerCase()}${p.ind.town !== undefined ? ` in ${escapeHtml(g.world.towns[p.ind.town - 1]?.name ?? '')}` : ''} is ${p.dist.toFixed(0)} mi from ${p.station !== undefined ? name(p.station) : 'the route'}, beyond the ${B.FREIGHT_REACH.toFixed(0)} mi a station reaches for freight (a little past its white ring): build a freight stop beside it and add that stop to this route.`
        : fix;
      return `<li>${c.icon} <b>No stop on this route takes ${c.name.toLowerCase()}</b>, so it isn't loaded at ${this.orList(x.at.map(name))}. ${plantFix}</li>`;
    });
    return items.length ? `<ul class="empties stranded">${items.join('')}</ul>` : '';
  }

  /**
   * How full a train's cars ran over the past year (car-miles loaded against car-miles run), kind by
   * kind, and the legs where some run empty, with what could fill them.
   */
  private loadFactorHtml(t: Train): string {
    const g = this.game;
    const months = [...g.books.months.slice(-11), g.books.open];
    const cars = new Map<string, { miles: number; full: number }>();
    for (const m of months) for (const [id, c] of Object.entries(m.trains[t.id]?.cars ?? {})) {
      const x = cars.get(id) ?? { miles: 0, full: 0 };
      x.miles += c.miles; x.full += c.full; cars.set(id, x);
    }
    const miles = [...cars.values()].reduce((a, c) => a + c.miles, 0);
    if (miles <= 0) return '';
    const full = [...cars.values()].reduce((a, c) => a + c.full, 0);
    const pct = (x: { miles: number; full: number }) => Math.round((x.full / Math.max(1e-9, x.miles)) * 100);
    const all = pct({ miles, full });
    const per = cars.size > 1 ? `<br><small class="muted">${[...cars].map(([id, c]) => `${B.carIcon(id)} ${pct(c)}%`).join(' &middot; ')}</small>` : '';
    const name = (sid: number) => escapeHtml(g.stations.get(sid)?.name ?? '?');
    const empties = g.emptyLegs(t).map((e) => {
      const car = B.carById(e.car);
      const could = e.could.map((c) => `${B.CARGO[c].name.toLowerCase()} (${B.carFor(c).name.toLowerCase()})`);
      return `<li>${B.carIcon(e.car)} ${car.name}s run empty from ${name(e.from)} to ${name(e.to)}.${could.length ? ` ${name(e.from)} has ${could.join(' or ')} for stops ahead: add a car for it to fill the trip.` : ''}</li>`;
    });
    return `<dl><dt>Loaded</dt><dd>${all}% of car-miles <small class="muted">past 12 months</small><span class="gauge"><i style="width:${all}%"></i></span>${per}</dd></dl>
      ${empties.length ? `<ul class="empties">${empties.join('')}</ul>` : ''}`;
  }

  /** What each kind of car on a train earned and cost over the past year (when it carries more than one kind). */
  private byLoadHtml(t: Train): string {
    const g = this.game;
    const months = [...g.books.months.slice(-11), g.books.open];
    const by = new Map<string, { fares: number; upkeep: number }>();
    for (const m of months) for (const [k, l] of Object.entries(m.trains[t.id]?.by ?? {})) {
      const b = by.get(k) ?? { fares: 0, upkeep: 0 };
      b.fares += l.fares; b.upkeep += l.upkeep; by.set(k, b);
    }
    if (by.size < 2) return '';
    const rows = [...by].map(([k, l]) => ({ k, ...l, profit: l.fares - l.upkeep })).sort((a, b) => b.profit - a.profit);
    const max = Math.max(1, ...rows.map((r) => Math.abs(r.profit)));
    const label = (k: string) => (k === 'empty' ? '◌ Empty boxcars, hoppers and gondolas' : k === 'pax' ? `${B.PAX_ICON} Passengers` : `${B.CARGO[k as B.Cargo]?.icon ?? ''} ${B.CARGO[k as B.Cargo]?.name ?? k}`);
    return `<h4>Profit by load <small class="muted">past 12 months</small></h4>
      <table class="by-load">${rows.map((r) => `<tr><td>${label(r.k)}<small>${fmtMoney(Math.round(r.fares))} in &middot; ${fmtMoney(Math.round(r.upkeep))} out</small></td>
        <td class="num ${r.profit < 0 ? 'neg' : 'pos'}">${r.profit < 0 ? '&minus;' : ''}${fmtMoney(Math.abs(Math.round(r.profit)))}<span class="bar"><i class="${r.profit < 0 ? 'neg' : ''}" style="width:${(Math.abs(r.profit) / max) * 100}%"></i></span></td></tr>`).join('')}</table>
      <p class="muted small">Fares each kind of car brought in, less its upkeep and its share of the engine's.</p>`;
  }

  /** "a", "a or b", "a, b or c". */
  private orList(xs: string[]): string {
    return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`;
  }

  /** Engine and car picker. `base` = the train's current engine when refitting (no downgrades). */
  private consistHtml(base: string | null): string {
    const total = this.draftTotal();
    const k = this.game.costScale();
    const baseIdx = base ? B.ENGINES.findIndex((e) => e.id === base) : -1;
    const baseEng = base ? B.engineById(base) : null;
    const engines = B.ENGINES.map((e, i) => {
      const tooSmall = e.maxCars < total, older = i < baseIdx;
      const price = baseEng ? (i === baseIdx ? 'current' : i < baseIdx ? '' : '+' + fmtMoney(e.cost - baseEng.cost)) : fmtMoney(e.cost);
      return `<li class="opt ${this.draftEngine === e.id ? 'on' : ''} ${tooSmall || older ? 'off' : ''}" ${tooSmall || older ? '' : `data-act="pick-engine" data-id="${i}"`}>
        <div><b>${e.name}</b><small>up to ${e.maxCars} cars &middot; ${Math.round(e.vmax * B.DISPLAY_MPH)} mph${total ? `, ${Math.round(B.topSpeed(e.id, total) * B.DISPLAY_MPH)} with ${total} car${total === 1 ? '' : 's'}` : ''} (fares ${Math.round(B.speedFare(e.id) * 100)}%) &middot; ${fmtMoney(e.upkeep * k)}/mo + ${fmtMoney(e.perMile * k)} a mile</small></div><em>${price}</em></li>`;
    }).join('');
    const maxCars = B.ENGINES[B.ENGINES.length - 1].maxCars;
    const cars = B.CAR_TYPES.map((ct, i) => {
      const n = this.draftCounts[ct.id] ?? 0;
      const holds = ct.service
        ? `no seats, but riders pay ${Math.round(B.DINER_FARE * 100)}% more; worth it from 4 full coaches &middot; ${fmtMoney(ct.upkeep * k)}/mo`
        : ct.carries
        ? this.orList((Object.entries(ct.carries) as [B.Cargo, number][]).map(([k, v]) => `${v} ${B.CARGO[k].units} of ${B.CARGO[k].name.toLowerCase()}`)) + ', one at a time'
        : `${ct.capacity} ${ct.unit}`;
      const locked = !!ct.year && this.game.year() < ct.year;
      return `<li class="opt static ${locked ? 'locked' : ''}"><div><b>${B.carIcon(ct.id)} ${ct.name}${locked ? ` <em class="soon">from ${ct.year}</em>` : ''}</b><small>${holds} &middot; ${fmtMoney(ct.cost)} each</small></div>
        <span class="stepper"><button class="mini" data-act="car-minus" data-id="${i}" ${n === 0 ? 'disabled' : ''}>&minus;</button><b>${n}</b>
        <button class="mini" data-act="car-plus" data-id="${i}" ${total >= maxCars || (ct.service && n >= 1) || locked ? 'disabled' : ''} ${ct.service && n >= 1 ? 'title="One is enough"' : ''}>+</button></span></li>`;
    }).join('');
    const eng = B.engineById(this.draftEngine);
    const list = this.draftList();
    const cap = list.reduce((a, c) => a + (B.isPaxCar(B.carById(c)) ? B.carById(c).capacity : 0), 0);
    const upkeep = ((eng.upkeep + eng.perMile * B.TYPICAL_MILES) + list.reduce((a, c) => a + B.carById(c).upkeep + B.CAR_PER_MILE * B.TYPICAL_MILES, 0)) * k;
    return `<h4>Engine ${help('trains#engines')}</h4><ul class="list picks">${engines}</ul>
      <h4>Cars ${help('trains#cars')}</h4><ul class="list picks">${cars}</ul>
      ${this.consistNote ? `<p class="note">${this.consistNote}</p>` : ''}
      ${total ? '' : '<p class="note">No cars yet: add passenger or freight cars with +.</p>'}
      <p class="muted">Carries ${[cap ? `${cap} passengers${list.includes('diner') ? ` (and a dining car: fares +${Math.round(B.DINER_FARE * 100)}%)` : ''}` : '',
        ...B.CAR_TYPES.filter((ct) => ct.cargo).map((ct) => { const n = list.filter((c) => c === ct.id).length; return n ? `${n * ct.capacity} ${B.CARGO[ct.cargo!].units} of ${B.CARGO[ct.cargo!].name.toLowerCase()}` : ''; }),
        ...B.CAR_TYPES.filter((ct) => ct.carries).map((ct) => { const n = list.filter((c) => c === ct.id).length; return n ? `${n} ${ct.name.toLowerCase()}${n > 1 ? 's' : ''} (${this.orList(Object.keys(ct.carries!).map((k) => B.CARGO[k as B.Cargo].name.toLowerCase()))})` : ''; }),
      ].filter(Boolean).join(', ') || 'nothing'} &middot; running costs about ${fmtMoney(Math.round(upkeep / 10) * 10)}/mo at ${B.TYPICAL_MILES} miles a month.</p>
      <p class="muted small">Freight cars load at stations near your farms and unload at the next stop on the route with a plant that takes it. Boxcars and gondolas carry any one of several cargoes, a little less of each than the cars built for it, and hoppers take coal or iron ore: whatever's waiting, the best-paying first, so they can carry one thing out and another back.</p>`;
  }

  /** Show the route being edited, or the selected train's route, on the map. */
  private updateRouteOverlay() {
    const bright = (c: number) => new THREE.Color(c).offsetHSL(0, 0.15, 0.28).getHex();
    if (this.tool === 'route') {
      const t = this.editingTrain !== null ? this.game.trains.get(this.editingTrain) : undefined;
      this.gv.route.show(this.routeDraft, t ? bright(t.livery) : 0xffd23f);
    } else if (this.tool === 'inspect' && this.selection?.kind === 'train') {
      const t = this.game.trains.get(this.selection.id);
      this.gv.route.show(t ? t.stops : null, t ? bright(t.livery) : 0);
    } else this.gv.route.show(null);
    this.updateFieldOverlay();
  }

  /**
   * Where raw-material sites help: the one picked, or (with the Commodities tool) every known
   * site of what the farm, mine or camp being placed makes.
   */
  private updateFieldOverlay() {
    const g = this.game, sel = this.selection;
    let deps: import('../world/land').Deposit[] = [];
    if (this.tool === 'inspect' && sel?.kind === 'deposit') deps = g.knownDeposits().filter((d) => d.id === sel.id);
    else if (this.tool === 'commodities') { const makes = B.industryById(this.industryKind).makes; deps = makes ? g.knownDeposits().filter((d) => d.kind === B.siteOf(makes)) : []; }
    this.gv.showDepositFields(deps);
    this.gv.markDeposit(this.tool === 'inspect' && sel?.kind === 'deposit' ? sel.id : null);
  }

  /** Who is aboard, by where they are going (in the order the train gets there). */
  /** What the train charges per mile, against the standard fare: its engine's speed and how punctual it has been. */
  private fareRow(t: Train): string {
    const speed = B.speedFare(t.engine), onTime = Math.max(B.ON_TIME_MIN, t.onTime), diner = B.dinerFare(t.consist);
    const pct = (x: number) => `${x >= 1 ? '+' : '\u2212'}${Math.abs(Math.round((x - 1) * 100))}%`;
    const late = t.onTime < 0.95;
    return `<dt>Fares</dt><dd title="Fares follow distance, the engine's top speed and how punctual the train has been lately (time held at signals or waiting for the line counts as late). Riders pay ${Math.round(B.STOP_DISCOUNT * 100)}% less for each stop they sit through, up to ${Math.round((1 - B.STOP_FARE_MIN) * 100)}%. A dining car puts fares up ${Math.round(B.DINER_FARE * 100)}%.">${Math.round(speed * onTime * diner * 100)}% of standard
      <small class="${late ? 'warn' : 'muted'}">speed ${pct(speed)} &middot; on time ${Math.round(t.onTime * 100)}%${diner > 1 ? ` &middot; dining car ${pct(diner)}` : ''}</small></dd>`;
  }

  private boundFor(t: Train): string {
    const by = new Map<number, number>();
    for (const r of t.riders) by.set(r.to, (by.get(r.to) ?? 0) + r.n);
    const order = (sid: number) => { const n = t.stops.length; for (let k = 0; k < n; k++) if (t.stops[(t.next + k) % n] === sid) return k; return n; };
    const rows = [...by.entries()].filter(([, n]) => n >= 0.5).sort((a, b) => order(a[0]) - order(b[0]))
      .map(([sid, n]) => `${escapeHtml(this.game.stations.get(sid)?.name ?? '?')} <b>${Math.round(n)}</b>`);
    return rows.length ? `<dt>Bound for</dt><dd class="bound">${rows.join('<br>')}</dd>` : '';
  }

  /** Clickable tag for a stop: wait for a full load, or leave once boarded. */
  private modePill(full: boolean, attrs: string): string {
    return full
      ? `<button class="pill full" ${attrs} title="Waits here until every seat is taken. Click to leave once boarded instead.">&#9203; Full load</button>`
      : `<button class="pill" ${attrs} title="Leaves once everyone waiting has boarded. Click to wait for a full load instead.">&#10140; Don't wait</button>`;
  }

  /** Where the survey starts, as the track now stands (its first piece may have split the track there). */
  private surveyFrom(): Endpoint | null {
    const sv = this.game.survey;
    if (!sv) return null;
    const n = this.game.net.nearestNode(sv.from.x, sv.from.z, 0.3);
    if (n) return { kind: 'node', nodeId: n.id, x: n.x, z: n.z };
    const e = this.game.net.nearestEdgePoint(sv.from.x, sv.from.z, 0.3);
    if (e) { const q = e.edge.pts[e.index]; return { kind: 'edge', edgeId: e.edge.id, index: e.index, x: q.x, z: q.z }; }
    return { kind: 'free', x: sv.from.x, z: sv.from.z };
  }

  private surveyPanel(): string {
    const g = this.game, sv = g.survey;
    const intro = `<h3>Survey ${help('survey')}</h3>
      <p class="muted">Click where a new line should start, then where it should end. A survey party walks the ground and reports back the cheapest route to build, the flattest (quickest to run) and, where hills stand in the way, a route through them.</p>
      <p class="muted small">${fmtMoney(B.SURVEY_BASE)} plus ${fmtMoney(B.SURVEY_PER_UNIT)} a mile as the crow flies. The party is out for a month, and reports up to ${MAX_ROUTES} routes.</p>`;
    if (this.surveyStart) return `${intro}<p><b>Now click where the line should end.</b> Right-click or Esc to start again.</p>`;
    if (!sv) return intro;
    if (!g.surveyDone()) {
      const left = Math.max(1, Math.ceil(sv.ready - g.day)), pct = Math.min(100, ((g.day - sv.began) / (sv.ready - sv.began || 1)) * 100);
      return `<h3>Survey ${help('survey')}</h3>
        <p>The survey party is out, flagging the line as it goes. Report due in <b>${left} day${left === 1 ? '' : 's'}</b>.</p>
        <div class="survey-progress"><i style="width:${pct.toFixed(0)}%"></i></div>
        <p class="muted small">Click two new points to send the party somewhere else instead.</p>
        <button class="btn" data-act="survey-clear">Call off the survey</button>`;
    }
    // Costs and times with the bridges picked below.
    const stats = sv.routes.map((_, i) => g.surveyRouteStats(i, sv.bridge));
    const cheapest = Math.min(...stats.map((r) => r.cost)), quickest = Math.min(...stats.map((r) => r.days));
    const rows = sv.routes.map((r, i) => {
      const st = stats[i], extra = st.cost - cheapest, saves = Math.max(...stats.map((o) => o.days)) - st.days;
      const vs = [extra > 0 ? `<em>+${fmtMoney(extra)}</em>` : '', st.days <= quickest + 1e-6 && saves > 0.05 ? `<em>${saves.toFixed(1)} days quicker</em>` : ''].filter(Boolean).join(' &middot; ');
      return `<li class="opt ${i === sv.pick ? 'on' : ''}" data-act="pick-route" data-id="${i}"><div>
        <div class="route-head"><b>${escapeHtml(r.name)}</b><span class="cost">${fmtMoney(st.cost)}</span></div>
        <small>${r.len.toFixed(0)} mi &middot; steepest ${(r.maxSlope * 20).toFixed(1)}% &middot; ${st.days.toFixed(1)} days each way${r.tunnelLen > 0 ? ` &middot; ${r.tunnelLen.toFixed(1)} mi of tunnel` : ''}${r.bridgeLen > 0 ? ` &middot; ${r.bridgeLen.toFixed(1)} mi of bridges` : ''}</small>
        ${r.via.length ? `<small>Passes ${r.via.map(escapeHtml).join(', ')}</small>` : ''}
        ${vs ? `<small>${vs}</small>` : ''}</div></li>`;
    }).join('');
    const r = sv.routes[sv.pick], q = g.builderQuote(), total = q.cost + q.fee;
    // Bridges: the builder's choice, or a sturdier style throughout (what each costs, and saves).
    const spans = g.surveyRouteStats(sv.pick, null).spans;
    let bridges = '';
    if (spans.length) {
      const base = g.surveyRouteStats(sv.pick, null);
      const used = B.BRIDGE_TYPES.filter((t) => base.types.includes(t.id));
      const limit = (bt: B.BridgeType) => (bt.speedCap === Infinity ? 'full speed' : `${Math.round(bt.speedCap * B.DISPLAY_MPH)} mph limit`);
      const opts = [`<li class="opt ${!sv.bridge ? 'on' : ''}" data-act="pick-svbridge" data-id="-1"><div><div class="route-head"><b>Builder's choice</b><span class="cost">${fmtMoney(base.cost)}</span></div>
        <small>The cheapest bridge that spans each crossing: ${used.map((t) => `${t.name.toLowerCase()} (${limit(t)})`).join(', ')}</small></div></li>`];
      B.BRIDGE_TYPES.forEach((bt, k) => {
        const st = g.surveyRouteStats(sv.pick, bt.id), saves = base.days - st.days;
        if (k === 0 || st.cost <= base.cost) return; // changes nothing the builder wouldn't do anyway
        opts.push(`<li class="opt ${sv.bridge === bt.id ? 'on' : ''}" data-act="pick-svbridge" data-id="${k}"><div><div class="route-head"><b>${bt.name}</b><span class="cost">+${fmtMoney(st.cost - base.cost)}</span></div>
          <small>${limit(bt)}${saves > 0.05 ? ` &middot; ${saves.toFixed(1)} days quicker each way` : ''}</small></div></li>`);
      });
      bridges = `<h4>Bridges</h4>
        <p class="muted small">${spans.length} crossing${spans.length === 1 ? '' : 's'}, ${spans.reduce((a, b) => a + b, 0).toFixed(1)} mi in all (longest ${Math.max(...spans).toFixed(1)} mi). Pick a sturdier style to build them all at least that well: faster engines gain more.</p>
        <ul class="list picks">${opts.join('')}</ul>`;
    }
    const why = q.why ?? (total > g.money ? 'Not enough money' : '');
    return `<h3>Survey report ${help('survey')}</h3>
      <p class="muted small">Days each way: a Light 4-4-0 with three cars. A route that passes a town has room for a station on the way.</p>
      <ul class="list picks">${rows}</ul>
      ${bridges}
      <p class="small">${r.steps.length} piece${r.steps.length === 1 ? '' : 's'} of track, flag to flag: Lay Track snaps to the flags and builds each piece as surveyed.</p>
      <div class="btn-row">
        <button class="btn" data-act="survey-lay">Lay it myself</button>
        <button class="btn primary" data-act="survey-build" ${why ? `disabled title="${escapeHtml(why)}"` : ''}>Hire a builder: ${fmtMoney(total)}</button>
      </div>
      <p class="muted small">The builder charges ${fmtMoney(q.fee)} on top of ${fmtMoney(q.cost)} of track, and lays it all at once.${q.why ? ` <span class="err">${escapeHtml(q.why)}</span>` : ''}</p>
      <button class="btn small" data-act="survey-clear">Clear the survey</button>`;
  }

  private panelHtml(): string | null {
    const g = this.game, sel = this.selection;
    const close = '<button class="x" data-act="close" title="Close">&times;</button>';
    const name = (sid: number) => escapeHtml(g.stations.get(sid)?.name ?? '?');

    if (this.tool === 'route') {
      const d = this.routeDraft;
      const editing = this.editingTrain !== null ? g.trains.get(this.editingTrain) : undefined;
      // Leg status between consecutive stops (and back to the start).
      const legs = new Map<string, number | null>();
      for (const l of g.routeLegs(d)) legs.set(`${l.from.id}>${l.to.id}`, l.leg ? l.leg.len : null);
      const legLine = (a: number, b: number, last: boolean) => {
        if (a === b || d.length < 2) return '';
        const len = legs.get(`${a}>${b}`);
        const label = last ? `back to ${name(b)}` : '';
        return len === undefined ? '' : len === null
          ? `<div class="leg bad">&#9888; no drivable track${label ? ' ' + label : ''}</div>`
          : `<div class="leg">&#8595; ${len.toFixed(1)} mi${label ? ' ' + label : ''}</div>`;
      };
      const rows = d.map((sid, i) => `
        <li class="${this.insertAfter === i ? 'insert' : ''}">
          <div class="stop"><b>${i + 1}</b><span class="clickable" data-act="insert-here" data-id="${i}" title="Insert new stops after this one">${name(sid)}</span>
            <button class="mini" data-act="move-up" data-id="${i}" ${i === 0 ? 'disabled' : ''} title="Move up">&#9650;</button>
            <button class="mini" data-act="move-down" data-id="${i}" ${i === d.length - 1 ? 'disabled' : ''} title="Move down">&#9660;</button>
            <button class="mini" data-act="drop-stop" data-id="${i}" title="Remove">&times;</button></div>
          ${this.modePill(!!this.routeFull[i], `data-act="toggle-full" data-id="${i}"`)}
          ${legLine(sid, d[(i + 1) % d.length], i === d.length - 1)}
        </li>`).join('');
      const broken = [...legs.values()].some((v) => v === null);
      const hint = this.insertAfter !== null
        ? `Click stations to insert them after stop ${this.insertAfter + 1}. Click that stop's name again to go back to adding at the end.`
        : 'Click stations on the map to add stops. Click a stop name to insert new stops after it instead. The train loops back to stop 1.';
      const action = editing
        ? `<button class="btn primary" data-act="save-route" ${d.length < 2 || broken ? 'disabled' : ''}>Save route</button>`
        : `<button class="btn primary" data-act="buy" ${d.length < 2 || broken || !this.draftTotal() ? 'disabled' : ''} ${!this.draftTotal() ? 'title="Add at least one car"' : ''}>Buy train &middot; ${fmtMoney(g.consistCost(this.draftEngine, this.draftList()))}</button>`;
      // Say why the button is greyed out, rather than leaving the player to guess.
      const why = d.length < 2 ? `Click ${d.length ? 'one more station' : 'at least two stations'} on the map to make a route.`
        : broken ? 'Connect the legs marked with &#9888; first.'
        : !editing && !this.draftTotal() ? 'Add at least one car.' : '';
      return `<h3>${editing ? `Edit route: ${escapeHtml(editing.name)}` : 'New train'} ${help('routes')}</h3>
        ${this.nameField(editing ? editing.name : g.nextTrainName())}
        <p class="muted">${hint}</p>
        <ol class="route-edit">${rows || '<li class="muted">No stops yet</li>'}</ol>
        ${broken ? '<p class="err">Some legs have no drivable track. Connect them, or check the joins: trains cannot take sharp turns.</p>' : ''}
        ${editing ? '' : this.consistHtml(null)}
        <div class="row">${action}<button class="btn" data-act="cancel-route">Cancel</button></div>
        ${why ? `<p class="muted small">${why}</p>` : ''}`;
    }
    if (this.tool === 'station' && this.movingStop !== null) {
      const st = this.game.stations.get(this.movingStop);
      if (st) return `<h3>Move ${escapeHtml(st.name)} ${help('freight-stops#moving')}</h3>
        <p class="muted">Click a spot on its track, up to ${B.STOP_MOVE_MAX} mi either way, to move it there for ${fmtMoney(this.game.stopMoveCost(st))}. The ring shows the farms and plants it would reach.</p>
        <p class="muted small">Its name, its trains and its records go with it. Trains on their way to it run on to the new spot.</p>
        <div class="row"><button class="btn" data-act="cancel-move-stop">Cancel</button></div>`;
    }
    if (this.tool === 'station') {
      const opts = [
        { name: '&#128649; Station', sub: `${fmtMoney(B.STATION_COST)} &middot; ${fmtMoney(B.STATION_MAINT)}/mo &middot; passengers from towns within ${B.CATCHMENT} mi, and freight`, blurb: `Stations keep ${B.MIN_STATION_GAP} mi apart, so each has its own towns.` },
        { name: '&#127806; Freight stop', sub: `${fmtMoney(B.FREIGHT_STOP_COST)} &middot; ${fmtMoney(B.FREIGHT_STOP_MAINT)}/mo &middot; freight only, from farms, mines and camps within ${B.STOP_REACH} mi`, blurb: `A loading dock out in the country: a grain elevator, stock pens, a coal tipple or a log dock. No passengers, so it can go as close as ${B.FREIGHT_STOP_GAP} mi to another stop.` },
      ].map((o, i) => `<li class="opt ${this.freightStop === (i === 1) ? 'on' : ''}" data-act="pick-stop" data-id="${i}"><div><b>${o.name}</b><small>${o.sub}</small><small>${o.blurb}</small></div></li>`).join('');
      return `<h3>Build ${help('stations')}</h3><ul class="list picks">${opts}</ul>
        <p class="muted small">Click on your track to build. Stations and stops can't sit on a junction.</p>`;
    }
    if ((this.tool === 'commodities' || this.tool === 'industry') && this.moving) {
      const ind = this.game.industries.get(this.moving.id);
      if (ind) {
        const ty = typeOf(ind), up = this.moving.upgrade;
        return `<h3>${up ? 'Move &amp; upgrade' : 'Move'}: ${ty.icon} ${ty.name}</h3>
          <p>Click where it should go. <kbd>[</kbd> <kbd>]</kbd> turn it; <kbd>Esc</kbd> cancels.</p>
          <p class="muted small">Its stock, its record${(ind.level ?? 1) > 1 ? ', its upgrade' : ''} and ${isFarm(ind) ? 'its workers go with it; what it makes depends on the land where it lands' : 'any growth go with it; it must stay in a town'}. ${up ? `It is rebuilt at the upgraded size, so the new spot needs room for that.` : ''} A station serves plants within ${B.FREIGHT_REACH.toFixed(0)} mi of it, a little past its white ring: a freight stop beside it does too.</p>
          <div class="row"><button class="btn" data-act="cancel-move">Cancel</button></div>`;
      }
    }
    if (this.tool === 'commodities' || this.tool === 'industry') {
      const year = this.game.year();
      // Each row is its name and what it costs; its description opens under the (i).
      const kMoney = (n: number) => (n >= 1000 ? `$${+(n / 1000).toFixed(1)}k` : fmtMoney(n));
      const info = (key: string) => `<button class="info-btn ${this.infoOpen.has(key) ? 'on' : ''}" data-act="toggle-info" data-key="${key}" title="${this.infoOpen.has(key) ? 'Hide' : 'Show'} the description">i</button>`;
      const about = (key: string, html: string) => (this.infoOpen.has(key) ? `<div class="about">${html}</div>` : '');
      const head = (tag: 'h3' | 'h4', title: string, key: string, guide: string) => `<${tag} class="with-info">${title} ${info(key)} ${help(guide)}</${tag}>`;
      const row = (it: B.IndustryType) => {
        const i = B.INDUSTRIES.indexOf(it), c = it.venue || it.civic ? null : B.CARGO[(it.makes ?? it.takes)!];
        const locked = !!it.year && year < it.year;
        const what = it.civic ? 'Halves crime in its town.'
          : it.venue
          ? `${it.rate.toLocaleString('en-US')} seats a month &middot; ${fmtMoney(it.venue.ticket)} a ticket.`
          : it.makes
            ? `Up to ${Math.round(it.rate)} ${c!.units} a month ${it.id === 'fishery' ? 'by open water' : it.id === 'oilwell' ? 'on a rich oil field' : it.nearTown ? 'at the edge of a town, on good land' : 'on the best land'}.`
            : `Takes ${Math.round(it.rate)} ${c!.units} a month at first, more as it grows.`;
        return `<li class="opt compact ${this.industryKind === it.id ? 'on' : ''} ${locked ? 'locked' : ''}" data-act="pick-industry" data-id="${i}">
          <div class="line"><b>${it.icon} ${it.name}${locked ? ` <em class="soon">from ${it.year}</em>` : ''}</b><span class="cost" title="${fmtMoney(it.cost)} to build, ${fmtMoney(Math.round(it.upkeep * this.game.costScale()))} a month to run">${kMoney(it.cost)} &middot; ${kMoney(Math.round(it.upkeep * this.game.costScale()))}/mo</span>${info(it.id)}</div>
          ${about(it.id, `<small>${what}</small><small>${it.blurb}</small>`)}</li>`;
      };
      if (this.tool === 'commodities') return `${head('h3', 'Commodities', 'about-commodities', 'freight-sources')}
        ${about('about-commodities', `<p class="muted small">Raw materials from the country. Farms and fisheries feed a town's mill, packing plant${year >= B.industryById('cannery').year! ? ' or cannery' : ''}; a dairy farm feeds a creamery; hogs go to a packing plant${year >= B.industryById('cannery').year! ? ' or cannery' : ''}; a market garden at a town's edge feeds that town straight from its carts, and trains take the rest of its produce to other towns; a coal mine feeds a gasworks${year >= B.industryById('power').year! ? ' or power station' : ''}; a logging camp feeds a furniture factory${year >= B.industryById('ironmine').year! ? '; an iron mine feeds a steel mill' : ''}${year >= B.industryById('oilwell').year! ? '; an oil well feeds a refinery, and a gasworks or power station can burn its crude' : ''}. Fish, produce, coal and timber also sell straight to the stores in any town.</p>
        <p class="muted small">Without the railway, wagons carry ${Math.round(B.ROAD_SHARE * 100)}% or less of what it makes to a plant within ${B.ROAD_RANGE} mi. Put a freight stop beside it and run a train with the right cars to a town: it takes everything.</p>`)}
        <ul class="list picks">${B.INDUSTRIES.filter((it) => it.makes).map(row).join('')}</ul>`;
      return `${head('h3', 'Industry', 'about-industry', 'plants')}
        ${about('about-industry', `<p class="muted small">Plants in town turn raw materials into what towns need. Towns grow when they are fed, faster when they are lit, and busy plants bring in workers.</p>
        <p class="muted small">Local suppliers bring a plant a little; a station nearby and trains from your farms, mines and camps bring far more, and a busy plant expands. Food and furniture a town can't use go by ${B.carFor('food').name.toLowerCase()} or ${B.carFor('furniture').name.toLowerCase()} to other towns down the line.</p>`)}
        <ul class="list picks">${B.INDUSTRIES.filter((it) => !it.makes && !it.venue && !it.civic).map(row).join('')}</ul>
        ${head('h4', 'Entertainment', 'about-venues', 'venues')}
        ${about('about-venues', `<p class="muted small">A theatre or arena takes no freight: it brings people into its town by train. More of the travellers on your lines ride there, stations with a train to it see more travellers, and visitors buy tickets.</p>`)}
        <ul class="list picks">${B.INDUSTRIES.filter((it) => it.venue).map(row).join('')}</ul>
        ${head('h4', 'Public works', 'about-civic', 'towns#crime')}
        ${about('about-civic', `<p class="muted small">Crime grows in a town whose newcomers go hungry or whose workers stand idle, and it takes a share of what you earn there (fares, freight and goods) and slows its plants. Feed and employ the town first; a police station halves what is left.</p>`)}
        <ul class="list picks">${B.INDUSTRIES.filter((it) => it.civic).map(row).join('')}</ul>`;
    }
    if (this.tool === 'survey') return this.surveyPanel();
    if (this.tool === 'track') {
      const rows = B.BRIDGE_TYPES.map((bt, i) => `<li class="opt ${this.bridgeType === bt.id ? 'on' : ''}" data-act="pick-bridge" data-id="${i}">
        <div><b>${bt.name}</b><small>${fmtMoney(bt.costPerUnit)}/mi &middot; ${bt.speedCap === Infinity ? 'full speed' : 'limit ' + Math.round(bt.speedCap * B.DISPLAY_MPH) + ' mph'} &middot; ${bt.maxLen === Infinity ? 'any length' : 'max ' + bt.maxLen + ' mi'}</small><small>${bt.blurb}</small></div></li>`).join('');
      const hills = [
        { name: 'Climb over hills', sub: 'Track follows the ground, within the grade limit' },
        { name: 'Tunnel through hills', sub: `${fmtMoney(B.TUNNEL_PER_UNIT)}/mi &middot; full speed &middot; ${fmtMoney(B.TUNNEL_UPKEEP)}/mi a month. Used where a hill stands well above a straight grade` },
        { name: 'Open cut where shallow', sub: `Where the hill is thin, dig it out from the top instead: ${fmtMoney(B.OPEN_CUT_PER_UNIT)}/mi and no upkeep. Deeper hills still get a tunnel` },
      ].map((h, i) => `<li class="opt ${this.tunnels === [false, true, 'cut'][i] ? 'on' : ''}" data-act="pick-tunnel" data-id="${i}"><div><b>${h.name}</b><small>${h.sub}</small></div></li>`).join('');
      const sv = g.survey, flags = sv && g.surveyDone() ? sv.routes[sv.pick].steps.length : 0;
      const follow = flags ? `<p class="survey-note">&#9873; Survey flags are out: ${flags} piece${flags === 1 ? '' : 's'} to lay, flag to flag. Each piece ending at a flag is built as surveyed, whatever is picked below.</p>` : '';
      const grades = [
        { id: -1, name: 'Follow the ground', sub: 'Track rides over every rise and dip, as long as none is steeper than 10%' },
        ...B.GRADE_TARGETS.map((pct, k) => ({ id: k, name: `Ease to ${pct}%`, sub: `Cut through the humps and build up the hollows to keep it under ${pct}% where it can. The more earth to move, the dearer: rock costs most` })),
      ].map((o) => `<li class="opt ${(o.id < 0 ? this.grade === null : this.grade === B.GRADE_TARGETS[o.id]) ? 'on' : ''}" data-act="pick-grade" data-id="${o.id}"><div><b>${o.name}</b><small>${o.sub}</small></div></li>`).join('');
      return `${follow}<h3>Bridge style ${help('bridges')}</h3><p class="muted">Used wherever new track crosses water or a deep gap. You can upgrade bridges later: click one with Inspect.</p>
        <ul class="list picks">${rows}</ul>
        <h3>Hills ${help('tunnels')}</h3><ul class="list picks">${hills}</ul>
        <h3>Grade ${help('laying-track#easing')}</h3><ul class="list picks">${grades}</ul>
        <p class="muted small">Track costs more to lay through forest (clearing), rock (cuttings) and marsh (fill) than across open farmland.</p>`;
    }
    if (!sel) return null;

    if (sel.kind === 'buy') {
      const { tx, tz } = sel;
      if (!canBuy(g.world, tx, tz)) return null;
      const kind = TILE_KINDS[surveyTile(g.world, tx, tz)];
      const price = g.landPrice(), short = price > g.money;
      const where = `${tz < 0 ? 'north' : tz > 0 ? 'south' : ''}${tz && tx ? '-' : ''}${tx < 0 ? 'west' : tx > 0 ? 'east' : ''}`;
      return `${close}<h3>Land to the ${where} ${help('land')}</h3>
        <p class="muted">A tract the size of the original map, on offer from the territorial land office.</p>
        <dl><dt>Price</dt><dd>${fmtMoney(price)}</dd>
        <dt>Survey</dt><dd>${kind.name}</dd>
        <dt>Towns</dt><dd>about ${kind.towns}</dd></dl>
        <p>${kind.blurb}</p>
        <button class="btn primary wide" data-act="buy-land" ${short ? 'disabled' : ''}>Buy for ${fmtMoney(price)}</button>
        ${short ? `<p class="muted small">You have ${fmtMoney(Math.max(0, g.money))}. <a href="#" class="link" data-act="open-finance">Borrow from the bank</a> to make up the rest.</p>` : ''}
        <p class="muted small">Land counts toward the company's worth at what it cost. Each purchase raises the price of the next, and the map can grow to three tracts a side.</p>`;
    }

    if (sel.kind === 'deposit') {
      const d = g.knownDeposits().find((x) => x.id === sel.id);
      if (!d) return null;
      const r = RESOURCES[d.kind];
      const rich = d.richness > 1.15 ? 'Rich' : d.richness < 0.8 ? 'Poor' : 'Fair';
      const best = Math.round(B.DEPOSIT_BONUS * d.richness * 100);
      const works = B.INDUSTRIES.filter((it) => it.makes && B.siteOf(it.makes) === d.kind && (!it.year || g.year() >= it.year));
      const ground = d.kind === 'fish' ? 'open water' : landInfo(LAND[r.land as keyof typeof LAND]).name.toLowerCase();
      return `${close}<h3>${r.icon} ${r.name}</h3>
        <dl><dt>Quality</dt><dd>${rich}</dd>
        <dt>Bonus</dt><dd>+${best}% output on the dark orange</dd></dl>
        <p>It helps alike anywhere on its ${ground} (dark orange), then less and less off its edge (gold, then pale), and not at all past ${B.DEPOSIT_FALLOFF} mi.
        ${d.kind === 'fish' ? 'Build a fishery on the shore beside the shaded water.' : `Build ${works.length ? works.map((it) => `a ${it.name.toLowerCase()}`).join(' or ') : 'here'} inside the shading, then a freight stop beside it.`}</p>
        ${works.length ? `<div class="row">${works.map((it) => `<button class="btn" data-act="build-at-deposit" data-id="${B.INDUSTRIES.indexOf(it)}">Build a ${it.name.toLowerCase()}</button>`).join('')}</div>`
          : '<p class="muted small">Nothing works this yet: industries for it will come.</p>'}
        <p class="muted small">How much a site helps also depends on the land (or water) around: hover while placing to see the expected output.</p>`;
    }

    if (sel.kind === 'land') {
      const li = landInfo(landAt(g.world.land, sel.x, sel.z));
      const near = g.knownDeposits().map((d) => ({ d, dist: Math.hypot(d.x - sel.x, d.z - sel.z) })).filter((o) => o.dist < 8).sort((a, b) => a.dist - b.dist);
      const town = g.nearestTown(sel.x, sel.z);
      const td = town ? Math.hypot(town.x - sel.x, town.z - sel.z) : 0;
      const rich = (r: number) => (r > 1.15 ? 'rich' : r < 0.8 ? 'poor' : 'fair');
      const cost = li.trackCost === 1 ? 'standard' : `${li.trackCost > 1 ? '+' : ''}${Math.round((li.trackCost - 1) * 100)}%`;
      return `${close}<h3><span class="swatch" style="background:#${li.color.toString(16).padStart(6, '0')}"></span>${li.name}</h3>
        <p>${li.use}.</p>
        <dl><dt>Track cost here</dt><dd>${cost}</dd>
        ${town ? `<dt>Nearest town</dt><dd>${escapeHtml(town.name)}${town.port ? ' ⚓' : ''}, ${td.toFixed(0)} mi</dd>` : ''}</dl>
        ${near.length ? `<h4>Nearby</h4><ul class="deposits">${near.map(({ d, dist }) => `<li>${RESOURCES[d.kind].icon} <b>${RESOURCES[d.kind].name}</b> <small>${rich(d.richness)}, ${dist.toFixed(0)} mi</small></li>`).join('')}</ul>` : ''}
        <p class="muted small">Industries will come to work these once cargo arrives.</p>`;
    }

    if (sel.kind === 'bridge') {
      const e = g.net.edges.get(sel.id);
      const br = e?.bridges[sel.idx];
      if (!e || !br) return null;
      const bt = B.bridgeById(br.type);
      const len = bridgeLength(br);
      const cur = B.BRIDGE_TYPES.indexOf(bt);
      const ups = B.BRIDGE_TYPES.map((t, i) => {
        if (i <= cur) return '';
        const cost = g.bridgeUpgradeCost(e, sel.idx, t.id);
        const tooLong = len > t.maxLen;
        return `<li class="opt static"><div><b>${t.name}</b><small>${t.speedCap === Infinity ? 'full speed' : 'limit ' + Math.round(t.speedCap * B.DISPLAY_MPH) + ' mph'} &middot; upkeep ${fmtMoney(t.upkeep * len)}/mo</small></div>
          <button class="btn small" data-act="upgrade-bridge" data-id="${e.id}" data-ix="${sel.idx}" data-bt="${i}" ${tooLong || cost > g.money ? 'disabled' : ''}>${tooLong ? 'Too long' : fmtMoney(cost)}</button></li>`;
      }).join('');
      return `${close}<h3>${bt.name} ${help('bridges')}</h3>
        <p class="muted">${bt.blurb}</p>
        <dl><dt>Length</dt><dd>${len.toFixed(1)} mi</dd>
        <dt>Speed limit</dt><dd>${bt.speedCap === Infinity ? 'None' : Math.round(bt.speedCap * B.DISPLAY_MPH) + ' mph'}</dd>
        <dt>Upkeep</dt><dd>${fmtMoney(bt.upkeep * len * (e.double ? 1.6 : 1) * g.costScale())}/mo</dd></dl>
        ${ups ? `<h4>Upgrade to</h4><ul class="list picks">${ups}</ul>` : '<p class="muted">This is the finest bridge there is.</p>'}`;
    }

    if (sel.kind === 'trains') {
      const rows = [...g.trains.values()].map((t) => {
        const c = g.engineCondition(t), age = Math.floor(g.engineAge(t));
        const shop = t.shop?.why === 'overhaul' || t.overhaul ? ' &middot; overhaul booked' : '';
        return `<li class="clickable" data-act="select-train" data-id="${t.id}"><span class="swatch" style="background:#${t.livery.toString(16).padStart(6, '0')}"></span>
         <div><b>${escapeHtml(t.name)}</b><small>${escapeHtml(t.status)}</small>
         <small class="engine-line"><i class="cond ${c.level}" title="${escapeHtml(c.label)}"></i>Engine ${age} yr${age === 1 ? '' : 's'}${t.breakdowns ? ` &middot; ${t.breakdowns} breakdown${t.breakdowns === 1 ? '' : 's'}, ${fmtMoney(t.repairs ?? 0)} repairs` : ''}${shop}</small></div><em>${fmtMoney(t.earnings)}</em>${t.consist.length ? consistStripHtml(g, t) : ''}</li>`;
      }).join('');
      const all = [...g.trains.values()];
      const overdue = all.filter((t) => g.engineCondition(t).level === 'overdue' && !t.overhaul && t.shop?.why !== 'overhaul').length;
      const repairs = all.reduce((a, t) => a + (t.repairs ?? 0), 0);
      const summary = all.length ? `<p class="small train-health">${overdue ? `<i class="cond overdue"></i><b>${overdue} engine${overdue === 1 ? '' : 's'} overdue for an overhaul.</b> ` : '<i class="cond good"></i>No engines overdue. '}Breakdown repairs so far: <b>${fmtMoney(repairs)}</b>. ${helpText('trains#wear', 'Why?')}</p>` : '';
      return `${close}<h3>Trains ${help('trains')}</h3>
        ${summary}
        <ul class="list">${rows || '<li class="muted">You have no trains yet.</li>'}</ul>
        ${all.length ? `<p class="muted small cond-key"><span><i class="cond good"></i>in good order</span> <span><i class="cond due"></i>wearing: overhaul soon</span> <span><i class="cond overdue"></i>overdue: may break down</span></p>` : ''}
        <div class="row"><button class="btn primary" data-act="new-train" ${g.stations.size < 2 ? 'disabled title="Build at least two stations first"' : ''}>New train</button></div>
        ${g.stations.size < 2 ? '<p class="muted">Build at least two stations first.</p>' : ''}`;
    }

    if (sel.kind === 'train') {
      const t = g.trains.get(sel.id);
      if (!t) return null;
      const mph = t.state === 'running' ? Math.round(t.v * B.DISPLAY_MPH) : 0;
      const here = t.state === 'running' ? t.target : t.at.station;
      const stops = t.stops.map((sid, i) => `<li class="${sid === here ? 'here' : ''}"><span>${name(sid)}${sid === here ? (t.state === 'running' ? ' &larr; heading here' : ' &larr; here') : ''}</span>
        ${this.modePill(!!t.waitFull[i], `data-act="train-full" data-id="${t.id}" data-ix="${i}"`)}</li>`).join('');
      const fill = Math.min(1, t.pax / Math.max(1, t.capacity));
      return `${close}<h3><span class="swatch" style="background:#${t.livery.toString(16).padStart(6, '0')}"></span>${escapeHtml(t.name)} ${help('trains')}</h3>
        <p><b>${escapeHtml(t.status)}</b></p>
        ${t.deadlock ? `<p class="deadlock-note"><b>Deadlocked</b> with ${t.deadlock.filter((id) => id !== t.id).map((id) => escapeHtml(g.trains.get(id)?.name ?? '')).join(', ')}. These trains are each waiting for track or a platform another one holds, so none can move. Add a platform track at a busy station, sell one of them, or change a route to send one somewhere else.</p>` : ''}
        ${this.reverseHtml(t)}
        ${t.consist.length ? consistViewHtml(g, t) : ''}
        <dl><dt>Speed</dt><dd>${mph} mph</dd>
        ${t.capacity ? `<dt>Passengers</dt><dd>${Math.floor(t.pax)} / ${t.capacity}<span class="gauge"><i style="width:${(fill * 100).toFixed(0)}%" class="${fill >= 1 ? 'full' : ''}"></i></span></dd>` : ''}
        ${this.boundFor(t)}
        ${this.freightRows(t)}
        <dt>Last stop</dt><dd>${fmtMoney(t.lastTrip)}</dd>
        <dt>Total earned</dt><dd>${fmtMoney(t.earnings)}</dd>
        ${this.fareRow(t)}
        <dt>Engine</dt><dd>${B.engineById(t.engine).name}</dd>
        <dt>Cars</dt><dd>${this.carsLabel(t.consist)}</dd>
        ${this.runningCostRows(t)}</dl>
        ${this.engineCareHtml(t)}
        ${this.strandedHtml(t)}
        ${this.loadFactorHtml(t)}
        ${this.byLoadHtml(t)}
        ${t.pending ? `<p class="muted">Refit ordered for the next station: ${B.engineById(t.pending.engine).name}, ${this.carsLabel(t.pending.consist)}</p>` : ''}
        <div class="row"><button class="btn" data-act="refit" data-id="${t.id}">Engine &amp; cars</button></div>
        <h4>Route ${help('routes')}</h4><ol class="stops">${stops}</ol>
        <p class="muted small">Click a stop's tag to choose: leave once everyone waiting has boarded, or wait until every seat is full.</p>
        <div class="row"><button class="btn" data-act="edit-route" data-id="${t.id}">Edit route</button></div>
        <div class="row"><button class="btn" data-act="follow" data-id="${t.id}">${this.follow === t.id ? 'Stop following' : 'Follow'}</button>
        <button class="btn danger" data-act="sell" data-id="${t.id}">Sell</button></div>`;
    }

    if (sel.kind === 'rivalTrain') return this.rivalTrainHtml(sel.id, close);
    if (sel.kind === 'rivalStation') return this.rivalStationHtml(sel.id, close);

    if (sel.kind === 'industry') {
      const ind = g.industries.get(sel.id);
      if (!ind) return null;
      return `${close}${this.industryHtml(ind)}`;
    }

    if (sel.kind === 'consist') {
      const t = g.trains.get(sel.id);
      if (!t) return null;
      const cost = g.changeCost(t, this.draftEngine, this.draftList());
      const label = cost > 0 ? `Apply &middot; ${fmtMoney(cost)}` : cost < 0 ? `Apply &middot; refund ${fmtMoney(-cost)}` : 'Apply';
      return `${close}<h3>Refit: ${escapeHtml(t.name)} ${help('routes#consist')}</h3>
        ${this.nameField(t.name)}
        ${t.state === 'running' ? '<p class="muted">The train is on the move, so changes are made at its next station.</p>' : ''}
        ${this.consistHtml((t.pending ?? t).engine)}
        <p class="muted">Removed cars are sold back for half price. Engines can be upgraded but not downgraded.</p>
        <div class="row"><button class="btn primary" data-act="apply-refit" data-id="${t.id}" ${cost > g.money || !this.draftTotal() ? 'disabled' : ''} ${!this.draftTotal() ? 'title="Add at least one car"' : ''}>${label}</button>
        <button class="btn" data-act="cancel-refit" data-id="${t.id}">Cancel</button></div>`;
    }

    if (sel.kind === 'station') {
      const st = g.stations.get(sel.id);
      if (!st) return null;
      if (st.freight) return close + this.freightStopHtml(st);
      const towns = st.towns.map((id) => g.world.towns[id - 1]).map((t) => `<li class="clickable" data-act="focus-town" data-id="${t.id}" title="Show ${escapeHtml(t.name)} on the map">📍 ${escapeHtml(t.name)} <small>${t.pop.toLocaleString('en-US')}</small></li>`).join('');
      const trains = [...g.trains.values()].filter((t) => t.stops.includes(st.id))
        .map((t) => this.stoppingHtml(t, st)).join('');
      return `${close}<h3>${escapeHtml(st.name)} ${help(st.freight ? 'freight-stops' : 'stations')}</h3>
        <dl><dt>Waiting</dt><dd>${Math.floor(st.waiting)} / ${Math.floor(g.stationCap(st))} passengers</dd>
        <dt>New travellers</dt><dd>~${(g.stationRate(st) * 30).toFixed(0)} a month</dd>
        ${Object.entries(st.bound ?? {}).filter(([, n]) => n >= 1).map(([to, n]) => {
          const dest = g.stations.get(+to), v = dest ? g.venuesAt(dest) : [];
          return `<dt>To the show</dt><dd>${Math.floor(n)} for ${v.map((i) => typeOf(i).name.toLowerCase()).join(' and ') || 'a show'} in ${escapeHtml(dest?.name ?? '?')}</dd>`;
        }).join('')}
        ${st.towns.length ? `<dt>Prices here</dt><dd class="prices">${this.markets().map((good) => {
          const towns = st.towns.map((id) => g.world.towns[id - 1]).filter(Boolean);
          const best = Math.max(...towns.map((tw) => g.railPrice(tw, good)));
          const f = best / Game.basePrice(good);
          return `<span title="${B.CARGO[good].name}: ${Math.round((f - 1) * 100) >= 0 ? '+' : ''}${Math.round((f - 1) * 100)}% on the usual ${fmtMoney(Game.basePrice(good))}" class="${f > 1.05 ? 'up' : f < 0.95 ? 'down' : ''}">${B.CARGO[good].icon} ${fmtMoney(Math.round(best))}</span>`;
        }).join(' ')}</dd>` : ''}
        ${g.venuesAt(st).length ? `<dt>Draws visitors</dt><dd>${g.venuesAt(st).map((i) => `<span class="clickable" data-act="select-industry" data-id="${i.id}">${typeOf(i).icon} ${typeOf(i).name}</span>`).join(', ')}</dd>` : ''}
        <dt>Past year</dt><dd>${(() => { const gr = g.stationGrowth(st); return `${gr.rate >= 0 ? '+' : '\u2212'}${Math.abs(gr.rate * 100).toFixed(1)}% &middot; pull &times;${gr.factor.toFixed(2)}`; })()}</dd></dl>
        <p class="muted small">Riders choose where to go by each station's size and growth: a big or growing town draws more of them.</p>
        ${this.competitionHtml(st)}
        ${this.platformHtml(st)}
        <h4>Towns served</h4><ul class="list plain">${towns || '<li class="muted">None, so no passengers</li>'}</ul>
        ${(() => {
          const inds = g.industriesAt(st);
          if (!inds.length) return '';
          return `<h4>Businesses served</h4><ul class="list plain">${inds.map((i) => {
            const c = B.CARGO[cargoOf(i)];
            const note = this.industryNote(i);
            return `<li class="clickable" data-act="select-industry" data-id="${i.id}">${typeOf(i).icon} ${typeOf(i).name} <small>${note}</small></li>`;
          }).join('')}</ul>`;
        })()}
        <h4>Trains stopping</h4><ul class="list plain">${trains || '<li class="muted">None</li>'}</ul>
        <div class="row"><button class="btn danger" data-act="demolish-station" data-id="${st.id}">Demolish</button></div>`;
    }

    if (sel.kind === 'town') {
      const t = g.world.towns[sel.id - 1];
      const by = [...g.stations.values()].filter((s) => s.towns.includes(t.id))
        .map((s) => `<li class="clickable" data-act="select-station" data-id="${s.id}">${escapeHtml(s.name)}</li>`).join('');
      return `${close}<h3>${escapeHtml(t.name)} ${help('towns')} <button class="btn small show-on-map" data-act="focus-town" data-id="${t.id}" title="Centre the map on ${escapeHtml(t.name)}">📍 Show on map</button></h3>
        ${(() => {
          const adv = g.townAdvice(t);
          return adv.length ? `<div class="advice-box"><h4>How it could grow ${help('towns#needs')}</h4><ul>${adv.map((a) => `<li>It ${escapeHtml(a.problem)}: <b>${escapeHtml(a.fix)}</b>.</li>`).join('')}</ul></div>` : '';
        })()}
        <h4>Population</h4>
        ${popChartHtml(t.history ?? [t.pop], t.base ?? t.pop, this.chartHover)}
        <dl><dt>Passengers/month</dt><dd>~${Math.round(t.pop * B.PAX_PER_POP_PER_DAY * 30)} (when served)</dd>
        <dt>Food</dt><dd>${this.fedLabel(t.fed)}</dd>
        <dt>Energy</dt><dd>${this.energyLabel(t)}</dd>
        <dt>Jobs</dt><dd>${this.jobsLabel(t)}</dd>
        <dt>Crime</dt><dd>${this.crimeLabel(t)}</dd></dl>
        ${this.demandHtml(t)}
        ${(() => {
          const inds = [...g.industries.values()].filter((i) => i.town === t.id);
          return inds.length
            ? `<ul class="list plain">${inds.map((i) => `<li class="clickable" data-act="select-industry" data-id="${i.id}">${typeOf(i).icon} ${typeOf(i).name} <small>${status(i).label}</small></li>`).join('')}</ul>`
            : '<p class="muted small">No plants yet. A well-fed, well-lit town grows, and plants bring in workers: build a mill, packing plant or gasworks here with Industry (I).</p>';
        })()}
        <h4>Rail service</h4><ul class="list plain">${by || '<li class="muted">None yet. Build a station nearby to carry its passengers.</li>'}</ul>
        ${this.townRivalsHtml(t.id)}`;
    }
    return null;
  }
}
