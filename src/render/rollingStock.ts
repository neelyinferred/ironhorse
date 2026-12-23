import * as THREE from 'three';

/**
 * Locomotives, tenders and coaches. Each vehicle is built facing +Z (forward) with its wheels
 * on y = 0, centred on its own length. Driving wheels and side rods are returned so the train
 * view can turn them as the train moves.
 */

const mats = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, metal = 0.2, rough = 0.55, emissive = 0) {
  const key = `${color}/${metal}/${rough}/${emissive}`;
  let m = mats.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough, emissive: emissive ? color : 0, emissiveIntensity: emissive });
    mats.set(key, m);
  }
  return m;
}

const BLACK = 0x1d1f22, SMOKEBOX = 0x34373b, IRON = 0x2a2a2a, BRASS = 0xd4ad4c, RED = 0x8f2a1e;
const RUSSIA = 0x4d5b66, WOOD = 0x7a5534, LOGS = 0x8a6440, COAL = 0x151515, LAMP = 0xffe7a0, GLASS = 0x26323c;
const SILVER = 0xdfe3e8, SILVER_DARK = 0xa9b0b8;

type Part = THREE.Mesh;
const shadow = (m: Part) => { m.castShadow = true; return m; };

function box(g: THREE.Object3D, w: number, h: number, l: number, m: THREE.Material, x: number, y: number, z: number): Part {
  const mesh = shadow(new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m));
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
function cyl(g: THREE.Object3D, r1: number, r2: number, len: number, m: THREE.Material, x: number, y: number, z: number, axis: 'x' | 'y' | 'z', seg = 14): Part {
  const geo = new THREE.CylinderGeometry(r1, r2, len, seg);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  if (axis === 'x') geo.rotateZ(Math.PI / 2);
  const mesh = shadow(new THREE.Mesh(geo, m));
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
function ball(g: THREE.Object3D, r: number, m: THREE.Material, x: number, y: number, z: number, squash = 1): Part {
  const mesh = shadow(new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), m));
  mesh.position.set(x, y, z);
  mesh.scale.y = squash;
  g.add(mesh);
  return mesh;
}

export interface Spinner { obj: THREE.Object3D; r: number }
export interface Rod { obj: THREE.Object3D; y: number; z: number; crank: number }
export interface Built { loco: THREE.Group; tender: THREE.Group; stack: THREE.Vector3; wheels: Spinner[]; rods: Rod[] }

/** A wheel pair that can spin about its axle. Drivers get a counterweight so the motion shows. */
function wheelset(g: THREE.Group, out: Spinner[], r: number, gauge: number, z: number, color: number, driver: boolean) {
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * gauge, r, z);
    const w = cyl(pivot, r, r, 0.035, mat(color, 0.3), 0, 0, 0, 'x', driver ? 18 : 12);
    w.castShadow = true;
    cyl(pivot, r * 0.25, r * 0.25, 0.045, mat(driver ? BRASS : IRON, 0.6), 0, 0, 0, 'x', 8);
    if (driver) {
      box(pivot, 0.04, r * 0.55, r * 0.7, mat(color === RED ? 0x5e1b13 : 0x101010, 0.3), s * 0.004, -r * 0.42, 0); // counterweight
      box(pivot, 0.042, r * 1.8, 0.018, mat(0x9a9a9a, 0.6), s * 0.004, 0, 0); // spoke bar
    }
    g.add(pivot);
    out.push({ obj: pivot, r });
  }
}

/** Side rods coupling the drivers. They move round in a circle with the crank pins. */
function sideRods(g: THREE.Group, out: Rod[], gauge: number, r: number, zs: number[], crank: number) {
  const z0 = Math.min(...zs), z1 = Math.max(...zs);
  for (const s of [-1, 1]) {
    const rod = box(g, 0.02, 0.025, z1 - z0 + 0.04, mat(0xb8bcc0, 0.7, 0.35), s * (gauge + 0.03), r, (z0 + z1) / 2);
    out.push({ obj: rod, y: r, z: (z0 + z1) / 2, crank });
  }
}

/** A tender riding on trucks (or plain axles), carrying wood or coal. */
function tender(len: number, w: number, h: number, livery: number, load: 'wood' | 'coal', trucks: number, axlesPerTruck: number, wheels: Spinner[]): THREE.Group {
  const g = new THREE.Group();
  const bodyY = 0.13 + h / 2;
  box(g, w + 0.02, 0.05, len, mat(BLACK), 0, 0.14, 0);
  box(g, w, h, len - 0.04, mat(livery, 0.25, 0.5), 0, bodyY, 0);
  box(g, w + 0.012, 0.02, len - 0.02, mat(BRASS, 0.6, 0.35), 0, bodyY + h / 2 - 0.02, 0); // top beading
  if (load === 'wood') {
    for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) {
      cyl(g, 0.026, 0.026, len * 0.7, mat(i % 2 ? LOGS : WOOD, 0, 0.9), -w / 2 + 0.05 + i * (w - 0.1) / 4, bodyY + h / 2 + 0.02 + j * 0.04, -0.02 + j * 0.01, 'z', 6);
    }
  } else {
    const heap = shadow(new THREE.Mesh(new THREE.SphereGeometry(1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat(COAL, 0, 0.95)));
    heap.scale.set(w * 0.45, 0.07, len * 0.32);
    heap.position.set(0, bodyY + h / 2 - 0.005, len * 0.12);
    g.add(heap);
    box(g, w * 0.55, 0.03, len * 0.22, mat(BLACK), 0, bodyY + h / 2 + 0.01, -len * 0.3); // water hatch deck
    cyl(g, 0.04, 0.04, 0.03, mat(IRON, 0.5), 0, bodyY + h / 2 + 0.035, -len * 0.3, 'y', 10);
  }
  const gauge = w / 2 - 0.02;
  if (trucks === 0) {
    for (const z of [len * 0.28, -len * 0.28]) wheelset(g, wheels, 0.075, gauge, z, IRON, false);
  } else {
    for (const tz of [len * 0.3, -len * 0.3]) {
      box(g, w - 0.04, 0.05, 0.03 + axlesPerTruck * 0.13, mat(IRON, 0.4), 0, 0.09, tz); // truck frame
      for (let a = 0; a < axlesPerTruck; a++) wheelset(g, wheels, 0.065, gauge, tz + (a - (axlesPerTruck - 1) / 2) * 0.14, IRON, false);
    }
  }
  return g;
}

