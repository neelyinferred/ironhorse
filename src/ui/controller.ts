import { popChartHtml, chartIndexAt } from './popChart';
import * as THREE from 'three';
import type { Game, Train } from '../game/game';
import type { GameView } from '../render/gameView';
import { Hud, escapeHtml, type Tool } from './hud';
import { GRADE_DISPLAY, bridgeLength, type Endpoint, type Plan } from '../game/track';
import * as B from '../game/balance';
import { landAt, landInfo, RESOURCES } from '../world/land';
import { canBuy, surveyTile, TILE_KINDS } from '../world/expand';
import { fmtMoney } from '../core/util';

type Selection = { kind: 'train' | 'station' | 'town' | 'consist'; id: number } | { kind: 'buy'; tx: number; tz: number } | { kind: 'bridge'; id: number; idx: number } | { kind: 'land'; x: number; z: number } | { kind: 'trains' } | null;

/** Turns mouse/keyboard input into game actions for the active tool. */
export class Controller {
  tool: Tool = 'inspect';
  private trackStart: Endpoint | null = null;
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
  private draftCounts: Record<string, number> = { pax: 3 };
  private consistNote = '';
  /** Bridge style used when new track needs a bridge. */
  private bridgeType = 'trestle';
  /** Lay Track: go through big hills instead of over them. */
  private tunnels = false;
  private selection: Selection = null;
  private follow: number | null = null;
  private down: { x: number; y: number; button: number } | null = null;
  private mouse = { x: 0, y: 0, inside: false };
  private panelTimer = 0;
  private chartHover: number | null = null;
  private hoverDirty = true;

