import { openPts } from '../game/track';
import { RESOURCES, landAt, landInfo } from '../world/land';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Game, Train, Station } from '../game/game';
import type { Town } from '../world/worldgen';
import { buyable, surveyTile, tileSalt, TILE_KINDS } from '../world/expand';
import { LANE } from '../game/track';
import { SEA, TILE } from '../world/heightmap';
import { View } from './view';
import { TerrainView } from './terrainView';
import { IndustryView } from './industryView';
import * as B2 from '../game/balance';
import { isFarm, depositStrength, depositPatch, landFit, spotBonus, scaleOf } from '../game/industry';
import type { Deposit } from '../world/land';
import { buildForest, Scatter } from './scatter';
import { TownHouses } from './townHouses';
import { TrackView } from './trackView';
import { DEPOT_BASE, StationView } from './stationView';
import { TrainView } from './trainView';
import { RivalView } from './rivalView';
import { Effects, Floaters, Walkers } from './fx';
import { RouteView } from './routeView';
import { SurveyView } from './surveyView';
import { BED_HALF } from '../game/grading';
import { SignalView } from './signalView';
import { smoothstep } from '../core/util';
import * as B from '../game/balance';
import { fmtMoney } from '../core/util';

/** Everything 3D for a running game, kept in sync with game events. */
const PAX_PER_WALKER = 2;

/**
 * How far a tree's or house's centre keeps back from the middle of track: half the track's width
 * (it goes with the railway's scale) and the tree's or house's own (it doesn't).
 */
const TRACK_CLEAR = {
  trees: 0.25 * B.RAIL_SCALE + 0.4, double: 0.55 * B.RAIL_SCALE + 0.4,
  houses: 0.25 * B.RAIL_SCALE + 0.38, sidingTrees: 0.25 * B.RAIL_SCALE + 0.3, sidingHouses: 0.25 * B.RAIL_SCALE + 0.38,
};

