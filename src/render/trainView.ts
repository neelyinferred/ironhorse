import * as THREE from 'three';
import type { Train } from '../game/game';
import { legPos, legLane } from '../game/track';
import { smoothstep } from '../core/util';
import * as B from '../game/balance';

const mats = new Map<number, THREE.MeshStandardMaterial>();
function mat(color: number, metal = 0.2) {
  const key = color * 10 + metal * 10;
  let m = mats.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: metal }); mats.set(key, m); }
  return m;
}
const DARK = 0x23262a, IRON = 0x2a2a2a, BRASS = 0xc9a347, RED = 0x8a2b20, WINDOW = 0xf3e3b0;

function box(g: THREE.Group, w: number, h: number, l: number, color: number, x: number, y: number, z: number, metal = 0.2) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat(color, metal));
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}
function cyl(g: THREE.Group, r1: number, r2: number, len: number, color: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z', metal = 0.3) {
  const geo = new THREE.CylinderGeometry(r1, r2, len, 12);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  if (axis === 'x') geo.rotateZ(Math.PI / 2);
  const m = new THREE.Mesh(geo, mat(color, metal));
  m.position.set(x, y, z);
  m.castShadow = true;
  g.add(m);
  return m;
}

/** Vehicles are built facing +Z (forward), wheels on y=0 at rail height. */
function buildLoco(livery: number): THREE.Group {
  const g = new THREE.Group();
  box(g, 0.28, 0.08, 0.95, DARK, 0, 0.15, 0);
  cyl(g, 0.15, 0.15, 0.6, DARK, 0, 0.34, 0.12, 'z', 0.4);
  cyl(g, 0.155, 0.155, 0.08, IRON, 0, 0.34, 0.44, 'z');
  cyl(g, 0.045, 0.07, 0.2, IRON, 0, 0.56, 0.36, 'y');
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), mat(BRASS, 0.7));
  dome.position.set(0, 0.49, 0.08); g.add(dome);
  box(g, 0.34, 0.36, 0.32, livery, 0, 0.4, -0.3);
  box(g, 0.4, 0.04, 0.4, DARK, 0, 0.6, -0.3);
  box(g, 0.35, 0.08, 0.2, WINDOW, 0, 0.47, -0.3);
  const cow = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.16, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), mat(RED));
  cow.position.set(0, 0.12, 0.52); cow.scale.set(1, 0.6, 1); g.add(cow);
  for (const z of [0.28, 0.02, -0.24]) for (const x of [-0.15, 0.15]) cyl(g, 0.1, 0.1, 0.04, z > 0.2 ? IRON : RED, x, 0.1, z, 'x');
  return g;
}
function buildTender(livery: number): THREE.Group {
  const g = new THREE.Group();
  box(g, 0.3, 0.26, 0.55, livery, 0, 0.27, 0);
  box(g, 0.26, 0.06, 0.45, 0x111111, 0, 0.42, 0);
  for (const z of [0.17, -0.17]) for (const x of [-0.14, 0.14]) cyl(g, 0.08, 0.08, 0.04, IRON, x, 0.08, z, 'x');
  return g;
}
function buildCar(livery: number): THREE.Group {
  const g = new THREE.Group();
  box(g, 0.32, 0.28, 0.82, livery, 0, 0.31, 0);
  box(g, 0.33, 0.07, 0.7, WINDOW, 0, 0.35, 0);
  box(g, 0.36, 0.05, 0.86, 0x3a3a3a, 0, 0.47, 0);
  for (const z of [0.28, -0.28]) box(g, 0.26, 0.1, 0.2, IRON, 0, 0.11, z);
  return g;
}

// Load gauges floating over each car while a train stands at a station.
const BAR_BG = new THREE.MeshBasicMaterial({ color: 0xf6edd6, transparent: true, opacity: 0.55, depthWrite: false });
const BAR_PART = new THREE.MeshBasicMaterial({ color: 0xf0b43c });
const BAR_FULL = new THREE.MeshBasicMaterial({ color: 0x5fd35a });
const BAR_LEN = 0.7;
const barBgGeo = new THREE.BoxGeometry(0.13, 0.05, BAR_LEN + 0.05);
const postGeo = new THREE.BoxGeometry(0.012, 0.4, 0.012);
const barGeo = new THREE.BoxGeometry(0.1, 0.07, BAR_LEN).translate(0, 0, -BAR_LEN / 2); // grows from the front

const p = new THREE.Vector3(), ahead = new THREE.Vector3(), ta = new THREE.Vector3(), tb = new THREE.Vector3();

export class TrainView {
  group = new THREE.Group();
  private vehicles: { obj: THREE.Group; half: number; offset: number }[] = [];
  private stack = new THREE.Vector3(0, 0.68, 0.36);
  private bars: { root: THREE.Group; fill: THREE.Mesh; cap: number }[] = [];
  private barK = 0;

