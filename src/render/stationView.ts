import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Station, StopKind } from '../game/game';
import { hipRoof, yawForX } from './geom';
import { figureGeometry, PEOPLE_COLORS } from './fx';
import { RAIL_SCALE as RS, STATION_SCALE as DS } from '../game/balance';

const CROWD_MAX = 16;
/** The point the depot building grows from: platform level, at the platform's rear edge (local units). */
export const DEPOT_BASE = { y: 0.1, z: 0.78 };
export const PAX_PER_FIGURE = 6;
const crowdMats = new Map<number, THREE.MeshStandardMaterial>();
const crowdMat = (c: number) => { let m = crowdMats.get(c); if (!m) crowdMats.set(c, (m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }))); return m; };

// Railway colors: cream walls, deep green roofs, brick base, gold accents.
// Deliberately unlike the town houses so stations read at a glance.
const M = {
  stone: new THREE.MeshStandardMaterial({ color: 0xc9bda3, roughness: 1 }),
  gravel: new THREE.MeshStandardMaterial({ color: 0xd8c9a0, roughness: 1 }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 }),
  brick: new THREE.MeshStandardMaterial({ color: 0x8e3b2a, roughness: 0.9 }),
  cream: new THREE.MeshStandardMaterial({ color: 0xf1e6c8, roughness: 0.8 }),
  white: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }),
  roof: new THREE.MeshStandardMaterial({ color: 0x2e6b45, roughness: 0.6, flatShading: true }),
  iron: new THREE.MeshStandardMaterial({ color: 0x24302a, roughness: 0.5, metalness: 0.4 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xd4a93a, roughness: 0.35, metalness: 0.8 }),
  window: new THREE.MeshStandardMaterial({ color: 0xffdf9a, emissive: 0xffb84a, emissiveIntensity: 0.55, roughness: 0.4 }),
  door: new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.8 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffcf6a, emissiveIntensity: 2.2 }),
  flag: new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.8, side: THREE.DoubleSide }),
  // Freight stops: weathered timber, a red-ochre elevator, tin roofs.
  plank: new THREE.MeshStandardMaterial({ color: 0x8f7556, roughness: 1, flatShading: true }),
  plankDark: new THREE.MeshStandardMaterial({ color: 0x5e4a36, roughness: 1, flatShading: true }),
  ochre: new THREE.MeshStandardMaterial({ color: 0xb84f30, roughness: 0.85, flatShading: true }),
  trim: new THREE.MeshStandardMaterial({ color: 0xe9dfc6, roughness: 0.8 }),
  tin: new THREE.MeshStandardMaterial({ color: 0xaeb3b6, roughness: 0.5, metalness: 0.35, flatShading: true }),
  shed: new THREE.MeshStandardMaterial({ color: 0x7d6a52, roughness: 0.9, flatShading: true }),
  dirt: new THREE.MeshStandardMaterial({ color: 0x9a8364, roughness: 1 }),
  slate: new THREE.MeshStandardMaterial({ color: 0x8c9ba3, roughness: 0.9, flatShading: true }),
  slateRoof: new THREE.MeshStandardMaterial({ color: 0x4d5a62, roughness: 0.8, flatShading: true }),
  ice: new THREE.MeshStandardMaterial({ color: 0xe6f2f7, roughness: 0.3 }),
};
const HIDES = [0x6b4228, 0x2b2420, 0xe8e0d0, 0x8a5a35].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));

/** A gabled roof: a triangular prism along local X, its eaves w wide (Z), standing rise tall. */
function gableGeo(len: number, w: number, rise: number): THREE.BufferGeometry {
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
  return new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2).rotateY(Math.PI / 2);
}
const ROOF = hipRoof();
const shared = new Set<THREE.BufferGeometry>([ROOF]);

const easeOutBack = (x: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; };

