import * as THREE from 'three';
import type { Leg, TEdge, TrackNet } from './track';

/**
 * Track is divided into blocks: stretches between stations, junctions, crossovers and
 * single/double transitions. Single-track blocks hold one train at a time.
 * A train entering single track reserves every block up to the next passing
 * place (a station or double track) in one go, so two trains can never meet
 * head-on and lock each other up. On double track each direction is its own
 * track, so a block holds one train per direction: trains follow, never overlap.
 */

export interface Block {
  id: number;
  edges: number[];
  double: boolean;
  ends: number[]; // boundary nodes
}

/** A stretch of one block along a leg. */
export interface Segment {
  block: number;
  sStart: number;
  sEnd: number;
  entry: number; // node where the train enters the block
}

/** Consecutive single-track blocks that must be reserved together. */
export interface Run {
  /** One direction of a double-track block rather than single track. */
  lane?: boolean;
  blocks: Segment[];
  sStart: number;
  sEnd: number;
}

export interface Signal {
  key: string;
  block: number;
  node: number;
  pos: THREE.Vector3;
  dir: THREE.Vector2; // pointing into the block (trains approach from the opposite side)
  /** single: guards single track. lane: guards one direction of double track.
   *  home: guards a double-track station's throat (crossovers and platform tracks). */
  kind: 'single' | 'lane' | 'home';
  throat?: string;
}

/** Key of a double-track station's throat: the crossovers where the block meets the station. */
export const throatKey = (stationNode: number, block: number) => `${stationNode}:${block}`;

export class BlockSystem {
  blocks = new Map<number, Block>();
  blockOf = new Map<number, number>();
  /** block id -> (train id -> node it entered from) */
  owners = new Map<number, Map<number, number>>();
  signals: Signal[] = [];
  private nextId = 1;
  /** Set by the game: is a station throat clear for a train approaching it? */
  homeGreen: (sig: Signal) => boolean = () => true;

  constructor(private net: TrackNet, private hasStation: (nodeId: number) => number | undefined, private throatAt: (stationId: number) => number = () => 9) {}

  /** A crossover that is in use: both its sides are double track. */
  isCrossover(nodeId: number): boolean {
    const n = this.net.nodes.get(nodeId);
    return !!n?.crossover && n.edges.length === 2 && n.edges.every((id) => this.net.edges.get(id)?.double);
  }

  isBoundary(nodeId: number): boolean {
    const n = this.net.nodes.get(nodeId);
    if (!n) return true;
    if (this.hasStation(nodeId) !== undefined || n.edges.length !== 2) return true;
    const [a, b] = n.edges.map((id) => this.net.edges.get(id)!);
    return a.double !== b.double || this.isCrossover(nodeId);
  }

  recompute() {
    this.blocks.clear();
    this.blockOf.clear();
    this.owners.clear();
    const net = this.net;
    for (const start of net.edges.values()) {
      if (this.blockOf.has(start.id)) continue;
      const block: Block = { id: this.nextId++, edges: [], double: start.double, ends: [] };
      const stack = [start.id];
      while (stack.length) {
        const id = stack.pop()!;
        if (this.blockOf.has(id)) continue;
        this.blockOf.set(id, block.id);
        block.edges.push(id);
        const e = net.edges.get(id)!;
        for (const nid of [e.a, e.b]) {
          if (this.isBoundary(nid)) { if (!block.ends.includes(nid)) block.ends.push(nid); continue; }
          for (const other of net.nodes.get(nid)!.edges) if (!this.blockOf.has(other)) stack.push(other);
        }
      }
      this.blocks.set(block.id, block);
    }
    this.placeSignals();
  }

