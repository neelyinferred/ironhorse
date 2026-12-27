import * as THREE from 'three';
import type { Game, Station, Train } from '../game/game';
import type { Rival, RivalStation } from '../game/rivals';
import type { TrackNet } from '../game/track';
import * as B from '../game/balance';
import { smoothstep } from '../core/util';
import { TrackView } from './trackView';
import { StationView } from './stationView';
import { TrainView } from './trainView';
import type { Effects } from './fx';

interface Drawn {
  rival: Rival;
  track: TrackView;
  stations: Map<number, StationView>;
  trains: Map<number, TrainView>;
  loopsDirty: boolean;
}

/**
 * Rival railroads: each one's track (ballast tinted its colour), stations with its colours on
 * the roof and flag, loops beside them, and its trains, drawn the same way as the player's.
 */
export class RivalView {
  group = new THREE.Group();
  private drawn = new Map<number, Drawn>();
  private dying: StationView[] = [];
  private smokeAcc = new Map<number, number>();

  constructor(
    private game: Game,
    private fx: Effects,
    /** Clear trees and houses along these points (sidings width when `loop`). */
    private clear: (pts: THREE.Vector3[], loop: boolean) => void,
    private groundColor: (x: number, z: number) => number,
  ) {
    game.on((e) => {
      switch (e.type) {
        case 'rivalAdded': this.add(e.rival); break;
        case 'rivalEdge': {
          const d = this.add(e.rival);
          d.track.addEdge(e.edge, e.built ? 'full' : 'none');
          if (!e.built) this.clear(e.edge.pts, false);
          d.loopsDirty = true;
          break;
        }
        case 'rivalEdgeChanged': {
          // Lifted onto an overpass over new player track.
          const d = this.drawn.get(e.rival.id);
          if (!d) break;
          d.track.removeEdge(e.edge.id);
          d.track.addEdge(e.edge, 'none');
          d.loopsDirty = true;
          const pts = e.edge.pts;
          for (let i = 0; i < pts.length; i += Math.max(3, Math.floor(pts.length / 10))) this.fx.dustBurst(pts[i], 0.3, 2, 0.6);
          break;
        }
        case 'rivalStation': {
          const d = this.add(e.rival);
          d.stations.get(e.station.id)?.dispose();
          const sv = this.stationView(e.rival, e.station, !!e.rival.founded && this.game.day - e.rival.founded > 0.01);
          d.stations.set(e.station.id, sv);
          d.track.group.add(sv.group);
          this.clearStation(e.station);
          d.loopsDirty = true;
          break;
        }
        case 'rivalTrain':
        case 'rivalTrainChanged': {
          const d = this.add(e.rival);
          const old = d.trains.get(e.train.id);
          if (old) { d.track.group.remove(old.group); old.dispose(); }
          const t = e.train as unknown as Train;
          const tv = new TrainView(t);
          tv.group.userData.rival = e.rival.id;
          d.trains.set(e.train.id, tv);
          d.track.group.add(tv.group);
          tv.update(t);
          d.loopsDirty = true;
          break;
        }
        case 'rivalRemoved': {
          const d = this.drawn.get(e.id);
          if (!d) break;
          if (e.demolished) {
            for (const edge of d.rival.net.edges.values()) {
              const every = Math.max(2, Math.floor(edge.pts.length / 20));
              for (let i = 0; i < edge.pts.length; i += every) this.fx.dustBurst(edge.pts[i], 0.25, 2, 0.7);
            }
          }
          for (const sv of d.stations.values()) {
            d.track.group.remove(sv.group);
            if (e.demolished) { sv.demolish(); this.dying.push(sv); this.group.add(sv.group); this.fx.dustBurst(sv.center(), 1.2, 30, 1); } else sv.dispose();
          }
          for (const tv of d.trains.values()) tv.dispose();
          for (const edge of d.rival.net.edges.values()) d.track.removeEdge(edge.id);
          d.track.setSidings([]);
          this.group.remove(d.track.group);
          this.drawn.delete(e.id);
          break;
        }
      }
    });
  }

  private add(r: Rival): Drawn {
    let d = this.drawn.get(r.id);
    if (d) return d;
    const track = new TrackView(this.game.world.hm);
    track.groundColor = this.groundColor;
    // Ballast tinted toward the company colour, so whose line it is shows from afar.
    track.ballastMat.color.set(0x8b8072).lerp(new THREE.Color(r.color), 0.45);
    track.onWork = (pts, head, side) => { this.clear(pts, false); if (Math.random() < 0.5) this.fx.dustKick(head, side); };
    d = { rival: r, track, stations: new Map(), trains: new Map(), loopsDirty: true };
    this.drawn.set(r.id, d);
    this.group.add(track.group);
    return d;
  }

  private stationView(r: Rival, st: RivalStation, animate: boolean): StationView {
    const hm = this.game.world.hm;
    const sv = new StationView(st as unknown as Station, animate, 0, undefined, (x, z) => hm.get(x, z));
    sv.setOwner(r.color, r.short);
    if (animate) this.fx.dustBurst(sv.center(), 1.2, 35, 1);
    return sv;
  }

  private clearStation(s: RivalStation) {
    const side = new THREE.Vector3(-s.dir.y, 0, s.dir.x), along = new THREE.Vector3(s.dir.x, 0, s.dir.y);
    const pts: THREE.Vector3[] = [];
    for (let a = -1.3; a <= 1.3; a += 0.4) for (let b = -1.5; b <= 1.9; b += 0.4) {
      pts.push(new THREE.Vector3(s.x, s.y, s.z).addScaledVector(along, a * B.RAIL_SCALE).addScaledVector(side, b * B.RAIL_SCALE));
    }
    this.clear(pts, true);
  }