/** The Light 4-4-0: small, tall and ornate. Wood burner with a balloon stack and brass everywhere. */
function light(livery: number, len: number, tlen: number): Built {
  const g = new THREE.Group(), wheels: Spinner[] = [], rods: Rod[] = [];
  const half = len / 2, gauge = 0.12;
  box(g, 0.24, 0.06, len * 0.92, mat(BLACK), 0, 0.17, 0); // frame
  // Boiler in blue-grey planished iron with brass bands.
  const by = 0.34, br = 0.115, bz0 = -half * 0.2, bz1 = half * 0.78;
  cyl(g, br, br, bz1 - bz0, mat(RUSSIA, 0.55, 0.35), 0, by, (bz0 + bz1) / 2, 'z');
  for (const f of [0.15, 0.45, 0.75]) cyl(g, br + 0.006, br + 0.006, 0.018, mat(BRASS, 0.7, 0.3), 0, by, bz0 + (bz1 - bz0) * f, 'z');
  cyl(g, br + 0.01, br + 0.01, 0.12, mat(SMOKEBOX, 0.3), 0, by, bz1 + 0.05, 'z'); // smokebox
  // Balloon stack: narrow neck flaring into a wide top.
  cyl(g, 0.035, 0.04, 0.12, mat(BLACK), 0, by + br + 0.06, bz1 + 0.04, 'y');
  cyl(g, 0.085, 0.035, 0.12, mat(BLACK), 0, by + br + 0.17, bz1 + 0.04, 'y');
  cyl(g, 0.09, 0.09, 0.015, mat(BRASS, 0.6, 0.35), 0, by + br + 0.235, bz1 + 0.04, 'y');
  // Tall brass steam dome and sand box.
  cyl(g, 0.05, 0.055, 0.09, mat(BRASS, 0.75, 0.3), 0, by + br + 0.04, bz0 + (bz1 - bz0) * 0.45, 'y');
  ball(g, 0.05, mat(BRASS, 0.75, 0.3), 0, by + br + 0.085, bz0 + (bz1 - bz0) * 0.45, 0.6);
  cyl(g, 0.035, 0.04, 0.05, mat(BRASS, 0.75, 0.3), 0, by + br + 0.02, bz0 + (bz1 - bz0) * 0.75, 'y');
  // Big square oil headlamp on a bracket.
  box(g, 0.1, 0.09, 0.1, mat(BLACK), 0, by + br + 0.05, bz1 + 0.13);
  box(g, 0.075, 0.06, 0.01, mat(LAMP, 0, 0.4, 1.4), 0, by + br + 0.05, bz1 + 0.185);
  // Wooden cab in the livery colour with tall windows and an arched roof.
  const cz = -half + 0.17;
  box(g, 0.3, 0.32, 0.3, mat(livery, 0.15, 0.6), 0, 0.42, cz);
  for (const s of [-1, 1]) box(g, 0.01, 0.1, 0.16, mat(GLASS, 0.3, 0.2), s * 0.151, 0.49, cz);
  const roof = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.36, 12, 1, false, -0.7, 1.4).rotateX(Math.PI / 2), mat(BLACK)));
  roof.position.set(0, 0.45, cz); roof.scale.set(1, 0.6, 1); g.add(roof);
  // Wheels: four-wheel leading truck, two big red drivers.
  for (const z of [half * 0.72, half * 0.46]) wheelset(g, wheels, 0.055, gauge, z, RED, false);
  const dz = [-half * 0.05, -half * 0.52];
  for (const z of dz) wheelset(g, wheels, 0.115, gauge, z, RED, true);
  sideRods(g, rods, gauge, 0.115, dz, 0.04);
  for (const s of [-1, 1]) cyl(g, 0.045, 0.045, 0.14, mat(BRASS, 0.6, 0.35), s * 0.15, 0.2, half * 0.58, 'z'); // brass cylinders
  // Big red cowcatcher.
  const cow = shadow(new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.2, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), mat(RED)));
  cow.position.set(0, 0.1, half + 0.02); cow.scale.set(1, 0.55, 1); g.add(cow);
  const t = tender(tlen, 0.27, 0.16, livery, 'wood', 0, 2, wheels);
  return { loco: g, tender: t, stack: new THREE.Vector3(0, by + br + 0.27, bz1 + 0.04), wheels, rods };
}

