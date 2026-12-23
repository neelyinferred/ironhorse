import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { LANE, underground, GRADE_DISPLAY, type TEdge, type Plan } from '../game/track';
import type { HeightField } from '../world/heightmap';
import { SEA } from '../world/heightmap';
import { bandGeometry, yawForX, VERTS_PER_BAND_SEGMENT, type Band } from './geom';
import { buildBridge } from './bridgeView';
import { RAIL_SCALE as RS } from '../game/balance';

// Ballast keeps its depth (it beds the track into the ground); widths, ties and rails go by RAIL_SCALE.
const ballastBand = (double: boolean): Band[] =>
  [{ offset: 0, width: (double ? 1.1 : 0.5) * RS, bottomWidth: (double ? 1.4 : 0.78) * RS, y: -0.06, height: 0.1 }];
const TIE_TOP = 0.03 + 0.03 * RS; // ties sit on the ballast top, rails on the ties
const RAIL_BASE = TIE_TOP + 0.01;
/** The top of the rails above the track's path, where the wheels run. */
export const RAIL_TOP = RAIL_BASE + 0.035 * RS;
const railBands = (center: number): Band[] => [
  { offset: center - 0.11 * RS, width: 0.035 * RS, y: RAIL_BASE, height: 0.035 * RS },
  { offset: center + 0.11 * RS, width: 0.035 * RS, y: RAIL_BASE, height: 0.035 * RS },
];
/** Ties per track point: points are STEP apart, so smaller track wants them closer. */
const TIES_PER = RS < 0.8 ? 2 : 1;

interface Lane { rails: THREE.Mesh; ties: THREE.InstancedMesh }
interface Build {
  e: TEdge;
  ballast: THREE.Mesh | null; // null when only the second track is being added
  lanes: Lane[];
  bridges: { from: number; group: THREE.Group }[];
  t: number;
  dur: number;
  head: number;
}

