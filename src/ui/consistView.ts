import * as B from '../game/balance';
import type { Game, Train } from '../game/game';
import { escapeHtml } from './hud';

/**
 * A train drawn side on, engine first, each car in its own colours and showing its load (coal
 * heaped over a hopper's rim, logs stacked on a flat, faces at a coach's windows), with how full
 * each car is beneath it.
 */

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
// The colours of the 3D rolling stock (see render/rollingStock.ts).
const C = {
  black: '#1d1f22', smokebox: '#34373b', iron: '#2a2a2a', brass: '#d4ad4c', glass: '#26323c',
  silver: '#dfe3e8', silverDark: '#a9b0b8', roof: '#56504a',
  cattle: '#9b2f22', cattleDark: '#6e1f17', hide: '#8a5a35',
  grain: '#3f6e3a', grainDark: '#2c5129', grainLoad: '#d9b55a',
  fish: '#4f6f86', fishDark: '#34495a', ice: '#e6f2f7',
  food: '#e2bf5c', foodSeam: '#c9a548', foodRoof: '#5e3a24',
  hopper: '#b3b0a6', hopperRib: '#938f86', coal: '#111113',
  wood: '#7a5534', logs: '#8a6440', logEnd: '#c9a678',
  box: '#6a3f26', boxSeam: '#55311d', gondola: '#4a4f55', gondolaRib: '#383c41',
};

