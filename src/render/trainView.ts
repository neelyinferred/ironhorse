import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Train } from '../game/game';
import { legPos, legLane } from '../game/track';
import { smoothstep } from '../core/util';
import * as B from '../game/balance';
import { buildEngine, buildCoach, buildCattleCar, buildGrainCar, buildFoodCar, buildFishCar, type Spinner, type Rod, buildCoalCar, buildLogCar, buildBoxcar } from './rollingStock';

/** Freight cars by id (anything else is a passenger coach). */
const CAR_BUILDERS: Record<string, (len: number, wheels: Spinner[]) => { obj: THREE.Group; setLoad: (f: number) => void }> = {
  cattle: buildCattleCar, grain: buildGrainCar, food: buildFoodCar, fish: buildFishCar, coal: buildCoalCar, logs: buildLogCar, boxcar: buildBoxcar,
};
import { runAroundPose, swapFade, tableCentre, planOf } from '../game/runaround';

// Load gauges floating over each car while a train stands at a station.
const BAR_BG = new THREE.MeshBasicMaterial({ color: 0xf6edd6, transparent: true, opacity: 0.55, depthWrite: false });
const BAR_PART = new THREE.MeshBasicMaterial({ color: 0xf0b43c });
const BAR_FULL = new THREE.MeshBasicMaterial({ color: 0x5fd35a });
const BAR_LEN = 0.7;
const barBgGeo = new THREE.BoxGeometry(0.13, 0.05, BAR_LEN + 0.05);
const postGeo = new THREE.BoxGeometry(0.012, 0.4, 0.012);
const barGeo = new THREE.BoxGeometry(0.1, 0.07, BAR_LEN).translate(0, 0, -BAR_LEN / 2); // grows from the front

const p = new THREE.Vector3(), ahead = new THREE.Vector3(), ta = new THREE.Vector3(), tb = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
type Leg = NonNullable<Train['leg']>;

export class TrainView {
  group = new THREE.Group();
  private vehicles: { obj: THREE.Group; half: number; offset: number }[] = [];
  private stack = new THREE.Vector3();
  private spinners: Spinner[] = [];
  private rods: Rod[] = [];
  private lastD: number | null = null;
  private lastLeg: Train['leg'] = null;
  private angle = 0;
  private bars: { root: THREE.Group; fill: THREE.Mesh; cap: number; cargo?: B.Cargo; setLoad?: (f: number) => void }[] = [];
  private barK = 0;

