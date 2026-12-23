import * as THREE from 'three';
import { RAIL_SCALE } from '../game/balance';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A tiny standing passenger, feet at y=0. */
export function figureGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.022, 0.03, 0.1, 6).translate(0, 0.05, 0);
  const head = new THREE.SphereGeometry(0.024, 8, 6).translate(0, 0.125, 0);
  return mergeGeometries([body.toNonIndexed(), head.toNonIndexed()])!;
}
export const PEOPLE_COLORS = [0x8e2f2f, 0x2f4f8e, 0x3d6b3a, 0x6b4a2f, 0x7a3d7a, 0x2b2b2b, 0xb07a2a, 0x4a6670];

interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  grow: number;
}

/**
 * Soft round puffs that grow, drift and shrink away. Used for locomotive
 * smoke, construction dust and steam bursts.
 */
export class Puffs {
  mesh: THREE.InstancedMesh;
  private parts: Puff[] = [];
  private o = new THREE.Object3D();

  constructor(color: number, opacity: number, private max: number, private opts: { wind: number; drag: number; gravity: number }) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ color, roughness: 1, transparent: true, opacity, depthWrite: false }),
      max,
    );
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  emit(at: THREE.Vector3, v: THREE.Vector3, size: number, life: number, grow = 3.5) {
    if (this.parts.length >= this.max) this.parts.shift();
    this.parts.push({ p: at.clone(), v: v.clone(), age: 0, life, size, grow });
  }

  update(dt: number) {
    const { wind, drag, gravity } = this.opts;
    for (const s of this.parts) {
      s.age += dt;
      s.p.addScaledVector(s.v, dt);
      s.p.x += wind * dt;
      s.v.multiplyScalar(Math.max(0, 1 - drag * dt));
      s.v.y -= gravity * dt;
    }
    this.parts = this.parts.filter((s) => s.age < s.life);
    this.parts.forEach((s, i) => {
      const t = s.age / s.life;
      const pop = Math.min(1, s.age / 0.08); // quick swell-in so puffs don't just appear
      const sc = s.size * pop * (1 + t * s.grow) * (t > 0.65 ? (1 - t) / 0.35 : 1);
      this.o.position.copy(s.p);
      this.o.scale.setScalar(sc);
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
    });
    this.mesh.count = this.parts.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Engines' smoke and steam go with the railway's scale. */
const RS = RAIL_SCALE;

export class Effects {
  smoke = new Puffs(0xeeeeee, 0.8, 700, { wind: 0.25, drag: 0.8, gravity: 0 });
  dust = new Puffs(0xc9b48c, 0.75, 900, { wind: 0.12, drag: 2.2, gravity: 0.05 });
  group = new THREE.Group();

  constructor() {
    this.group.add(this.smoke.mesh, this.dust.mesh);
  }

  /** Steady chimney smoke. */
  chimney(at: THREE.Vector3, strength: number) {
    this.smoke.emit(at, new THREE.Vector3(rnd(-0.07, 0.07), rnd(0.5, 0.7), rnd(-0.07, 0.07)).multiplyScalar(RS), (0.07 + 0.05 * strength) * RS, rnd(1.6, 2.4));
  }

  /** A billowing ring of dust, e.g. when something is built or knocked down. */
  dustBurst(at: THREE.Vector3, radius: number, count: number, scale = 1) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * radius;
      const p = at.clone().add(new THREE.Vector3(Math.cos(a) * r, rnd(0, 0.3), Math.sin(a) * r));
      const v = new THREE.Vector3(Math.cos(a) * rnd(0.6, 1.8), rnd(0.3, 1.1), Math.sin(a) * rnd(0.6, 1.8)).multiplyScalar(scale);
      this.dust.emit(p, v, rnd(0.12, 0.22) * scale, rnd(1.0, 1.8), rnd(2, 3.5));
    }
  }

  /** A small kick of dust at a work point (the head of track being laid). */
  dustKick(at: THREE.Vector3, side: THREE.Vector3) {
    const s = Math.random() < 0.5 ? 1 : -1;
    const v = side.clone().multiplyScalar(s * rnd(0.4, 1.0)).add(new THREE.Vector3(0, rnd(0.3, 0.7), 0));
    this.dust.emit(at.clone().add(new THREE.Vector3(0, 0.1, 0)), v, rnd(0.08, 0.15), rnd(0.7, 1.2), rnd(2, 3));
  }

  /** A whoosh of steam, e.g. a new locomotive arriving. */
  steamBurst(at: THREE.Vector3, count: number) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3(Math.cos(a) * rnd(0.5, 1.4), rnd(0.2, 1.2), Math.sin(a) * rnd(0.5, 1.4)).multiplyScalar(RS);
      this.smoke.emit(at.clone().add(new THREE.Vector3(0, rnd(0, 0.3) * RS, 0)), v, rnd(0.12, 0.2) * RS, rnd(1.2, 2.0), 3);
    }
  }

  update(dt: number) {
    this.smoke.update(dt);
    this.dust.update(dt);
  }
}

/** Floating "+$1,234" labels when a train is paid. */
export class Floaters {
  group = new THREE.Group();
  private items: { obj: CSS2DObject; age: number }[] = [];

  add(pos: THREE.Vector3, text: string) {
    const div = document.createElement('div');
    div.className = 'float-money';
    div.textContent = text;
    const obj = new CSS2DObject(div);
    obj.position.copy(pos).add(new THREE.Vector3(0, 1.6, 0));
    this.group.add(obj);
    this.items.push({ obj, age: 0 });
  }

  update(dt: number) {
    for (const it of this.items) {
      it.age += dt;
      it.obj.position.y += dt * 0.8;
      it.obj.element.style.opacity = String(Math.max(0, 1 - Math.max(0, it.age - 1.2) / 1));
    }
    for (const it of this.items.filter((i) => i.age > 2.2)) { this.group.remove(it.obj); it.obj.element.remove(); }
    this.items = this.items.filter((i) => i.age <= 2.2);
  }
}

interface Walker { a: THREE.Vector3; b: THREE.Vector3; age: number; life: number; delay: number }

/** Passengers walking between a platform and a train door. */
export class Walkers {
  mesh: THREE.InstancedMesh;
  private items: Walker[] = [];
  private o = new THREE.Object3D();
  private c = new THREE.Color();

  constructor(private max = 400) {
    this.mesh = new THREE.InstancedMesh(figureGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.8 }), max);
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, this.c.setHex(PEOPLE_COLORS[i % PEOPLE_COLORS.length]));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }

  add(a: THREE.Vector3, b: THREE.Vector3, delay = 0) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push({ a: a.clone(), b: b.clone(), age: 0, life: rnd(0.8, 1.2), delay });
  }

  update(dt: number) {
    for (const w of this.items) { if (w.delay > 0) w.delay -= dt; else w.age += dt; }
    this.items = this.items.filter((w) => w.age < w.life);
    this.items.forEach((w, i) => {
      const t = w.age / w.life;
      this.o.position.lerpVectors(w.a, w.b, t);
      this.o.position.y += Math.abs(Math.sin(w.age * 22)) * 0.012; // walking bob
      this.o.lookAt(w.b.x, this.o.position.y, w.b.z);
      // Appear and disappear by shrinking: stepping out of / into the car.
      const k = w.delay > 0 ? 0 : Math.min(1, t / 0.12, (1 - t) / 0.12);
      this.o.scale.setScalar(Math.max(0.001, k));
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
    });
    this.mesh.count = this.items.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