export class StationView {
  group = new THREE.Group();
  label: CSS2DObject;
  private inner = new THREE.Group();
  private flag: THREE.Mesh | null = null;
  private flagBase: Float32Array | null = null;
  private anim: { kind: 'build' | 'demolish'; t: number } | null = null;
  private time = Math.random() * 10;
  private crowd: THREE.Mesh[] = [];

  /** Show roughly one figure per few passengers waiting. */
  setCrowd(waiting: number) {
    const n = Math.min(CROWD_MAX, Math.ceil(waiting / PAX_PER_FIGURE - 0.3));
    this.crowd.forEach((m, i) => (m.visible = i < n));
  }

  /** A point on the platform edge level with the given world position. */
  platformPoint(near: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const s = this.station;
    const along = THREE.MathUtils.clamp((near.x - s.x) * s.dir.x + (near.z - s.z) * s.dir.y, -1.05 * RS, 1.05 * RS);
    const side = this.shift + (0.45 + Math.random() * 0.15) * RS;
    return out.set(s.x + s.dir.x * along - s.dir.y * side, s.y + 0.1 * RS, s.z + s.dir.y * along + s.dir.x * side);
  }

  /** `shift`: how far the platform stands back from the centre line (double track needs room). */
  constructor(public station: Station, animate = false, public shift = 0, public kind: StopKind = 'goods', private ground?: (x: number, z: number) => number) {
    const s = station;
    this.group.position.set(s.x, s.y, s.z);
    this.group.userData.stationId = s.id;
    // Local +X runs along the track; the depot sits on the +Z side.
    this.inner.rotation.y = yawForX(s.dir.x, s.dir.y);
    this.inner.position.set(-s.dir.y * shift, 0, s.dir.x * shift);
    this.inner.scale.setScalar(RS); // drawn at full size, shrunk to the railway's scale
    this.group.add(this.inner);

    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => this.add(new THREE.BoxGeometry(w, h, d), m, x, y, z);
    if (s.freight) this.buildFreight(box);
    else this.buildDepot(box);

    const div = document.createElement('div');
    div.className = s.freight ? 'station-label freight' : 'station-label';
    div.textContent = s.name;
    this.label = new CSS2DObject(div);
    const up = s.freight ? (this.kind === 'grain' || this.kind === 'both' ? 2.5 : this.kind === 'coal' || this.kind === 'timber' ? 1.9 : 1.3) : DEPOT_BASE.y + (2.5 - DEPOT_BASE.y) * DS;
    const back = s.freight ? 1.15 : DEPOT_BASE.z + (1.15 - DEPOT_BASE.z) * DS;
    this.label.position.set(-s.dir.y * back * RS, up * RS, s.dir.x * back * RS); // above the tallest part
    this.group.add(this.label);

    if (animate) {
      this.anim = { kind: 'build', t: 0 };
      this.inner.scale.set(RS, 0.001, RS);
      div.style.opacity = '0';
    }
  }