/** The Mogul 2-6-0: a plain, sturdy working engine. Black, capped stack, two domes and a bell. */
function mogul(livery: number, len: number, tlen: number): Built {
  const g = new THREE.Group(), wheels: Spinner[] = [], rods: Rod[] = [];
  const half = len / 2, gauge = 0.13;
  box(g, 0.26, 0.06, len * 0.94, mat(BLACK), 0, 0.17, 0);
  const by = 0.36, br = 0.135, bz0 = -half * 0.35, bz1 = half * 0.8;
  // Boiler jacket in a deep shade of the company colour, with polished bands.
  const jacket = new THREE.Color(livery).multiplyScalar(0.55).getHex();
  cyl(g, br, br, bz1 - bz0, mat(jacket, 0.3, 0.4), 0, by, (bz0 + bz1) / 2, 'z');
  for (const f of [0.08, 0.5, 0.92]) cyl(g, br + 0.006, br + 0.006, 0.015, mat(0xb8bcc0, 0.6, 0.3), 0, by, bz0 + (bz1 - bz0) * f, 'z');
  cyl(g, br + 0.012, br + 0.012, 0.13, mat(SMOKEBOX, 0.3), 0, by, bz1 + 0.055, 'z');
  // Straight stack with a cap.
  cyl(g, 0.05, 0.05, 0.16, mat(BLACK), 0, by + br + 0.07, bz1 + 0.04, 'y');
  cyl(g, 0.065, 0.055, 0.035, mat(BLACK), 0, by + br + 0.16, bz1 + 0.04, 'y');
  // Steam dome, sand dome, bell between.
  for (const f of [0.35, 0.72]) {
    cyl(g, 0.05, 0.055, 0.06, mat(jacket, 0.3, 0.4), 0, by + br + 0.02, bz0 + (bz1 - bz0) * f, 'y');
    ball(g, 0.05, mat(jacket, 0.3, 0.4), 0, by + br + 0.05, bz0 + (bz1 - bz0) * f, 0.55);
  }
  ball(g, 0.03, mat(BRASS, 0.75, 0.3), 0, by + br + 0.04, bz0 + (bz1 - bz0) * 0.54);
  // Round headlight high on the smokebox.
  cyl(g, 0.045, 0.045, 0.07, mat(BLACK), 0, by + br + 0.03, bz1 + 0.1, 'z');
  cyl(g, 0.035, 0.035, 0.01, mat(LAMP, 0, 0.4, 1.4), 0, by + br + 0.03, bz1 + 0.136, 'z');
  // Steel cab with a livery band.
  const cz = -half + 0.19;
  box(g, 0.32, 0.34, 0.34, mat(BLACK, 0.3), 0, 0.43, cz);
  box(g, 0.325, 0.05, 0.345, mat(livery, 0.2, 0.5), 0, 0.33, cz);
  for (const s of [-1, 1]) box(g, 0.01, 0.1, 0.18, mat(GLASS, 0.3, 0.2), s * 0.161, 0.51, cz);
  box(g, 0.38, 0.03, 0.42, mat(BLACK), 0, 0.615, cz - 0.02);
  // Wheels: a pony axle and three drivers with white tyres.
  wheelset(g, wheels, 0.055, gauge, half * 0.75, IRON, false);
  const dz = [half * 0.32, -half * 0.08, -half * 0.48];
  for (const z of dz) wheelset(g, wheels, 0.1, gauge, z, BLACK, true);
  sideRods(g, rods, gauge, 0.1, dz, 0.035);
  for (const s of [-1, 1]) cyl(g, 0.05, 0.05, 0.16, mat(BLACK, 0.4), s * 0.16, 0.19, half * 0.62, 'z');
  // Slatted pilot.
  box(g, 0.28, 0.08, 0.06, mat(BLACK), 0, 0.1, half + 0.02);
  const t = tender(tlen, 0.3, 0.2, livery, 'coal', 2, 2, wheels);
  return { loco: g, tender: t, stack: new THREE.Vector3(0, by + br + 0.18, bz1 + 0.04), wheels, rods };
}

/** The Consolidation 2-8-0: the big freight hauler. Fat boiler, short stack, pumps and piping. */
function consolidation(livery: number, len: number, tlen: number): Built {
  const g = new THREE.Group(), wheels: Spinner[] = [], rods: Rod[] = [];
  const half = len / 2, gauge = 0.14;
  box(g, 0.3, 0.1, len * 0.95, mat(BLACK), 0, 0.18, 0);
  // Firebox sits up over the small drivers, so the whole engine rides high.
  box(g, 0.3, 0.16, len * 0.3, mat(BLACK, 0.3), 0, 0.3, -half * 0.42);
  const by = 0.42, br = 0.175, bz0 = -half * 0.38, bz1 = half * 0.82;
  cyl(g, br, br * 0.94, bz1 - bz0, mat(BLACK, 0.35, 0.45), 0, by, (bz0 + bz1) / 2, 'z');
  cyl(g, br + 0.014, br + 0.014, 0.15, mat(0x3c3f43, 0.4), 0, by, bz1 + 0.06, 'z'); // graphite smokebox
  // Running boards and handrails along both sides.
  for (const s of [-1, 1]) {
    box(g, 0.06, 0.012, bz1 - bz0 + 0.1, mat(BLACK), s * (br + 0.03), by - br * 0.55, (bz0 + bz1) / 2);
    box(g, 0.008, 0.008, bz1 - bz0, mat(0xb0b4b8, 0.7, 0.3), s * (br + 0.012), by + br * 0.55, (bz0 + bz1) / 2);
  }
  // Short capped stack (the big boiler leaves little room), domes, bell and generator.
  cyl(g, 0.06, 0.065, 0.08, mat(BLACK), 0, by + br + 0.035, bz1 + 0.04, 'y');
  cyl(g, 0.075, 0.07, 0.025, mat(BLACK), 0, by + br + 0.085, bz1 + 0.04, 'y');
  for (const f of [0.3, 0.62]) {
    cyl(g, 0.055, 0.06, 0.045, mat(BLACK, 0.35), 0, by + br + 0.015, bz0 + (bz1 - bz0) * f, 'y');
    ball(g, 0.055, mat(BLACK, 0.35), 0, by + br + 0.04, bz0 + (bz1 - bz0) * f, 0.45);
  }
  ball(g, 0.03, mat(BRASS, 0.75, 0.3), 0, by + br + 0.035, bz0 + (bz1 - bz0) * 0.46);
  cyl(g, 0.025, 0.025, 0.07, mat(0x8d9196, 0.6), 0, by + br + 0.01, bz0 + 0.05, 'z', 8); // generator
  // Air pump and reservoir on the side.
  cyl(g, 0.035, 0.035, 0.14, mat(0x55595e, 0.5), -br - 0.045, by + 0.02, bz0 + (bz1 - bz0) * 0.55, 'y', 10);
  cyl(g, 0.04, 0.04, (bz1 - bz0) * 0.5, mat(BLACK, 0.4), br + 0.02, 0.24, (bz0 + bz1) / 2, 'z', 10);
  // Electric headlight centred on the smokebox door, with a number plate below.
  cyl(g, 0.05, 0.05, 0.08, mat(BLACK), 0, by + br * 0.75, bz1 + 0.15, 'z');
  cyl(g, 0.04, 0.04, 0.01, mat(LAMP, 0, 0.4, 1.6), 0, by + br * 0.75, bz1 + 0.191, 'z');
  cyl(g, 0.035, 0.035, 0.01, mat(BRASS, 0.7, 0.3), 0, by - 0.01, bz1 + 0.136, 'z', 12);
  // Big cab with an overhanging roof.
  const cz = -half + 0.2;
  box(g, 0.38, 0.42, 0.4, mat(BLACK, 0.3), 0, 0.5, cz);
  box(g, 0.385, 0.07, 0.405, mat(livery, 0.2, 0.5), 0, 0.37, cz);
  for (const s of [-1, 1]) for (const z of [-0.09, 0.09]) box(g, 0.01, 0.11, 0.12, mat(GLASS, 0.3, 0.2), s * 0.191, 0.6, cz + z);
  box(g, 0.44, 0.035, 0.5, mat(BLACK), 0, 0.725, cz - 0.03);
  // Wheels: a pony axle and four small drivers, with main and side rods.
  wheelset(g, wheels, 0.055, gauge, half * 0.8, IRON, false);
  const dz = [half * 0.46, half * 0.14, -half * 0.18, -half * 0.5];
  for (const z of dz) wheelset(g, wheels, 0.088, gauge, z, BLACK, true);
  sideRods(g, rods, gauge, 0.088, dz, 0.03);
  for (const s of [-1, 1]) {
    cyl(g, 0.055, 0.055, 0.18, mat(BLACK, 0.4), s * 0.17, 0.18, half * 0.68, 'z');
    box(g, 0.05, 0.06, 0.16, mat(0x3c3f43, 0.4), s * 0.17, 0.25, half * 0.68); // steam chest
  }
  // Footboard pilot with steps.
  box(g, 0.32, 0.05, 0.05, mat(BLACK), 0, 0.1, half + 0.025);
  box(g, 0.32, 0.015, 0.08, mat(0x55595e, 0.5), 0, 0.075, half + 0.06);
  const t = tender(tlen, 0.34, 0.24, livery, 'coal', 2, 2, wheels);
  return { loco: g, tender: t, stack: new THREE.Vector3(0, by + br + 0.1, bz1 + 0.04), wheels, rods };
}