  constructor(train: Train) {
    this.group.userData.trainId = train.id;
    const k = B.engineById(train.engine).scale;
    const len = B.LOCO_LEN * k, tlen = B.TENDER_LEN * k;
    const built = buildEngine(train.engine, train.livery, len, tlen);
    this.stack.copy(built.stack);
    this.spinners = built.wheels; this.rods = built.rods;
    const parts: [THREE.Group, number][] = [[built.loco, len], [built.tender, tlen]];
    for (const c of train.consist) {
      const ct = B.carById(c);
      const built = CAR_BUILDERS[ct.id]?.(B.CAR_LEN, this.spinners) ?? null;
      const car = built ? built.obj : buildCoach(train.livery, B.CAR_LEN, this.spinners);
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
      this.bars.push({ root, fill, cap: ct.capacity, cargo: ct.cargo, setLoad: built?.setLoad });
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
    if (leg !== this.lastLeg) this.legChanged(this.lastLeg, leg);
    // Turn the wheels by the distance travelled; side rods ride round on the crank pins.
    const moved = this.lastLeg === leg && this.lastD !== null ? train.d - this.lastD : 0;
    this.lastLeg = leg; this.lastD = train.d;
    this.angle = (this.angle + moved) % (Math.PI * 2000);
    for (const w of this.spinners) w.obj.rotation.x = this.angle / w.r;
    for (const r of this.rods) {
      const a = this.angle / r.y;
      r.obj.position.y = r.y + r.crank * Math.cos(a);
      r.obj.position.z = r.z + r.crank * Math.sin(a);
    }
    // Gauges pop up while standing at a station and fill car by car, front to back.
    const show = train.state === 'loading';
    this.barK = dt > 0 ? THREE.MathUtils.clamp(this.barK + (show ? dt : -dt) * 5, 0, 1) : show ? 1 : 0;
    // Passengers fill the coaches in turn, and each cargo its own cars.
    const left = new Map<string, number>([['pax', train.pax]]);
    for (const l of train.freight ?? []) left.set(l.cargo, (left.get(l.cargo) ?? 0) + l.n);
    for (const b of this.bars) {
      const k = b.cargo ?? 'pax', have = left.get(k) ?? 0;
      const f = THREE.MathUtils.clamp(have / b.cap, 0, 1);
      left.set(k, have - b.cap);
      b.setLoad?.(f);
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
    // Turning back: the engine runs round its train (or is changed end for end) while it stands.
    if (train.state !== 'running' && train.turn && train.at.station !== null) this.turnEngine(train);
    else this.fade(1);
  }

  /** The tail stays where it is when a train leaves a station: behind it, or the train turned back. */
  private legChanged(old: Train['leg'], leg: Leg) {
    this.back = null;
    if (!old) return;
    const e = old.pts[old.pts.length - 1], s0 = leg.pts[0];
    if (Math.hypot(e.x - s0.x, e.z - s0.z) > 0.01) return;
    const a = this.normal(old, old.len), b = this.normal(leg, 0);
    if (a.x * b.x + a.y * b.y < 0) this.reverseCars(); // the cars stood still; the engine is now at the other end
    else this.back = old; // carrying on: the last cars are still on the track it came in on
  }

  /** Cars in the opposite order behind the engine (it has gone round to the other end). */
  private reverseCars() {
    const cars = this.vehicles.slice(2).reverse();
    this.bars.reverse();
    let off = this.vehicles[1].offset + this.vehicles[1].half + B.GAP;
    for (const v of cars) { v.offset = off + v.half; off += v.half * 2 + B.GAP; }
    this.vehicles.splice(2, cars.length, ...cars);
  }

  /** Engine and tender on their way round the train, `days` into the stop. */
  private turnEngine(t: Train) {
    const leg = t.leg!, e = leg.len, turn = t.turn!;
    if (turn.mode === 'swap') {
      // No room to run round: the engine fades away at one end and back in at the other.
      const f = swapFade(t.dwell - (turn.swapAt ?? 0));
      this.lift = () => 0;
      if (f.start > 0) {
        if (turn.fromTable) this.tableEngine(t, Math.PI); // it had already turned on the table
        this.fade(f.start);
        return;
      }
      this.lineEngine(leg, e - turn.dDep, -1, (s) => this.lateral(t, s));
      this.fade(f.end);
      return;
    }
    const plan = planOf(t), G = plan.group, Lp = plan.platform;
    const nE = this.normal(leg, e);
    const proj = (o: { x: number; z: number } | null) => (o ? o.x * nE.x + o.z * nE.y : 0);
    const sA = this.sE, sB = proj(turn.offB), c = proj(turn.table);
    const SS = B.STUB_STRAIGHT, CV = B.STUB_CONVERGE;
    // Past the station point the tracks run straight, then draw together into the turntable.
    const conv = (s: number, x: number) => x + (c - x) * smoothstep(e + SS, e + SS + CV, s);
    const rise = turn.lift ?? 0; // the tracks climb to the turntable as they draw together
    this.lift = (s: number) => rise * smoothstep(e + SS, e + SS + CV, s);
    const trackA = (s: number) => (s <= e + SS ? this.lateral(t, s) : conv(s, sA));
    const trackB = (s: number) => {
      if (s > e) return conv(s, sB);
      const ln = legLane(leg, s); // beyond the platform it joins the line, as the train's own track does
      return ln + (sB - ln) * smoothstep(e - Lp - B.XO_END, e - Lp - B.XO_START, s);
    };
    const pose = runAroundPose(plan, turn.clock ?? t.dwell);
    if (pose.kind === 'line') this.lineEngine(leg, e + pose.front, pose.facing, pose.track === 'A' ? trackA : trackB);
    else this.tableEngine(t, pose.angle);
    this.fade(1);
  }

  /** Engine and tender centred on the turntable, turned `angle` from facing on down the line. */
  private tableEngine(t: Train, angle: number) {
    const leg = t.leg!, e = leg.len, turn = t.turn!, G = B.engineGroupLen(t.engine);
    const nE = this.normal(leg, e);
    const c = turn.table ? turn.table.x * nE.x + turn.table.z * nE.y : 0;
    const C = this.at(leg, e + tableCentre(), c, new THREE.Vector3());
    C.y += turn.lift ?? 0;
    const f = new THREE.Vector3(nE.y, 0, -nE.x).applyAxisAngle(UP, angle);
    for (const v of this.vehicles.slice(0, 2)) {
      v.obj.position.copy(C).addScaledVector(f, G / 2 - v.offset);
      v.obj.position.y += 0.08;
      v.obj.lookAt(v.obj.position.x + f.x, v.obj.position.y, v.obj.position.z + f.z);
    }
  }

  private lift = (_s: number) => 0;

  /** Engine and tender with the engine's front at s, facing on (1) or back (-1), on the given track. */
  private lineEngine(leg: Leg, front: number, facing: 1 | -1, track: (s: number) => number) {
    for (const v of this.vehicles.slice(0, 2)) {
      const c = front - facing * v.offset, h = facing * v.half * 0.7;
      this.at(leg, c + h, track(c + h), ahead).y += this.lift(c + h);
      this.at(leg, c - h, track(c - h), p).y += this.lift(c - h);
      v.obj.position.copy(p).lerp(ahead, 0.5);
      v.obj.position.y += 0.08;
      if (ahead.distanceToSquared(p) > 1e-6) v.obj.lookAt(ahead.x, ahead.y + 0.08, ahead.z);
    }
  }

  /** See-through engine and tender (1 = solid). Materials are shared, so fading works on copies. */
  private faded: Map<THREE.Mesh, THREE.Material | THREE.Material[]> | null = null;
  private fade(a: number) {
    const parts = this.vehicles.slice(0, 2);
    if (a >= 0.999) {
      if (!this.faded) return;
      for (const [m, mat] of this.faded) {
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        m.material = mat;
      }
      this.faded = null;
      for (const v of parts) v.obj.visible = true;
      return;
    }
    if (!this.faded) {
      const map = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
      for (const v of parts) v.obj.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        map.set(o, o.material);
        const see = (x: THREE.Material) => { const c = x.clone(); c.transparent = true; c.userData.base = x.opacity; return c; };
        o.material = Array.isArray(o.material) ? o.material.map(see) : see(o.material);
      });
      this.faded = map;
    }
    for (const m of this.faded.keys()) for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.opacity = (x.userData.base ?? 1) * a;
    for (const v of parts) v.obj.visible = a > 0.01;
  }