export class TrackView {
  group = new THREE.Group();
  private edges = new Map<number, THREE.Group>();
  private sidings = new THREE.Group();
  private ballastMat = new THREE.MeshStandardMaterial({ color: 0x8b8072, roughness: 1 });
  private railMat = new THREE.MeshStandardMaterial({ color: 0x77716b, roughness: 0.45, metalness: 0.6 });
  private tieMat = new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 0.9 });
  private tieGeo = new THREE.BoxGeometry(0.46 * RS, 0.03 * RS, 0.08 * RS);
  private preview: THREE.Mesh | null = null;
  private previewMats = {
    ok: new THREE.MeshBasicMaterial({ color: 0x6fe06f, transparent: true, opacity: 0.55, depthWrite: false }),
    bad: new THREE.MeshBasicMaterial({ color: 0xe05a4a, transparent: true, opacity: 0.55, depthWrite: false }),
  };
  private highlight: THREE.Mesh | null = null;
  /** Notes over the preview: what each stretch costs, and the grade of the steep ones. */
  private notes = new THREE.Group();
  private steepMat = new THREE.MeshBasicMaterial({ color: 0xf0a830, transparent: true, opacity: 0.75, depthWrite: false });
  private building = new Map<number, Build>();
  /** Called as the work head passes new points (for dust and clearing trees). */
  onWork: (pts: THREE.Vector3[], head: THREE.Vector3, side: THREE.Vector3) => void = () => {};

  constructor(private hm: HeightField) {
    this.group.add(this.sidings);
  }

  /** Ties for one track, `center` units sideways from the path. */
  private ties(pts: THREE.Vector3[], center: number): THREE.InstancedMesh {
    const ties = new THREE.InstancedMesh(this.tieGeo, this.tieMat, pts.length * TIES_PER);
    const o = new THREE.Object3D(), q = new THREE.Vector3();
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const sx = -dz / l, sz = dx / l;
      for (let k = 0; k < TIES_PER; k++) {
        // The extra ties sit between this point and the next (the last point's stack on it).
        q.copy(p).lerp(pts[Math.min(pts.length - 1, i + 1)], k / TIES_PER);
        o.position.set(q.x + sx * center, q.y + TIE_TOP - 0.015 * RS, q.z + sz * center);
        o.rotation.set(0, yawForX(sx, sz), 0);
        o.updateMatrix();
        ties.setMatrixAt(i * TIES_PER + k, o.matrix);
      }
    });
    ties.receiveShadow = true;
    // Bound every tie now: three.js caches this sphere the first time it culls, and the
    // construction animation starts with count = 0, which would leave it empty for good.
    ties.computeBoundingSphere();
    return ties;
  }

  private lane(pts: THREE.Vector3[], center: number): Lane {
    const rails = new THREE.Mesh(bandGeometry(pts, railBands(center)), this.railMat);
    rails.receiveShadow = true; rails.castShadow = true;
    return { rails, ties: this.ties(pts, center) };
  }

  /**
   * anim: 'none' (instant), 'full' (new construction), 'second' (adding the
   * second track of a double-track upgrade).
   */
  addEdge(e: TEdge, anim: 'none' | 'full' | 'second' = 'none') {
    const g = new THREE.Group();
    g.userData.edgeId = e.id;
    const ballast = new THREE.Mesh(bandGeometry(e.pts, ballastBand(e.double)), this.ballastMat);
    ballast.receiveShadow = true;
    const lanes = e.double ? [this.lane(e.pts, -LANE), this.lane(e.pts, LANE)] : [this.lane(e.pts, 0)];
    g.add(ballast);
    for (const l of lanes) g.add(l.rails, l.ties);

    const bridges = e.bridges.map((br) => {
      const group = buildBridge(br.type, e.pts, br.from, br.to, this.hm, e.double);
      g.add(group);
      return { from: br.from, group };
    });
    // Tunnel portals: a stone face at each mouth, looking out along the track.
    for (const t of e.tunnels ?? []) {
      for (const [i, inward] of [[t.from, 1], [t.to, -1]] as const) {
        const portal = this.portal(e, i, inward, e.double);
        g.add(portal);
        bridges.push({ from: i, group: portal });
      }
    }
    this.edges.set(e.id, g);
    this.group.add(g);

    if (anim !== 'none') {
      const b: Build = anim === 'full'
        ? { e, ballast, lanes, bridges, t: 0, dur: THREE.MathUtils.clamp(e.len / 14, 0.6, 2.2), head: 0 }
        : { e, ballast: null, lanes: [lanes[1]], bridges: [], t: 0, dur: THREE.MathUtils.clamp(e.len / 18, 0.5, 1.8), head: 0 };
      this.building.set(e.id, b);
      this.applyProgress(b, 0);
    }
  }

  private portalMat = new THREE.MeshStandardMaterial({ color: 0x9a8f80, roughness: 0.95, flatShading: true });
  /** The ground's colour at a spot (set by the game view), for the earth banked round tunnel mouths. */
  groundColor: (x: number, z: number) => number = () => 0x8f877a;
  private mouthMat = new THREE.MeshBasicMaterial({ color: 0x14110e });

  /** A tunnel mouth at point i: a masonry face with a dark arch, set into the hillside. */
  private portal(e: TEdge, i: number, inward: 1 | -1, double: boolean): THREE.Group {
    const pts = e.pts, p = pts[i];
    const q = pts[Math.max(0, Math.min(pts.length - 1, i + inward * 2))];
    const ang = Math.atan2(q.x - p.x, q.z - p.z); // facing into the hill
    const w = double ? 1.75 : 1.15, h = 1.05, archW = double ? 1.25 : 0.62, archH = 0.62;
    const g = new THREE.Group();
    const face = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.32), this.portalMat);
    face.position.set(0, h / 2 - 0.08, 0.12);
    face.castShadow = true; face.receiveShadow = true;
    const coping = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.08, 0.4), this.portalMat);
    coping.position.set(0, h - 0.06, 0.12);
    // The dark opening: a rectangle under a half disc, just proud of the face.
    const shape = new THREE.Shape();
    shape.moveTo(-archW / 2, -0.06); shape.lineTo(archW / 2, -0.06); shape.lineTo(archW / 2, archH - archW / 2);
    shape.absarc(0, archH - archW / 2, archW / 2, 0, Math.PI, false);
    shape.lineTo(-archW / 2, -0.06);
    const mouth = new THREE.Mesh(new THREE.ShapeGeometry(shape, 10), this.mouthMat);
    mouth.position.set(0, 0, -0.045);
    mouth.rotation.y = Math.PI;
    // The hillside banked up round and over the mouth, so it looks cut into the slope.
    const earth = new THREE.MeshStandardMaterial({ color: this.groundColor(q.x, q.z), roughness: 1, flatShading: true });
    const mound = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), earth);
    mound.scale.set(w * 1.05, h * 1.05, 1.5);
    mound.position.set(0, h * 0.3, 1.6); // its front just behind the face
    mound.castShadow = true; mound.receiveShadow = true;
    g.add(face, coping, mouth, mound);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = ang;
    g.scale.setScalar(RS);
    return g;
  }

  private lag(b: Build) { return Math.min(0.12, 3 / Math.max(1, b.e.pts.length - 1)); }

  private applyProgress(b: Build, f: number) {
    const segs = b.e.pts.length - 1, lag = this.lag(b);
    const at = (x: number) => Math.round(THREE.MathUtils.clamp(x, 0, 1) * segs);
    // Ballast leads, ties follow, rails come last.
    if (b.ballast) b.ballast.geometry.setDrawRange(0, at(f) * VERTS_PER_BAND_SEGMENT);
    for (const l of b.lanes) {
      l.ties.count = at(f - lag) * TIES_PER;
      l.rails.geometry.setDrawRange(0, at(f - 2 * lag) * VERTS_PER_BAND_SEGMENT * 2);
    }
    for (const br of b.bridges) br.group.visible = at(f) >= br.from;
  }

  /** Advance construction animations (real time, runs while paused too). */
  update(dt: number) {
    for (const [id, b] of this.building) {
      b.t += dt;
      const total = 1 + 2 * this.lag(b);
      const f = (b.t / b.dur) * total; // run past 1 so the rails catch up
      this.applyProgress(b, f);
      const pts = b.e.pts;
      const headIdx = Math.min(pts.length - 1, Math.round(Math.min(1, f) * (pts.length - 1)));
      if (headIdx > b.head) {
        const p = pts[headIdx], q = pts[Math.max(0, headIdx - 1)];
        const side = new THREE.Vector3(-(p.z - q.z), 0, p.x - q.x).normalize();
        const open: THREE.Vector3[] = [];
        for (let k = b.head; k <= headIdx; k++) if (!underground(b.e, k)) open.push(pts[k]);
        if (open.length) this.onWork(open, p, side); // (no clearing or dust over a tunnel)
        b.head = headIdx;
      }
      if (f >= total) { this.applyProgress(b, 2); this.building.delete(id); }
    }
  }

  removeEdge(id: number) {
    const g = this.edges.get(id);
    if (!g) return;
    this.group.remove(g);
    this.building.delete(id);
    g.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); });
    this.edges.delete(id);
  }

  /** Replace all station passing sidings. Each entry is the siding's path. */
  /** Station loops and tapers (full track), and crossovers (rails only, laid over existing track). */
  setSidings(paths: THREE.Vector3[][], crossings: THREE.Vector3[][] = []) {
    for (const o of [...this.sidings.children]) {
      this.sidings.remove(o);
      o.traverse((m) => { if (m instanceof THREE.Mesh && m.geometry !== this.tieGeo) m.geometry.dispose(); });
    }
    for (const pts of paths) {
      if (pts.length < 3) continue;
      const g = new THREE.Group();
      const ballast = new THREE.Mesh(bandGeometry(pts, [{ offset: 0, width: 0.46 * RS, bottomWidth: 0.7 * RS, y: -0.065, height: 0.1 }]), this.ballastMat);
      ballast.receiveShadow = true;
      const lane = this.lane(pts, 0);
      g.add(ballast, lane.rails, lane.ties);
      this.sidings.add(g);
    }
    for (const pts of crossings) {
      if (pts.length < 3) continue;
      const lifted = pts.map((p) => p.clone().setY(p.y + 0.006)); // sit on top where rails cross
      const rails = new THREE.Mesh(bandGeometry(lifted, railBands(0)), this.railMat);
      rails.castShadow = true;
      this.sidings.add(rails);
    }
  }

  showPreview(pts: THREE.Vector3[] | null, ok: boolean, plan?: Pick<Plan, 'sections' | 'steep'>) {
    if (this.preview) { this.group.remove(this.preview); this.preview.geometry.dispose(); this.preview = null; }
    this.clearNotes();
    if (!pts || pts.length < 2) return;
    this.preview = new THREE.Mesh(bandGeometry(pts, [{ offset: 0, width: 0.55 * RS, y: 0.02, height: 0.1 }]), ok ? this.previewMats.ok : this.previewMats.bad);
    this.preview.renderOrder = 2;
    this.group.add(this.preview);
    if (!plan) return;
    if (!this.notes.parent) this.group.add(this.notes);
    const mid = (from: number, to: number) => pts[Math.round((from + to) / 2)];
    const note = (cls: string, html: string, p: THREE.Vector3, lift: number) => {
      const div = document.createElement('div');
      div.className = `track-note ${cls}`;
      div.innerHTML = html;
      const obj = new CSS2DObject(div);
      obj.position.set(p.x, p.y + lift, p.z);
      this.notes.add(obj);
    };
    // Cost of each stretch, on the ribbon (only worth it when there's more than one).
    const secs = plan.sections ?? [];
    if (secs.length > 1) for (const s of secs) note('cost', `${money(s.cost)} <small>${s.what.toLowerCase()}</small>`, mid(s.from, s.to), 0.15);
    // Steep stretches show amber, with their grade above them.
    for (const r of plan.steep ?? []) {
      const band = new THREE.Mesh(bandGeometry(pts.slice(r.from, r.to + 1), [{ offset: 0, width: 0.26 * RS, y: 0.035, height: 0.11 }]), this.steepMat);
      band.renderOrder = 3;
      this.notes.add(band);
      const pct = r.slope * GRADE_DISPLAY;
      note(pct >= 4 ? 'grade hard' : 'grade', `&#9650; ${pct.toFixed(1)}% grade`, mid(r.from, r.to), 1.1);
    }
  }

  private clearNotes() {
    for (const o of [...this.notes.children]) {
      this.notes.remove(o);
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    }
  }

  showHighlight(e: TEdge | null, ok = false, range?: { from: number; to: number }) {
    if (this.highlight) { this.group.remove(this.highlight); this.highlight.geometry.dispose(); this.highlight = null; }
    if (!e) return;
    const w = (e.double ? 1.25 : 0.7) * RS;
    const pts = range ? e.pts.slice(range.from, range.to + 1) : e.pts;
    this.highlight = new THREE.Mesh(bandGeometry(pts, [{ offset: 0, width: w, y: 0.03, height: 0.12 }]), ok ? this.previewMats.ok : this.previewMats.bad);
    this.highlight.renderOrder = 2;
    this.group.add(this.highlight);
  }
}

/** Money, short: $850, $4.2k, $36k. */
function money(v: number): string {
  return v >= 1e4 ? `$${Math.round(v / 1000)}k` : v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${Math.round(v / 10) * 10}`;
}