export function buildEngine(id: string, livery: number, len: number, tlen: number): Built {
  if (id === 'consolidation') return consolidation(livery, len, tlen);
  if (id === 'mogul') return mogul(livery, len, tlen);
  return light(livery, len, tlen);
}

/**
 * A streamlined stainless coach: fluted silver sides, a dark window band, a rounded roof and a
 * thin stripe in the train's colour.
 */
export function buildCoach(livery: number, len: number, wheels: Spinner[]): THREE.Group {
  const g = new THREE.Group();
  const w = 0.32, h = 0.27, y0 = 0.17;
  const silver = mat(SILVER, 0.35, 0.3), dark = mat(SILVER_DARK, 0.35, 0.4);
  box(g, w, h, len - 0.03, silver, 0, y0 + h / 2, 0);
  // Rounded roof.
  const roof = shadow(new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, len - 0.03, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), silver));
  roof.position.set(0, y0 + h, 0); roof.scale.set(1, 0.42, 1); g.add(roof);
  // Fluting on the lower sides, window band, livery stripe.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) box(g, 0.006, 0.008, len - 0.06, dark, s * (w / 2 + 0.002), y0 + 0.025 + i * 0.022, 0);
    box(g, 0.006, 0.065, len - 0.1, mat(GLASS, 0.4, 0.15), s * (w / 2 + 0.002), y0 + h * 0.68, 0);
    box(g, 0.007, 0.014, len - 0.04, mat(livery, 0.3, 0.4), s * (w / 2 + 0.003), y0 + h * 0.44, 0);
    for (let k = -2; k <= 2; k++) box(g, 0.008, 0.07, 0.012, silver, s * (w / 2 + 0.003), y0 + h * 0.68, k * (len - 0.1) / 5); // window posts
  }
  // Rubber diaphragms at the ends, skirt, and two trucks.
  for (const z of [len / 2 - 0.01, -len / 2 + 0.01]) box(g, w * 0.7, h * 0.85, 0.03, mat(0x2a2c2f, 0, 0.9), 0, y0 + h / 2, z);
  box(g, w - 0.03, 0.04, len - 0.2, mat(0x5a6067, 0.6), 0, y0 - 0.01, 0);
  for (const tz of [len * 0.3, -len * 0.3]) {
    box(g, w - 0.06, 0.04, 0.24, mat(IRON, 0.4), 0, 0.09, tz);
    for (const a of [-0.07, 0.07]) wheelset(g, wheels, 0.06, w / 2 - 0.04, tz + a, IRON, false);
  }
  return g;
}

/**
 * A dining car: a coach with warm-lit windows (lamps on the tables), a raised clerestory along the
 * roof and a kitchen chimney at one end.
 */
export function buildDiner(livery: number, len: number, wheels: Spinner[]): THREE.Group {
  const g = buildCoach(livery, len, wheels);
  const w = 0.32, h = 0.27, y0 = 0.17;
  const warm = mat(0xf3cf7a, 0, 0.6, 0.55), lamp = mat(0xc0612c, 0, 0.6, 0.4);
  for (const s of [-1, 1]) {
    // Four wide windows over the coach's band, a lamp in each.
    for (let k = 0; k < 4; k++) {
      const z = (k - 1.5) * (len - 0.16) / 4;
      box(g, 0.006, 0.06, (len - 0.16) / 4 - 0.04, warm, s * (w / 2 + 0.004), y0 + h * 0.68, z);
      box(g, 0.004, 0.018, 0.018, lamp, s * (w / 2 + 0.008), y0 + h * 0.64, z);
    }
  }
  box(g, w * 0.45, 0.045, len * 0.62, mat(SILVER_DARK, 0.35, 0.4), 0, y0 + h + 0.085, 0); // clerestory
  cyl(g, 0.022, 0.022, 0.09, mat(IRON, 0.4), 0, y0 + h + 0.105, len * 0.4, 'y'); // kitchen chimney
  return g;
}