  /** Point on the leg at distance s, shifted onto the right lane or a station siding. */
  private place(t: Train, s: number, out: THREE.Vector3) {
    return this.at(t.leg!, s, this.lateral(t, s), out);
  }

  /**
   * Point s along the leg, `lat` to the side. Past the far end it runs straight on (the stub at the
   * end of the line); before the start, back along the leg the train came in on, if it carried on.
   */
  private at(leg: Leg, s: number, lat: number, out: THREE.Vector3) {
    if (s < 0 && this.back) {
      const b = this.back, sb = Math.max(0, b.len + s);
      legPos(b, sb, out);
      const n = this.normal(b, sb);
      out.x += n.x * lat; out.z += n.y * lat;
      return out;
    }
    const sc = Math.max(0, Math.min(leg.len, s)), over = s - sc;
    legPos(leg, sc, out);
    const n = this.normal(leg, sc);
    out.x += n.y * over + n.x * lat;
    out.z += -n.x * over + n.y * lat;
    return out;
  }

  /** Sideways shift at distance s: the right lane, a platform track or a siding. */
  private lateral(t: Train, s: number): number {
    const leg = t.leg!;
    if (s < 0 && this.back) {
      // Still on the track it came in on: keep the place it stood at, easing onto the new leg's
      // at the station point (where the line bends, the two differ a little).
      const b = this.back, nb = this.normal(b, b.len);
      const came = t.startOff ? t.startOff.x * nb.x + t.startOff.z * nb.y : legLane(b, b.len + s);
      return came + (this.lateralOn(t, 0) - came) * smoothstep(-1, 0, s);
    }
    return this.lateralOn(t, s);
  }

