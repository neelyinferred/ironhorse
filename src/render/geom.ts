import * as THREE from 'three';

export interface Band {
  offset: number; // sideways from the centerline
  width: number;
  bottomWidth?: number; // wider base gives sloped sides
  y: number; // base height above the path
  height: number;
}

/** Extrude rectangular/trapezoid profiles along a 3D path (track ballast, rails). */
export function bandGeometry(pts: THREE.Vector3[], bands: Band[]): THREE.BufferGeometry {
  const verts: number[] = [];
  const sides = pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return [-dz / l, dx / l];
  });
  const corner = (i: number, off: number, y: number) => {
    const p = pts[i], s = sides[i];
    return [p.x + s[0] * off, p.y + y, p.z + s[1] * off];
  };
  // Winding chosen so faces point up/outward (front faces are visible from above).
  const quad = (a: number[], b: number[], c: number[], d: number[]) => verts.push(...a, ...c, ...b, ...b, ...c, ...d);
  // Segment-major order: every band for segment 0, then segment 1, ...
  // so a draw range can reveal the track progressively from its start.
  for (let i = 0; i < pts.length - 1; i++) {
    for (const band of bands) {
      const tw = band.width / 2, bw = (band.bottomWidth ?? band.width) / 2;
      const j = i + 1;
      const yT = band.y + band.height, yB = band.y;
      const Lt0 = corner(i, band.offset - tw, yT), Rt0 = corner(i, band.offset + tw, yT);
      const Lt1 = corner(j, band.offset - tw, yT), Rt1 = corner(j, band.offset + tw, yT);
      const Lb0 = corner(i, band.offset - bw, yB), Rb0 = corner(i, band.offset + bw, yB);
      const Lb1 = corner(j, band.offset - bw, yB), Rb1 = corner(j, band.offset + bw, yB);
      quad(Lt0, Lt1, Rt0, Rt1);
      quad(Lb0, Lb1, Lt0, Lt1);
      quad(Rt0, Rt1, Rb0, Rb1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return g;
}

/** Vertices emitted per path segment by bandGeometry. */
export const VERTS_PER_BAND_SEGMENT = 18;

/** Square-based pyramid roof, base 1x1 at y=0, apex at y=1. */
export function hipRoof(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0);
}

/** Rotation about Y that points local +X along (dx, dz). */
export function yawForX(dx: number, dz: number) {
  return Math.atan2(-dz, dx);
}
