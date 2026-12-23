import * as THREE from 'three';
import { RAIL_SCALE as RS } from '../game/balance';
import type { HeightField } from '../world/heightmap';
import { STEP } from '../game/track';
import { bandGeometry, yawForX } from './geom';

const MATS = {
  wood: new THREE.MeshStandardMaterial({ color: 0x6e4f33, roughness: 0.95 }),
  stone: new THREE.MeshStandardMaterial({ color: 0xb8ad98, roughness: 1, flatShading: true, side: THREE.DoubleSide }),
  pier: new THREE.MeshStandardMaterial({ color: 0x9a9184, roughness: 1, flatShading: true }),
  iron: new THREE.MeshStandardMaterial({ color: 0x7d3524, roughness: 0.6, metalness: 0.5 }),
  steel: new THREE.MeshStandardMaterial({ color: 0xe4e8ec, roughness: 0.35, metalness: 0.6 }),
  concrete: new THREE.MeshStandardMaterial({ color: 0xcfcac0, roughness: 0.9 }),
};
const BOX = new THREE.BoxGeometry(1, 1, 1);
const Z = new THREE.Vector3(0, 0, 1);

/** Collects beams (boxes stretched between two points) into one instanced mesh. */
class Beams {
  private mats: THREE.Matrix4[] = [];
  private o = new THREE.Object3D();
  add(a: THREE.Vector3, b: THREE.Vector3, w: number, h = w) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) return;
    this.o.position.copy(a).lerp(b, 0.5);
    this.o.quaternion.setFromUnitVectors(Z, dir.divideScalar(len));
    this.o.scale.set(w, h, len);
    this.o.updateMatrix();
    this.mats.push(this.o.matrix.clone());
  }
  /** An upright box with controlled facing: x across the track, z along it. */
  pier(at: THREE.Vector3, side: THREE.Vector3, bottom: number, top: number, across: number, along: number) {
    if (top - bottom < 0.05) return;
    this.o.position.set(at.x, (bottom + top) / 2, at.z);
    this.o.quaternion.identity();
    this.o.rotation.set(0, yawForX(side.x, side.z), 0);
    this.o.scale.set(across, top - bottom, along);
    this.o.updateMatrix();
    this.mats.push(this.o.matrix.clone());
  }
  mesh(mat: THREE.Material): THREE.InstancedMesh | null {
    if (!this.mats.length) return null;
    const m = new THREE.InstancedMesh(BOX, mat, this.mats.length);
    this.mats.forEach((x, i) => m.setMatrixAt(i, x));
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
}

/**
 * Split [from, to] into equal spans no longer than `target` world units. Returns pier indices.
 * Anything wider than a short hop gets at least one pier standing out in the water.
 */
function piers(from: number, to: number, target: number): number[] {
  const len = (to - from) * STEP;
  const n = Math.max(len >= 1.8 ? 2 : 1, Math.ceil(len / target - 0.15));
  return Array.from({ length: n + 1 }, (_, m) => Math.round(from + (m * (to - from)) / n));
}

/**
 * Build the structure for one bridge. `pts` are the edge's track points,
 * [from, to] the bridge's range.
 */