  constructor(train: Train) {
    this.group.userData.trainId = train.id;
    const k = B.engineById(train.engine).scale;
    const loco = buildLoco(train.livery), tender = buildTender(train.livery);
    loco.scale.setScalar(k); tender.scale.setScalar(k);
    this.stack.multiplyScalar(k);
    const parts: [THREE.Group, number][] = [[loco, B.LOCO_LEN * k], [tender, B.TENDER_LEN * k]];
    for (const c of train.consist) {
      const car = buildCar(train.livery);
      const root = new THREE.Group();
      root.position.y = 0.95;
      // Thin posts tie the floating gauge to its car.
      for (const z of [-BAR_LEN / 2, BAR_LEN / 2]) { const post = new THREE.Mesh(postGeo, BAR_BG); post.position.set(0, -0.2, z); root.add(post); }
      const bg = new THREE.Mesh(barBgGeo, BAR_BG);
      const fill = new THREE.Mesh(barGeo, BAR_PART);
      fill.position.z = BAR_LEN / 2;
      bg.renderOrder = 5; fill.renderOrder = 6;
      root.add(bg, fill);
      root.visible = false;
      car.add(root);
      this.bars.push({ root, fill, cap: B.carById(c).capacity });
      parts.push([car, B.CAR_LEN]);
    }
    let off = 0;
    for (const [obj, len] of parts) {
      this.vehicles.push({ obj, half: len / 2, offset: off + len / 2 });
      off += len + B.GAP;
      obj.traverse((o) => (o.userData.trainId = train.id));
      this.group.add(obj);
    }
  }

  update(train: Train, dt = 0) {
    const leg = train.leg;
    this.group.visible = !!leg;
    if (!leg) return;
    // Gauges pop up while standing at a station and fill car by car, front to back.
    const show = train.state === 'loading';
    this.barK = dt > 0 ? THREE.MathUtils.clamp(this.barK + (show ? dt : -dt) * 5, 0, 1) : show ? 1 : 0;
    let left = train.pax;
    for (const b of this.bars) {
      const f = THREE.MathUtils.clamp(left / b.cap, 0, 1);
      left -= b.cap;
      b.root.visible = this.barK > 0;
      b.root.scale.setScalar(this.barK);
      b.fill.scale.z = Math.max(0.001, f);
      b.fill.visible = f > 0.002;
      b.fill.material = f >= 0.999 ? BAR_FULL : BAR_PART;
    }
    for (const v of this.vehicles) {
      const s = train.d - v.offset;
      // Orient each vehicle along the chord between its two trucks.
      this.place(train, s + v.half * 0.7, ahead);
      this.place(train, s - v.half * 0.7, p);
      v.obj.position.copy(p).lerp(ahead, 0.5);
      v.obj.position.y += 0.08;
      if (ahead.distanceToSquared(p) > 1e-6) v.obj.lookAt(ahead.x, ahead.y + 0.08, ahead.z);
    }
  }

  /** Point on the leg at distance s, shifted onto the right lane or a station siding. */
  private place(t: Train, s: number, out: THREE.Vector3) {
    const leg = t.leg!;
    legPos(leg, s, out);
    legPos(leg, s - 0.15, ta); legPos(leg, s + 0.15, tb);
    let dx = tb.x - ta.x, dz = tb.z - ta.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const L = Math.max(B.trainLength(t.cars, t.engine), B.SIDING_LEN); // swerve where the siding is
    const ws = t.startOff ? 1 - smoothstep(L + 0.2, L + 2.7, s) : 0;
    const we = t.endOff ? smoothstep(leg.len - L - 2.7, leg.len - L - 0.2, s) : 0;
    const ww = t.waitOff ? t.waitBlend * (1 - smoothstep(0.2, 2.7, s - t.waitAt)) : 0;
    const lane = legLane(leg, s) * (1 - Math.max(ws, we, ww));
    out.x += -dz * lane + (t.startOff?.x ?? 0) * ws + (t.endOff?.x ?? 0) * we + (t.waitOff?.x ?? 0) * ww;
    out.z += dx * lane + (t.startOff?.z ?? 0) * ws + (t.endOff?.z ?? 0) * we + (t.waitOff?.z ?? 0) * ww;
    return out;
  }

  /** World position of car i (0 = first car behind the tender). */
  carPos(i: number, out: THREE.Vector3) {
    const v = this.vehicles[2 + i];
    return v ? out.copy(v.obj.position) : null;
  }

  /** Which car the next passenger boards (or leaves): the one being filled or emptied. */
  activeCar(pax: number, boarding: boolean): number {
    let acc = 0;
    for (let i = 0; i < this.bars.length; i++) {
      acc += this.bars[i].cap;
      if (boarding ? pax < acc : pax <= acc) return i;
    }
    return this.bars.length - 1;
  }

  smokeOrigin(out: THREE.Vector3) {
    return this.vehicles[0].obj.localToWorld(out.copy(this.stack));
  }

  dispose() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}