const CATTLE_RED = 0x9b2f22, CATTLE_DARK = 0x6e1f17, ROOF_GREY = 0x56504a, GRAIN_GREEN = 0x3f6e3a, GRAIN_DARK = 0x2c5129, GRAIN = 0xd9b55a;

/** Two trucks of two axles under a car. */
function carTrucks(g: THREE.Group, w: number, len: number, wheels: Spinner[]) {
  for (const tz of [len * 0.3, -len * 0.3]) {
    box(g, w - 0.06, 0.04, 0.24, mat(IRON, 0.4), 0, 0.09, tz);
    for (const a of [-0.07, 0.07]) wheelset(g, wheels, 0.06, w / 2 - 0.04, tz + a, IRON, false);
  }
}

/**
 * A slatted cattle car: tall, barn red, open slats along the sides so the stock get air (you can
 * see them inside when it's loaded), a sliding door, a peaked roof and a walkway along the top.
 */
export function buildCattleCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.34, y0 = 0.17, L = len - 0.03;
  const red = mat(CATTLE_RED, 0.05, 0.75), dark = mat(CATTLE_DARK, 0.05, 0.8);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0, 0); // underframe
  box(g, w - 0.04, h - 0.04, L - 0.04, mat(0x1c1512, 0, 1), 0, y0 + h / 2, 0); // dark inside
  // Stock inside, seen through the slats.
  const load = new THREE.Group();
  const hides = [0x6b4228, 0x2b2420, 0xe8e0d0, 0x8a5a35];
  for (let i = 0; i < 5; i++) {
    const c = mat(hides[i % hides.length], 0, 0.9);
    box(load, w * 0.55, 0.12, 0.13, c, (i % 2 ? 0.03 : -0.03), y0 + 0.1, -L / 2 + 0.12 + i * (L - 0.24) / 4);
  }
  load.visible = false;
  g.add(load);
  // Slats: horizontal boards with gaps, posts between them, solid ends.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) box(g, 0.012, 0.03, L, red, s * (w / 2), y0 + 0.04 + i * 0.052, 0);
    for (let k = -4; k <= 4; k++) box(g, 0.018, h, 0.022, dark, s * (w / 2 + 0.004), y0 + h / 2, k * (L / 9));
    // Sliding door in the middle, and its track.
    box(g, 0.016, h * 0.88, 0.2, red, s * (w / 2 + 0.01), y0 + h * 0.46, 0);
    for (const dz of [-0.07, 0, 0.07]) box(g, 0.02, h * 0.88, 0.012, dark, s * (w / 2 + 0.018), y0 + h * 0.46, dz);
    box(g, 0.02, 0.014, 0.42, mat(IRON, 0.5), s * (w / 2 + 0.02), y0 + h - 0.02, 0);
  }
  for (const z of [L / 2, -L / 2]) box(g, w, h, 0.02, red, 0, y0 + h / 2, z);
  // Peaked roof, a little wider than the body, with a plank walkway.
  for (const s of [-1, 1]) {
    const roof = box(g, w / 2 + 0.03, 0.018, L + 0.04, mat(ROOF_GREY, 0.1, 0.8), s * (w / 4 + 0.005), y0 + h + 0.025, 0);
    roof.rotation.z = -s * 0.2;
  }
  box(g, 0.07, 0.012, L, mat(WOOD, 0, 0.9), 0, y0 + h + 0.05, 0);
  carTrucks(g, w, len, wheels);
  return { obj: g, setLoad: (f) => { load.visible = f > 0.05; } };
}

/** An open-top grain car: low green sides on a hopper, with the grain heaped up inside as it fills. */
export function buildGrainCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.2, y0 = 0.2, L = len - 0.05;
  const green = mat(GRAIN_GREEN, 0.15, 0.65), dark = mat(GRAIN_DARK, 0.2, 0.6);
  box(g, w + 0.02, 0.035, L, mat(BLACK), 0, y0 - 0.02, 0); // underframe
  // Hoppers sloping down to their chutes underneath.
  for (const z of [-L * 0.24, L * 0.24]) {
    for (const s of [-1, 1]) {
      const slope = box(g, w - 0.02, 0.016, L * 0.32, green, 0, y0 - 0.05, z + s * L * 0.07);
      slope.rotation.x = s * 0.55;
    }
    box(g, 0.1, 0.05, 0.08, dark, 0, y0 - 0.1, z);
  }
  // The open box: floor, sides and ends, with ribs outside and a dark rim along the top.
  box(g, w - 0.02, 0.014, L - 0.02, mat(0x2a2620, 0, 1), 0, y0 + 0.01, 0);
  for (const s of [-1, 1]) {
    box(g, 0.014, h, L, green, s * (w / 2), y0 + h / 2, 0);
    for (let k = -3; k <= 3; k++) box(g, 0.02, h, 0.02, dark, s * (w / 2 + 0.008), y0 + h / 2, k * (L / 7));
    box(g, 0.024, 0.016, L, dark, s * (w / 2), y0 + h, 0);
  }
  for (const z of [L / 2, -L / 2]) { box(g, w, h, 0.014, green, 0, y0 + h / 2, z); box(g, w, 0.016, 0.024, dark, 0, y0 + h, z); }
  // The grain: a heap whose top rises as the car fills.
  const heap = shadow(new THREE.Mesh(new THREE.BoxGeometry(w - 0.03, 1, L - 0.03), mat(GRAIN, 0, 0.95)));
  heap.position.set(0, y0 + 0.02, 0);
  g.add(heap);
  const mound = shadow(new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(GRAIN, 0, 0.95)));
  mound.scale.set((w - 0.04) / 2, 0.05, (L - 0.06) / 2);
  g.add(mound);
  carTrucks(g, w, len, wheels);
  const setLoad = (f: number) => {
    const fill = Math.max(0, Math.min(1, f));
    const top = (h - 0.04) * fill;
    heap.visible = mound.visible = fill > 0.02;
    heap.scale.y = Math.max(0.001, top);
    heap.position.y = y0 + 0.02 + top / 2;
    mound.position.y = y0 + 0.02 + top;
  };
  setLoad(0);
  return { obj: g, setLoad };
}

