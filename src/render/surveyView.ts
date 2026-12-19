import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Game } from '../game/game';
import type { SurveyRoute } from '../game/survey';
import { bandGeometry } from './geom';

const MATS = {
  pole: new THREE.MeshStandardMaterial({ color: 0xece4d0, roughness: 0.7 }),
  band: new THREE.MeshStandardMaterial({ color: 0xc8362a, roughness: 0.7 }),
  cloth: new THREE.MeshStandardMaterial({ color: 0xe0452e, roughness: 0.8, side: THREE.DoubleSide }),
  dig: new THREE.MeshStandardMaterial({ color: 0x5b4a8c, roughness: 0.8, side: THREE.DoubleSide }),
  coat: new THREE.MeshStandardMaterial({ color: 0x4f5d3a, roughness: 0.9 }),
  hat: new THREE.MeshStandardMaterial({ color: 0x3a2c20, roughness: 0.9 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc9a54a, roughness: 0.35, metalness: 0.7 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6b4c30, roughness: 0.9 }),
  picked: new THREE.MeshBasicMaterial({ color: 0xffd86b, transparent: true, opacity: 0.8, depthWrite: false }),
  other: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }),
};
const pennant = (() => {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(0.34, -0.09); s.lineTo(0, -0.2); s.lineTo(0, 0);
  return new THREE.ShapeGeometry(s);
})();

/** A surveyor's flag: a banded pole and a pennant, with its number. */
function flag(n: string, dig: boolean): { obj: THREE.Group; cloth: THREE.Mesh } {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1, 6), MATS.pole);
  pole.position.y = 0.5;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.12, 6), MATS.band);
  band.position.y = 0.3;
  const cloth = new THREE.Mesh(pennant, dig ? MATS.dig : MATS.cloth);
  cloth.position.y = 0.98;
  g.add(pole, band, cloth);
  g.traverse((m) => { if (m instanceof THREE.Mesh) m.castShadow = true; });
  const div = document.createElement('div');
  div.className = `survey-flag${dig ? ' dig' : ''}`;
  div.textContent = n;
  const label = new CSS2DObject(div);
  label.position.y = 1.25;
  g.add(label);
  return { obj: g, cloth };
}

/** The survey party: a surveyor with his instrument on its tripod, and a chainman with a rod. */
function party(): THREE.Group {
  const g = new THREE.Group();
  const person = (x: number) => {
    const p = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.3, 6), MATS.coat);
    body.position.y = 0.15;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), MATS.pole);
    head.position.y = 0.35;
    const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.04, 8), MATS.hat);
    hat.position.y = 0.4;
    p.add(body, head, hat);
    p.position.x = x;
    return p;
  };
  const tripod = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.34, 4), MATS.wood);
    const a = (k * 2 * Math.PI) / 3;
    leg.position.set(Math.cos(a) * 0.05, 0.16, Math.sin(a) * 0.05);
    leg.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3);
    tripod.add(leg);
  }
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.14, 8), MATS.brass);
  scope.rotation.z = Math.PI / 2;
  scope.position.y = 0.34;
  tripod.add(scope);
  tripod.position.x = 0.12;
  const rod = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.6, 0.025), MATS.band);
  rod.position.set(-0.32, 0.3, 0.05);
  g.add(person(0), tripod, person(-0.4), rod);
  g.traverse((m) => { if (m instanceof THREE.Mesh) m.castShadow = true; });
  return g;
}

/** Points along a route's line, lifted clear of the ground (through tunnels too, so the line shows). */
function linePts(game: Game, r: SurveyRoute, lift: number): THREE.Vector3[] {
  const hm = game.world.hm;
  return r.line.map(([x, y, z]) => new THREE.Vector3(x, Math.max(y, hm.get(x, z), 0) + lift, z));
}

/** How far along a line (in distance) the point nearest (x, z) lies. */
function along(pts: THREE.Vector3[], cum: number[], x: number, z: number): number {
  let best = 0, bd = Infinity;
  pts.forEach((p, k) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = cum[k]; } });
  return best;
}