  /** Loops beside each station on the side away from the depot: one, or two where three trains may meet. */
  private rebuildLoops(d: Drawn) {
    const r = d.rival, net = r.net, paths: THREE.Vector3[][] = [];
    const a = B.XO_START, b = B.XO_END;
    for (const st of r.stations.values()) {
      const node = net.nodes.get(st.nodeId);
      if (!node || !node.edges.length) continue;
      const calling = [...r.trains.values()].filter((t) => r.lines.find((l) => l.id === t.line)?.stops.includes(st.id));
      if (!calling.length) continue;
      const L = Math.max(B.PLATFORM_MIN, ...calling.map((t) => B.trainLength(t.cars, t.engine)));
      const span = L + b + 0.3;
      const taper = (u: number) => 1 - smoothstep(L + a, L + b, u);
      const loops = calling.length >= 3 ? 2 : 1;
      for (let k = 1; k <= loops; k++) {
        const off = k * 0.65 * B.RAIL_SCALE;
        const halves = node.edges.slice(0, 2).map((eid) => {
          const line = walkLine(net, node.id, eid, span);
          const t0 = line[0]?.t ?? new THREE.Vector2(st.dir.x, st.dir.y);
          // Left of travel is (-t.y, t.x); the loop side is (dir.y, -dir.x).
          const sign = t0.x * st.dir.x + t0.y * st.dir.y > 0 ? -1 : 1;
          return line.map(({ p, u, t }) => {
            const o = off * taper(u) * sign;
            return p.clone().add(new THREE.Vector3(-t.y * o, 0, t.x * o));
          });
        });
        const centre = new THREE.Vector3(node.x, node.y, node.z).add(new THREE.Vector3(st.dir.y * off, 0, -st.dir.x * off));
        const pts = [...(halves[1] ?? []).reverse(), centre, ...(halves[0] ?? [])];
        paths.push(pts);
        this.clear(pts, true);
      }
    }
    d.track.setSidings(paths);
  }

  pickTrain(ray: THREE.Raycaster): { rival: number; train: number } | null {
    for (const d of this.drawn.values()) {
      const hits = ray.intersectObjects([...d.trains.values()].map((t) => t.group), true);
      if (hits.length) return { rival: d.rival.id, train: hits[0].object.userData.trainId as number };
    }
    return null;
  }

  pickStation(ray: THREE.Raycaster): { rival: number; station: number } | null {
    for (const d of this.drawn.values()) {
      const hits = ray.intersectObjects([...d.stations.values()].map((s) => s.group), true);
      for (const h of hits) {
        let o: THREE.Object3D | null = h.object;
        while (o && o.userData.stationId === undefined) o = o.parent;
        if (o) return { rival: d.rival.id, station: o.userData.stationId as number };
      }
    }
    return null;
  }

  frame(dt: number) {
    const g = this.game;
    const simDt = g.paused ? 0 : dt * Math.min(g.speed, 2);
    const tmp = new THREE.Vector3();
    for (const d of this.drawn.values()) {
      if (d.loopsDirty) { d.loopsDirty = false; this.rebuildLoops(d); }
      d.track.update(dt);
      for (const [id, sv] of d.stations) { sv.update(dt); sv.setCrowd(d.rival.stations.get(id)?.waiting ?? 0); }
      for (const [id, tv] of d.trains) {
        const t = d.rival.trains.get(id);
        if (!t) continue;
        tv.update(t as unknown as Train, dt);
        if (simDt > 0 && t.leg) {
          const rate = t.state === 'running' ? 6 + t.v * 4 : 1.2;
          const acc = (this.smokeAcc.get(id) ?? 0) + simDt * rate;
          const puffs = Math.floor(acc);
          for (let i = 0; i < puffs; i++) this.fx.chimney(tv.smokeOrigin(tmp), t.state === 'running' ? 1 : 0.4);
          this.smokeAcc.set(id, acc - puffs);
        }
      }
    }
    this.dying = this.dying.filter((sv) => {
      if (!sv.update(dt)) return true;
      this.group.remove(sv.group); sv.dispose();
      return false;
    });
  }
}

/** Points along a rival's track leaving a node by an edge (through plain joins), up to `reach`. */
function walkLine(net: TrackNet, nodeId: number, edgeId: number, reach: number) {
  const out: { p: THREE.Vector3; u: number; t: THREE.Vector2 }[] = [];
  let cur = nodeId, e = net.edges.get(edgeId), u = 0;
  const seen = new Set<number>();
  while (e && !seen.has(e.id) && u < reach) {
    seen.add(e.id);
    const pts = e.a === cur ? e.pts : e.pts.slice().reverse();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const seg = a.distanceTo(b);
      const t = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
      if (u + seg >= reach) { out.push({ p: a.clone().lerp(b, (reach - u) / seg), u: reach, t }); return out; }
      u += seg;
      out.push({ p: b, u, t });
    }
    const other = e.a === cur ? e.b : e.a;
    const n = net.nodes.get(other);
    if (!n || n.edges.length !== 2 || n.stationId !== undefined) break;
    cur = other;
    e = net.edges.get(n.edges[0] === e.id ? n.edges[1] : n.edges[0]);
  }
  return out;
}