const FOOD_YELLOW = 0xe2bf5c, FOOD_SEAM = 0xc9a548, FOOD_BROWN = 0x5e3a24;

/**
 * A food car: an insulated van, butter-yellow with brown ends and roof, a heavy plug door with
 * big hinges on each side, and ice hatches at both ends of the roof to keep the load cool.
 */
export function buildFoodCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.34, y0 = 0.17, L = len - 0.03;
  const yellow = mat(FOOD_YELLOW, 0.05, 0.7), seam = mat(FOOD_SEAM, 0.05, 0.75), brown = mat(FOOD_BROWN, 0.05, 0.8);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0, 0); // underframe
  box(g, w, h, L, yellow, 0, y0 + h / 2 + 0.02, 0); // body
  for (const s of [-1, 1]) {
    // Board seams, a brown sill and eave, and the plug door with its hinges and bar.
    for (let k = -5; k <= 5; k++) if (Math.abs(k) > 1) box(g, 0.004, h - 0.02, 0.008, seam, s * (w / 2 + 0.002), y0 + h / 2 + 0.02, k * (L / 12));
    box(g, 0.008, 0.025, L, brown, s * (w / 2 + 0.003), y0 + 0.035, 0);
    box(g, 0.008, 0.02, L, brown, s * (w / 2 + 0.003), y0 + h + 0.01, 0);
    box(g, 0.014, h * 0.8, 0.2, mat(0xd6b04e, 0.05, 0.7), s * (w / 2 + 0.006), y0 + h * 0.48, 0);
    for (const dy of [-0.08, 0.08]) box(g, 0.018, 0.016, 0.07, mat(IRON, 0.5), s * (w / 2 + 0.012), y0 + h * 0.48 + dy, -0.07);
    box(g, 0.012, h * 0.7, 0.01, mat(IRON, 0.5), s * (w / 2 + 0.014), y0 + h * 0.48, 0.07);
  }
  for (const z of [L / 2, -L / 2]) box(g, w + 0.004, h, 0.016, brown, 0, y0 + h / 2 + 0.02, z);
  // Low peaked roof, walkway, and an ice hatch at each end.
  for (const s of [-1, 1]) {
    const roof = box(g, w / 2 + 0.03, 0.016, L + 0.03, brown, s * (w / 4 + 0.005), y0 + h + 0.03, 0);
    roof.rotation.z = -s * 0.12;
  }
  box(g, 0.06, 0.012, L, mat(WOOD, 0, 0.9), 0, y0 + h + 0.05, 0);
  for (const z of [L / 2 - 0.08, -L / 2 + 0.08]) for (const s of [-1, 1]) box(g, 0.08, 0.025, 0.08, brown, s * 0.08, y0 + h + 0.045, z);
  carTrucks(g, w, len, wheels);
  return { obj: g, setLoad: () => {} };
}

const FISH_BLUE = 0x4f6f86, FISH_DARK = 0x34495a, BARREL = 0x8a6440, ICE = 0xe6f2f7;

/**
 * A fish car: a low slate-blue car with slatted sides, carrying barrels of fish packed in ice.
 * The barrels fill it up as it loads, row by row.
 */
export function buildFishCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.13, y0 = 0.2, L = len - 0.04;
  const blue = mat(FISH_BLUE, 0.1, 0.7), dark = mat(FISH_DARK, 0.1, 0.75);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0 - 0.02, 0); // underframe
  box(g, w - 0.01, 0.02, L - 0.01, mat(0x3a3128, 0, 1), 0, y0 + 0.01, 0); // deck
  for (const s of [-1, 1]) {
    for (const dy of [0.04, 0.09]) box(g, 0.014, 0.035, L, blue, s * (w / 2), y0 + dy, 0);
    for (let k = -4; k <= 4; k++) box(g, 0.02, h, 0.02, dark, s * (w / 2 + 0.006), y0 + h / 2, k * (L / 8.5));
  }
  for (const z of [L / 2, -L / 2]) box(g, w, h + 0.06, 0.016, blue, 0, y0 + (h + 0.06) / 2, z);
  // Barrels, three across and five along, each with a cap of ice; shown as the car fills.
  const barrels: THREE.Object3D[] = [];
  const geo = new THREE.CylinderGeometry(0.045, 0.04, 0.12, 10), capGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.02, 10);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
    const b = new THREE.Group();
    const body = new THREE.Mesh(geo, mat(BARREL, 0, 0.9)); body.castShadow = true; b.add(body);
    const cap = new THREE.Mesh(capGeo, mat(ICE, 0, 0.3)); cap.position.y = 0.07; b.add(cap);
    b.position.set((j - 1) * 0.095, y0 + 0.08, -L / 2 + 0.1 + i * (L - 0.2) / 4);
    b.visible = false;
    g.add(b); barrels.push(b);
  }
  carTrucks(g, w, len, wheels);
  return { obj: g, setLoad: (f) => { const n = Math.round(Math.max(0, Math.min(1, f)) * barrels.length); barrels.forEach((b, i) => (b.visible = i < n)); } };
}

const HOPPER = 0xb3b0a6, HOPPER_RIB = 0x938f86, COAL_LOAD = 0x111113;

/**
 * A hopper: a weathered pale-grey open car with sloping hopper ends and ribbed sides (so black
 * coal or red iron ore shows plainly), the load heaped up inside as it fills.
 */