/** Draws the survey: the party at work and the flags it drops, then the routes it reported. */
export class SurveyView {
  group = new THREE.Group();
  private key = '';
  private flags: { obj: THREE.Group; cloth: THREE.Mesh; at: number }[] = [];
  private walker: THREE.Group | null = null;
  private path: THREE.Vector3[] = [];
  private cum: number[] = [];
  private time = 0;

  constructor(private game: Game) {}

  update(dt: number) {
    const g = this.game, sv = g.survey, done = g.surveyDone();
    const key = sv ? `${sv.began}|${sv.pick}|${done}|${g.net.nodes.size}` : '';
    if (key !== this.key) { this.key = key; this.rebuild(); }
    this.time += dt;
    for (const [k, f] of this.flags.entries()) f.cloth.rotation.y = Math.sin(this.time * 3 + k) * 0.35;
    if (!sv || done || !this.walker || this.path.length < 2) return;
    // The party walks the line as the days go by, planting flags as it passes them.
    const t = Math.min(1, Math.max(0, (g.day - sv.began) / (sv.ready - sv.began || 1)));
    const s = t * this.cum[this.cum.length - 1];
    let k = 1;
    while (k < this.cum.length - 1 && this.cum[k] < s) k++;
    const a = this.path[k - 1], b = this.path[k], f = (s - this.cum[k - 1]) / (this.cum[k] - this.cum[k - 1] || 1);
    this.walker.position.copy(a).lerp(b, f);
    this.walker.position.y = Math.max(g.world.hm.get(this.walker.position.x, this.walker.position.z), 0);
    this.walker.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
    for (const fl of this.flags) fl.obj.visible = fl.at <= s + 0.01;
  }

  private rebuild() {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      o.traverse((m) => {
        if (m instanceof CSS2DObject) m.element.remove();
        if (m instanceof THREE.Mesh && m.geometry !== pennant) m.geometry.dispose();
      });
    }
    this.flags = []; this.walker = null;
    const g = this.game, sv = g.survey;
    if (!sv || !sv.routes.length) return;
    const done = g.surveyDone(), hm = g.world.hm;
    const route = sv.routes[sv.pick] ?? sv.routes[0];
    this.path = linePts(g, route, 0);
    this.cum = [0];
    for (let k = 1; k < this.path.length; k++) this.cum.push(this.cum[k - 1] + this.path[k].distanceTo(this.path[k - 1]));
    if (done) {
      // The routes reported: the one picked bright, the others faint.
      sv.routes.forEach((r, i) => {
        const pts = linePts(g, r, 0.14);
        if (pts.length < 2) return;
        const m = new THREE.Mesh(bandGeometry(pts, [{ offset: 0, width: i === sv.pick ? 0.24 : 0.12, y: 0, height: 0.02 }]), i === sv.pick ? MATS.picked : MATS.other);
        m.renderOrder = 3;
        this.group.add(m);
      });
    } else {
      this.walker = party();
      this.group.add(this.walker);
    }
    // A flag wherever a piece of track should end, numbered in laying order (not where track already stands).
    route.steps.forEach((st, k) => {
      if (g.net.nearestNode(st.x, st.z, 0.05)) return;
      const last = k === route.steps.length - 1;
      const f = flag(last ? `${k + 1} end` : `${k + 1}`, st.tunnels);
      const near = this.path.reduce((b, p) => (Math.hypot(p.x - st.x, p.z - st.z) < Math.hypot(b.x - st.x, b.z - st.z) ? p : b), this.path[0]);
      f.obj.position.set(st.x, Math.max(hm.get(st.x, st.z), near.y, 0), st.z);
      this.group.add(f.obj);
      this.flags.push({ ...f, at: along(this.path, this.cum, st.x, st.z) });
    });
    // While the party is out, flags appear as it reaches them.
    if (!done) for (const fl of this.flags) fl.obj.visible = false;
  }
}
