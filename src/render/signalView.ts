import * as THREE from 'three';
import { RAIL_SCALE as RS } from '../game/balance';
import type { Game } from '../game/game';

const POST = new THREE.MeshStandardMaterial({ color: 0x2b2f2c, roughness: 0.6, metalness: 0.3 });
const HEAD = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 });
const WHITE = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
const RED_ON = new THREE.MeshStandardMaterial({ color: 0xff4a3a, emissive: 0xff2010, emissiveIntensity: 3 });
const RED_OFF = new THREE.MeshStandardMaterial({ color: 0x3a1512, roughness: 0.5 });
const GREEN_ON = new THREE.MeshStandardMaterial({ color: 0x5dff7a, emissive: 0x20ff50, emissiveIntensity: 2.6 });
const GREEN_OFF = new THREE.MeshStandardMaterial({ color: 0x12301a, roughness: 0.5 });

const postGeo = new THREE.CylinderGeometry(0.022, 0.028, 0.8, 6).translate(0, 0.4, 0);
const bandGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.06, 6);
const headGeo = new THREE.BoxGeometry(0.13, 0.26, 0.07);
const lampGeo = new THREE.SphereGeometry(0.042, 10, 8);
const hoodGeo = new THREE.BoxGeometry(0.1, 0.012, 0.05);

interface Sig { group: THREE.Group; red: THREE.Mesh; green: THREE.Mesh; key: string }

/** Little two-lamp signals guarding single track, each direction of double track, station crossovers, and each section of a line. */
export class SignalView {
  group = new THREE.Group();
  private sigs = new Map<string, Sig>();

  constructor(private game: Game) {}

  /** Rebuild after the block layout changes. */
  rebuild() {
    const keep = new Set(this.game.blocks.signals.map((s) => s.key));
    for (const [key, s] of this.sigs) if (!keep.has(key)) { this.group.remove(s.group); this.sigs.delete(key); }
    for (const s of this.game.blocks.signals) {
      if (this.sigs.has(s.key)) continue;
      const node = this.game.net.nodes.get(s.node)!;
      const st = node.stationId !== undefined ? this.game.stations.get(node.stationId) : undefined;
      // Beside the track: single track at stations on the depot side (clear of the siding), else
      // on the right. Double track: right of the track it guards, outside the pair.
      const lane = s.kind === 'auto' ? !!s.double : s.kind !== 'single';
      const side = st && !lane && s.kind !== 'auto' ? new THREE.Vector2(-st.dir.y, st.dir.x) : new THREE.Vector2(-s.dir.y, s.dir.x);
      const out = (lane ? 0.82 : 0.48) * RS;
      const g = new THREE.Group();
      g.position.set(s.pos.x + side.x * out, s.pos.y - 0.05 * RS, s.pos.z + side.y * out);
      // Face trains approaching from the node (lamps on local +Z).
      g.rotation.y = Math.atan2(-s.dir.x, -s.dir.y);
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        g.add(m);
        return m;
      };
      add(postGeo, POST, 0, 0, 0);
      add(bandGeo, WHITE, 0, 0.55, 0);
      add(headGeo, HEAD, 0, 0.88, 0);
      const red = add(lampGeo, RED_OFF, 0, 0.94, 0.03);
      const green = add(lampGeo, GREEN_OFF, 0, 0.82, 0.03);
      add(hoodGeo, HEAD, 0, 0.99, 0.05);
      add(hoodGeo, HEAD, 0, 0.87, 0.05);
      red.castShadow = green.castShadow = false;
      g.scale.setScalar(1.15 * RS);
      this.group.add(g);
      this.sigs.set(s.key, { group: g, red, green, key: s.key });
    }
  }

  update() {
    for (const s of this.game.blocks.signals) {
      const v = this.sigs.get(s.key);
      if (!v) continue;
      const green = this.game.blocks.isGreen(s);
      v.red.material = green ? RED_OFF : RED_ON;
      v.green.material = green ? GREEN_ON : GREEN_OFF;
    }
  }
}