  /**
   * Signals guard every entrance to single track from a station, junction or double track; every
   * entrance to a direction of double track (from a station, crossover or junction); and each
   * approach to a double-track station's crossovers.
   */
  private placeSignals() {
    this.signals = [];
    const at = (e: TEdge, from: number, want: number) => {
      const pts = e.a === from ? e.pts : e.pts.slice().reverse();
      want = Math.min(want, e.len * 0.45);
      let acc = 0, i = 1;
      for (; i < pts.length - 1; i++) { acc += pts[i].distanceTo(pts[i - 1]); if (acc >= want) break; }
      const p = pts[i], q = pts[Math.min(i + 1, pts.length - 1)];
      return { p: p.clone(), dir: new THREE.Vector2(q.x - p.x, q.z - p.z).normalize() };
    };
    for (const b of this.blocks.values()) {
      for (const nid of b.ends) {
        const node = this.net.nodes.get(nid)!;
        const station = this.hasStation(nid) !== undefined;
        if (node.edges.length < 2 && !station) continue; // plain dead end
        for (const eid of node.edges) {
          if (this.blockOf.get(eid) !== b.id) continue;
          const e = this.net.edges.get(eid)!;
          if (!b.double) {
            const { p, dir } = at(e, nid, station ? 1.6 : 0.8);
            this.signals.push({ key: `${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: p, dir, kind: 'single' });
            continue;
          }
          // Leaving a station on double track: beyond its crossovers. Elsewhere: at the node.
          const throatAt = station ? this.throatAt(this.hasStation(nid)!) : 0;
          const { p, dir } = at(e, nid, station ? throatAt + 0.4 : this.isCrossover(nid) ? 1.3 : 0.35);
          this.signals.push({ key: `L${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: p, dir, kind: 'lane' });
          if (station) {
            const h = at(e, nid, throatAt + 0.7);
            this.signals.push({
              key: `H${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: h.p, dir: h.dir.clone().negate(),
              kind: 'home', throat: throatKey(nid, b.id),
            });
          }
        }
      }
    }
  }

  /** Green when the block is free, or reserved by a train coming from this side. */
  isGreen(sig: Signal): boolean {
    if (sig.kind === 'home') return this.homeGreen(sig);
    const own = this.owners.get(sig.block);
    if (!own || own.size === 0) return true;
    // Double track: red only while a train that entered here is still in this direction's track.
    if (sig.kind === 'lane') { for (const entry of own.values()) if (entry === sig.node) return false; return true; }
    for (const entry of own.values()) if (entry !== sig.node) return false;
    return true;
  }

  /** Resolve a leg's edges (some may have been split since) into block segments. */
  segments(leg: Leg): Segment[] {
    const flat: { id: number; fwd: boolean; s0: number }[] = [];
    const expand = (id: number, fwd: boolean, s0: number) => {
      const e = this.net.edges.get(id);
      if (e) { flat.push({ id, fwd, s0 }); return; }
      const parts = this.net.splitFrom.get(id);
      if (!parts) return;
      const [p1, p2] = parts.map((x) => this.edgeLen(x));
      if (fwd) { expand(parts[0], true, s0); expand(parts[1], true, s0 + p1); }
      else { expand(parts[1], false, s0); expand(parts[0], false, s0 + p2); }
    };
    leg.edges.forEach((id, i) => expand(id, leg.dirs[i], leg.starts[i]));

    const segs: Segment[] = [];
    for (const f of flat) {
      const e = this.net.edges.get(f.id)!;
      const block = this.blockOf.get(f.id);
      if (block === undefined) continue;
      const sEnd = f.s0 + e.len;
      const last = segs[segs.length - 1];
      if (last && last.block === block) last.sEnd = sEnd;
      else segs.push({ block, sStart: f.s0, sEnd, entry: f.fwd ? e.a : e.b });
    }
    return segs;
  }

  private edgeLen(id: number): number {
    const e = this.net.edges.get(id);
    if (e) return e.len;
    const parts = this.net.splitFrom.get(id);
    return parts ? this.edgeLen(parts[0]) + this.edgeLen(parts[1]) : 0;
  }

  /**
   * Group single-track segments into runs that end at passing places. Each stretch of double
   * track is a run of its own: the train needs its direction of that block.
   */
  runs(leg: Leg): Run[] {
    const runs: Run[] = [];
    let cur: Run | null = null;
    for (const seg of this.segments(leg)) {
      const block = this.blocks.get(seg.block)!;
      if (block.double) { runs.push({ lane: true, blocks: [seg], sStart: seg.sStart, sEnd: seg.sEnd }); cur = null; continue; }
      const passing = this.hasStation(seg.entry) !== undefined;
      if (!cur || passing || cur.sEnd < seg.sStart - 0.01) {
        cur = { blocks: [], sStart: seg.sStart, sEnd: seg.sEnd };
        runs.push(cur);
      }
      cur.blocks.push(seg);
      cur.sEnd = seg.sEnd;
    }
    return runs;
  }

  canReserve(trainId: number, run: Run): boolean {
    for (const seg of run.blocks) {
      const own = this.owners.get(seg.block);
      if (!own) continue;
      const lane = this.blocks.get(seg.block)?.double;
      for (const [t, entry] of own) if (t !== trainId && (!lane || entry === seg.entry)) return false;
    }
    return true;
  }

  /** Trains holding track this run needs. */
  blockers(trainId: number, run: Run): number[] {
    const out = new Set<number>();
    for (const seg of run.blocks) {
      const own = this.owners.get(seg.block);
      if (!own) continue;
      const lane = this.blocks.get(seg.block)?.double;
      for (const [t, entry] of own) if (t !== trainId && (!lane || entry === seg.entry)) out.add(t);
    }
    return [...out];
  }

  reserve(trainId: number, seg: Segment) {
    let own = this.owners.get(seg.block);
    if (!own) { own = new Map(); this.owners.set(seg.block, own); }
    own.set(trainId, seg.entry);
  }

  release(trainId: number, block: number) {
    this.owners.get(block)?.delete(trainId);
  }

  releaseAll(trainId: number) {
    for (const own of this.owners.values()) own.delete(trainId);
  }
}
