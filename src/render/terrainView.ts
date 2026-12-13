import * as THREE from 'three';
import { Heightmap, SEA } from '../world/heightmap';
import { smoothstep } from '../core/util';
import { LANDS, LAND, type LandMap } from '../world/land';

const col = (hex: number) => new THREE.Color(hex);
const DEEP = col(0x5d5440), SAND = col(0xd6c594), GRASS_LO = col(0x6f9b45), GRASS_MID = col(0x87a556);
const GRASS_HI = col(0x7b8a55), ROCK = col(0x8d867b), SNOW = col(0xf4f4f0);
const BASE_DEPTH = -5;

function hash(x: number, z: number) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Terrain surface, water, and the "model table" base it sits on. */
export function buildTerrain(hm: Heightmap, land?: LandMap): THREE.Group {
  const n = hm.n, g = new THREE.Group();
  const pos = new Float32Array(n * n * 3), colors = new Float32Array(n * n * 3);
  const c = new THREE.Color();
  // Each land's colour, softened across its edges (the average of the cell and its neighbours).
  const landCol = LANDS.map((l) => col(l.color));
  const landColour = (x: number, z: number, out: THREE.Color) => {
    out.setRGB(0, 0, 0);
    let w = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(n - 1, Math.max(0, x + dx)), zz = Math.min(n - 1, Math.max(0, z + dz));
      const k = land!.cells[zz * n + xx];
      if (k === LAND.water) continue;
      const wt = dx === 0 && dz === 0 ? 4 : 1;
      out.r += landCol[k].r * wt; out.g += landCol[k].g * wt; out.b += landCol[k].b * wt; w += wt;
    }
    if (w) out.multiplyScalar(1 / w); else out.copy(SAND);
    // Farmland is a patchwork of fields: each block a slightly different crop or stubble.
    const k = land!.cells[z * n + x];
    if (k === LAND.plains || k === LAND.bottomland) {
      const f = hash(Math.floor(x / 4) * 7.3, Math.floor(z / 3) * 3.1);
      out.offsetHSL((f - 0.5) * 0.04, (f - 0.5) * 0.12, (f - 0.5) * 0.1);
    }
    return out;
  };
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x, h = hm.h[i];
      pos[i * 3] = x; pos[i * 3 + 1] = h; pos[i * 3 + 2] = z;
      if (h < SEA - 0.05) c.copy(SAND).lerp(DEEP, Math.min(1, (SEA - h) / 1.5));
      else if (h < 0.45) c.copy(SAND);
      else {
        if (land) landColour(x, z, c);
        else {
          const t = Math.min(1, (h - 0.45) / 7);
          if (t < 0.5) c.copy(GRASS_LO).lerp(GRASS_MID, t * 2); else c.copy(GRASS_MID).lerp(GRASS_HI, (t - 0.5) * 2);
        }
        c.offsetHSL(0, 0, (hash(x, z) - 0.5) * 0.04);
        c.lerp(ROCK, smoothstep(0.55, 1.15, hm.slope(x, z)));
        c.lerp(ROCK, smoothstep(9, 13, h) * 0.6);
        c.lerp(SNOW, smoothstep(14, 17, h));
      }
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let z = 0; z < n - 1; z++) {
    for (let x = 0; x < n - 1; x++) {
      const a = z * n + x, b = a + 1, cc = a + n, d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(idx);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true }));
  ground.receiveShadow = true;
  g.add(ground);

  // Water.
  const size = n - 1;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(size / 2, SEA, size / 2),
    new THREE.MeshStandardMaterial({ color: 0x3f7fae, roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.8 }),
  );
  water.receiveShadow = true;
  water.renderOrder = 1;
  g.add(water);

  // Cut-away sides: earth below the surface, water where the edge is wet.
  const earth: number[] = [], wet: number[] = [];
  const edges: [number, number][][] = [[], [], [], []];
  for (let i = 0; i < n; i++) {
    edges[0].push([i, 0]); edges[1].push([n - 1, i]); edges[2].push([n - 1 - i, n - 1]); edges[3].push([0, n - 1 - i]);
  }
  for (const line of edges) {
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, z0] = line[i], [x1, z1] = line[i + 1];
      const h0 = hm.at(x0, z0), h1 = hm.at(x1, z1);
      earth.push(x0, h0, z0, x0, BASE_DEPTH, z0, x1, h1, z1, x1, h1, z1, x0, BASE_DEPTH, z0, x1, BASE_DEPTH, z1);
      const w0 = Math.min(h0, SEA), w1 = Math.min(h1, SEA);
      if (h0 < SEA || h1 < SEA) wet.push(x0, SEA, z0, x0, w0, z0, x1, SEA, z1, x1, SEA, z1, x0, w0, z0, x1, w1, z1);
    }
  }
  const strip = (v: number[], mat: THREE.Material) => {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    sg.computeVertexNormals();
    return new THREE.Mesh(sg, mat);
  };
  g.add(strip(earth, new THREE.MeshStandardMaterial({ color: 0x6b5038, roughness: 1, side: THREE.DoubleSide })));
  if (wet.length) g.add(strip(wet, new THREE.MeshStandardMaterial({ color: 0x2f6a94, roughness: 0.3, transparent: true, opacity: 0.85, side: THREE.DoubleSide })));

  const table = new THREE.Mesh(
    new THREE.BoxGeometry(size + 4, 1.2, size + 4),
    new THREE.MeshStandardMaterial({ color: 0x4a3526, roughness: 0.8 }),
  );
  table.position.set(size / 2, BASE_DEPTH - 0.6, size / 2);
  table.receiveShadow = true;
  g.add(table);
  return g;
}
