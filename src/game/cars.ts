import * as B from './balance';

/** What a train's cars need to say what each one holds. */
export interface Loaded {
  consist: string[];
  pax: number;
  freight?: { cargo: B.Cargo; n: number }[];
  /** General cars (boxcars, gondolas): the cargo each is set to now, by its place in the train (null: empty). */
  carLoad?: (B.Cargo | null)[];
}

/** One car: what it holds ('pax', a cargo, or nothing yet), how much, and how much it could. */
export interface CarLoad { load: B.Cargo | 'pax' | null; n: number; cap: number }

/**
 * What each car of a train holds. Passengers fill the coaches in turn and each cargo the cars built
 * for it, front to back; what's left of a cargo is in the general cars set to it.
 */
export function carLoads(t: Loaded): CarLoad[] {
  const left = new Map<string, number>([['pax', t.pax]]);
  for (const l of t.freight ?? []) left.set(l.cargo, (left.get(l.cargo) ?? 0) + l.n);
  const take = (k: string, cap: number) => {
    const have = left.get(k) ?? 0, n = Math.max(0, Math.min(cap, have));
    left.set(k, have - n);
    return n;
  };
  const out: CarLoad[] = t.consist.map(() => ({ load: null, n: 0, cap: 0 }));
  t.consist.forEach((id, i) => {
    const c = B.carById(id);
    if (c.carries || c.service) return;
    const k = c.cargo ?? 'pax';
    out[i] = { load: k, n: take(k, c.capacity), cap: c.capacity };
  });
  t.consist.forEach((id, i) => {
    const c = B.carById(id);
    if (!c.carries) return;
    const k = t.carLoad?.[i] ?? null;
    const cap = k ? B.carCap(c, k) : c.capacity;
    out[i] = { load: k, n: k ? take(k, cap) : 0, cap };
  });
  return out;
}