  constructor(private game: Game, private gv: GameView, private hud: Hud) {
    const canvas = gv.view.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY, button: e.button }));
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
      const k = e.key.toLowerCase();
      if (k === '1') this.setTool('inspect');
      else if (k === '2') this.setTool('track');
      else if (k === '3') this.setTool('station');
      else if (k === '4') this.setTool('double');
      else if (k === '5') this.setTool('crossover');
      else if (k === '6') this.setTool('bulldoze');
      else if (k === 't') this.openTrains();
      else if (k === 'escape') this.cancel();
      else if (k === ' ') { e.preventDefault(); this.hud.togglePause(); }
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
    hud.onTrains = () => this.openTrains();
    hud.panel.addEventListener('click', (e) => this.panelAction(e));
    // Hover readout on the town population chart.
    hud.panel.addEventListener('pointermove', (e) => {
      const svg = (e.target as Element).closest?.('svg.popchart') as SVGSVGElement | null;
      const i = svg ? chartIndexAt(svg, e.clientX) : null;
      if (i !== this.chartHover) { this.chartHover = i; this.renderPanel(true); }
    });
    hud.panel.addEventListener('pointerleave', () => { if (this.chartHover !== null) { this.chartHover = null; this.renderPanel(true); } });
    game.on((e) => { if (e.type === 'message') hud.toast(e.text, e.kind); });
    this.setTool('inspect');
    if (game.trains.size === 0 && game.net.edges.size === 0) hud.toast('Welcome! Lay track (2) between two towns, add a station (3) at each, then buy a train (T).', 'info');
  }

  setTool(t: Tool) {
    this.tool = t;
    this.trackStart = null;
    this.plan = null;
    if (t !== 'route') { this.routeDraft = []; this.routeFull = []; this.editingTrain = null; this.insertAfter = null; }
    this.hud.setTool(t);
    this.gv.track.showPreview(null, true);
    this.gv.track.showHighlight(null);
    this.gv.setRing(null);
    this.gv.refreshTownLabels();
    this.hoverDirty = true;
    if (t === 'route') this.selection = null;
    this.renderPanel(true);
  }

  private cancel() {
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

  // ---------------------------------------------------------------- hover

  update(dt: number) {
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
    if (!this.mouse.inside) { gv.setCursor(null); hud.tooltip(null); return; }
    const { x, y } = this.mouse;

    if (this.tool === 'inspect' || this.tool === 'route') {
      gv.setCursor(null);
      const sid = gv.pickStation(x, y);
      if (this.tool === 'route' && sid !== null) {
        const st = game.stations.get(sid)!;
        const where = this.insertAfter !== null && this.insertAfter < this.routeDraft.length - 1 ? ` after stop ${this.insertAfter + 1}` : '';
        hud.tooltip(`Add stop${where}: <b>${escapeHtml(st.name)}</b>`, x, y);
        gv.setRing(st.x, st.z, B.CATCHMENT);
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
    if (!p) { gv.setCursor(null); hud.tooltip(null); gv.track.showPreview(null, true); return; }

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
      const sid = gv.pickStation(x, y);
      if (sid !== null) {
        gv.setCursor(null);
        hud.tooltip(`Demolish <b>${escapeHtml(game.stations.get(sid)!.name)}</b> (refund ${fmtMoney(B.STATION_COST * B.REFUND)})`, x, y, true);
        return;
      }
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
        hud.tooltip(`Remove track (refund ${fmtMoney(ep.edge.cost * B.REFUND)})`, x, y, true);
      } else { gv.setCursor(p, 0xffffff, 0.6); hud.tooltip(null); }
      return;
    }

    const ep = this.snap(p);
    this.hoverEp = ep;
    const snapped = ep.kind !== 'free';
    gv.setCursor(this.epPos(ep), snapped ? 0x7cf07c : 0xffffff, snapped ? 1 : 0.7);

    if (this.tool === 'station') {
      const pos = this.epPos(ep);
      const towns = game.servedTowns(pos.x, pos.z);
      gv.setRing(pos.x, pos.z, B.CATCHMENT);
      gv.refreshTownLabels(new Set(towns.map((t) => t.id)));
      const near = [...game.stations.values()].find((s) => Math.hypot(s.x - pos.x, s.z - pos.z) < B.MIN_STATION_GAP);
      if (!snapped) hud.tooltip('Stations go on track', x, y, true);
      else if (near) hud.tooltip(`Too close to <b>${escapeHtml(near.name)}</b>: stations need ${B.MIN_STATION_GAP} mi between them`, x, y, true);
      else hud.tooltip(`Build station: <b>${fmtMoney(B.STATION_COST)}</b><br>${towns.length ? 'Serves ' + towns.map((t) => escapeHtml(t.name)).join(', ') : '<i>No towns in range</i>'}`, x, y, !towns.length);
      return;
    }

    if (this.tool === 'track') {
      if (!this.trackStart) {
        gv.track.showPreview(null, true);
        hud.tooltip(snapped ? 'Click to start from this track' : 'Click to start laying track', x, y);
        return;
      }
      const plan = game.net.plan(this.trackStart, ep, this.bridgeType, this.tunnels);
      this.plan = plan;
      const afford = plan.cost <= game.money;
      const ok = plan.valid && afford;
      gv.track.showPreview(plan.pts, ok);
      const grade = (plan.maxSlope * GRADE_DISPLAY).toFixed(1);
      const lines = [
        `<b>${fmtMoney(plan.cost)}</b> &middot; ${(plan.len).toFixed(1)} mi &middot; grade ${grade}%`,
        plan.bridgeLen > 0 ? `Includes ${plan.bridgeLen.toFixed(1)} mi of ${B.bridgeById(this.bridgeType).name.toLowerCase()}` : '',
        plan.tunnelLen > 0 ? `Includes ${plan.tunnelLen.toFixed(1)} mi of tunnel (${fmtMoney(plan.tunnelLen * B.TUNNEL_PER_UNIT)})` : '',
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
        const bridge = this.bridgeAt(x, y);
        if (bridge) { this.selection = { kind: 'bridge', id: bridge.edge.id, idx: bridge.idx }; break; }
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
        const plan = game.net.plan(this.trackStart, ep, this.bridgeType, this.tunnels);
        const end = game.buildTrack(this.trackStart, ep, plan);
        if (end !== null) {
          const n = game.net.nodes.get(end)!;
          this.trackStart = { kind: 'node', nodeId: end, x: n.x, z: n.z };
        }
        this.hoverDirty = true;
        break;
      }
      case 'station': {
        if (this.hoverEp) game.buildStation(this.hoverEp);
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
        const sid = gv.pickStation(x, y);
        if (sid !== null) { game.removeStation(sid); this.hoverDirty = true; break; }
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
        this.draftEngine = 'light'; this.draftCounts = { pax: 3 }; this.consistNote = '';
        this.setTool('route');
        break;
      case 'pick-engine': {
        const eng = B.ENGINES[id];
        if (eng && eng.maxCars >= this.draftTotal()) { this.draftEngine = eng.id; this.consistNote = ''; }
        break;
      }
      case 'car-plus': case 'car-minus': {
        const ct = B.CAR_TYPES[id];
        if (!ct) break;
        const total = this.draftTotal() + (act === 'car-plus' ? 1 : -1);
        if (total < 1) break;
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
        this.consistNote = '';
        this.selection = { kind: 'consist', id };
        break;
      }
      case 'apply-refit': {
        if (game.changeConsist(id, this.draftEngine, this.draftList())) this.selection = { kind: 'train', id };
        break;
      }
      case 'pick-tunnel': { this.tunnels = id === 1; this.hoverDirty = true; break; }
      case 'pick-bridge': { const bt = B.BRIDGE_TYPES[id]; if (bt) this.bridgeType = bt.id; this.hoverDirty = true; break; }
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
        this.editingTrain = id; this.insertAfter = null;
        this.setTool('route');
        break;
      }
      case 'save-route': {
        const tid = this.editingTrain;
        if (tid !== null && game.setRoute(tid, this.routeDraft, this.routeFull)) {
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
        const t = game.buyTrain(this.routeDraft, this.draftEngine, this.draftList(), this.routeFull);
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
      case 'follow': this.follow = this.follow === id ? null : id; break;
      case 'sell': {
        const t = game.trains.get(id);
        if (t && confirm(`Sell ${t.name} for ${fmtMoney(game.consistCost(t.engine, t.consist) * B.REFUND)}?`)) {
          game.sellTrain(id); this.selection = { kind: 'trains' }; if (this.follow === id) this.follow = null;
        }
        break;
      }
      case 'demolish-station': game.removeStation(id); this.selection = null; break;
      case 'add-platform': game.addPlatformTrack(id); break;
      case 'close': this.selection = null; this.follow = null; break;
      case 'buy-land': {
        const sel = this.selection;
        if (sel?.kind === 'buy') game.buyLand(sel.tx, sel.tz);
        break;
      }
      case 'open-finance': this.hud.onFinance(); break;
    }
    this.renderPanel(true);
  }

  private renderPanel(force: boolean) {
    if (!force && this.hud.panelPressed) return;
    const html = this.panelHtml();
    this.hud.showPanel(html);
    this.updateRouteOverlay();
    // Ring + town highlight for the selected station.
    if (this.tool === 'inspect') {
      const sel = this.selection;
      if (sel?.kind === 'station') {
        const st = this.game.stations.get(sel.id);
        if (st) { this.gv.setRing(st.x, st.z, B.CATCHMENT); this.gv.refreshTownLabels(new Set(st.towns)); }
      } else if (force) { this.gv.setRing(null); this.gv.refreshTownLabels(); }
    }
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

  /** Engine and car picker. `base` = the train's current engine when refitting (no downgrades). */
  private consistHtml(base: string | null): string {
    const total = this.draftTotal();
    const baseIdx = base ? B.ENGINES.findIndex((e) => e.id === base) : -1;
    const baseEng = base ? B.engineById(base) : null;
    const engines = B.ENGINES.map((e, i) => {
      const tooSmall = e.maxCars < total, older = i < baseIdx;
      const price = baseEng ? (i === baseIdx ? 'current' : i < baseIdx ? '' : '+' + fmtMoney(e.cost - baseEng.cost)) : fmtMoney(e.cost);
      return `<li class="opt ${this.draftEngine === e.id ? 'on' : ''} ${tooSmall || older ? 'off' : ''}" ${tooSmall || older ? '' : `data-act="pick-engine" data-id="${i}"`}>
        <div><b>${e.name}</b><small>up to ${e.maxCars} cars &middot; ${Math.round(e.vmax * B.DISPLAY_MPH)} mph (fares ${Math.round(B.speedFare(e.id) * 100)}%) &middot; ${fmtMoney(e.upkeep)}/mo</small></div><em>${price}</em></li>`;
    }).join('');
    const maxCars = B.ENGINES[B.ENGINES.length - 1].maxCars;
    const cars = B.CAR_TYPES.map((ct, i) => {
      const n = this.draftCounts[ct.id] ?? 0;
      return `<li class="opt static"><div><b>${ct.name}</b><small>${ct.capacity} ${ct.unit} &middot; ${fmtMoney(ct.cost)} each</small></div>
        <span class="stepper"><button class="mini" data-act="car-minus" data-id="${i}" ${total <= 1 || n === 0 ? 'disabled' : ''}>&minus;</button><b>${n}</b>
        <button class="mini" data-act="car-plus" data-id="${i}" ${total >= maxCars ? 'disabled' : ''}>+</button></span></li>`;
    }).join('');
    const eng = B.engineById(this.draftEngine);
    const list = this.draftList();
    const cap = list.reduce((a, c) => a + B.carById(c).capacity, 0);
    const upkeep = eng.upkeep + list.reduce((a, c) => a + B.carById(c).upkeep, 0);
    return `<h4>Engine</h4><ul class="list picks">${engines}</ul>
      <h4>Cars</h4><ul class="list picks">${cars}</ul>
      ${this.consistNote ? `<p class="note">${this.consistNote}</p>` : ''}
      <p class="muted">More car types arrive with freight. Carries ${cap} passengers &middot; upkeep ${fmtMoney(upkeep)}/mo.</p>`;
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
  }

  /** Who is aboard, by where they are going (in the order the train gets there). */
  /** What the train charges per mile, against the standard fare: its engine's speed and how punctual it has been. */
  private fareRow(t: Train): string {
    const speed = B.speedFare(t.engine), onTime = Math.max(B.ON_TIME_MIN, t.onTime);
    const pct = (x: number) => `${x >= 1 ? '+' : '\u2212'}${Math.abs(Math.round((x - 1) * 100))}%`;
    const late = t.onTime < 0.95;
    return `<dt>Fares</dt><dd title="Fares follow distance, the engine's top speed and how punctual the train has been lately (time held at signals or waiting for the line counts as late). Riders pay ${Math.round(B.STOP_DISCOUNT * 100)}% less for each stop they sit through, up to ${Math.round((1 - B.STOP_FARE_MIN) * 100)}%.">${Math.round(speed * onTime * 100)}% of standard
      <small class="${late ? 'warn' : 'muted'}">speed ${pct(speed)} &middot; on time ${Math.round(t.onTime * 100)}%</small></dd>`;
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
        : `<button class="btn primary" data-act="buy" ${d.length < 2 || broken ? 'disabled' : ''}>Buy train &middot; ${fmtMoney(g.consistCost(this.draftEngine, this.draftList()))}</button>`;
      return `<h3>${editing ? `Edit route: ${escapeHtml(editing.name)}` : 'New train'}</h3>
        <p class="muted">${hint}</p>
        <ol class="route-edit">${rows || '<li class="muted">No stops yet</li>'}</ol>
        ${broken ? '<p class="err">Some legs have no drivable track. Connect them, or check the joins: trains cannot take sharp turns.</p>' : ''}
        ${editing ? '' : this.consistHtml(null)}
        <div class="row">${action}<button class="btn" data-act="cancel-route">Cancel</button></div>`;
    }
    if (this.tool === 'track') {
      const rows = B.BRIDGE_TYPES.map((bt, i) => `<li class="opt ${this.bridgeType === bt.id ? 'on' : ''}" data-act="pick-bridge" data-id="${i}">
        <div><b>${bt.name}</b><small>${fmtMoney(bt.costPerUnit)}/mi &middot; ${bt.speedCap === Infinity ? 'full speed' : 'limit ' + Math.round(bt.speedCap * B.DISPLAY_MPH) + ' mph'} &middot; ${bt.maxLen === Infinity ? 'any length' : 'max ' + bt.maxLen + ' mi'}</small><small>${bt.blurb}</small></div></li>`).join('');
      const hills = [
        { name: 'Climb over hills', sub: 'Track follows the ground, within the grade limit' },
        { name: 'Tunnel through hills', sub: `${fmtMoney(B.TUNNEL_PER_UNIT)}/mi &middot; full speed &middot; ${fmtMoney(B.TUNNEL_UPKEEP)}/mi a month. Used where a hill stands well above a straight grade` },
      ].map((h, i) => `<li class="opt ${this.tunnels === (i === 1) ? 'on' : ''}" data-act="pick-tunnel" data-id="${i}"><div><b>${h.name}</b><small>${h.sub}</small></div></li>`).join('');
      return `<h3>Bridge style</h3><p class="muted">Used wherever new track crosses water or a deep gap. You can upgrade bridges later: click one with Inspect.</p>
        <ul class="list picks">${rows}</ul>
        <h3>Hills</h3><ul class="list picks">${hills}</ul>
        <p class="muted small">Track costs more to lay through forest (clearing), rock (cuttings) and marsh (fill) than across open farmland.</p>`;
    }
    if (!sel) return null;

    if (sel.kind === 'buy') {
      const { tx, tz } = sel;
      if (!canBuy(g.world, tx, tz)) return null;
      const kind = TILE_KINDS[surveyTile(g.world, tx, tz)];
      const price = g.landPrice(), short = price > g.money;
      const where = `${tz < 0 ? 'north' : tz > 0 ? 'south' : ''}${tz && tx ? '-' : ''}${tx < 0 ? 'west' : tx > 0 ? 'east' : ''}`;
      return `${close}<h3>Land to the ${where}</h3>
        <p class="muted">A tract the size of the original map, on offer from the territorial land office.</p>
        <dl><dt>Price</dt><dd>${fmtMoney(price)}</dd>
        <dt>Survey</dt><dd>${kind.name}</dd>
        <dt>Towns</dt><dd>about ${kind.towns}</dd></dl>
        <p>${kind.blurb}</p>
        <button class="btn primary wide" data-act="buy-land" ${short ? 'disabled' : ''}>Buy for ${fmtMoney(price)}</button>
        ${short ? `<p class="muted small">You have ${fmtMoney(Math.max(0, g.money))}. <a href="#" class="link" data-act="open-finance">Borrow from the bank</a> to make up the rest.</p>` : ''}
        <p class="muted small">Land counts toward the company's worth at what it cost. Each purchase raises the price of the next, and the map can grow to three tracts a side.</p>`;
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
      return `${close}<h3>${bt.name}</h3>
        <p class="muted">${bt.blurb}</p>
        <dl><dt>Length</dt><dd>${len.toFixed(1)} mi</dd>
        <dt>Speed limit</dt><dd>${bt.speedCap === Infinity ? 'None' : Math.round(bt.speedCap * B.DISPLAY_MPH) + ' mph'}</dd>
        <dt>Upkeep</dt><dd>${fmtMoney(bt.upkeep * len * (e.double ? 1.6 : 1))}/mo</dd></dl>
        ${ups ? `<h4>Upgrade to</h4><ul class="list picks">${ups}</ul>` : '<p class="muted">This is the finest bridge there is.</p>'}`;
    }

    if (sel.kind === 'trains') {
      const rows = [...g.trains.values()].map((t) =>
        `<li class="clickable" data-act="select-train" data-id="${t.id}"><span class="swatch" style="background:#${t.livery.toString(16).padStart(6, '0')}"></span>
         <div><b>${escapeHtml(t.name)}</b><small>${escapeHtml(t.status)}</small></div><em>${fmtMoney(t.earnings)}</em></li>`).join('');
      return `${close}<h3>Trains</h3>
        <ul class="list">${rows || '<li class="muted">You have no trains yet.</li>'}</ul>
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
      return `${close}<h3><span class="swatch" style="background:#${t.livery.toString(16).padStart(6, '0')}"></span>${escapeHtml(t.name)}</h3>
        <p><b>${escapeHtml(t.status)}</b></p>
        ${t.deadlock ? `<p class="deadlock-note"><b>Deadlocked</b> with ${t.deadlock.filter((id) => id !== t.id).map((id) => escapeHtml(g.trains.get(id)?.name ?? '')).join(', ')}. These trains are each waiting for track or a platform another one holds, so none can move. Add a platform track at a busy station, sell one of them, or change a route to send one somewhere else.</p>` : ''}
        <dl><dt>Speed</dt><dd>${mph} mph</dd>
        <dt>Passengers</dt><dd>${Math.floor(t.pax)} / ${t.capacity}<span class="gauge"><i style="width:${(fill * 100).toFixed(0)}%" class="${fill >= 1 ? 'full' : ''}"></i></span></dd>
        ${this.boundFor(t)}
        <dt>Last stop</dt><dd>${fmtMoney(t.lastTrip)}</dd>
        <dt>Total earned</dt><dd>${fmtMoney(t.earnings)}</dd>
        ${this.fareRow(t)}
        <dt>Engine</dt><dd>${B.engineById(t.engine).name}</dd>
        <dt>Cars</dt><dd>${this.carsLabel(t.consist)}</dd>
        <dt>Upkeep</dt><dd>${fmtMoney(g.trainUpkeep(t))}/mo</dd></dl>
        ${t.pending ? `<p class="muted">Refit ordered for the next station: ${B.engineById(t.pending.engine).name}, ${this.carsLabel(t.pending.consist)}</p>` : ''}
        <div class="row"><button class="btn" data-act="refit" data-id="${t.id}">Engine &amp; cars</button></div>
        <h4>Route</h4><ol class="stops">${stops}</ol>
        <p class="muted small">Click a stop's tag to choose: leave once everyone waiting has boarded, or wait until every seat is full.</p>
        <div class="row"><button class="btn" data-act="edit-route" data-id="${t.id}">Edit route</button></div>
        <div class="row"><button class="btn" data-act="follow" data-id="${t.id}">${this.follow === t.id ? 'Stop following' : 'Follow'}</button>
        <button class="btn danger" data-act="sell" data-id="${t.id}">Sell</button></div>`;
    }

    if (sel.kind === 'consist') {
      const t = g.trains.get(sel.id);
      if (!t) return null;
      const cost = g.changeCost(t, this.draftEngine, this.draftList());
      const label = cost > 0 ? `Apply &middot; ${fmtMoney(cost)}` : cost < 0 ? `Apply &middot; refund ${fmtMoney(-cost)}` : 'Apply';
      return `${close}<h3>Refit: ${escapeHtml(t.name)}</h3>
        ${t.state === 'running' ? '<p class="muted">The train is on the move, so changes are made at its next station.</p>' : ''}
        ${this.consistHtml((t.pending ?? t).engine)}
        <p class="muted">Removed cars are sold back for half price. Engines can be upgraded but not downgraded.</p>
        <div class="row"><button class="btn primary" data-act="apply-refit" data-id="${t.id}" ${cost > g.money ? 'disabled' : ''}>${label}</button>
        <button class="btn" data-act="cancel-refit" data-id="${t.id}">Cancel</button></div>`;
    }

    if (sel.kind === 'station') {
      const st = g.stations.get(sel.id);
      if (!st) return null;
      const towns = st.towns.map((id) => g.world.towns[id - 1]).map((t) => `<li>${escapeHtml(t.name)} <small>${t.pop.toLocaleString('en-US')}</small></li>`).join('');
      const trains = [...g.trains.values()].filter((t) => t.stops.includes(st.id))
        .map((t) => `<li class="clickable" data-act="select-train" data-id="${t.id}">${escapeHtml(t.name)}</li>`).join('');
      return `${close}<h3>${escapeHtml(st.name)}</h3>
        <dl><dt>Waiting</dt><dd>${Math.floor(st.waiting)} / ${Math.floor(g.stationCap(st))} passengers</dd>
        <dt>New travellers</dt><dd>~${(g.stationRate(st) * 30).toFixed(0)} a month</dd>
        <dt>Past year</dt><dd>${(() => { const gr = g.stationGrowth(st); return `${gr.rate >= 0 ? '+' : '\u2212'}${Math.abs(gr.rate * 100).toFixed(1)}% &middot; pull &times;${gr.factor.toFixed(2)}`; })()}</dd></dl>
        <p class="muted small">Riders choose where to go by each station's size and growth: a big or growing town draws more of them.</p>
        ${g.stationDouble(st) ? `<dl><dt>Platform tracks</dt><dd>${g.stationTracks(st)} of ${B.MAX_PLATFORM_TRACKS}</dd></dl>
          ${g.stationTracks(st) < B.MAX_PLATFORM_TRACKS ? `<div class="row"><button class="btn" data-act="add-platform" data-id="${st.id}" ${g.platformTrackCost(st) > g.money ? 'disabled' : ''}>Add platform track (${fmtMoney(g.platformTrackCost(st))})</button></div>
          <p class="muted small">More platforms let more trains stand here at once, so they don't queue outside or jam.</p>` : ''}`
          : '<p class="muted small">Single-track station: trains pass in its loop. Double the track here for two platforms, then add more.</p>'}
        <h4>Towns served</h4><ul class="list plain">${towns || '<li class="muted">None, so no passengers</li>'}</ul>
        <h4>Trains stopping</h4><ul class="list plain">${trains || '<li class="muted">None</li>'}</ul>
        <div class="row"><button class="btn danger" data-act="demolish-station" data-id="${st.id}">Demolish</button></div>`;
    }

    if (sel.kind === 'town') {
      const t = g.world.towns[sel.id - 1];
      const by = [...g.stations.values()].filter((s) => s.towns.includes(t.id))
        .map((s) => `<li class="clickable" data-act="select-station" data-id="${s.id}">${escapeHtml(s.name)}</li>`).join('');
      return `${close}<h3>${escapeHtml(t.name)}</h3>
        <h4>Population</h4>
        ${popChartHtml(t.history ?? [t.pop], t.base ?? t.pop, this.chartHover)}
        <dl><dt>Passengers/month</dt><dd>~${Math.round(t.pop * B.PAX_PER_POP_PER_DAY * 30)} (when served)</dd></dl>
        <h4>Rail service</h4><ul class="list plain">${by || '<li class="muted">None yet. Build a station nearby to carry its passengers.</li>'}</ul>`;
    }
    return null;
  }
}
