import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Station } from '../game/game';
import { hipRoof, yawForX } from './geom';
import { figureGeometry, PEOPLE_COLORS } from './fx';

const CROWD_MAX = 16;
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
};
const ROOF = hipRoof();
const shared = new Set<THREE.BufferGeometry>([ROOF]);

const easeOutBack = (x: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; };

export class StationView {
  group = new THREE.Group();
  label: CSS2DObject;
  private inner = new THREE.Group();
  private flag: THREE.Mesh;
  private flagBase: Float32Array;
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
    const along = THREE.MathUtils.clamp((near.x - s.x) * s.dir.x + (near.z - s.z) * s.dir.y, -1.05, 1.05);
    const side = this.shift + 0.45 + Math.random() * 0.15;
    return out.set(s.x + s.dir.x * along - s.dir.y * side, s.y + 0.1, s.z + s.dir.y * along + s.dir.x * side);
  }

  /** `shift`: how far the platform stands back from the centre line (double track needs room). */
  constructor(public station: Station, animate = false, public shift = 0) {
    const s = station;
    this.group.position.set(s.x, s.y, s.z);
    this.group.userData.stationId = s.id;
    // Local +X runs along the track; the depot sits on the +Z side.
    this.inner.rotation.y = yawForX(s.dir.x, s.dir.y);
    this.inner.position.set(-s.dir.y * shift, 0, s.dir.x * shift);
    this.group.add(this.inner);

    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => this.add(new THREE.BoxGeometry(w, h, d), m, x, y, z);

    // Ground: platform with yellow edge line, gravel forecourt.
    box(2.4, 0.6, 0.5, M.stone, 0, -0.2, 0.52);
    box(2.4, 0.012, 0.05, M.stripe, 0, 0.106, 0.3);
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

    const div = document.createElement('div');
    div.className = 'station-label';
    div.textContent = s.name;
    this.label = new CSS2DObject(div);
    this.label.position.set(-s.dir.y * 1.15, 2.5, s.dir.x * 1.15); // above the clock tower
    this.group.add(this.label);

    if (animate) {
      this.anim = { kind: 'build', t: 0 };
      this.inner.scale.set(1, 0.001, 1);
      div.style.opacity = '0';
    }
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    this.inner.add(m);
    return m;
  }

  /** Point the footprint is centered on, for effects. */
  center(): THREE.Vector3 {
    const side = new THREE.Vector3(-this.station.dir.y, 0, this.station.dir.x);
    return this.group.position.clone().addScaledVector(side, 0.9 + this.shift);
  }

  demolish() {
    this.anim = { kind: 'demolish', t: 0 };
    this.label.element.style.opacity = '0';
  }

  /** Returns true once a demolition has finished and the view can be removed. */
  update(dt: number): boolean {
    this.time += dt;
    // Flag ripple.
    const pos = this.flag.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.flagBase[i];
      arr[i + 2] = this.flagBase[i + 2] + Math.sin(x * 22 - this.time * 6) * 0.025 * (x / 0.3);
    }
    pos.needsUpdate = true;

    if (!this.anim) return false;
    this.anim.t += dt;
    if (this.anim.kind === 'build') {
      const delay = 0.25, dur = 0.9;
      const p = Math.max(0, Math.min(1, (this.anim.t - delay) / dur));
      this.inner.scale.set(1, Math.max(0.001, easeOutBack(p)), 1);
      this.label.element.style.opacity = String(Math.max(0, Math.min(1, (this.anim.t - delay - dur * 0.6) / 0.4)));
      if (p >= 1) { this.anim = null; this.label.element.style.opacity = ''; }
      return false;
    }
    const p = Math.min(1, this.anim.t / 0.55);
    this.inner.scale.set(1 + p * 0.08, Math.max(0.001, 1 - p * p), 1 + p * 0.08);
    return p >= 1;
  }

  dispose() {
    this.label.element.remove();
    this.inner.traverse((o) => { if (o instanceof THREE.Mesh && !shared.has(o.geometry)) o.geometry.dispose(); });
  }
}