  private buildDepot(box: (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => THREE.Mesh) {
    const s = this.station;

    // Ground: platform with yellow edge line, gravel forecourt.
    box(2.4, 0.6, 0.5, M.stone, 0, -0.2, 0.52);
    box(2.4, 0.012, 0.05, M.stripe, 0, 0.106, 0.3);

    // The building, tower and forecourt are drawn larger than the railway (STATION_SCALE),
    // growing back from the platform's rear edge and up from platform level.
    const depot = new THREE.Group();
    depot.scale.setScalar(DS);
    depot.position.set(0, DEPOT_BASE.y * (1 - DS), DEPOT_BASE.z * (1 - DS));
    this.inner.add(depot);
    this.into = depot;
    box(2.8, 0.6, 1.2, M.gravel, 0, -0.22, 1.35);

    // Depot building.
    box(1.5, 0.14, 0.62, M.brick, 0, 0.17, 1.15);
    box(1.5, 0.42, 0.62, M.cream, 0, 0.45, 1.15);
    box(1.54, 0.04, 0.66, M.white, 0, 0.68, 1.15);
    this.add(ROOF, M.roof, 0, 0.68, 1.15).scale.set(1.62, 0.38, 0.74);
    for (const x of [-0.55, -0.3, 0.3, 0.55]) box(0.12, 0.17, 0.02, M.window, x, 0.46, 0.835);
    box(0.17, 0.3, 0.02, M.door, 0, 0.39, 0.835);

    // Clock tower with gold finial.
    box(0.34, 0.62, 0.34, M.cream, 0, 0.99, 1.15);
    box(0.38, 0.04, 0.38, M.white, 0, 1.3, 1.15);
    const face = this.add(new THREE.CylinderGeometry(0.1, 0.1, 0.02, 20).rotateX(Math.PI / 2), M.white, 0, 1.12, 0.975);
    face.castShadow = false;
    box(0.012, 0.07, 0.012, M.iron, 0, 1.145, 0.962);
    box(0.05, 0.012, 0.012, M.iron, 0.02, 1.12, 0.962);
    this.add(ROOF, M.roof, 0, 1.3, 1.15).scale.set(0.46, 0.42, 0.46);
    this.add(new THREE.SphereGeometry(0.035, 10, 8), M.gold, 0, 1.73, 1.15);

    // Flag on a pole above the tower.
    this.add(new THREE.CylinderGeometry(0.01, 0.012, 0.5, 6), M.iron, 0, 1.98, 1.15);
    const flagGeo = new THREE.PlaneGeometry(0.3, 0.17, 8, 1).translate(0.15, 0, 0);
    this.flagBase = (flagGeo.attributes.position.array as Float32Array).slice();
    this.flag = this.add(flagGeo, M.flag, 0.012, 2.14, 1.15);
    this.into = undefined;

    // Platform canopy on iron posts.
    for (const x of [-0.9, -0.3, 0.3, 0.9]) this.add(new THREE.CylinderGeometry(0.018, 0.018, 0.44, 6), M.iron, x, 0.32, 0.66);
    const canopy = box(2.1, 0.035, 0.48, M.roof, 0, 0.555, 0.56);
    canopy.rotation.x = -0.1;
    box(2.1, 0.05, 0.012, M.white, 0, 0.52, 0.32);

    // Lamps at the platform ends.
    for (const x of [-1.12, 1.12]) {
      this.add(new THREE.CylinderGeometry(0.012, 0.016, 0.42, 6), M.iron, x, 0.31, 0.42);
      this.add(new THREE.SphereGeometry(0.045, 10, 8), M.lamp, x, 0.54, 0.42).castShadow = false;
    }

    // Passengers waiting on the platform (shown according to the crowd size).
    const fig = figureGeometry();
    for (let i = 0; i < CROWD_MAX; i++) {
      const m = new THREE.Mesh(fig, crowdMat(PEOPLE_COLORS[(i * 5 + s.id) % PEOPLE_COLORS.length]));
      const r = (k: number) => { const v = Math.sin((s.id * 97 + i * 13.7 + k) * 12.9898) * 43758.5453; return v - Math.floor(v); };
      m.position.set(-1.0 + 2.0 * ((((i * 7) % CROWD_MAX) + r(1) * 0.8) / CROWD_MAX), 0.1, 0.4 + r(2) * 0.2); // scattered fill order
      m.rotation.y = r(3) * Math.PI * 2;
      m.castShadow = true;
      m.visible = false;
      this.inner.add(m);
      this.crowd.push(m);
    }
  }

  /**
   * A freight stop: a low timber loading dock along the track, and behind it whatever the farms
   * beside it need: a grain elevator with a spout over the track, stock pens with a chute up to
   * the dock, both, or (with no farm yet) a plain goods shed.
   */
  private buildFreight(box: (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => THREE.Mesh) {
    const s = this.station;
    const k = this.kind;
    const grain = k === 'grain' || k === 'both', stock = k === 'livestock' || k === 'both';
    // Dock: plank deck on a dark sill, posts along the face, a packed-dirt yard behind.
    box(2.3, 0.5, 0.46, M.plankDark, 0, -0.17, 0.5);
    box(2.3, 0.03, 0.46, M.plank, 0, 0.095, 0.5);
    for (let x = -1.05; x <= 1.06; x += 0.35) box(0.04, 0.2, 0.04, M.plankDark, x, 0.0, 0.29);
    // The yard stands on whatever ground is beside the track: on top of the bank in a cutting,
    // built up from track level with a dirt fill.
    let lift = 0;
    if (this.ground) for (let a = -1.3; a <= 1.31; a += 0.65) for (const b of [0.9, 1.4, 1.95]) {
      const off = b * RS + this.shift;
      lift = Math.max(lift, this.ground(s.x + s.dir.x * a * RS - s.dir.y * off, s.z + s.dir.y * a * RS + s.dir.x * off) - s.y);
    }
    lift = Math.min(2.5, Math.max(0, lift - 0.05)) / RS; // in the yard's own (full-size) units
    box(2.8, 0.6 + lift, 1.3, M.dirt, 0, -0.24 + lift / 2, 1.38);
    const yardFrom = this.inner.children.length;

    if (grain) {
      // Country elevator: tall narrow bin house, a taller headhouse on top, an office shed at its foot.
      const ex = k === 'both' ? -0.62 : 0.1;
      box(0.62, 1.25, 0.62, M.ochre, ex, 0.68, 1.12);
      box(0.66, 0.05, 0.66, M.trim, ex, 0.07, 1.12); // trim band at the foot
      box(0.66, 0.035, 0.66, M.trim, ex, 1.3, 1.12);
      this.add(gableGeo(0.7, 0.7, 0.28), M.tin, ex, 1.31, 1.12);
      for (const cx of [-0.3, 0.3]) for (const cz of [-0.3, 0.3]) box(0.035, 1.25, 0.035, M.trim, ex + cx, 0.68, 1.12 + cz); // corner boards
      box(0.3, 0.36, 0.3, M.ochre, ex, 1.62, 1.12); // headhouse
      this.add(gableGeo(0.36, 0.36, 0.17), M.tin, ex, 1.8, 1.12);
      box(0.18, 0.22, 0.02, M.trim, ex, 1.0, 0.8); // painted sign board
      // Spout reaching out over the dock to the track.
      const spout = this.add(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 8), M.tin, ex, 0.95, 0.55);
      spout.rotation.x = 0.95;
      // Office and driveway shed at the side.
      const ox = ex + 0.6;
      box(0.46, 0.36, 0.5, M.ochre, ox, 0.27, 1.22);
      this.add(gableGeo(0.52, 0.56, 0.18), M.tin, ox, 0.45, 1.22);
      box(0.12, 0.2, 0.02, M.door, ox, 0.28, 0.965);
    }

    if (stock) {
      // Stock pens: a rail fence round two pens, a ramped chute up to the dock, cattle inside.
      const x0 = k === 'both' ? 0.2 : -0.95, x1 = 1.1, z0 = 0.85, z1 = 1.85;
      const rail = (ax: number, az: number, bx: number, bz: number) => {
        const len = Math.hypot(bx - ax, bz - az);
        for (const y of [0.14, 0.23]) {
          const r = box(len, 0.025, 0.025, M.plank, (ax + bx) / 2, y, (az + bz) / 2);
          r.rotation.y = -Math.atan2(bz - az, bx - ax);
        }
        const n = Math.max(1, Math.round(len / 0.28));
        for (let i = 0; i <= n; i++) box(0.035, 0.24, 0.035, M.plankDark, ax + ((bx - ax) * i) / n, 0.13, az + ((bz - az) * i) / n);
      };
      const mid = (x0 + x1) / 2;
      rail(x0, z0, x1, z0); rail(x1, z0, x1, z1); rail(x1, z1, x0, z1); rail(x0, z1, x0, z0);
      rail(mid, z0, mid, z1);
      // Chute: a sloped ramp from the pen up onto the dock, walled both sides.
      const cx = x0 + 0.25;
      const ramp = box(0.22, 0.03, 0.4, M.plank, cx, 0.1, 0.7);
      ramp.rotation.x = 0.25;
      for (const dx of [-0.12, 0.12]) box(0.02, 0.2, 0.4, M.plankDark, cx + dx, 0.12, 0.7);
      // Cattle waiting in the pens.
      for (let i = 0; i < 7; i++) {
        const r = (j: number) => { const v = Math.sin((s.id * 31 + i * 7.3 + j) * 12.9898) * 43758.5453; return v - Math.floor(v); };
        const cow = new THREE.Group();
        const hide = HIDES[i % HIDES.length];
        const part = (w: number, h: number, d: number, y: number, z: number, m: THREE.Material) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(0, y, z); b.castShadow = true; cow.add(b); };
        part(0.12, 0.09, 0.24, 0.105, 0, hide);
        part(0.08, 0.08, 0.09, 0.14, 0.15, hide);
        for (const [lx, lz] of [[-0.04, -0.08], [0.04, -0.08], [-0.04, 0.08], [0.04, 0.08]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.06, 0.025), M.door); l.position.set(lx, 0.03, lz); cow.add(l); }
        cow.position.set(x0 + 0.18 + r(1) * (x1 - x0 - 0.36), 0.06, z0 + 0.2 + r(2) * (z1 - z0 - 0.4));
        cow.rotation.y = r(3) * Math.PI * 2;
        this.inner.add(cow);
      }
    }

