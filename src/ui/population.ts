import { help } from './help';
import { el } from '../core/util';
import type { Game } from '../game/game';
import * as B from '../game/balance';
import { CAUSES, POP_PERIODS, popSeries, popSummary, mainCauses, type PopPeriod, type TownGrowth, type Causes } from '../game/population';
import { escapeHtml } from './hud';

/**
 * The population report: everyone in the towns over time, those your passenger stations serve,
 * what made the numbers move (food by train or from town plants, gas and power, people coming
 * and going, new towns on land bought), and each town's change with the stations that serve it.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (i: number) => `${MONTHS[((i % 12) + 12) % 12]} ${B.START_YEAR + Math.floor(i / 12)}`;
export const people = (v: number) => Math.round(v).toLocaleString('en-US').replace('-', '−');
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(Math.round(v)).toLocaleString('en-US');
const pct = (v: number, of: number) => (of > 0 ? `${v >= 0 ? '+' : '−'}${Math.abs((v / of) * 100).toFixed(Math.abs(v / of) < 0.1 ? 1 : 0)}%` : '–');

// Chart geometry (viewBox units).
const W = 920, L = 56, R = 120, T = 14, CH = 170, XB = 22;
const H = T + CH + XB, PW = W - L - R;

type SortKey = { col: string; desc: boolean };

export function showPopulation(root: HTMLElement, game: Game, onClose: () => void, start: { period?: PopPeriod; hover?: number; onTown?: (id: number) => void } = {}) {
  const wrap = el('div', 'save-overlay fin-overlay');
  const card = el('div', 'save-card fin-card pop-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Population');
  wrap.appendChild(card);
  root.appendChild(wrap);
  let period: PopPeriod = start.period ?? 'year';
  let hover: number | null = start.hover ?? null;
  const sort: Record<string, SortKey> = { on: { col: 'change', desc: true }, off: { col: 'now', desc: true } };

  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); onClose(); };
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape' || (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });

  // The last entry of every history is the end of last month.
  const lastMonth = game.books.open.i - 1;

  const render = () => {
    const sum = popSummary(game, period);
    const plabel = POP_PERIODS.find((p) => p.id === period)!.label.toLowerCase();
    const tabs = POP_PERIODS.map((p) => `<button class="fin-tab${p.id === period ? ' on' : ''}" data-period="${p.id}" ${p.id === period ? 'aria-pressed="true"' : ''}>${p.label}</button>`).join('');
    const on = sum.towns.filter((r) => r.stations.length), off = sum.towns.filter((r) => !r.stations.length);
    card.innerHTML = `<button class="x" data-act="close" title="Close (Esc)">&times;</button>
      <h3>Population <small>${escapeHtml(game.world.name)} &middot; ${game.dateLabel()}</small> ${help('finance#population')}</h3>
      <div class="fin-tabs" role="group" aria-label="Period">${tabs}</div>
      ${sum.months ? '' : '<p class="muted small">Towns are counted at the end of each month: the first figures come in at the end of this one.</p>'}
      ${tiles(sum, on, plabel)}
      <div class="fin-chart">${chart()}</div>
      <div class="fin-grid">
        <section><h4>Why it changed <small>${plabel}, all towns</small></h4>${breakdown(sum.causes, sum.founded, sum.change)}</section>
        <section><h4>What makes towns grow</h4>${explainer()}</section>
      </div>
      <section class="pop-wide"><h4>Towns on your lines <small>${plabel}: served by your passenger stations</small></h4>${table('on', on)}</section>
      <section class="pop-wide"><h4>Other towns <small>no passenger station yet</small></h4>${table('off', off)}</section>`;
  };

  // ---------------------------------------------------------------- headline tiles
  const tiles = (sum: ReturnType<typeof popSummary>, on: TownGrowth[], plabel: string) => {
    const tile = (label: string, value: string, sub: string, cls = '') => `<div class="fin-tile ${cls}"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
    const onNow = on.reduce((a, r) => a + r.now, 0), onThen = on.reduce((a, r) => a + (r.isNew ? 0 : r.then), 0);
    const onChange = on.reduce((a, r) => a + (r.isNew ? 0 : r.change), 0);
    const best = [...sum.towns].filter((r) => !r.isNew && r.then > 0).sort((a, b) => b.change / b.then - a.change / a.then)[0];
    const fedTowns = on.filter((r) => r.fed >= 1).length;
    const grown = sum.change + sum.founded;
    return `<div class="fin-tiles">
      ${tile('Population', people(sum.now), `in ${sum.towns.length} towns`)}
      ${tile(grown >= 0 ? 'Growth' : 'Decline', signed(grown), sum.months ? `${pct(sum.change, sum.then)} ${plabel}${sum.founded ? `, ${people(sum.founded)} in new towns` : ''}` : 'no months recorded yet', grown < 0 ? 'neg' : '')}
      ${tile('On your lines', people(onNow), on.length ? `${on.length} town${on.length === 1 ? '' : 's'}, ${onThen ? pct(onChange, onThen) : '–'} ${plabel}` : 'no passenger stations yet')}
      ${tile('Fastest growing', best && best.change > 0 ? escapeHtml(best.town.name) : '—', best && best.change > 0 ? `${pct(best.change, best.then)} ${plabel}` : `none grew ${plabel}`)}
      ${tile('Well fed', on.length ? `${fedTowns} of ${on.length}` : '—', on.length ? `towns on your lines fully fed on average ${plabel}` : 'no passenger stations yet')}
    </div>`;
  };

  // ---------------------------------------------------------------- chart
  const chart = () => {
    const { all, served } = popSeries(game);
    const n = all.length;
    const x0 = lastMonth - (n - 1); // month index whose end the first point is (founding: before the first month)
    const X = (k: number) => L + (n > 1 ? (k / (n - 1)) * PW : PW);
    // Not from zero: towns change by a few percent, which a zero baseline would flatten.
    const vals = [...all, ...served.filter((v) => v > 0)];
    const vmin = Math.min(...vals), vmax = Math.max(...vals);
    const span = Math.max(vmax - vmin, vmax * 0.04, 10);
    const mag = 10 ** Math.floor(Math.log10(span / 2));
    const lo = Math.max(0, Math.floor((vmin - span * 0.08) / mag) * mag), hi = Math.ceil((vmax + span * 0.08) / mag) * mag;
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * CH;
    const grid = [lo, (lo + hi) / 2, hi].map((v) => `<line class="${v === lo ? 'zero' : 'grid'}" x1="${L}" x2="${L + PW}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${people(v)}</text>`).join('');
    const path = (s: number[]) => s.map((v, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const hasServed = served.some((v) => v > 0);
    // End labels, nudged apart when close.
    let ay = Y(all[n - 1]) + 4, sy = Y(served[n - 1]) + 4;
    if (hasServed && Math.abs(ay - sy) < 13) { const mid = (ay + sy) / 2; ay = mid - 6.5; sy = mid + 6.5; }
    const labels = `<text class="direct" x="${(X(n - 1) + 8).toFixed(1)}" y="${ay.toFixed(1)}">All towns</text>
      ${hasServed ? `<text class="direct" x="${(X(n - 1) + 8).toFixed(1)}" y="${sy.toFixed(1)}">On your lines</text>` : ''}`;
    // Shade the selected period.
    const months = period === 'lastMonth' ? 1 : period === 'year' ? 12 : n - 1;
    const k0 = Math.max(0, n - 1 - months);
    const shade = n > 1 && period !== 'all' ? `<rect class="sel" x="${X(k0).toFixed(1)}" y="${T}" width="${(X(n - 1) - X(k0)).toFixed(1)}" height="${CH}"/>` : '';
    // Year marks.
    const years: string[] = [];
    const step = Math.max(1, Math.ceil(n / 12 / 10));
    for (let i = Math.ceil((x0 + 1) / 12) * 12; i <= lastMonth + 1; i += 12 * step) {
      const k = i - 1 - x0; // the end of December before year i/12
      if (k < 0 || k > n - 1) continue;
      years.push(`<line class="tick" x1="${X(k).toFixed(1)}" x2="${X(k).toFixed(1)}" y1="${T + CH}" y2="${T + CH + 4}"/><text class="axis" x="${X(k).toFixed(1)}" y="${H - 5}" text-anchor="middle">${B.START_YEAR + i / 12}</text>`);
    }
    let tip = '';
    if (hover !== null && hover >= 0 && hover < n) {
      const k = hover, prev = k > 0 ? all[k - 1] : null;
      const rows = [
        x0 + k < game.books.first ? 'At the start' : `End of ${monthLabel(x0 + k)}`,
        `All towns: ${people(all[k])}${prev !== null ? ` (${signed(all[k] - prev)})` : ''}`,
        ...(hasServed ? [`On your lines now: ${people(served[k])}`] : []),
      ];
      const tw = Math.max(...rows.map((r) => r.length)) * 6.3 + 16, th = rows.length * 15 + 10;
      const cx = X(k), tx = cx + 12 + tw > W ? cx - 12 - tw : cx + 12;
      tip = `<line class="tick" x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${T}" y2="${T + CH}"/>
        <circle class="dot" cx="${cx.toFixed(1)}" cy="${Y(all[k]).toFixed(1)}" r="4"/>
        ${hasServed ? `<circle class="dot served" cx="${cx.toFixed(1)}" cy="${Y(served[k]).toFixed(1)}" r="4"/>` : ''}
        <g class="tip"><rect x="${tx.toFixed(1)}" y="${T + 4}" width="${tw.toFixed(1)}" height="${th}" rx="5"/>
        ${rows.map((r, j) => `<text x="${(tx + 8).toFixed(1)}" y="${T + 20 + j * 15}"${j === 0 ? ' class="b"' : ''}>${r}</text>`).join('')}</g>`;
    }
    const aria = `Population of all towns, ${people(all[0])} at the start to ${people(all[n - 1])} now${hasServed ? `, and of the towns on your lines, ${people(served[n - 1])} now` : ''}.`;
    return `<svg class="finchart popchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}" data-n="${n}">
      ${shade}${grid}${hasServed ? `<path class="served" d="${path(served)}"/>` : ''}<path class="cash" d="${path(all)}"/>
      ${labels}${years.join('')}${tip}
      <rect class="hit" x="${L - 6}" y="0" width="${PW + 12}" height="${H}"/>
    </svg>`;
  };

  // ---------------------------------------------------------------- why
  const breakdown = (c: Causes, founded: number, change: number) => {
    const items = CAUSES.filter((x) => x.key !== 'unknown' || c.unknown).map((x) => ({ label: x.label, tip: x.tip, v: c[x.key] }));
    if (founded) items.push({ label: 'New towns on land you bought', tip: 'Towns that came with land bought during the period, at the size they were founded.', v: founded });
    const max = Math.max(1, ...items.map((i) => Math.abs(i.v)));
    const row = (i: (typeof items)[number]) => `<tr class="sub${i.v === 0 ? ' nil' : ''}" title="${escapeHtml(i.tip)}"><td>${i.label}</td><td class="num">${i.v === 0 ? '—' : signed(i.v)}</td>
      <td class="barcell"><div class="pop-div"><span class="half neg">${i.v < 0 ? `<span class="fin-bar exp" style="width:${((-i.v / max) * 100).toFixed(1)}%"></span>` : ''}</span><span class="half">${i.v > 0 ? `<span class="fin-bar inc" style="width:${((i.v / max) * 100).toFixed(1)}%"></span>` : ''}</span></div></td></tr>`;
    const total = change + founded;
    return `<table class="fin-table stmt"><tbody>${items.map(row).join('')}
      <tr class="net ${total < 0 ? 'neg' : ''}"><td>${total >= 0 ? 'Grown by' : 'Shrunk by'}</td><td class="num">${people(Math.abs(total))}</td><td></td></tr></tbody></table>`;
  };

  const explainer = () => `<ul class="pop-why">
    <li><b>Food.</b> A town fed at least 40% of what it eats starts to grow, up to ${(B.TOWN_GROWTH * 100).toFixed(1)}% a month when fully fed, and up to ${((B.TOWN_GROWTH + B.TOWN_GROWTH_SPARE) * 100).toFixed(1)}% with food to spare. Food comes from mills and packing plants in town, or by train to a station that serves it (fish count too).</li>
    <li><b>Gas and power</b> add up to ${(B.ENERGY_GROWTH * 100).toFixed(1)}% a month, the full amount only in a well-fed town.</li>
    <li><b>Jobs.</b> Busy plants in town, and the farms, mines and wells nearest it, need workers: a town with jobs open grows to fill them, by up to ${(B.JOB_GROWTH * 100).toFixed(1)}% a month in a town fed ${Math.round(B.JOB_FED_FULL * 100)}% of what it eats, a quarter of that in a hungry one.</li>
    <li><b>Steel</b> to build with adds up to ${(B.STEEL_GROWTH * 100).toFixed(1)}% a month, and a busy <b>theatre or arena</b> up to ${(B.VENUE_GROWTH_MAX * 100).toFixed(1)}%.</li>
    <li><b>People moving.</b> Without these, a town only wanders a few percent around its size.</li>
    <li>Growing towns send more passengers: a station's riders rise with its towns' growth over the year.</li>
  </ul>`;

  // ---------------------------------------------------------------- towns
  const head = (table: string, cols: { key: string; label: string; num?: boolean; tip?: string }[]) => `<tr>${cols.map((c) => {
    const s = sort[table], on = s.col === c.key;
    return `<th class="${c.num ? 'num' : ''}"${c.tip ? ` title="${c.tip}"` : ''}><button class="sort${on ? ' on' : ''}" data-sort="${table}:${c.key}" aria-sort="${on ? (s.desc ? 'descending' : 'ascending') : 'none'}">${c.label}${on ? (s.desc ? ' ▾' : ' ▴') : ''}</button></th>`;
  }).join('')}</tr>`;
  const val = (r: TownGrowth, col: string): number | string => {
    switch (col) {
      case 'name': return r.town.name;
      case 'stations': return r.stations.join(', ');
      case 'now': return r.now;
      case 'change': return r.change;
      case 'pct': return r.then > 0 ? r.change / r.then : 0;
      case 'fed': return r.fed;
      case 'rail': return r.railShare;
      default: return 0;
    }
  };
  const table = (id: string, rows: TownGrowth[]) => {
    if (!rows.length) return `<p class="muted small">${id === 'on' ? 'None yet. A passenger station near a town (the <b>Station</b> tool) puts it on your lines.' : 'Every town has a passenger station.'}</p>`;
    const s = sort[id];
    rows.sort((a, b) => {
      const x = val(a, s.col), y = val(b, s.col);
      const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
      return s.desc ? -c : c;
    });
    const cols = [
      { key: 'name', label: 'Town' },
      ...(id === 'on' ? [{ key: 'stations', label: 'Stations' }] : []),
      { key: 'now', label: 'People', num: true },
      { key: 'change', label: 'Change', num: true },
      { key: 'pct', label: '%', num: true },
      { key: 'fed', label: 'Fed', num: true, tip: 'How well fed it was on average: food eaten against what it needs' },
      { key: 'rail', label: 'By train', num: true, tip: 'The share of its food your trains brought' },
      { key: 'why', label: 'Main causes' },
    ];
    const pc = (v: number) => `${Math.round(v * 100)}%`;
    return `<div class="fin-scroll"><table class="fin-table pop-table">${head(id, cols)}
      ${rows.map((r) => {
        const why = r.isNew ? '<span class="muted">new town</span>' : mainCauses(r.causes).map((m) => `<span class="pop-cause ${m.v < 0 ? 'neg' : ''}">${m.label} ${signed(m.v)}</span>`).join('') || '<span class="muted">no change</span>';
        return `<tr><td><span class="pop-town" data-town="${r.town.id}" title="Show ${escapeHtml(r.town.name)} on the map">📍 ${escapeHtml(r.town.name)}</span>${r.town.port ? ' <em>port</em>' : ''}</td>${id === 'on' ? `<td class="pop-st">${escapeHtml(r.stations.join(', '))}</td>` : ''}
          <td class="num">${people(r.now)}</td><td class="num ${r.change < 0 ? 'neg' : ''}">${signed(r.change)}</td><td class="num ${r.change < 0 ? 'neg' : ''}">${r.isNew ? 'new' : pct(r.change, r.then)}</td>
          <td class="num">${r.fed ? pc(r.fed) : '–'}</td><td class="num">${r.railShare ? pc(r.railShare) : '–'}</td><td class="pop-causes">${why}</td></tr>`;
      }).join('')}
    </table></div>`;
  };

  // ---------------------------------------------------------------- interaction
  card.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const p = t.closest<HTMLElement>('[data-period]');
    if (p) { period = p.dataset.period as PopPeriod; render(); return; }
    const s = t.closest<HTMLElement>('[data-sort]');
    if (s) {
      const [table, col] = s.dataset.sort!.split(':');
      const cur = sort[table];
      sort[table] = cur.col === col ? { col, desc: !cur.desc } : { col, desc: col !== 'name' && col !== 'stations' };
      render();
      card.querySelector<HTMLElement>(`[data-sort="${table}:${col}"]`)?.focus();
      return;
    }
    const tw = t.closest<HTMLElement>('[data-town]');
    if (tw && start.onTown) { close(); start.onTown(Number(tw.dataset.town)); return; }
    if (t.closest('[data-act="close"]')) close();
  });
  card.addEventListener('pointermove', (e) => {
    const svg = (e.target as Element).closest?.('svg.popchart') as SVGSVGElement | null;
    let k: number | null = null;
    if (svg) {
      const r = svg.getBoundingClientRect();
      const vx = ((e.clientX - r.left) / r.width) * W;
      const n = Number(svg.dataset.n);
      const f = (vx - L) / PW;
      if (f >= -0.02 && f <= 1.02 && n > 1) k = Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))));
    }
    if (k !== hover) { hover = k; const c = card.querySelector('.fin-chart'); if (c) c.innerHTML = chart(); }
  });
  card.addEventListener('pointerleave', () => { if (hover !== null) { hover = null; const c = card.querySelector('.fin-chart'); if (c) c.innerHTML = chart(); } });
  render();
}