const H = 40; // drawing height (px, also the viewBox height)
/** Room across the panel for the train (px, about), and the smallest it is drawn before running on to a second row. */
const FIT = 230, MIN_SCALE = 0.6;
/** The list of trains' strip: drawn at this scale, or smaller to fit STRIP_FIT px. */
const STRIP_SCALE = 0.4, STRIP_FIT = 228;
const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`;
const wheel = (x: number, r = 3.4) => `<circle cx="${x}" cy="${H - 5}" r="${r}" fill="${C.iron}"/><circle cx="${x}" cy="${H - 5}" r="${r * 0.35}" fill="#777"/>`;
/** Underframe and two trucks under a car w wide. */
const under = (w: number) => rect(2, H - 12, w - 4, 3, C.black) + wheel(9) + wheel(16) + wheel(w - 16) + wheel(w - 9);

/** A heap over an open car's rim, as high as it is full. */
const heap = (x0: number, x1: number, rim: number, fill: number, color: string) => {
  if (fill <= 0.01) return '';
  const top = rim - 1 - fill * 7, w = x1 - x0;
  return `<path d="M${x0},${rim} Q${x0 + w * 0.08},${top + 2} ${x0 + w * 0.3},${top} L${x1 - w * 0.3},${top} Q${x1 - w * 0.08},${top + 2} ${x1},${rim} Z" fill="${color}"/>`;
};
/** Logs stacked on a flat, one layer at a time. */
const logPile = (x0: number, x1: number, deck: number, fill: number) => {
  const layers = Math.ceil(fill * 3 - 0.05);
  let out = '';
  for (let k = 0; k < layers; k++) {
    const y = deck - 4.2 * (k + 1);
    out += rect(x0 + k, y, x1 - x0 - 2 * k, 4, C.logs, 'rx="2"') + `<circle cx="${x1 - k - 2}" cy="${y + 2}" r="1.7" fill="${C.logEnd}"/>`;
  }
  return out;
};

/** One car's drawing (w wide), loaded `fill` (0-1) with `cargo`. */
function carSvg(id: string, livery: number, cargo: B.Cargo | 'pax' | null, fill: number): { w: number; body: string } {
  const w = 56;
  const roofArc = (color: string) => `<path d="M3,12 Q${w / 2},5 ${w - 3},12 Z" fill="${color}"/>`;
  switch (id) {
    case 'pax': {
      let win = '';
      const seated = Math.round(fill * 7);
      for (let k = 0; k < 7; k++) {
        const x = 7 + k * 6.4;
        win += rect(x, 15, 4.4, 6, C.glass, 'rx="1"');
        if (k < seated) win += `<circle cx="${x + 2.2}" cy="18.6" r="1.4" fill="#e0b48c"/>`;
      }
      return { w, body: roofArc(C.silverDark) + rect(3, 12, w - 6, 16, C.silver, 'rx="1.5"') + win + rect(3, 23, w - 6, 1.6, hex(livery)) + under(w) };
    }
    case 'diner': {
      // Wide, warm-lit windows with a lamp on each table, a clerestory roof and a kitchen vent.
      let win = '';
      for (let k = 0; k < 4; k++) {
        const x = 7 + k * 10.6;
        win += rect(x, 14.5, 8.6, 7, '#f3cf7a', 'rx="1"') + `<circle cx="${x + 4.3}" cy="19" r="1.1" fill="#c0612c"/>`;
      }
      return { w, body: roofArc(C.silverDark) + rect(14, 7.5, w - 28, 3.5, C.silverDark, 'rx="1"') + rect(w - 12, 6, 3, 4, C.iron) +
        rect(3, 12, w - 6, 16, C.silver, 'rx="1.5"') + win + rect(3, 23, w - 6, 1.6, hex(livery)) + under(w) };
    }
    case 'cattle': {
      let slats = '';
      for (let k = 0; k < 5; k++) slats += rect(4, 13 + k * 3, w - 8, 1.1, C.cattleDark);
      const stock = fill > 0.01 ? Array.from({ length: Math.round(fill * 6) }, (_, k) => `<ellipse cx="${9 + k * 7.6}" cy="20" rx="3" ry="2.2" fill="${cargo === 'hogs' ? '#e9b0a2' : C.hide}" opacity="0.9"/>`).join('') : '';
      return { w, body: `<path d="M2,12 L${w / 2},7 L${w - 2},12 Z" fill="${C.roof}"/>` + rect(3, 12, w - 6, 16, C.cattle) + stock + slats + rect(w / 2 - 5, 13, 10, 14, C.cattleDark, 'opacity="0.5"') + under(w) };
    }
    case 'grain':
      return { w, body: rect(4, 10, w - 8, 3, C.grainDark, 'rx="1"') + `<path d="M3,13 L${w - 3},13 L${w - 3},24 L${w - 12},28 L12,28 L3,24 Z" fill="${C.grain}"/>` +
        [14, 28, 42].map((x) => rect(x - 3, 8.5, 6, 2, C.grainDark)).join('') + (fill > 0.01 ? rect(6, 25.5 - fill * 10, 3, fill * 10, C.grainLoad, 'opacity="0.9"') : '') + under(w) };
    case 'fish':
      return { w, body: roofArc(C.fishDark) + rect(3, 12, w - 6, 16, C.fish) + rect(3, 12, w - 6, 3, C.ice) + rect(w / 2 - 6, 15, 12, 12, C.fishDark) + under(w) };
    case 'food':
      return { w, body: roofArc(C.foodRoof) + rect(3, 12, w - 6, 16, C.food) + [12, 22, 34, 44].map((x) => rect(x, 12, 0.8, 16, C.foodSeam)).join('') + rect(w / 2 - 5, 14, 10, 13, C.foodSeam) + (cargo && cargo !== 'food' && fill > 0.01 ? `<text x="${w / 2}" y="23" font-size="8" text-anchor="middle">${B.CARGO[cargo as B.Cargo].icon}</text>` : '') + under(w) };
    case 'coal': {
      let ribs = '';
      for (let k = 0; k < 6; k++) ribs += rect(6 + k * 8.5, 14, 1.3, 12, C.hopperRib);
      return { w, body: heap(4, w - 4, 15, fill, cargo === 'ore' ? '#8a3b24' : C.coal) + `<path d="M3,14 L${w - 3},14 L${w - 3},24 L${w - 14},28 L14,28 L3,24 Z" fill="${C.hopper}"/>` + ribs + under(w) };
    }
    case 'logs': {
      let stakes = '';
      for (let k = 0; k < 6; k++) stakes += rect(5 + k * 9, 14, 1.4, 10, C.wood);
      return { w, body: logPile(5, w - 5, 24, fill) + stakes + rect(3, 24, w - 6, 3, C.wood) + under(w) };
    }
    case 'boxcar':
      return { w, body: roofArc(C.boxSeam) + rect(3, 12, w - 6, 16, C.box) + [10, 46].map((x) => rect(x, 12, 0.8, 16, C.boxSeam)).join('') +
        rect(w / 2 - 6, 13, 12, 14, C.boxSeam) + (cargo && fill > 0.01 ? `<text x="${w / 2}" y="23" font-size="8" text-anchor="middle">${B.CARGO[cargo as B.Cargo].icon}</text>` : '') + under(w) };
    case 'tank': {
      // A black tank with its dome and walkway; a level gauge on its side in the cargo's colour.
      const level = cargo && fill > 0.01 ? rect(w / 2 + 6, 26 - fill * 11, 3, fill * 11, cargo === 'lampoil' ? '#e0a83a' : '#5a3a22') : '';
      return { w, body: rect(w / 2 - 4, 7, 8, 4, C.black, 'rx="1"') + rect(10, 10.5, w - 20, 1.2, C.wood) +
        `<rect x="3" y="12" width="${w - 6}" height="15" rx="7.5" fill="${C.black}"/>` + rect(18, 12, 1.2, 15, '#3a3d40') + rect(w - 19, 12, 1.2, 15, '#3a3d40') +
        rect(w / 2 + 5, 14.5, 5, 12, '#d9d4c4', 'rx="1"') + level + under(w) };
    }
    case 'gondola': {
      let ribs = '';
      for (let k = 0; k < 6; k++) ribs += rect(6 + k * 8.5, 18, 1.2, 8, C.gondolaRib);
      const rails = (n: number) => Array.from({ length: n }, (_, k) => rect(6, 18 - 2.4 * (k + 1), w - 12, 2, '#7c8288', 'rx="0.5"')).join('');
      const load = cargo === 'timber' ? logPile(6, w - 6, 19, fill) : cargo === 'steel' ? rails(Math.ceil(fill * 3 - 0.05)) : heap(4, w - 4, 19, fill, cargo === 'ore' ? '#8a3b24' : C.coal);
      return { w, body: load + rect(3, 18, w - 6, 9, C.gondola) + ribs + under(w) };
    }
    default:
      return { w, body: rect(3, 12, w - 6, 16, '#888') + under(w) };
  }
}

/** The engine and its tender, facing left. */
function engineSvg(id: string, livery: number): { w: number; body: string } {
  const big = id === 'consolidation' ? 1.1 : id === 'mogul' ? 1 : 0.9;
  const w = Math.round(64 * big), lv = hex(livery);
  const drivers = id === 'consolidation' ? 4 : id === 'mogul' ? 3 : 2;
  let wheels = wheel(8, 2.8);
  for (let k = 0; k < drivers; k++) wheels += `<circle cx="${20 + k * 9.5 * big}" cy="${H - 6.5}" r="5" fill="${C.iron}" stroke="${lv}" stroke-width="1"/>`;
  const body =
    rect(4, 17, w - 22, 10, C.black, 'rx="4"') + // boiler
    rect(4, 17, 7, 10, C.smokebox, 'rx="3"') +
    rect(8, 9, 4, 9, C.black) + rect(7, 8, 6, 2, C.black) + // stack
    `<ellipse cx="${w * 0.45}" cy="16.5" rx="3" ry="2.5" fill="${C.brass}"/>` + // dome
    rect(w - 19, 10, 15, 18, lv, 'rx="1"') + rect(w - 20, 8.5, 17, 2.5, C.black) + rect(w - 15, 13, 6, 6, C.glass) + // cab
    `<path d="M2,${H - 9} L8,${H - 13} L8,${H - 9} Z" fill="${C.iron}"/>` + // pilot
    rect(6, H - 12, w - 8, 2, C.black) + wheels;
  return { w, body };
}
function tenderSvg(livery: number): { w: number; body: string } {
  const w = 34;
  return { w, body: heap(4, w - 4, 15, 0.7, C.coal) + rect(3, 14, w - 6, 13, C.black, 'rx="1"') + rect(3, 22, w - 6, 1.4, hex(livery)) + rect(2, H - 12, w - 4, 3, C.black) + wheel(9) + wheel(w - 9) };
}

/**
 * A small strip of the train for the list of trains: each car drawn small, with a thin bar for how
 * full it is (the figures are in each car's tooltip). An engine and eight cars fit across the panel;
 * the scale is the same for every train, so cars line up from row to row.
 */
export function consistStripHtml(game: Game, t: Train): string {
  const loads = game.carLoads(t);
  const eng = engineSvg(t.engine, t.livery), tend = tenderSvg(t.livery);
  const cars = loads.map((l) => {
    const car = B.carById(l.car), fill = l.cap > 0 ? Math.min(1, l.n / l.cap) : 0, pct = Math.round(fill * 100);
    const what = car.service ? `riders on this train pay ${Math.round(B.DINER_FARE * 100)}% more`
      : l.cargo === 'pax' ? `${Math.floor(l.n)} of ${l.cap} passengers (${pct}% full)`
      : l.cargo ? `${Math.round(l.n)} of ${l.cap} ${B.CARGO[l.cargo].units} of ${B.CARGO[l.cargo].name.toLowerCase()} (${pct}% full)`
      : 'empty';
    return { p: carSvg(l.car, t.livery, l.cargo, fill), pct, service: !!car.service, title: `${car.name}: ${what}` };
  });
  const total = eng.w + tend.w + cars.reduce((a, c) => a + c.p.w, 0);
  const k = Math.min(STRIP_SCALE, STRIP_FIT / total);
  const svg = (p: { w: number; body: string }) => `<svg viewBox="0 0 ${p.w} ${H}" width="${(p.w * k).toFixed(1)}" height="${(H * k).toFixed(1)}" aria-hidden="true">${p.body}</svg>`;
  return `<div class="cv-strip" role="img" aria-label="${escapeHtml(`${loads.length} cars: ${cars.map((c) => (c.service ? 'dining car' : `${c.pct}%`)).join(', ')}`)}">
    <span class="cv-s">${svg(eng)}</span><span class="cv-s">${svg(tend)}</span>${cars.map((c) =>
      `<span class="cv-s" title="${escapeHtml(c.title)}">${svg(c.p)}<i class="${c.service ? 'none' : ''}"><b style="width:${c.pct}%" class="${c.pct >= 100 ? 'full' : ''}"></b></i></span>`).join('')}</div>`;
}

/** The train side on, with each car's load as a share of what it holds. */
export function consistViewHtml(game: Game, t: Train): string {
  const loads = game.carLoads(t);
  const eng = engineSvg(t.engine, t.livery), tend = tenderSvg(t.livery);
  const drawn = loads.map((l) => ({ l, fill: l.cap > 0 ? Math.min(1, l.n / l.cap) : 0 })).map((x) => ({ ...x, p: carSvg(x.l.car, t.livery, x.l.cargo, x.fill) }));
  // Each piece its share of the panel's width, so the train always fits on one line; a train so
  // long its cars would get too small to read runs on to a second row at a fixed size instead.
  const total = eng.w + tend.w + drawn.reduce((a, d) => a + d.p.w, 0);
  const wrap = total * MIN_SCALE > FIT;
  const size = (w: number) => (wrap ? `width:${(w * MIN_SCALE).toFixed(1)}px` : `width:${((w / total) * 100).toFixed(3)}%`);
  const svg = (p: { w: number; body: string }) => `<svg viewBox="0 0 ${p.w} ${H}" aria-hidden="true">${p.body}</svg>`;
  const cars = drawn.map(({ l, fill, p }) => {
    const car = B.carById(l.car), pct = Math.round(fill * 100);
    if (car.service) {
      return `<div class="cv-car" style="${size(p.w)}" title="${escapeHtml(`${car.name}: riders on this train pay ${Math.round(B.DINER_FARE * 100)}% more`)}">${svg(p)}
      <span class="cv-bar none"></span><span class="cv-pct muted">+${Math.round(B.DINER_FARE * 100)}%</span></div>`;
    }
    const what = l.cargo === 'pax' ? `${Math.floor(l.n)} of ${l.cap} passengers`
      : l.cargo ? `${Math.round(l.n)} of ${l.cap} ${B.CARGO[l.cargo].units} of ${B.CARGO[l.cargo].name.toLowerCase()}`
      : 'empty, free for any load it carries';
    return `<div class="cv-car" style="${size(p.w)}" title="${escapeHtml(`${car.name}: ${what} (${pct}% full)`)}">${svg(p)}
      <span class="cv-bar"><i style="width:${pct}%" class="${pct >= 100 ? 'full' : ''}"></i></span><span class="cv-pct ${pct === 0 ? 'empty' : ''}">${pct}%</span></div>`;
  }).join('');
  return `<div class="consist-view${wrap ? ' wrap' : ''}" role="img" aria-label="${escapeHtml(`${B.engineById(t.engine).name} with ${loads.length} cars: ${loads.map((l) => (B.carById(l.car).service ? 'dining car' : `${Math.round(l.cap ? (l.n / l.cap) * 100 : 0)}%`)).join(', ')}`)}">
    <div class="cv-car cv-engine" style="${size(eng.w)}" title="${escapeHtml(B.engineById(t.engine).name)}">${svg(eng)}<span class="cv-pct muted">engine</span></div>
    <div class="cv-car cv-engine" style="${size(tend.w)}">${svg(tend)}<span class="cv-pct">&nbsp;</span></div>${cars}</div>`;
}
