import { SEA, type Terrain } from '../world/heightmap';
import { underground, type TEdge } from './track';

/** Half the width of a graded bed: flat across, covering double track and the ground cells under it. */
export const BED_HALF = 1.45;
/** Beyond another track's bed, the slopes of new earthworks ease back to the ground over this far, so they never bury it. */
const KEEP_CLEAR = 1.5;

/** An open cut's floor: just wide enough that no ground triangle reaches over the track, walls nearly sheer beyond. */
export const CUT_HALF = 1.6;

const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Reshape the ground to a graded edge's bed: level with the track base across the bed, sloping
 * back to the ground on either side (cuttings down, embankments up). Bridges and tunnels are left
 * alone, and so is water. The ground under other track already there is left as it is: nearer to
 * it than to this bed, nothing changes, and the side slopes ease off before they reach it.
 * Returns the area changed, or null if nothing did.
 */
export function carveEdge(hm: Terrain, e: Pick<TEdge, 'pts' | 'bridges' | 'tunnels' | 'cuts'>, others: Pick<TEdge, 'pts' | 'tunnels'>[] = []): { x0: number; z0: number; x1: number; z1: number } | null {
  const spanned = new Uint8Array(e.pts.length);
  for (const sp of e.bridges) for (let k = sp.from; k <= sp.to; k++) spanned[k] = 1;
  for (const sp of e.tunnels ?? []) for (let k = sp.from + 1; k < sp.to; k++) spanned[k] = 1;
  const inCut = new Uint8Array(e.pts.length);
  for (const c of e.cuts ?? []) for (let k = c.from; k <= c.to; k++) inCut[k] = 1;
  const openIdx = e.pts.map((_, k) => k).filter((k) => !spanned[k]);
  const open = openIdx.map((k) => e.pts[k]);
  if (!open.length) return null;
  const R = BED_HALF + 4;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of open) { x0 = Math.min(x0, p.x); z0 = Math.min(z0, p.z); x1 = Math.max(x1, p.x); z1 = Math.max(z1, p.z); }
  // Other track nearby, out in the open (a tunnel's inside is under the hill anyway).
  const keep: { x: number; z: number }[] = [];
  for (const o of others) o.pts.forEach((p, k) => {
    if (p.x >= x0 - R - 1 && p.x <= x1 + R + 1 && p.z >= z0 - R - 1 && p.z <= z1 + R + 1 && !underground(o, k)) keep.push(p);
  });
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (let iz = Math.floor(z0 - R); iz <= Math.ceil(z1 + R); iz++) {
    for (let ix = Math.floor(x0 - R); ix <= Math.ceil(x1 + R); ix++) {
      if (!hm.inside(ix, iz)) continue;
      // The nearest point of the bed, and how far across from it.
      let best = Infinity, ni = 0;
      for (let q = 0; q < open.length; q++) { const p = open[q], d = (p.x - ix) ** 2 + (p.z - iz) ** 2; if (d < best) { best = d; ni = q; } }
      const near = open[ni], cut = inCut[openIdx[ni]] === 1;
      const l = Math.sqrt(best);
      if (l > R) continue;
      let lo = Infinity;
      for (const p of keep) { const d = (p.x - ix) ** 2 + (p.z - iz) ** 2; if (d < lo) lo = d; }
      lo = Math.sqrt(lo);
      if (lo <= BED_HALF && lo < l) continue; // another track's bed
      const orig = hm.at(ix, iz);
      if (orig < SEA + 0.2) continue; // water stays water
      const bed = Math.max(near.y - 0.07, SEA + 0.3);
      let h: number;
      if (cut && orig > bed) {
        // An open cut: a narrow floor and near-sheer rock walls, the strata laid bare.
        // Marked out to just past the rim, so the whole face shows rock (the renderer bands only the steep parts).
        const w = 0.2 + (orig - bed) * 0.12;
        if (orig - bed > 0.15 && l <= CUT_HALF + w + 1.2) hm.markStrata(ix, iz);
        if (l <= CUT_HALF) h = bed;
        else if (l - CUT_HALF >= w) continue;
        else h = bed + (orig - bed) * ease((l - CUT_HALF) / w);
      } else if (l <= BED_HALF) h = bed;
      else {
        const w = Math.abs(orig - bed) * (cut ? 0.6 : 1.4) + (cut ? 0.3 : 0.4); // an open cut's low side drops away short // sides back to the ground, steeper for a deep cut
        if (l - BED_HALF >= w) continue;
        h = bed + (orig - bed) * ease((l - BED_HALF) / w);
      }
      // A side slope eases off before it reaches another track.
      if (l > BED_HALF && lo < BED_HALF + KEEP_CLEAR) h = orig + (h - orig) * ease(Math.max(0, lo - BED_HALF) / KEEP_CLEAR);
      if (Math.abs(h - orig) < 0.005) continue;
      hm.set(ix, iz, h);
      box.x0 = Math.min(box.x0, ix); box.z0 = Math.min(box.z0, iz); box.x1 = Math.max(box.x1, ix); box.z1 = Math.max(box.z1, iz);
    }
  }
  return box.x0 <= box.x1 ? box : null;
}