export function buildCoalCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number, what?: string | null) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.22, y0 = 0.2, L = len - 0.05;
  const body = mat(HOPPER, 0, 0.85), rib = mat(HOPPER_RIB, 0, 0.85); // not metallic: with no reflections that would turn it dark
  box(g, w + 0.02, 0.035, L, mat(BLACK), 0, y0 - 0.02, 0); // underframe
  // Two hopper bays sloping to their doors, and the open box above them.
  for (const z of [-L * 0.25, L * 0.25]) {
    for (const s of [-1, 1]) { const sl = box(g, w - 0.03, 0.016, L * 0.3, body, 0, y0 - 0.05, z + s * L * 0.07); sl.rotation.x = s * 0.6; }
    box(g, 0.12, 0.05, 0.08, rib, 0, y0 - 0.1, z);
  }
  for (const s of [-1, 1]) {
    box(g, 0.014, h, L, body, s * (w / 2), y0 + h / 2, 0);
    for (let k = -2; k <= 2; k++) box(g, 0.02, h, 0.018, rib, s * (w / 2 + 0.008), y0 + h / 2, k * (L / 5));
    box(g, 0.024, 0.018, L, rib, s * (w / 2), y0 + h, 0);
  }
  for (const z of [L / 2, -L / 2]) box(g, w, h, 0.014, body, 0, y0 + h / 2, z);
  box(g, w - 0.02, 0.014, L - 0.02, mat(0xc9c5b8, 0.1, 0.8), 0, y0 + 0.01, 0); // pale floor: empty shows plainly
  const heap = shadow(new THREE.Mesh(new THREE.BoxGeometry(w - 0.03, 1, L - 0.03), mat(COAL_LOAD, 0, 1)));
  g.add(heap);
  const mound = shadow(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat(COAL_LOAD, 0, 1)));
  mound.scale.set((w - 0.04) / 2, 0.06, (L - 0.06) / 2);
  g.add(mound);
  carTrucks(g, w, len, wheels);
  const coalMat = heap.material, ore = mat(0x8a3b24, 0, 1);
  const setLoad = (f: number, what?: string | null) => {
    const fill = Math.max(0, Math.min(1, f)), top = (h - 0.04) * fill;
    heap.visible = mound.visible = fill > 0.02;
    heap.material = mound.material = what === 'ore' ? ore : coalMat;
    heap.scale.y = Math.max(0.001, top);
    heap.position.y = y0 + 0.02 + top / 2;
    mound.position.y = y0 + 0.02 + top;
  };
  setLoad(0);
  return { obj: g, setLoad };
}

/** A log car: a flat car with tall stakes down each side, the logs piling up between them as it loads. */
export function buildLogCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, y0 = 0.2, L = len - 0.04;
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0 - 0.02, 0);
  box(g, w, 0.025, L, mat(WOOD, 0, 0.9), 0, y0 + 0.01, 0); // deck
  for (const s of [-1, 1]) for (let k = -2; k <= 2; k++) box(g, 0.02, 0.26, 0.02, mat(0x3a2a1c, 0, 0.9), s * (w / 2 - 0.01), y0 + 0.13, k * (L / 5));
  // Logs: three rows of three, filled bottom up.
  const logs: THREE.Object3D[] = [];
  const geo = new THREE.CylinderGeometry(0.045, 0.045, L - 0.06, 8).rotateX(Math.PI / 2);
  const bark = mat(0x5e4632, 0, 1), end = mat(0xc9a678, 0, 0.9);
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 3; i++) {
    const m = shadow(new THREE.Mesh(geo, [bark, end, end]));
    m.position.set((i - 1) * 0.095 + (layer % 2 ? 0.02 : 0), y0 + 0.07 + layer * 0.08, 0);
    m.visible = false;
    g.add(m); logs.push(m);
  }
  carTrucks(g, w, len, wheels);
  return { obj: g, setLoad: (f) => { const n = Math.round(Math.max(0, Math.min(1, f)) * logs.length); logs.forEach((l, i) => (l.visible = i < n)); } };
}

const BOX_BROWN = 0x6a3f26, BOX_SEAM = 0x55311d;

/** A boxcar: a plain closed car in oxide brown with a sliding door each side, a peaked roof and a walkway. */
export function buildBoxcar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.34, y0 = 0.17, L = len - 0.03;
  const brown = mat(BOX_BROWN, 0.05, 0.75), seam = mat(BOX_SEAM, 0.05, 0.8);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0, 0);
  box(g, w, h, L, brown, 0, y0 + h / 2 + 0.02, 0);
  for (const s of [-1, 1]) {
    for (let k = -5; k <= 5; k++) if (Math.abs(k) > 1) box(g, 0.004, h - 0.02, 0.008, seam, s * (w / 2 + 0.002), y0 + h / 2 + 0.02, k * (L / 12));
    box(g, 0.012, h * 0.85, 0.22, brown, s * (w / 2 + 0.006), y0 + h * 0.48, 0.02); // sliding door
    for (const dz of [-0.06, 0.02, 0.1]) box(g, 0.016, h * 0.85, 0.01, seam, s * (w / 2 + 0.012), y0 + h * 0.48, dz);
    box(g, 0.018, 0.014, 0.46, mat(IRON, 0.5), s * (w / 2 + 0.016), y0 + h - 0.01, 0.02); // door track
  }
  for (const s of [-1, 1]) {
    const roof = box(g, w / 2 + 0.03, 0.016, L + 0.03, mat(ROOF_GREY, 0.1, 0.8), s * (w / 4 + 0.005), y0 + h + 0.03, 0);
    roof.rotation.z = -s * 0.12;
  }
  box(g, 0.06, 0.012, L, mat(WOOD, 0, 0.9), 0, y0 + h + 0.05, 0);
  carTrucks(g, w, len, wheels);
  return { obj: g, setLoad: () => {} };
}

const TANK_BLACK = 0x26282a, CRUDE = 0x2a1c12, LAMP_OIL = 0xe0a83a;

/**
 * A tank car: a black barrel-shaped tank on a flat underframe, with a dome and its walkway. A tank
 * hides what it holds, so a level gauge down each side shows how full it is: dark for crude oil,
 * amber for lamp oil.
 */
