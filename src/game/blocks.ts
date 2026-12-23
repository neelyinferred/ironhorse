import * as THREE from 'three';
import type { Leg, TEdge, TrackNet } from './track';
import { RAIL_SCALE as RS } from './balance';

/**
 * Track is divided into blocks: stretches between stations, junctions, crossovers and
 * single/double transitions. A train entering single track reserves the direction of every
 * block up to the next passing place (a station or double track) in one go, so two trains can
 * never meet head-on and lock each other up; trains going the same way may follow it in. On
 * double track each direction is its own track.
 *
 * Blocks are cut into sections of about SECTION, each with an automatic signal: a section holds
 * one train, so trains going the same way follow each other a section or two apart.
 */

/** Length of track an automatic signal guards (sections are cut evenly along each piece of track). */
export const SECTION = 6;

/** A stretch of a section along a leg. */
export interface Section {
  key: string;
  sStart: number;
  sEnd: number;
}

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
   *  home: guards a double-track station's throat (crossovers and platform tracks).
   *  auto: between two sections of the same block. */
  kind: 'single' | 'lane' | 'home' | 'auto';
  throat?: string;
  /** The section just beyond it. */
  section?: string;
  /** On double track (auto signals: stand outside the pair). */
  double?: boolean;
}

/** Key of a double-track station's throat: the crossovers where the block meets the station. */
export const throatKey = (stationNode: number, block: number) => `${stationNode}:${block}`;