export class GameView {
  view: View;
  track: TrackView;
  private forest: Scatter;
  private houses: Scatter;
  private townHouses: TownHouses;
  private stations = new Map<number, StationView>();
  private trains = new Map<number, TrainView>();
  private townLabels = new Map<number, CSS2DObject>();
  private depositLabels = new Map<number, CSS2DObject>();
  private depositLayer = new THREE.Group();
  /** The ground where raw-material sites help, tinted (see showDepositFields). */
  private fieldMesh: THREE.Mesh | null = null;
  private fieldKey = '';
  private footMesh: THREE.Group | null = null;
  /** A raw-material site's icon was clicked. */
  onDepositClick: (id: number) => void = () => {};
  /** "Buy land" markers off the map's edges. */
  private landLayer = new THREE.Group();
  private industries = new Map<number, IndustryView>();
  private treesShown = 0;
  /** Set by the controller: a land marker was clicked. */
  onLandMarker: ((tx: number, tz: number) => void) | null = null;
  private fx = new Effects();
  route: RouteView;
  private survey: SurveyView;
  private signals: SignalView;
  private sidingsDirty = true;
  /** Buffer stops at the ends of the line. */
  private stubGroup = new THREE.Group();
  private stubMats = {
    beam: new THREE.MeshStandardMaterial({ color: 0xa8342a, roughness: 0.8 }),
    post: new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.95 }),
    face: new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.8 }),
  };
  private dying: StationView[] = [];
  private floaters = new Floaters();
  private cursor: THREE.Mesh;
  private ring: THREE.LineLoop;
  private terrain: TerrainView;
  private raycaster = new THREE.Raycaster();
  private smokeAcc = new Map<number, number>();
  private walkers = new Walkers();
  rivals: RivalView;
  private paxSeen = new Map<number, { pax: number; acc: number }>();

  constructor(container: HTMLElement, private game: Game) {
    const world = game.world, hm = world.hm;
    this.view = new View(container, TILE);
    this.fitBounds();
    const scene = this.view.scene;
    this.terrain = new TerrainView(hm, world.land);
    scene.add(this.terrain.group);
    this.forest = buildForest(world);
    this.houses = new Scatter();
    this.townHouses = new TownHouses(world, hm, this.houses);
    this.track = new TrackView(hm);
    this.track.groundColor = (x, z) => landInfo(landAt(world.land, x, z)).color;
    scene.add(this.forest.group, this.houses.group, this.track.group, this.fx.group, this.floaters.group, this.walkers.mesh);
    this.route = new RouteView(game);
    this.signals = new SignalView(game);
    scene.add(this.signals.group);
    scene.add(this.route.group);
    this.survey = new SurveyView(game);
    scene.add(this.survey.group);
    this.rivals = new RivalView(game, this.fx, (pts, loop) => {
      this.forest.clearNear(pts, loop ? TRACK_CLEAR.sidingTrees : TRACK_CLEAR.trees);
      this.houses.clearNear(pts, loop ? TRACK_CLEAR.sidingHouses : TRACK_CLEAR.houses);
    }, (x, z) => landInfo(landAt(world.land, x, z)).color);
    scene.add(this.rivals.group);

    // Construction crew: dust at the head of new track, clearing trees as it goes.
    let kick = 0;
    this.track.onWork = (pts, head, side) => {
      this.forest.clearNear(pts, TRACK_CLEAR.trees);
      this.houses.clearNear(pts, TRACK_CLEAR.houses);
      kick += pts.length;
      while (kick >= 2) { kick -= 2; this.fx.dustKick(head, side); }
    };

    for (const t of world.towns) this.addTownLabel(t);
    this.treesShown = world.trees.length;
    this.refreshTownLabels();
    scene.add(this.landLayer);
    this.refreshLandMarkers();
    scene.add(this.depositLayer);
    this.refreshDeposits();

    this.cursor = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.06, 6, 24).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    this.cursor.renderOrder = 10;
    this.cursor.visible = false;
    scene.add(this.cursor);

    this.ring = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xfff6c8, transparent: true, opacity: 0.9 }));
    this.ring.visible = false;
    scene.add(this.ring);

    game.on((e) => {
      switch (e.type) {
        case 'terrain': {
          this.terrain.reshaped(e.x0, e.z0, e.x1, e.z1);
          // Trees and houses on the new cuttings and banks go with the earth.
          if (e.edge) { const open = openPts(e.edge); this.forest.clearNear(open, BED_HALF + 0.6); this.houses.clearNear(open, BED_HALF + 0.4); }
          break;
        }
        case 'edgeAdded':
          this.track.addEdge(e.edge, e.built ? 'full' : 'none');
          // Restored, or a piece of split track (its construction may have been cut short): clear it now.
          if (!e.built) { const open = openPts(e.edge); this.forest.clearNear(open, e.edge.graded ? BED_HALF + 0.6 : e.edge.double ? TRACK_CLEAR.double : TRACK_CLEAR.trees); this.houses.clearNear(open, e.edge.graded ? BED_HALF + 0.4 : TRACK_CLEAR.houses); }
          if (e.built) this.fx.dustBurst(e.edge.pts[0], 0.4, 6, 0.7);
          break;
        case 'edgeUpgraded': {
          this.track.removeEdge(e.edge.id);
          this.track.addEdge(e.edge, 'second');
          const pts = e.edge.pts;
          for (let i = 0; i < pts.length; i += Math.max(3, Math.floor(pts.length / 12))) this.fx.dustBurst(pts[i], 0.3, 2, 0.6);
          break;
        }
        case 'bridgeChanged': {
          this.track.removeEdge(e.edge.id);
          this.track.addEdge(e.edge, 'none');
          const br = e.edge.bridges[e.index];
          if (br) for (let i = br.from; i <= br.to; i += 3) this.fx.dustBurst(e.edge.pts[i], 0.5, 3, 0.9);
          break;
        }
        case 'blocks': {
          this.signals.rebuild(); this.sidingsDirty = true;
          // A station whose track was doubled (or undoubled) steps its platform back (or in).
          for (const [id, old] of this.stations) {
            const st = game.stations.get(id);
            if (!st || old.shift === this.platformShift(st)) continue;
            scene.remove(old.group); old.dispose();
            const sv = this.stationView(st, false);
            this.stations.set(id, sv);
            scene.add(sv.group);
          }
          break;
        }
        case 'edgeRemoved':
          this.track.removeEdge(e.id);
          if (e.demolished) {
            const pts = e.demolished;
            const every = Math.max(2, Math.floor(pts.length / 25));
            for (let i = 0; i < pts.length; i += every) this.fx.dustBurst(pts[i], 0.25, 2, 0.7);
          }
          break;
        case 'stationAdded': {
          const sv = this.stationView(e.station, !e.instant);
          this.stations.set(e.station.id, sv);
          scene.add(sv.group);
          const s = e.station;
          const side = new THREE.Vector3(-s.dir.y, 0, s.dir.x), along = new THREE.Vector3(s.dir.x, 0, s.dir.y);
          const pts: THREE.Vector3[] = [];
          // The depot is drawn STATION_SCALE larger, back from the platform's rear edge.
          const k = e.station.freight ? 1 : B.STATION_SCALE, wide = 1.3 * Math.max(1, k), deep = DEPOT_BASE.z + (1.9 - DEPOT_BASE.z) * k;
          for (let a = -wide; a <= wide + 1e-6; a += 0.4) for (let b = 0.3; b <= deep + 1e-6; b += 0.4) {
            pts.push(new THREE.Vector3(s.x, s.y, s.z).addScaledVector(along, a * B.RAIL_SCALE).addScaledVector(side, b * B.RAIL_SCALE));
          }
          this.forest.clearNear(pts, 0.5); this.houses.clearNear(pts, 0.5);
          if (!e.instant) this.fx.dustBurst(sv.center(), 1.3, 45, 1.1);
          this.refreshTownLabels(); // its towns' needs show now
          break;
        }
        case 'stationTurned': {
          // Rebuilt facing the other way, so its loop lines up with a neighbour's.
          const old = this.stations.get(e.station.id);
          if (old) { scene.remove(old.group); old.dispose(); }
          const sv = this.stationView(e.station, false);
          this.stations.set(e.station.id, sv);
          scene.add(sv.group);
          this.sidingsDirty = true;
          break;
        }
        case 'stationRemoved': {
          const sv = this.stations.get(e.id);
          if (sv) { sv.demolish(); this.dying.push(sv); this.stations.delete(e.id); this.fx.dustBurst(sv.center(), 1.2, 40, 1); }
          this.refreshTownLabels();
          break;
        }
        case 'trainAdded': {
          const tv = new TrainView(e.train);
          this.trains.set(e.train.id, tv);
          scene.add(tv.group);
          tv.update(e.train);
          if (!e.instant) this.fx.steamBurst(tv.smokeOrigin(new THREE.Vector3()), 26);
          break;
        }
        case 'trainChanged': {
          const old = this.trains.get(e.train.id);
          if (old) { scene.remove(old.group); old.dispose(); }
          const tv = new TrainView(e.train);
          this.trains.set(e.train.id, tv);
          scene.add(tv.group);
          tv.update(e.train);
          this.fx.steamBurst(tv.smokeOrigin(new THREE.Vector3()), 14);
          break;
        }
        case 'trainRemoved': {
          const tv = this.trains.get(e.id);
          if (tv) { scene.remove(tv.group); tv.dispose(); this.trains.delete(e.id); }
          break;
        }
        case 'revenue': this.floaters.add(e.pos, '+' + fmtMoney(e.amount)); break;
        case 'towns': this.townHouses.update(); this.refreshTownLabels(); break;
        case 'deposits': this.refreshDeposits(); break;
        case 'tileAdded': this.tileAdded(e.tx, e.tz, e.towns); break;
        case 'industryAdded': {
          const iv = new IndustryView(this.game.world.hm, e.industry);
          this.industries.set(e.industry.id, iv);
          this.view.scene.add(iv.group);
          // Clear the ground: trees off the fields, houses off a plant's lot.
          const ind = e.industry, half = B2.sizeOf(ind.kind) * scaleOf(ind) + (isFarm(ind) ? 0.3 : 0.2);
          const pts: THREE.Vector3[] = [], c = Math.cos(ind.rot), s = Math.sin(ind.rot);
          for (let u = -half; u <= half; u += 0.4) for (let v = -half; v <= half; v += 0.4) pts.push(new THREE.Vector3(ind.x + u * c + v * s, 0, ind.z - u * s + v * c));
          this.forest.clearNear(pts, 0.35);
          this.houses.clearNear(pts, 0.35);
          if (!e.instant) for (let i = 0; i < 6; i++) this.fx.dustBurst(new THREE.Vector3(ind.x + (Math.random() - 0.5) * half * 2, this.game.world.hm.get(ind.x, ind.z), ind.z + (Math.random() - 0.5) * half * 2), 0.5, 3, 0.8);
          this.refreshStops();
          break;
        }
        case 'industryRemoved': {
          const iv = this.industries.get(e.id);
          if (iv) { this.view.scene.remove(iv.group); iv.dispose(); this.industries.delete(e.id); }
          this.refreshStops();
          break;
        }
        case 'industries': for (const iv of this.industries.values()) iv.refresh(); break;
        case 'monthEnd': this.refreshLandMarkers(); break;
      }
    });
  }

  /** A small marker on each known source of a raw material. */
  private addTownLabel(t: Town) {
    // Anchored by its bottom edge, so the rows it gains (needs, an order) grow upward, clear of the station's tag.
    const div = document.createElement('div');
    div.className = 'town-anchor';
    const inner = document.createElement('div');
    inner.className = 'town-label';
    div.appendChild(inner);
    const obj = new CSS2DObject(div);
    obj.position.set(t.x, Math.max(this.game.world.hm.get(t.x, t.z), SEA) + 2.4, t.z);
    this.view.scene.add(obj);
    this.townLabels.set(t.id, obj);
  }

  /** The map grew: its ground, trees, towns and raw materials. */
  private tileAdded(tx: number, tz: number, towns: Town[]) {
    const world = this.game.world;
    this.terrain.addTile(tx, tz);
    this.fitBounds();
    this.forest.absorb(buildForest(world, world.trees.slice(this.treesShown), tileSalt(tx, tz)));
    this.treesShown = world.trees.length;
    this.townHouses.add(towns);
    for (const t of towns) this.addTownLabel(t);
    this.refreshTownLabels();
    this.refreshDeposits();
    this.refreshLandMarkers();
    // A puff of dust over the new country.
    const c = new THREE.Vector3((tx + 0.5) * TILE, 0, (tz + 0.5) * TILE);
    for (let i = 0; i < 14; i++) {
      const p = c.clone().add(new THREE.Vector3((Math.random() - 0.5) * TILE * 0.8, 0, (Math.random() - 0.5) * TILE * 0.8));
      p.y = Math.max(world.hm.get(p.x, p.z), SEA);
      this.fx.dustBurst(p, 1.2, 4, 1.4);
    }
  }

  /** A "+" off each side of the map where land can be bought, with its price and a survey on hover. */
  refreshLandMarkers() {
    for (const o of [...this.landLayer.children]) { this.landLayer.remove(o); if (o instanceof CSS2DObject) o.element.remove(); }
    const g = this.game, world = g.world, T = world.hm.tiles;
    const price = g.landPrice();
    for (const { tx, tz } of buyable(world)) {
      // Off the middle of a side the new tile would share.
      const side = ([[0, -1], [1, 0], [0, 1], [-1, 0]] as const).find(([dx, dz]) => T.has(tx + dx, tz + dz))!;
      const [dx, dz] = side;
      const ex = (tx + 0.5) * TILE + dx * TILE / 2, ez = (tz + 0.5) * TILE + dz * TILE / 2;
      const kind = TILE_KINDS[surveyTile(world, tx, tz)];
      const el = document.createElement('div');
      el.className = 'land-marker' + (price > g.money ? ' dear' : '');
      el.innerHTML = `<button aria-label="Buy land">+</button><div class="land-tip"><b>Buy this land: ${fmtMoney(price)}</b><span>Survey: ${kind.name}</span><small>${kind.blurb}</small></div>`;
      el.querySelector('button')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onLandMarker?.(tx, tz); });
      const obj = new CSS2DObject(el);
      obj.position.set(ex - dx * 2, Math.max(world.hm.get(ex + dx * 0.5, ez + dz * 0.5), SEA) + 3, ez - dz * 2);
      this.landLayer.add(obj);
    }
  }

  refreshDeposits() {
    const hm = this.game.world.hm;
    for (const d of this.game.knownDeposits()) {
      if (this.depositLabels.has(d.id)) continue;
      const r = RESOURCES[d.kind];
      const div = document.createElement('div');
      div.className = `deposit-label dep-${d.kind}`;
      div.textContent = r.icon;
      div.title = `${r.name}${d.richness > 1.15 ? ' (rich)' : d.richness < 0.8 ? ' (poor)' : ''}: click to see where it helps`;
      div.addEventListener('click', (e) => { e.stopPropagation(); this.onDepositClick(d.id); });
      const obj = new CSS2DObject(div);
      obj.position.set(d.x, Math.max(hm.get(d.x, d.z), SEA) + 0.9, d.z);
      this.depositLayer.add(obj);
      this.depositLabels.set(d.id, obj);
    }
  }

  /**
   * Tint the ground where these sites make a farm, mine, camp or fishery do better: brightest
   * where they help most, fading out off each site's patch of ground.
   */
  showDepositFields(deps: Deposit[]) {
    const key = deps.map((d) => d.id).join(',');
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    if (this.fieldMesh) { this.view.scene.remove(this.fieldMesh); this.fieldMesh.geometry.dispose(); this.fieldMesh = null; }
    if (!deps.length) return;
    const world = this.game.world, hm = world.hm, step = 0.5;
    // Three bands, square by square: on the site's ground (full help), then fading off it.
    const BANDS = [
      { min: 0.999, color: new THREE.Color(0xff7a1a), alpha: 0.6 }, // on the site's own ground
      { min: 0.45, color: new THREE.Color(0xffb02e), alpha: 0.46 },
      { min: 0.02, color: new THREE.Color(0xffe680), alpha: 0.34 },
    ];
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const y = (x: number, z: number) => Math.max(hm.get(x, z), SEA) + 0.07;
    const best = new Map<string, number>(); // strongest site at each square (sites can overlap)
    for (const d of deps) {
      const p = depositPatch(world, d), F = B.DEPOSIT_FALLOFF;
      for (let z = Math.floor((p.z0 - F) / step) * step; z <= p.z1 + F; z += step) for (let x = Math.floor((p.x0 - F) / step) * step; x <= p.x1 + F; x += step) {
        const v = depositStrength(world, d, x + step / 2, z + step / 2);
        const k = `${x},${z}`;
        if (v > (best.get(k) ?? 0)) best.set(k, v);
      }
    }
    for (const [k, v] of best) {
      const band = BANDS.find((b) => v >= b.min);
      if (!band) continue;
      const [x, z] = k.split(',').map(Number);
      const base = pos.length / 3;
      for (const [cx, cz] of [[x, z], [x + step, z], [x, z + step], [x + step, z + step]]) {
        pos.push(cx, y(cx, cz), cz);
        col.push(band.color.r, band.color.g, band.color.b, band.alpha);
      }
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.fieldMesh = new THREE.Mesh(geo, mat);
    this.fieldMesh.renderOrder = 1;
    this.view.scene.add(this.fieldMesh);
  }

  /**
   * Where a farm, mine, camp or plant would stand: its square, turned as it will be, draped on
   * the ground. For farms, mines and camps each bit is coloured by how much it would yield there
   * (red poor, through yellow, to green; gold where a raw-material site helps too).
   */
  showFootprint(f: { kind: B.IndustryKind; x: number; z: number; rot: number; ok: boolean; scale?: number } | null) {
    if (this.footMesh) { this.view.scene.remove(this.footMesh); this.footMesh.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineLoop) o.geometry.dispose(); }); this.footMesh = null; }
    if (!f) return;
    const hm = this.game.world.hm, world = this.game.world;
    const half = B.sizeOf(f.kind) * (f.scale ?? 1), farm = !!B.industryById(f.kind).makes;
    const n = Math.max(4, Math.round((half * 2) / 0.4));
    const cs = Math.cos(f.rot), sn = Math.sin(f.rot);
    const at = (u: number, v: number) => ({ x: f.x + u * cs + v * sn, z: f.z - u * sn + v * cs });
    const y = (x: number, z: number) => Math.max(hm.get(x, z), SEA) + 0.09;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    // Its own scale, apart from the raw-material shading round it: red poor, yellow fair,
    // green good land, deep emerald good land on a site's ground too.
    const RAMP = [[0, 0xd8553f], [0.3, 0xf2d04a], [0.6, 0x7fd65a], [1, 0x0f9b6e]].map(([t, c]) => ({ t, c: new THREE.Color(c) }));
    const ramp = (q: number, out: THREE.Color) => {
      for (let r = 1; r < RAMP.length; r++) if (q <= RAMP[r].t) return out.copy(RAMP[r - 1].c).lerp(RAMP[r].c, (q - RAMP[r - 1].t) / (RAMP[r].t - RAMP[r - 1].t));
      return out.copy(RAMP[RAMP.length - 1].c);
    };
    const k = new THREE.Color(), red = new THREE.Color(0xd8553f);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = -half + (i * 2 * half) / n, v = -half + (j * 2 * half) / n, p = at(u, v);
      pos.push(p.x, y(p.x, p.z), p.z);
      if (!farm || f.kind === 'fishery') k.setHex(f.ok ? 0xfff2c0 : 0xd8553f);
      else {
        const fit = Math.min(1, landFit(world, f.kind, p.x, p.z));
        const b = Math.min(1, spotBonus(world, f.kind, p.x, p.z) / B.DEPOSIT_BONUS);
        ramp(fit * (0.6 + 0.4 * b), k);
        if (!f.ok) k.lerp(red, 0.35); // can't go here: still show the ground, tinted
      }
      col.push(k.r, k.g, k.b, 0.78);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.setIndex(idx);
    const g = new THREE.Group();
    const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    fill.renderOrder = 3;
    g.add(fill);
    // Its edge, following the ground.
    const edge: THREE.Vector3[] = [];
    const steps = n * 2;
    for (const [u0, v0, du, dv] of [[-half, -half, 1, 0], [half, -half, 0, 1], [half, half, -1, 0], [-half, half, 0, -1]]) {
      for (let t = 0; t < steps; t++) { const p = at(u0 + (du * 2 * half * t) / steps, v0 + (dv * 2 * half * t) / steps); edge.push(new THREE.Vector3(p.x, y(p.x, p.z) + 0.02, p.z)); }
    }
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(edge), new THREE.LineBasicMaterial({ color: f.ok ? 0xffffff : 0xff6b5b, transparent: true, opacity: 0.95, depthTest: false }));
    line.renderOrder = 4;
    g.add(line);
    this.footMesh = g;
    this.view.scene.add(g);
  }

  /** Ring the icon of the site picked. */
  markDeposit(id: number | null) {
    for (const [did, obj] of this.depositLabels) obj.element.classList.toggle('on', did === id);
  }

  refreshTownLabels(highlight: Set<number> = new Set()) {
    for (const t of this.game.world.towns) {
      const el = this.townLabels.get(t.id)!.element.firstElementChild as HTMLElement;
      // Only towns you serve: a station of yours there (a freight stop serves no town).
      const served = [...this.game.stations.values()].some((st) => st.towns.includes(t.id));
      const needs = served ? this.game.townNeeds(t) : [];
      const row = needs.length ? `<span class="needs" data-town="${t.id}">${needs.map((n) => `<i class="${n.urgent ? 'urgent' : ''}" data-tip="${escapeAttr(`${n.icon} ${n.text}`)}">${n.icon}</i>`).join('')}</span>` : '';
      el.innerHTML = `<b>${t.name}${t.port ? ' <i title="Harbour">⚓</i>' : ''}</b><span>${t.pop.toLocaleString('en-US')}</span>${row}`;
      el.classList.toggle('highlight', highlight.has(t.id));
    }
  }

  // ------------------------------------------------------------ overlays

  setCursor(pos: THREE.Vector3 | null, color = 0xffffff, scale = 1) {
    this.cursor.visible = !!pos;
    if (!pos) return;
    this.cursor.position.copy(pos).add(new THREE.Vector3(0, 0.15, 0));
    this.cursor.scale.setScalar(scale);
    (this.cursor.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  /** Catchment circle draped over the terrain. */
  setRing(x: number | null, z = 0, r = 0) {
    this.ring.visible = x !== null;
    if (x === null) return;
    const hm = this.game.world.hm, pts: number[] = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      pts.push(px, Math.max(hm.get(px, pz), SEA) + 0.2, pz);
    }
    this.ring.geometry.dispose();
    this.ring.geometry = new THREE.BufferGeometry();
    this.ring.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }

  // -------------------------------------------------------------- picking

  private ray(cx: number, cy: number) {
    const r = this.view.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.view.camera);
    return this.raycaster.ray;
  }

  /** Keep the camera over the map, now however big it is. */
  private fitBounds() {
    const t = this.game.world.hm.tiles;
    this.view.bounds = { x0: t.x0, z0: t.z0, x1: t.x1, z1: t.z1 };
    // Room to stand back and see it all.
    const k = Math.max(t.x1 - t.x0, t.z1 - t.z0) / TILE;
    this.view.controls.maxDistance = 240 * (1 + (k - 1) * 0.6);
    const fog = this.view.scene.fog as THREE.Fog;
    fog.near = 260 * (1 + (k - 1) * 0.6); fog.far = 560 * (1 + (k - 1) * 0.6);
  }

  /** March the ray across the heightmap (water counts as ground). */
  pickGround(cx: number, cy: number): THREE.Vector3 | null {
    const { origin: o, direction: d } = this.ray(cx, cy);
    const hm = this.game.world.hm;
    const ground = (x: number, z: number) => Math.max(hm.get(x, z), SEA);
    let t = o.y > 25 && d.y < 0 ? (o.y - 25) / -d.y : 0;
    let prev = t;
    for (; t < 1500; t += 0.4) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y < -6) return null;
      if (hm.inside(x, z) && y <= ground(x, z)) {
        let lo = prev, hi = t;
        for (let i = 0; i < 12; i++) {
          const m = (lo + hi) / 2;
          const mx = o.x + d.x * m, mz = o.z + d.z * m;
          if (o.y + d.y * m <= ground(mx, mz)) hi = m; else lo = m;
        }
        const px = o.x + d.x * hi, pz = o.z + d.z * hi;
        return new THREE.Vector3(px, ground(px, pz), pz);
      }
      prev = t;
    }
    return null;
  }

  pickIndustry(cx: number, cy: number): number | null {
    this.ray(cx, cy);
    const hits = this.raycaster.intersectObjects([...this.industries.values()].map((v) => v.group), true);
    for (const h of hits) if (h.object.userData.industryId !== undefined) return h.object.userData.industryId as number;
    return null;
  }

  pickTrain(cx: number, cy: number): number | null {
    this.ray(cx, cy);
    const hits = this.raycaster.intersectObjects([...this.trains.values()].map((t) => t.group), true);
    return hits.length ? (hits[0].object.userData.trainId as number) : null;
  }

  pickRivalTrain(cx: number, cy: number) { this.ray(cx, cy); return this.rivals.pickTrain(this.raycaster); }
  pickRivalStation(cx: number, cy: number) { this.ray(cx, cy); return this.rivals.pickStation(this.raycaster); }

  pickStation(cx: number, cy: number): number | null {
    this.ray(cx, cy);
    const hits = this.raycaster.intersectObjects([...this.stations.values()].map((s) => s.group), true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData.stationId === undefined) o = o.parent;
      if (o) return o.userData.stationId as number;
    }
    return null;
  }

  cameraDistance() {
    return this.view.camera.position.distanceTo(this.view.controls.target);
  }

  // ---------------------------------------------------------------- frame

  /** Each station gets a passing siding on the far side from the depot. */
  private platformShift(st: Station) { return this.game.stationDouble(st) ? LANE : 0; }

  private stationView(st: Station, animate: boolean): StationView {
    const hm = this.game.world.hm;
    return new StationView(st, animate, this.platformShift(st), st.freight ? this.game.stopKind(st) : undefined, (x, z) => hm.get(x, z));
  }

  /** A freight stop shows what it loads: rebuild any whose farms have changed. */
  private refreshStops() {
    for (const [id, old] of this.stations) {
      const st = this.game.stations.get(id);
      if (!st?.freight || old.kind === this.game.stopKind(st)) continue;
      this.view.scene.remove(old.group); old.dispose();
      const sv = this.stationView(st, false);
      this.stations.set(id, sv);
      this.view.scene.add(sv.group);
    }
  }

  /**
   * Passing loops beside each station. A loop runs alongside the platform, then curves back
   * into the main line. Where the next station is close enough that the curves would cross,
   * the two loops instead join into one continuous second track, meeting halfway.
   */
  private rebuildSidings() {
    const g = this.game, paths: THREE.Vector3[][] = [], crossings: THREE.Vector3[][] = [];
    const a = B.XO_START, b = B.XO_END;
    const clear = (pts: THREE.Vector3[]) => { this.forest.clearNear(pts, TRACK_CLEAR.sidingTrees); this.houses.clearNear(pts, TRACK_CLEAR.sidingHouses); };
    for (const st of g.stations.values()) {
      const node = g.net.nodes.get(st.nodeId);
      if (!node || !node.edges.length) continue;
      const L = g.platformLen(st.id);
      const span = L + b + 0.3;
      const taper = (u: number) => 1 - smoothstep(L + a, L + b, u);
      if (g.stationDouble(st)) {
        // The two running tracks are the platforms. Beyond each end a scissors crossover lets
        // trains reach either one; where single track leaves, both tracks curve together into it.
        for (const eid of node.edges.slice(0, 2)) {
          const line = this.walkLine(node.id, eid, span);
          if (g.net.edges.get(eid)?.double) {
            for (const o of [-LANE, LANE]) {
              crossings.push(this.offsetAlong(line, L + a - 0.1, L + b + 0.1, (u) => o * (1 - 2 * smoothstep(L + a, L + b, u))));
            }
            continue;
          }
          for (const o of [-LANE, LANE]) {
            const pts = [new THREE.Vector3(node.x, node.y, node.z).add(new THREE.Vector3(-line[0].t.y * o, 0, line[0].t.x * o)),
              ...line.map(({ p: q, u, t }) => q.clone().add(new THREE.Vector3(-t.y * o * taper(u), 0, t.x * o * taper(u))))];
            paths.push(pts);
            clear(pts);
          }
        }
        // Added platform tracks: beyond track 1, curving in to the running track at the crossovers
        // (or into the single line where single track leaves).
        for (let k = 2; k < g.stationTracks(st); k++) {
          const off = LANE + (k - 1) * 2 * LANE;
          const halves = node.edges.slice(0, 2).map((eid) => {
            const e = g.net.edges.get(eid)!;
            const base = e.double ? LANE : 0;
            const sign = g.loopSide(st, g.net.leavingDir(node.id, e));
            return this.walkLine(node.id, eid, span).map(({ p: q, u, t }) => {
              const o = (base + (off - base) * taper(u)) * sign;
              return q.clone().add(new THREE.Vector3(-t.y * o, 0, t.x * o));
            });
          });
          const centre = new THREE.Vector3(node.x, node.y, node.z).add(new THREE.Vector3(st.dir.y * off, 0, -st.dir.x * off));
          const pts = [...(halves[1] ?? []).reverse(), centre, ...(halves[0] ?? [])];
          paths.push(pts);
          clear(pts);
        }
        continue;
      }
      const off = g.sidingOffset(st);
      const partners = g.loopPartners.get(st.id) ?? [];
      // One half per direction out of the station, each as offset points moving away from it.
      const halves = node.edges.slice(0, 2).map((eid) => {
        const p = partners.find((q) => q.firstEdge === eid);
        const other = p && g.stations.get(p.other);
        const merged = !!(p && other && g.loopSide(st, p.leave) === g.loopSide(other, p.arrive));
        const reach = merged ? p!.dist / 2 : span;
        const offEnd = merged ? (off + g.sidingOffset(other!)) / 2 : off;
        const line = this.walkLine(node.id, eid, reach);
        const travel0 = g.net.leavingDir(node.id, g.net.edges.get(eid)!);
        const sign = g.loopSide(st, travel0);
        return line.map(({ p: q, u, t }) => {
          const w = merged ? 1 : taper(u);
          const o = (off + (offEnd - off) * smoothstep(0, reach, u)) * w * sign;
          return q.clone().add(new THREE.Vector3(-t.y * o, 0, t.x * o));
        });
      });
      const centre = new THREE.Vector3(node.x, node.y, node.z).add(new THREE.Vector3(st.dir.y * off, 0, -st.dir.x * off));
      const pts = [...(halves[1] ?? []).reverse(), centre, ...(halves[0] ?? [])];
      paths.push(pts);
      clear(pts);
    }
    // Where double track runs into single: the two tracks curve together on the single line just
    // past the junction (trains ease across the same way: see TrackNet's legs).
    for (const n of g.net.nodes.values()) {
      if (n.stationId !== undefined || n.edges.length !== 2) continue;
      const es = n.edges.map((id) => g.net.edges.get(id));
      const single = es.find((e) => e && !e.double), dbl = es.find((e) => e?.double);
      if (!single || !dbl) continue;
      const line = this.walkLine(n.id, single.id, B.XO_END + 0.1);
      const start = { p: new THREE.Vector3(n.x, n.y, n.z), u: 0, t: line[0]?.t ?? new THREE.Vector2(1, 0) };
      // Rails only, on the single track's own ties (laid ties would pile up on them).
      for (const o of [-LANE, LANE]) crossings.push(this.offsetAlong([start, ...line], 0, B.XO_END, (u) => o * (1 - smoothstep(0, B.XO_END, u))));
    }
    // Crossovers the player laid: a scissors either side of the node.
    const R = 0.9 * B.RAIL_SCALE;
    for (const n of g.net.nodes.values()) {
      if (!n.crossover || !g.blocks.isCrossover(n.id)) continue;
      const [e0, e1] = n.edges;
      const back = this.walkLine(n.id, e0, R + 0.05).reverse().map(({ p, u, t }) => ({ p, u: -u, t: t.clone().negate() }));
      const line = [...back, { p: new THREE.Vector3(n.x, n.y, n.z), u: 0, t: back[back.length - 1]?.t ?? new THREE.Vector2(1, 0) }, ...this.walkLine(n.id, e1, R + 0.05)];
      for (const o of [-LANE, LANE]) crossings.push(this.offsetAlong(line, -R, R, (u) => o * (1 - 2 * smoothstep(-R, R, u))));
      clear(line.map((x) => x.p));
    }
    this.rebuildStubs(paths, clear);
    this.track.setSidings(paths, crossings);
  }

  /** End of the line: every station track runs on straight past the station point to a buffer stop. */
  private rebuildStubs(paths: THREE.Vector3[][], clear: (pts: THREE.Vector3[]) => void) {
    const g = this.game;
    for (const o of [...this.stubGroup.children]) {
      this.stubGroup.remove(o);
      o.traverse((m) => { if (m instanceof THREE.Mesh) m.geometry.dispose(); });
    }
    if (!this.stubGroup.parent) this.view.scene.add(this.stubGroup);
    const SL = B.STUB_LEN;
    for (const st of g.stations.values()) {
      const node = g.net.nodes.get(st.nodeId);
      if (!node || !g.terminus(st)) continue;
      const first = this.walkLine(node.id, node.edges[0], 0.5)[0];
      if (!first) continue;
      const ux = -first.t.x, uz = -first.t.y; // on past the station point
      const vx = st.dir.y, vz = -st.dir.x; // across, away from the depot
      const at = (w: number, lat: number) => new THREE.Vector3(node.x + ux * w + vx * lat, node.y, node.z + uz * w + vz * lat);
      const yaw = Math.atan2(ux, uz);
      for (const x of g.stationLanes(st)) {
        const pts: THREE.Vector3[] = [];
        for (let w = 0; w <= SL + 1e-6; w += 0.1) pts.push(at(w, x));
        paths.push(pts);
        clear(pts);
        // The buffer stop: a red beam with a white face on two posts, braced back into the ground.
        const stop = new THREE.Group();
        stop.position.copy(at(SL, x));
        stop.rotation.y = yaw;
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.09), this.stubMats.beam);
        beam.position.set(0, 0.2, 0);
        const face = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.01), this.stubMats.face);
        face.position.set(0, 0.2, -0.05);
        stop.add(beam, face);
        for (const sx of [-0.17, 0.17]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.06), this.stubMats.post);
          post.position.set(sx, 0.12, 0);
          const brace = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.3), this.stubMats.post);
          brace.position.set(sx, 0.1, 0.12);
          brace.rotation.x = 0.55;
          stop.add(post, brace);
        }
        stop.scale.setScalar(B.RAIL_SCALE);
        stop.traverse((m) => { if (m instanceof THREE.Mesh) { m.castShadow = true; m.receiveShadow = true; } });
        this.stubGroup.add(stop);
      }
    }
  }

  /** Finely spaced points along a walked line between distances u0 and u1, shifted sideways by off(u). */
  private offsetAlong(line: { p: THREE.Vector3; u: number; t: THREE.Vector2 }[], u0: number, u1: number, off: (u: number) => number) {
    const out: THREE.Vector3[] = [];
    if (line.length < 2) return out;
    const N = 16;
    for (let k = 0; k <= N; k++) {
      const u = u0 + ((u1 - u0) * k) / N;
      let i = 0;
      while (i < line.length - 2 && line[i + 1].u < u) i++;
      const A = line[i], Bp = line[i + 1];
      const f = THREE.MathUtils.clamp((u - A.u) / (Bp.u - A.u || 1), 0, 1);
      const p = A.p.clone().lerp(Bp.p, f);
      const t = Bp.t, o = off(u);
      out.push(p.add(new THREE.Vector3(-t.y * o, 0, t.x * o)));
    }
    return out;
  }

  /**
   * Points along the track leaving a node by an edge (continuing through plain joins), up to
   * distance `reach`, ending exactly there. Each has its distance u and travel direction t.
   */
  private walkLine(nodeId: number, edgeId: number, reach: number) {
    const g = this.game;
    const out: { p: THREE.Vector3; u: number; t: THREE.Vector2 }[] = [];
    let cur = nodeId, e = g.net.edges.get(edgeId), u = 0;
    const seen = new Set<number>();
    while (e && !seen.has(e.id) && u < reach) {
      seen.add(e.id);
      const pts = e.a === cur ? e.pts : e.pts.slice().reverse();
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const seg = a.distanceTo(b);
        const t = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
        if (u + seg >= reach) {
          out.push({ p: a.clone().lerp(b, (reach - u) / seg), u: reach, t });
          return out;
        }
        u += seg;
        out.push({ p: b, u, t });
      }
      const other = e.a === cur ? e.b : e.a;
      const n = g.net.nodes.get(other);
      if (!n || n.edges.length !== 2 || n.stationId !== undefined) break;
      e = g.net.edges.get(n.edges[0] === e.id ? n.edges[1] : n.edges[0]);
      cur = other;
    }
    return out;
  }

  /** Little figures walking on and off as a standing train's load changes. */
  private passengers(t: Train, tv: TrainView) {
    const seen = this.paxSeen.get(t.id) ?? { pax: t.pax, acc: 0 };
    this.paxSeen.set(t.id, seen);
    const delta = t.pax - seen.pax;
    seen.pax = t.pax;
    const sv = t.state === 'loading' && t.at.station !== null ? this.stations.get(t.at.station) : undefined;
    if (!sv || Math.abs(delta) < 1e-6) { seen.acc = 0; return; }
    seen.acc += Math.abs(delta) / PAX_PER_WALKER;
    const n = Math.min(6, Math.floor(seen.acc)); // keep fast-forward from flooding the platform
    seen.acc -= Math.floor(seen.acc);
    const boarding = delta > 0;
    const door = new THREE.Vector3(), plat = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      if (!tv.carPos(tv.activeCar(t.pax, boarding), door)) return;
      door.x += (Math.random() - 0.5) * 0.4; door.z += (Math.random() - 0.5) * 0.4;
      door.y -= 0.02;
      sv.platformPoint(door, plat);
      if (boarding) this.walkers.add(plat, door, i * 0.12);
      else this.walkers.add(door, plat, i * 0.12);
    }
  }

  frame(dt: number, render = true) {
    this.view.update(dt);
    if (this.sidingsDirty) { this.sidingsDirty = false; this.rebuildSidings(); }
    this.signals.update();
    const g = this.game;
    this.track.update(dt);
    this.survey.update(dt);
    for (const sv of this.stations.values()) sv.update(dt);
    this.dying = this.dying.filter((sv) => {
      if (!sv.update(dt)) return true;
      this.view.scene.remove(sv.group); sv.dispose();
      return false;
    });
    const simDt = g.paused ? 0 : dt * Math.min(g.speed, 2);
    const tmp = new THREE.Vector3();
    for (const [id, tv] of this.trains) {
      const t = g.trains.get(id);
      if (!t) continue;
      tv.update(t, dt);
      tv.setDeadlock(!!t.deadlock);
      this.passengers(t, tv);
      if (simDt > 0 && t.leg) {
        const rate = t.state === 'running' ? 6 + t.v * 4 : 1.2;
        const acc = (this.smokeAcc.get(id) ?? 0) + simDt * rate;
        const puffs = Math.floor(acc);
        for (let i = 0; i < puffs; i++) this.fx.chimney(tv.smokeOrigin(tmp), t.state === 'running' ? 1 : 0.4);
        this.smokeAcc.set(id, acc - puffs);
      }
    }
    for (const sv of this.stations.values()) sv.setCrowd(g.stations.get(sv.station.id)?.waiting ?? 0);
    this.rivals.frame(dt);
    this.fx.update(dt);
    this.townHouses.frame(dt);
    if (!this.game.paused) for (const iv of this.industries.values()) iv.update(dt);
    this.walkers.update(dt);
    this.floaters.update(dt);
    if (render) this.view.render();
  }
}

/** Text safe inside a double-quoted attribute. */
function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