export function buildTankCar(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number, what?: string | null) => void } {
  const g = new THREE.Group();
  const w = 0.32, y0 = 0.2, L = len - 0.05, r = 0.14;
  const black = mat(TANK_BLACK, 0.3, 0.55);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0 - 0.02, 0); // underframe
  const tank = shadow(new THREE.Mesh(new THREE.CylinderGeometry(r, r, L - 0.06, 18).rotateX(Math.PI / 2), black));
  tank.position.set(0, y0 + r + 0.02, 0); g.add(tank);
  for (const z of [(L - 0.06) / 2, -(L - 0.06) / 2]) {
    const end = shadow(new THREE.Mesh(new THREE.SphereGeometry(r, 16, 8), black));
    end.scale.set(1, 1, 0.3); end.position.set(0, y0 + r + 0.02, z); g.add(end);
  }
  for (const z of [-0.2, 0.2]) box(g, w + 0.01, 0.012, 0.025, mat(IRON, 0.5), 0, y0 + r + 0.02, z); // bands
  const dome = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.07, 12), black));
  dome.position.set(0, y0 + 2 * r + 0.05, 0); g.add(dome);
  box(g, 0.1, 0.008, L * 0.7, mat(WOOD, 0, 0.9), 0, y0 + 2 * r + 0.02, 0); // walkway
  // Level gauges: a pale tube on each side, the cargo rising in it.
  const tubeH = 0.22, fills: THREE.Mesh[] = [];
  const crude = mat(CRUDE, 0, 0.4), lamp = mat(LAMP_OIL, 0, 0.4, 0.25);
  for (const sd of [-1, 1]) {
    box(g, 0.012, tubeH + 0.03, 0.1, mat(0xe8e2d0, 0, 0.6), sd * (r + 0.008), y0 + 0.02 + r - 0.015, 0.14);
    const f = box(g, 0.014, 1, 0.07, crude, sd * (r + 0.012), 0, 0.14);
    f.visible = false; fills.push(f);
  }
  carTrucks(g, w, len, wheels);
  return {
    obj: g,
    setLoad: (f, what) => {
      const k = Math.max(0, Math.min(1, f));
      for (const m of fills) {
        m.visible = k > 0.01;
        m.material = what === 'lampoil' ? lamp : crude;
        m.scale.y = Math.max(0.001, tubeH * k);
        m.position.y = y0 + 0.02 + r - tubeH / 2 - 0.015 + (tubeH * k) / 2;
      }
    },
  };
}

const GONDOLA = 0x4a4f55, GONDOLA_RIB = 0x383c41;

/**
 * A gondola: a long open car with low steel sides, for coal or logs. What it holds shows over the
 * sides: a heap of coal, or logs stacked lengthwise.
 */
export function buildGondola(len: number, wheels: Spinner[]): { obj: THREE.Group; setLoad: (f: number, what?: string | null) => void } {
  const g = new THREE.Group();
  const w = 0.32, h = 0.13, y0 = 0.2, L = len - 0.04;
  const side = mat(GONDOLA, 0.1, 0.8), rib = mat(GONDOLA_RIB, 0.1, 0.8);
  box(g, w + 0.02, 0.04, L, mat(BLACK), 0, y0 - 0.02, 0);
  box(g, w - 0.02, 0.016, L - 0.02, mat(0x8a8478, 0.05, 0.9), 0, y0 + 0.01, 0); // floor
  for (const s of [-1, 1]) {
    box(g, 0.014, h, L, side, s * (w / 2), y0 + h / 2, 0);
    for (let k = -3; k <= 3; k++) box(g, 0.02, h, 0.016, rib, s * (w / 2 + 0.008), y0 + h / 2, k * (L / 7));
  }
  for (const z of [L / 2, -L / 2]) box(g, w, h, 0.014, side, 0, y0 + h / 2, z);
  // Coal: a heap rising over the sides.
  const coal = shadow(new THREE.Mesh(new THREE.BoxGeometry(w - 0.03, 1, L - 0.03), mat(COAL_LOAD, 0, 1)));
  const mound = shadow(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat(COAL_LOAD, 0, 1)));
  mound.scale.set((w - 0.04) / 2, 0.06, (L - 0.06) / 2);
  g.add(coal, mound);
  // Logs: two layers of three.
  const logs: THREE.Object3D[] = [];
  const geo = new THREE.CylinderGeometry(0.045, 0.045, L - 0.06, 8).rotateX(Math.PI / 2);
  const bark = mat(0x5e4632, 0, 1), end = mat(0xc9a678, 0, 0.9);
  for (let layer = 0; layer < 2; layer++) for (let i = 0; i < 3; i++) {
    const m = shadow(new THREE.Mesh(geo, [bark, end, end]));
    m.position.set((i - 1) * 0.095 + (layer % 2 ? 0.02 : 0), y0 + 0.065 + layer * 0.08, 0);
    g.add(m); logs.push(m);
  }
  // Steel: rails laid lengthwise in layers, grey.
  const rails: THREE.Object3D[] = [];
  const railMat = mat(0x7c8288, 0.6, 0.45);
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 5; i++) {
    const m = box(g, 0.035, 0.03, L - 0.08, railMat, (i - 2) * 0.055, y0 + 0.035 + layer * 0.035, 0);
    m.visible = false; rails.push(m);
  }
  const ore = mat(0x8a3b24, 0, 1), coalMat = mat(COAL_LOAD, 0, 1);
  carTrucks(g, w, len, wheels);
  const setLoad = (f: number, what?: string | null) => {
    const fill = Math.max(0, Math.min(1, f));
    // Coal and ore heap up alike, black or red.
    const isCoal = (what === 'coal' || what === 'ore') && fill > 0.02, isWood = what === 'timber';
    coal.visible = mound.visible = isCoal;
    coal.material = mound.material = what === 'ore' ? ore : coalMat;
    if (isCoal) {
      const top = (h + 0.04) * fill;
      coal.scale.y = Math.max(0.001, top); coal.position.y = y0 + 0.02 + top / 2; mound.position.y = y0 + 0.02 + top;
    }
    const n = isWood ? Math.round(fill * logs.length) : 0;
    logs.forEach((l, i) => (l.visible = i < n));
    const k = what === 'steel' ? Math.round(fill * rails.length) : 0;
    rails.forEach((r, i) => (r.visible = i < k));
  };
  setLoad(0);
  return { obj: g, setLoad };
}