export class BlockSystem {
  blocks = new Map<number, Block>();
  blockOf = new Map<number, number>();
  /** block id -> (train id -> node it entered from) */
  owners = new Map<number, Map<number, number>>();
  /** section key -> trains holding it (one, unless a rebuild put two on the same piece). */
  secOwners = new Map<string, Set<number>>();
  /** Set by the game: has this train still to reach this signal (its nose short of it)? */
  approaching: (trainId: number, sig: Signal) => boolean = () => false;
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
    this.secOwners.clear();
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
    this.placeAutoSignals();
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
          const section = this.secKey(e, e.a === nid ? 0 : this.secCount(e) - 1, e.a === nid, b.double);
          if (!b.double) {
            const { p, dir } = at(e, nid, (station ? 1.6 : 0.8) * RS);
            this.signals.push({ key: `${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: p, dir, kind: 'single', section });
            continue;
          }
          // Leaving a station on double track: beyond its crossovers. Elsewhere: at the node.
          const throatAt = station ? this.throatAt(this.hasStation(nid)!) : 0;
          const { p, dir } = at(e, nid, station ? throatAt + 0.4 * RS : (this.isCrossover(nid) ? 1.3 : 0.35) * RS);
          this.signals.push({ key: `L${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: p, dir, kind: 'lane', section });
          if (station) {
            const h = at(e, nid, throatAt + 0.7 * RS);
            this.signals.push({
              key: `H${b.id}:${nid}:${eid}`, block: b.id, node: nid, pos: h.p, dir: h.dir.clone().negate(),
              kind: 'home', throat: throatKey(nid, b.id),
            });
          }
        }
      }
    }
  }

  /** Automatic signals where one section meets the next, each way (on double track, each track). */
  private placeAutoSignals() {
    for (const e of this.net.edges.values()) {
      const n = this.secCount(e);
      if (n < 2) continue;
      const block = this.blockOf.get(e.id)!;
      const double = !!this.blocks.get(block)?.double;
      // Distance along the edge's points.
      const cum = [0];
      for (let i = 1; i < e.pts.length; i++) cum.push(cum[i - 1] + e.pts[i].distanceTo(e.pts[i - 1]));
      const total = cum[cum.length - 1] || 1;
      const pointAt = (s: number) => {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < s) i++;
        const a = e.pts[i - 1], b = e.pts[i], f = cum[i] > cum[i - 1] ? (s - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
        return { p: a.clone().lerp(b, Math.max(0, Math.min(1, f))), d: new THREE.Vector2(b.x - a.x, b.z - a.z).normalize() };
      };
      for (let k = 1; k < n; k++) {
        const { p, d } = pointAt((k / n) * total);
        // Forward (a to b): guards section k. Back (b to a): guards section k-1.
        this.signals.push({ key: `A${e.id}:${k}:f`, block, node: e.a, pos: p.clone(), dir: d.clone(), kind: 'auto', section: this.secKey(e, k, true, double), double });
        this.signals.push({ key: `A${e.id}:${k}:r`, block, node: e.b, pos: p.clone(), dir: d.clone().negate(), kind: 'auto', section: this.secKey(e, k - 1, false, double), double });
      }
    }
  }

  /**
   * Green when the way ahead is clear: no train coming the other way on single track, and the
   * section beyond held by nobody, or only by a train still on its way up to this signal.
   */
  isGreen(sig: Signal): boolean {
    if (sig.kind === 'home') return this.homeGreen(sig);
    if (sig.kind === 'single') {
      const own = this.owners.get(sig.block);
      if (own) for (const entry of own.values()) if (entry !== sig.node) return false;
    }
    const held = sig.section ? this.secOwners.get(sig.section) : undefined;
    if (held) for (const t of held) if (!this.approaching(t, sig)) return false;
    return true;
  }

  // ---------------------------------------------------------------- sections

  /** How many sections a piece of track is cut into. */
  secCount(e: TEdge): number { return Math.max(1, Math.round(e.len / SECTION)); }
  /** A section's key: by piece of track and place along it; on double track, by direction too. */
  secKey(e: TEdge, k: number, forward: boolean, double: boolean): string { return double ? `${e.id}:${k}:${forward ? 'f' : 'r'}` : `${e.id}:${k}`; }

  /** The sections along a leg, in order. */
  sections(leg: Leg): Section[] {
    const out: Section[] = [];
    for (const f of this.flatten(leg)) {
      const e = this.net.edges.get(f.id)!;
      const block = this.blockOf.get(f.id);
      if (block === undefined) continue;
      const double = !!this.blocks.get(block)?.double;
      const n = this.secCount(e), l = e.len / n;
      for (let j = 0; j < n; j++) {
        const k = f.fwd ? j : n - 1 - j;
        out.push({ key: this.secKey(e, k, f.fwd, double), sStart: f.s0 + j * l, sEnd: f.s0 + (j + 1) * l });
      }
    }
    return out;
  }

  /** Other trains holding a section. */
  secHolders(trainId: number, key: string): number[] {
    const h = this.secOwners.get(key);
    return h ? [...h].filter((t) => t !== trainId) : [];
  }
  reserveSec(trainId: number, key: string) {
    let h = this.secOwners.get(key);
    if (!h) this.secOwners.set(key, (h = new Set()));
    h.add(trainId);
  }
  releaseSec(trainId: number, key: string) {
    const h = this.secOwners.get(key);
    if (h) { h.delete(trainId); if (!h.size) this.secOwners.delete(key); }
  }

  /** Resolve a leg's edges (some may have been split since) into block segments. */
  segments(leg: Leg): Segment[] {
    const segs: Segment[] = [];
    for (const f of this.flatten(leg)) {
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

  /** A leg's edges as they are now (some may have been split since it was planned). */
  private flatten(leg: Leg): { id: number; fwd: boolean; s0: number }[] {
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
    return flat;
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

  /**
   * Whether a train may have this run: on single track, no train in it going the other way
   * (trains going the same way follow by sections). Each direction of double track is its own.
   */
  canReserve(trainId: number, run: Run): boolean { return this.blockers(trainId, run).length === 0; }

  /** Trains coming the other way on single track this run needs. */
  blockers(trainId: number, run: Run): number[] {
    const out = new Set<number>();
    for (const seg of run.blocks) {
      const own = this.owners.get(seg.block);
      if (!own || this.blocks.get(seg.block)?.double) continue;
      for (const [t, entry] of own) if (t !== trainId && entry !== seg.entry) out.add(t);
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
    for (const [k, h] of this.secOwners) { h.delete(trainId); if (!h.size) this.secOwners.delete(k); }
  }
}