    if (k === 'fish') {
      // Fish house: a clapboard packing shed with a dark roof, a white ice house beside it, and
      // barrels of iced fish waiting on the dock.
      box(1.1, 0.46, 0.66, M.slate, -0.2, 0.29, 1.2);
      this.add(gableGeo(1.2, 0.78, 0.24), M.slateRoof, -0.2, 0.52, 1.2);
      box(0.4, 0.32, 0.02, M.plankDark, -0.2, 0.27, 0.865); // door onto the dock
      box(0.46, 0.4, 0.46, M.trim, 0.7, 0.26, 1.25); // ice house
      this.add(gableGeo(0.52, 0.54, 0.16), M.slateRoof, 0.7, 0.46, 1.25);
      for (let i = 0; i < 5; i++) {
        this.add(new THREE.CylinderGeometry(0.055, 0.05, 0.14, 10), M.plank, -0.75 + i * 0.15, 0.18, 0.5 + (i % 2) * 0.1);
        this.add(new THREE.CylinderGeometry(0.054, 0.054, 0.02, 10), M.ice, -0.75 + i * 0.15, 0.26, 0.5 + (i % 2) * 0.1);
      }
    }

    if (k === 'coal') {
      // Coal tipple: a timber bin house up on posts, a chute sloping out over the track, coal heaped beside it.
      const tx = -0.1;
      for (const dx of [-0.32, 0.32]) for (const dz of [0.95, 1.45]) box(0.06, 0.75, 0.06, M.plankDark, tx + dx, 0.36, dz);
      for (const dz of [0.95, 1.45]) { const b = box(0.7, 0.04, 0.04, M.plank, tx, 0.42, dz); b.rotation.z = 0.5; }
      box(0.78, 0.5, 0.62, M.shed, tx, 0.98, 1.2);
      for (let i = -3; i <= 3; i++) box(0.012, 0.5, 0.63, M.plankDark, tx + i * 0.11, 0.98, 1.2); // board battens
      this.add(gableGeo(0.86, 0.72, 0.22), M.tin, tx, 1.23, 1.2);
      const chute = box(0.2, 0.03, 0.7, M.iron, tx, 0.82, 0.62);
      chute.rotation.x = -0.45;
      for (const dx of [-0.1, 0.1]) { const w = box(0.02, 0.08, 0.7, M.plankDark, tx + dx, 0.86, 0.62); w.rotation.x = -0.45; }
      const coal = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 1, flatShading: true });
      const pile = this.add(new THREE.ConeGeometry(0.42, 0.42, 9), coal, 0.8, 0.2, 1.3);
      pile.scale.z = 0.8;
      this.add(new THREE.ConeGeometry(0.22, 0.2, 8), coal, -0.85, 0.1, 1.45);
    }

    if (k === 'timber') {
      // Log dock: log decks on the yard and a gin-pole derrick at the dock edge to swing them aboard.
      const end = new THREE.MeshStandardMaterial({ color: 0xc9a678, roughness: 0.9, flatShading: true });
      const bark = new THREE.MeshStandardMaterial({ color: 0x5e4632, roughness: 1, flatShading: true });
      const geo = new THREE.CylinderGeometry(0.07, 0.07, 0.95, 8).rotateZ(Math.PI / 2);
      for (const [x0, n] of [[-0.6, 4], [0.55, 3]] as const) {
        for (let layer = 0; layer < n; layer++) for (let i = 0; i < n - layer; i++) {
          const m = new THREE.Mesh(geo, [bark, end, end]);
          m.position.set(x0, 0.13 + layer * 0.12, 1.15 + (i - (n - layer - 1) / 2) * 0.142);
          m.castShadow = true;
          this.inner.add(m);
        }
      }
    }

    if (k === 'goods') {
      // Goods shed: a long timber shed with a tin roof and a wide sliding door onto the dock.
      box(1.4, 0.5, 0.7, M.shed, 0, 0.3, 1.2);
      this.add(gableGeo(1.5, 0.82, 0.26), M.tin, 0, 0.55, 1.2);
      box(0.46, 0.36, 0.02, M.plankDark, 0, 0.3, 0.845);
      box(0.5, 0.03, 0.03, M.iron, 0, 0.5, 0.84); // door track
      // Crates and barrels on the dock.
      box(0.16, 0.14, 0.16, M.plank, -0.75, 0.11, 0.55);
      box(0.13, 0.12, 0.13, M.plank, -0.58, 0.11, 0.5);
      for (const x of [0.62, 0.78]) this.add(new THREE.CylinderGeometry(0.06, 0.06, 0.15, 10), M.plankDark, x, 0.185, 0.52);
    }

    for (const o of this.inner.children.slice(yardFrom)) o.position.y += lift;
    if (k === 'timber') {
      // Standing on the dock itself, not the yard (which may be up on the bank).
      const end = new THREE.MeshStandardMaterial({ color: 0xc9a678, roughness: 0.9, flatShading: true });
      const bark = new THREE.MeshStandardMaterial({ color: 0x5e4632, roughness: 1, flatShading: true });
      const geo = new THREE.CylinderGeometry(0.07, 0.07, 0.95, 8).rotateZ(Math.PI / 2);
      // Gin-pole derrick: a mast at the dock edge, its boom rising from the foot out over the track,
      // a guy rope from the mast head to the boom tip, and a log hanging from the tip.
      const dx = 1.0, mastTop = new THREE.Vector3(dx, 1.25, 0.62), foot = new THREE.Vector3(dx, 0.2, 0.58), tip = new THREE.Vector3(dx - 0.25, 1.0, -0.2);
      const pole = (a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) => {
        const p = this.add(new THREE.CylinderGeometry(r, r * 1.2, a.distanceTo(b), 6).rotateX(Math.PI / 2), m, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        p.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
        return p;
      };
      this.add(new THREE.CylinderGeometry(0.035, 0.045, 1.2, 8), M.plankDark, dx, 0.7, 0.62);
      pole(foot, tip, 0.025, M.plankDark);
      pole(mastTop, tip, 0.006, M.iron);
      pole(tip, new THREE.Vector3(tip.x, 0.72, tip.z), 0.006, M.iron);
      const hang = new THREE.Mesh(geo, [bark, end, end]);
      hang.position.set(tip.x, 0.66, tip.z); hang.scale.set(0.6, 1, 1); hang.castShadow = true;
      this.inner.add(hang);
    }

    if (lift > 0.25) {
      // Steps up the bank from the dock.
      for (let i = 0; i < 4; i++) box(0.3, 0.06, 0.12, M.plankDark, -1.25, 0.1 + (lift * (i + 0.5)) / 4, 0.78 + i * 0.05);
    }
    // A lamp at the near end of the dock.
    this.add(new THREE.CylinderGeometry(0.012, 0.016, 0.42, 6), M.iron, -1.08, 0.31, 0.36);
    this.add(new THREE.SphereGeometry(0.04, 10, 8), M.lamp, -1.08, 0.54, 0.36).castShadow = false;
  }

  /** Where add() puts meshes: the depot building has its own, larger scale. */
  private into?: THREE.Object3D;

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    (this.into ?? this.inner).add(m);
    return m;
  }

  /** Point the footprint is centered on, for effects. */
  center(): THREE.Vector3 {
    const side = new THREE.Vector3(-this.station.dir.y, 0, this.station.dir.x);
    return this.group.position.clone().addScaledVector(side, 0.9 + this.shift);
  }

  /** A rival's station: its colour on the roofs and flag, and on the name board. */
  setOwner(color: number, short: string) {
    const c = new THREE.Color(color);
    const roof = new THREE.MeshStandardMaterial({ color: c.clone().multiplyScalar(0.8), roughness: 0.6, flatShading: true });
    const flag = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, side: THREE.DoubleSide });
    this.inner.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.material === M.roof) o.material = roof;
      else if (o.material === M.flag) o.material = flag;
    });
    const el = this.label.element;
    el.classList.add('rival');
    el.style.setProperty('--owner', '#' + c.getHexString());
    el.dataset.owner = short;
  }

  demolish() {
    this.anim = { kind: 'demolish', t: 0 };
    this.label.element.style.opacity = '0';
  }

  /** Returns true once a demolition has finished and the view can be removed. */
  update(dt: number): boolean {
    this.time += dt;
    // Flag ripple.
    if (this.flag && this.flagBase) {
      const pos = this.flag.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array, base = this.flagBase;
      for (let i = 0; i < arr.length; i += 3) {
        const x = base[i];
        arr[i + 2] = base[i + 2] + Math.sin(x * 22 - this.time * 6) * 0.025 * (x / 0.3);
      }
      pos.needsUpdate = true;
    }

    if (!this.anim) return false;
    this.anim.t += dt;
    if (this.anim.kind === 'build') {
      const delay = 0.25, dur = 0.9;
      const p = Math.max(0, Math.min(1, (this.anim.t - delay) / dur));
      this.inner.scale.set(RS, Math.max(0.001, easeOutBack(p)) * RS, RS);
      this.label.element.style.opacity = String(Math.max(0, Math.min(1, (this.anim.t - delay - dur * 0.6) / 0.4)));
      if (p >= 1) { this.anim = null; this.label.element.style.opacity = ''; }
      return false;
    }
    const p = Math.min(1, this.anim.t / 0.55);
    this.inner.scale.set((1 + p * 0.08) * RS, Math.max(0.001, 1 - p * p) * RS, (1 + p * 0.08) * RS);
    return p >= 1;
  }

  dispose() {
    this.label.element.remove();
    this.inner.traverse((o) => { if (o instanceof THREE.Mesh && !shared.has(o.geometry)) o.geometry.dispose(); });
  }
}