export function buildBridge(type: string, pts: THREE.Vector3[], from: number, to: number, hm: HeightField, double: boolean): THREE.Group {
  const g = new THREE.Group();
  const hw = (double ? 0.62 : 0.32) * RS; // half deck width
  const side = (i: number) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    return new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize();
  };
  const deck = (i: number) => pts[i].y - 0.07;
  const base = (i: number) => hm.get(pts[i].x, pts[i].z) - 0.25;
  const at = (i: number, off: number, y: number) => pts[i].clone().addScaledVector(side(i), off).setY(y);
  const beams = new Beams();
  const blocks = new Beams();

  if (type === 'trestle') {
    // Timber bents every 0.75 units, battered legs, cross-bracing on tall ones.
    const bents: number[] = [];
    for (let i = from; i <= to; i += 3) bents.push(i);
    if (bents[bents.length - 1] !== to) bents.push(to);
    for (const i of bents) {
      const top = deck(i), bot = base(i), h = top - bot;
      if (h < 0.1) continue;
      const spread = hw * 0.75 + h * 0.12;
      const Lt = at(i, -hw * 0.75, top), Rt = at(i, hw * 0.75, top);
      const Lb = at(i, -spread, bot), Rb = at(i, spread, bot);
      beams.add(Lb, Lt, 0.06 * RS); beams.add(Rb, Rt, 0.06 * RS);
      beams.add(at(i, -hw - 0.06 * RS, top - 0.02), at(i, hw + 0.06 * RS, top - 0.02), 0.07 * RS);
      if (h > 0.9) {
        const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
        for (let k = 0; k < h - 0.5; k += 1.2) {
          const t0 = k / h, t1 = Math.min(1, (k + 1.2) / h);
          beams.add(lerp(Lb, Lt, t0), lerp(Rb, Rt, t1), 0.035 * RS);
          beams.add(lerp(Rb, Rt, t0), lerp(Lb, Lt, t1), 0.035 * RS);
        }
      }
    }
    for (let k = 0; k + 1 < bents.length; k++) {
      for (const o of [-hw * 0.5, hw * 0.5]) beams.add(at(bents[k], o, deck(bents[k]) - 0.05), at(bents[k + 1], o, deck(bents[k + 1]) - 0.05), 0.06 * RS);
    }
    const m = beams.mesh(MATS.wood); if (m) g.add(m);
    return g;
  }

  if (type === 'stone') {
    // Arched masonry: piers, then a wall from the deck down to each arch.
    const ps = piers(from, to, 2);
    for (const i of ps) {
      const spring = deck(i) - 0.2;
      blocks.pier(pts[i], side(i), base(i), spring + 0.05, hw * 2 + 0.1 * RS, 0.42 * RS);
    }
    const pos: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    for (let m = 0; m + 1 < ps.length; m++) {
      const k0 = ps[m], k1 = ps[m + 1];
      if (k1 - k0 < 2) continue;
      const spanLen = (k1 - k0) * STEP;
      let lowGround = Infinity;
      for (let j = k0; j <= k1; j++) lowGround = Math.min(lowGround, base(j));
      const top0 = Math.min(deck(k0), deck(k1)) - 0.2;
      const rise = Math.max(0.12, Math.min(spanLen * 0.45, (top0 - lowGround) * 0.7));
      const spring = top0 - rise;
      const under = (j: number) => { const u = (j - k0) / (k1 - k0); return spring + rise * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)); };
      for (const s of [-1, 1]) for (let j = k0; j < k1; j++) {
        quad(at(j, s * (hw + 0.03), deck(j)), at(j + 1, s * (hw + 0.03), deck(j + 1)), at(j, s * (hw + 0.03), under(j)), at(j + 1, s * (hw + 0.03), under(j + 1)));
      }
      for (let j = k0; j < k1; j++) quad(at(j, -hw - 0.03, under(j)), at(j + 1, -hw - 0.03, under(j + 1)), at(j, hw + 0.03, under(j)), at(j + 1, hw + 0.03, under(j + 1)));
    }
    if (pos.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const wall = new THREE.Mesh(geo, MATS.stone);
      wall.castShadow = true; wall.receiveShadow = true;
      g.add(wall);
    }
    const slice = pts.slice(from, to + 1);
    const parapet = new THREE.Mesh(bandGeometry(slice, [
      { offset: -hw - 0.02 * RS, width: 0.08 * RS, y: -0.07, height: 0.07 + 0.13 * RS }, { offset: hw + 0.02 * RS, width: 0.08 * RS, y: -0.07, height: 0.07 + 0.13 * RS },
    ]), MATS.stone);
    parapet.castShadow = true;
    g.add(parapet);
    const m = blocks.mesh(MATS.pier); if (m) g.add(m);
    return g;
  }

  if (type === 'truss') {
    // Pratt trusses on both sides, one per ~4 unit span, on stone piers.
    const ps = piers(from, to, 2.6);
    for (const i of ps) blocks.pier(pts[i], side(i), base(i), deck(i) - 0.05, hw * 2 + 0.2 * RS, 0.35 * RS);
    const H = 0.6 * RS, off = hw + 0.06 * RS;
    for (let m = 0; m + 1 < ps.length; m++) {
      const k0 = ps[m], k1 = ps[m + 1];
      const mid = (k0 + k1) / 2;
      const panel: number[] = [];
      for (let j = k0; j <= k1; j += 2) panel.push(j);
      if (panel[panel.length - 1] !== k1) panel.push(k1);
      for (const s of [-1, 1]) {
        const B = (j: number) => at(j, s * off, deck(j));
        const T = (j: number) => at(j, s * off, deck(j) + H);
        for (let q = 0; q + 1 < panel.length; q++) beams.add(B(panel[q]), B(panel[q + 1]), 0.05 * RS);
        const inner = panel.slice(1, -1);
        if (inner.length < 2) { beams.add(B(k0), B(k1), 0.05 * RS); continue; }
        for (let q = 0; q + 1 < inner.length; q++) beams.add(T(inner[q]), T(inner[q + 1]), 0.06 * RS);
        beams.add(B(k0), T(inner[0]), 0.06 * RS);
        beams.add(B(k1), T(inner[inner.length - 1]), 0.06 * RS);
        for (const j of inner) beams.add(B(j), T(j), 0.035 * RS);
        for (let q = 0; q + 1 < inner.length; q++) {
          const a = inner[q], b = inner[q + 1];
          if (b <= mid) beams.add(T(a), B(b), 0.03 * RS); else beams.add(T(b), B(a), 0.03 * RS);
        }
      }
      for (let q = 2; q < panel.length - 2; q += 2) {
        const j = panel[q];
        beams.add(at(j, -off, deck(j) + H), at(j, off, deck(j) + H), 0.035 * RS);
      }
    }
    const m1 = beams.mesh(MATS.iron); if (m1) g.add(m1);
    const m2 = blocks.mesh(MATS.pier); if (m2) g.add(m2);
    return g;
  }

  // steelarch: through-arches rising over the deck, deck hung from them.
  const ps = piers(from, to, 5);
  for (const i of ps) blocks.pier(pts[i], side(i), base(i), deck(i) - 0.05, hw * 2 + 0.3 * RS, 0.5 * RS);
  const off = hw + 0.08 * RS;
  for (let m = 0; m + 1 < ps.length; m++) {
    const k0 = ps[m], k1 = ps[m + 1];
    const spanLen = (k1 - k0) * STEP;
    const rise = Math.min(3.2, Math.max(0.6, spanLen * 0.22));
    const ribY = (j: number) => { const u = (j - k0) / (k1 - k0); return deck(j) + rise * 4 * u * (1 - u); };
    const steps: number[] = [];
    for (let j = k0; j <= k1; j += 2) steps.push(j);
    if (steps[steps.length - 1] !== k1) steps.push(k1);
    for (const s of [-1, 1]) {
      for (let q = 0; q + 1 < steps.length; q++) {
        beams.add(at(steps[q], s * off, ribY(steps[q])), at(steps[q + 1], s * off, ribY(steps[q + 1])), 0.1 * RS, 0.12 * RS);
        beams.add(at(steps[q], s * off, deck(steps[q])), at(steps[q + 1], s * off, deck(steps[q + 1])), 0.06 * RS);
      }
      for (const j of steps.slice(1, -1)) if (ribY(j) - deck(j) > 0.15) beams.add(at(j, s * off, deck(j)), at(j, s * off, ribY(j)), 0.022 * RS);
    }
    for (let q = 2; q < steps.length - 2; q += 2) {
      const j = steps[q];
      if (ribY(j) - deck(j) > 0.6) beams.add(at(j, -off, ribY(j)), at(j, off, ribY(j)), 0.05 * RS);
    }
  }
  const m1 = beams.mesh(MATS.steel); if (m1) g.add(m1);
  const m2 = blocks.mesh(MATS.concrete); if (m2) g.add(m2);
  return g;
}
