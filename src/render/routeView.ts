import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Game } from '../game/game';
import { bandGeometry } from './geom';

/** Draws a train's route over the track: a colored ribbon, numbered stop badges, red dashes for broken legs. */
export class RouteView {
  group = new THREE.Group();
  private key = '';

  constructor(private game: Game) {}

  show(stops: number[] | null, color = 0xffd23f) {
    const g = this.game;
    const key = stops ? `${stops.join(',')}|${color}|${[...g.net.edges.keys()].join(',')}|${[...g.stations.keys()].join(',')}` : '';
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (!stops || !stops.length) return;

    const ribbon = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false });
    const broken = new THREE.LineDashedMaterial({ color: 0xe05a4a, dashSize: 0.6, gapSize: 0.4, linewidth: 2 });
    for (const { from, to, leg } of g.routeLegs(stops)) {
      if (leg) {
        const m = new THREE.Mesh(bandGeometry(leg.pts, [{ offset: 0, width: 0.32, y: 0.16, height: 0.03 }]), ribbon);
        m.renderOrder = 3;
        this.group.add(m);
      } else {
        const geo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(from.x, from.y + 0.8, from.z), new THREE.Vector3(to.x, to.y + 0.8, to.z),
        ]);
        const line = new THREE.Line(geo, broken);
        line.computeLineDistances();
        this.group.add(line);
      }
    }
    // Numbered badges; a station visited twice shows both numbers.
    const nums = new Map<number, number[]>();
    stops.forEach((sid, i) => nums.set(sid, [...(nums.get(sid) ?? []), i + 1]));
    for (const [sid, list] of nums) {
      const st = g.stations.get(sid);
      if (!st) continue;
      const div = document.createElement('div');
      div.className = 'route-badge';
      div.style.background = '#' + color.toString(16).padStart(6, '0');
      div.textContent = list.join(' · ');
      const obj = new CSS2DObject(div);
      obj.position.set(st.x, st.y + 0.4, st.z);
      this.group.add(obj);
    }
  }

  private clear() {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      if (o instanceof CSS2DObject) o.element.remove();
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) o.geometry.dispose();
    }
  }
}