  private lateralOn(t: Train, s: number): number {
    const leg = t.leg!;
    if (this.legRef !== leg || this.offRef[0] !== t.startOff || this.offRef[1] !== t.endOff || this.offRef[2] !== t.waitOff) {
      // Siding offsets as signed distances across the track where they apply, so they follow curves.
      this.legRef = leg; this.offRef = [t.startOff, t.endOff, t.waitOff];
      const n0 = this.normal(leg, 0), n1 = this.normal(leg, leg.len), nw = this.normal(leg, t.waitAt);
      this.sS = t.startOff ? t.startOff.x * n0.x + t.startOff.z * n0.y : 0;
      this.sE = t.endOff ? t.endOff.x * n1.x + t.endOff.z * n1.y : 0;
      this.sW = t.waitOff ? t.waitOff.x * nw.x + t.waitOff.z * nw.y : 0;
    }
    let side: number, w: number;
    if (t.mergedLeg && t.startOff && t.endOff) {
      // Loop to loop between stations whose loops are joined: stay on that second track all the way.
      // Cross from one side to the other between the platforms, so standing trains are squarely on the loop.
      const Ls = Math.min(t.xoStart ?? 0, leg.len / 3), Le = Math.min(t.xoEnd ?? 0, leg.len / 3);
      side = this.sS + (this.sE - this.sS) * smoothstep(Ls, leg.len - Le, s);
      w = 1;
    } else {
      // Swerve where the station's crossovers or loop are: just beyond its platform.
      const L = Math.max(B.trainLength(t.cars, t.engine), B.PLATFORM_MIN);
      const Ls = t.xoStart ?? L, Le = t.xoEnd ?? L, a = B.XO_START, b = B.XO_END;
      // Each place the train moves across (running through a double-track station on a platform
      // track, leaving its start platform, pulling into its end platform, waiting in a loop) is
      // a window of sideways shift. Where stations are so close their windows overlap, the
      // platforms it starts and ends at win over stations it runs through.
      const wins: { at: number; side: number; w: number; rank: number }[] = [];
      if (t.startOff) wins.push({ at: 0, side: this.sS, w: 1 - smoothstep(Ls + a, Ls + b, s), rank: 1 });
      for (const h of t.holds) {
        if (h.kind !== 'pass' || !h.off) continue;
        const wp = smoothstep(h.at - h.plat - b, h.at - h.plat - a, s) * (1 - smoothstep(h.at + h.plat + a, h.at + h.plat + b, s));
        if (wp <= 0) continue;
        let sp = this.passSide.get(h);
        if (sp === undefined) { const np = this.normal(leg, h.at); sp = h.off.x * np.x + h.off.z * np.y; this.passSide.set(h, sp); }
        wins.push({ at: h.at, side: sp, w: wp, rank: 0 });
      }
      if (t.endOff) wins.push({ at: leg.len, side: this.sE, w: smoothstep(leg.len - Le - b, leg.len - Le - a, s), rank: 1 });
      if (t.waitOff) wins.push({ at: t.waitAt, side: this.sW, w: t.waitBlend * (1 - smoothstep(0.2, 2.7, s - t.waitAt)), rank: 1 });
      wins.sort((p, q) => p.rank - q.rank || p.at - q.at);
      let lat = legLane(leg, s);
      for (const x of wins) if (x.w > 0) lat += (x.side - lat) * x.w;
      w = 1; side = lat;
    }
    return legLane(leg, s) * (1 - w) + side;
  }

  private back: Train['leg'] = null;
  private legRef: Train['leg'] = null;
  private offRef: unknown[] = [];
  private sS = 0; private sE = 0; private sW = 0;
  private passSide = new WeakMap<object, number>();
  private nrm = new THREE.Vector2();

  /** Unit vector across the track at distance s (the direction legLane offsets toward). */
  private normal(leg: Leg, s: number) {
    legPos(leg, s - 0.15, ta); legPos(leg, s + 0.15, tb);
    let dx = tb.x - ta.x, dz = tb.z - ta.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    return this.nrm.set(-dz, dx).clone();
  }

  private alert: CSS2DObject | null = null;

  /** A pulsing badge over the engine while the train is caught in a deadlock. */
  setDeadlock(on: boolean) {
    if (on === !!this.alert) return;
    if (on) {
      const div = document.createElement('div');
      div.className = 'deadlock-anchor'; // positioned by the label renderer; the inner badge pulses
      div.innerHTML = `<div class="deadlock-badge" title="Deadlocked"><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.5" fill="#b8322a" stroke="#fff" stroke-width="2"/>
        <path d="M9.5 14.5a7 7 0 0 1 11.6-4.7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M23.5 6.8l-1.6 4.9-4.9-1.4z" fill="#fff"/>
        <path d="M22.5 17.5a7 7 0 0 1-11.6 4.7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M8.5 25.2l1.6-4.9 4.9 1.4z" fill="#fff"/></svg></div>`;
      this.alert = new CSS2DObject(div);
      this.alert.position.set(0, 1.55, 0);
      this.vehicles[0].obj.add(this.alert);
    } else {
      this.alert!.element.remove();
      this.alert!.removeFromParent();
      this.alert = null;
    }
  }

  /** World position of car i (0 = first car behind the tender). */
  carPos(i: number, out: THREE.Vector3) {
    const v = this.vehicles[2 + i];
    return v ? out.copy(v.obj.position) : null;
  }

  /** Which car the next passenger boards (or leaves): the one being filled or emptied. */
  activeCar(pax: number, boarding: boolean): number {
    let acc = 0, last = 0;
    for (let i = 0; i < this.bars.length; i++) {
      if (this.bars[i].cargo) continue; // freight cars carry no passengers
      acc += this.bars[i].cap; last = i;
      if (boarding ? pax < acc : pax <= acc) return i;
    }
    return last;
  }

  smokeOrigin(out: THREE.Vector3) {
    return this.vehicles[0].obj.localToWorld(out.copy(this.stack));
  }

  dispose() {
    this.setDeadlock(false);
    this.fade(1);
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}
