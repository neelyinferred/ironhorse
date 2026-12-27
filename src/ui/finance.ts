import { help, helpText } from './help';
import { el, fmtMoney } from '../core/util';
import type { Game } from '../game/game';
import * as B from '../game/balance';
import { UPKEEP, BUILD, PERIODS, addUp, monthsIn, type Period, type Totals, type UpkeepKey, type BuildKey } from '../game/finance';
import { escapeHtml } from './hud';

/**
 * The finance report: cash since the start with each month's income and expenses beneath it,
 * headline numbers, a statement of income and expenses, and where the money came from by
 * train, station and route, for the period picked in the tabs.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (i: number) => `${MONTHS[((i % 12) + 12) % 12]} ${B.START_YEAR + Math.floor(i / 12)}`;
const money = (v: number) => fmtMoney(v).replace('-', '−');
const short = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1000 ? `${s}$${(a / 1000).toFixed(a >= 1e4 ? 0 : 1)}k` : `${s}$${Math.round(a)}`;
};

// Chart geometry (viewBox units).
const W = 920, L = 64, R = 90, T = 14;
const CH = 150, GAP = 22, BH = 86, XB = 22; // cash panel, gap, bars panel, axis labels
const H = T + CH + GAP + BH + XB;
const PW = W - L - R;

type SortKey = { col: string; desc: boolean };

export function showFinance(root: HTMLElement, game: Game, onClose: () => void, start: { period?: Period; hover?: number; open?: boolean } = {}) {
  const wrap = el('div', 'save-overlay fin-overlay');
  const card = el('div', 'save-card fin-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Finances');
  wrap.appendChild(card);
  root.appendChild(wrap);
  let period: Period = start.period ?? 'year';
  let hover: number | null = start.hover ?? null;
  const openTrains = new Set<number>(start.open ? [...game.trains.keys()] : []); // trains shown split by load
  const sort: Record<string, SortKey> = { trains: { col: 'profit', desc: true }, stations: { col: 'fares', desc: true }, routes: { col: 'fares', desc: true }, industries: { col: 'profit', desc: true } };

  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); onClose(); };
  // While open, keys stay here (no tools or pausing behind the window); Esc or F closes it.
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape' || (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });

  const books = game.books;
  const stationName = (id: number) => books.stations[id]?.name ?? game.stations.get(id)?.name ?? 'A station';

  const render = () => {
    const tot = addUp(monthsIn(books, period));
    const plabel = PERIODS.find((p) => p.id === period)!.label.toLowerCase();
    const tabs = PERIODS.map((p) => `<button class="fin-tab${p.id === period ? ' on' : ''}" data-period="${p.id}" ${p.id === period ? 'aria-pressed="true"' : ''}>${p.label}</button>`).join('');
    card.innerHTML = `<button class="x" data-act="close" title="Close (Esc)">&times;</button>
      <h3>Finances <small>${escapeHtml(game.company)} &middot; ${game.dateLabel()}</small> ${help('finance')}</h3>
      <div class="fin-tabs" role="group" aria-label="Period">${tabs}</div>
      ${tiles(tot, plabel)}
      ${bank()}
      <div class="fin-chart">${chart()}</div>
      <div class="fin-grid">
        <section><h4>Income and expenses <small>${plabel}</small></h4>${statement(tot)}</section>
        <section><h4>Trains <small>${plabel}</small></h4>${trainTable(tot)}</section>
        <section><h4>Farms, plants and venues <small>${plabel}: what each sold, and its running costs and supplies</small></h4>${industryTable(tot)}</section>
        <section><h4>Stations <small>fares, half to where riders boarded and half to where they got off</small></h4>${stationTable(tot)}</section>
        <section><h4>Routes <small>fares between stations, either way</small></h4>${routeTable(tot)}</section>
      </div>
      ${rivalsSection(tot, plabel)}`;
  };

  // ---------------------------------------------------------------- headline tiles
  const tiles = (tot: Totals, plabel: string) => {
    const since = game.money - books.startCash;
    const best = [...tot.trains].filter(([, v]) => v.fares > 0).sort((a, b) => b[1].profit - a[1].profit)[0];
    const busy = [...tot.stations].sort((a, b) => b[1] - a[1])[0];
    const tile = (label: string, value: string, sub: string, cls = '') => `<div class="fin-tile ${cls}"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
    const worth = game.netWorth();
    return `<div class="fin-tiles">
      ${tile('Net worth', money(worth), `${short(game.assets())} owned${game.debt ? `, ${short(game.debt)} owed` : ''}`, worth < 0 ? 'neg' : '')}
      ${tile('Cash', money(game.money), `${since >= 0 ? '+' : '−'}${short(Math.abs(since)).replace('−', '')} since records began`)}
      ${tile(tot.profit >= 0 ? 'Profit' : 'Loss', money(Math.abs(tot.profit)), `${plabel}: ${short(tot.income)} in, ${short(tot.expenses)} out`, tot.profit < 0 ? 'neg' : '')}
      ${tile('Best train', best ? escapeHtml(books.trains[best[0]]?.name ?? 'A train') : '—', best ? `${money(best[1].profit)} profit ${plabel}` : `no fares ${plabel} yet`)}
      ${tile('Busiest station', busy ? escapeHtml(stationName(busy[0])) : '—', busy ? `${money(busy[1])} in fares ${plabel}` : `no fares ${plabel} yet`)}
    </div>`;
  };

  // ---------------------------------------------------------------- bank
  const bank = () => {
    const limit = game.creditLimit(), room = Math.max(0, limit - game.debt);
    const rate = game.interestRate(), monthly = Math.round((game.debt * rate) / 12);
    const step = B.LOAN_STEP, nextRate = game.interestRate(game.debt + step);
    const canBorrow = room >= step, canRepay = game.debt > 0 && game.money >= Math.min(step, game.debt);
    const owed = game.debt
      ? `<b>${money(game.debt)}</b> owed at ${(rate * 100).toFixed(1)}% (${money(monthly)}/mo)`
      : '<b>No debt</b>';
    const more = room > 0 ? `${money(room)} more available` : 'at the credit limit';
    const adj = B.startById(game.start)?.rate ?? 0;
    const adjNote = adj ? ` On this difficulty every rate is ${adj > 0 ? '+' : '−'}${Math.abs(adj * 100).toFixed(0)} point${Math.abs(adj) === 0.01 ? '' : 's'}.` : '';
    return `<div class="fin-bank" role="group" aria-label="Bank">
      <span class="fin-bank-label">Bank</span>
      <span title="The bank lends up to ${Math.round(B.CREDIT_SHARE * 100)}% of what the company owns (at least ${money(B.CREDIT_MIN)}). Interest runs from ${(B.RATE_MIN * 100).toFixed(0)}% to ${(B.RATE_MAX * 100).toFixed(0)}% a year, dearer the nearer the limit, and is paid monthly.${adjNote}">${owed} &middot; ${more} &middot; limit ${money(limit)}</span>
      <span class="fin-bank-btns">
        <button class="btn" data-act="borrow" ${canBorrow ? '' : 'disabled'} title="${canBorrow ? `The rate on all debt would be ${(nextRate * 100).toFixed(1)}%` : 'At the credit limit'}">Borrow ${short(step)}</button>
        <button class="btn" data-act="repay" ${canRepay ? '' : 'disabled'}>Repay ${short(Math.min(step, game.debt || step))}</button>
      </span>
    </div>${track()}`;
  };

  // Old track costs more to keep up; relaying it brings maintenance back down.
  const track = () => {
    const q = game.relayQuote();
    if (q.miles <= 0 && q.extra < 0.005) return '';
    const extra = `${Math.round(q.extra * 100)}%`;
    const what = q.miles > 0
      ? `<b>${q.miles.toFixed(0)} mi</b> of track is ${B.TRACK_WEAR_FROM}+ years old &middot; maintenance runs <b>${extra}</b> over new`
      : `Track maintenance runs <b>${extra}</b> over new`;
    const can = q.miles > 0 && game.money >= q.cost;
    return `<div class="fin-bank" role="group" aria-label="Track">
      <span class="fin-bank-label">Track</span>
      <span title="Track costs more to maintain each year after ${B.TRACK_WEAR_FROM} years. Relaying lays new rails and ties on the old bed, for ${Math.round(B.RELAY_SHARE * 100)}% of the price of new track.">${what} ${helpText('laying-track#wear', 'Why?')}</span>
      ${q.miles > 0 ? `<span class="fin-bank-btns"><button class="btn" data-act="relay" ${can ? '' : 'disabled'} title="${can ? 'Relay every stretch 10 or more years old' : 'Not enough money'}">Relay worn track &middot; ${short(q.cost)}</button></span>` : ''}
    </div>`;
  };

  // ---------------------------------------------------------------- chart
  // Cash at the end of each month (and now), with each month's income above zero and expenses below.
  const chart = () => {
    const first = books.first, open = books.open;
    const months = [...books.months, open];
    const dayFrac = (() => { const d = game.date(); const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return (d.getUTCDate() - 1) / dim; })();
    const pts: { x: number; v: number }[] = [{ x: first, v: books.startCash }];
    for (const m of books.months) pts.push({ x: m.i + 1, v: m.cash });
    pts.push({ x: open.i + dayFrac, v: game.money });
    // Net worth, for the months it was recorded.
    const wpts: { x: number; v: number }[] = books.months.filter((m) => m.worth !== undefined).map((m) => ({ x: m.i + 1, v: m.worth! }));
    wpts.push({ x: open.i + dayFrac, v: game.netWorth() });
    const x0 = first, x1 = Math.max(open.i + 1, first + 1);
    const X = (x: number) => L + ((x - x0) / (x1 - x0)) * PW;
    let lo = Math.min(0, ...pts.map((p) => p.v), ...wpts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v), ...wpts.map((p) => p.v));
    if (hi - lo < 1) hi = lo + 1;
    const pad = (hi - lo) * 0.08; hi += pad; if (lo < 0) lo -= pad;
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * CH;
    const ins = months.map((m) => m.fares + (m.freight ?? 0) + (m.goods ?? 0) + (m.tickets ?? 0) + (m.bonuses ?? 0) + m.sales);
    const outs = months.map((m) => Object.values(m.upkeep).reduce((a, b) => a + b, 0) + (m.interest ?? 0) + Object.values(m.build).reduce((a, b) => a + b, 0));
    // Scale to ordinary months: a big build (like the first month's) is cut off and labelled
    // rather than flattening every other bar.
    const sorted = [...ins, ...outs].filter((v) => v > 0).sort((a, b) => a - b);
    const typical = sorted.length ? sorted[Math.floor((sorted.length - 1) * 0.9)] : 1;
    const bmax = Math.max(1, Math.min(sorted[sorted.length - 1] ?? 1, typical * 1.25));
    const b0 = T + CH + GAP + BH / 2; // zero line of the bars
    const BY = (v: number) => b0 - (v / bmax) * (BH / 2 - 2);

    // Shade the months of the selected period.
    const sel = monthsIn(books, period);
    const shade = sel.length ? `<rect class="sel" x="${X(Math.min(...sel.map((m) => m.i))).toFixed(1)}" y="${T}" width="${(X(Math.max(...sel.map((m) => m.i)) + 1) - X(Math.min(...sel.map((m) => m.i)))).toFixed(1)}" height="${CH + GAP + BH}"/>` : '';

    const grid = [lo < 0 ? lo + pad : lo, (lo + hi) / 2, hi - pad].map((v) => `<line class="grid" x1="${L}" x2="${L + PW}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${short(v)}</text>`).join('');
    const zeroCash = lo < 0 ? `<line class="zero" x1="${L}" x2="${L + PW}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}"/>` : '';
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    const last = pts[pts.length - 1];
    const wline = wpts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    const wlast = wpts[wpts.length - 1];
    // End labels, nudged apart when the two lines end close together.
    let cy = Y(last.v) + 4, wy = Y(wlast.v) + 4;
    if (Math.abs(cy - wy) < 13) { const mid = (cy + wy) / 2, up = wy <= cy ? -1 : 1; wy = mid + up * 6.5; cy = mid - up * 6.5; }
    const cashLabel = `<text class="direct" x="${(X(last.x) + 8).toFixed(1)}" y="${cy.toFixed(1)}">Cash</text>
      <text class="direct" x="${(X(wlast.x) + 8).toFixed(1)}" y="${wy.toFixed(1)}">Net worth</text>`;

    const n = months.length;
    const slot = PW / (x1 - x0);
    const bw = Math.max(1.5, Math.min(18, slot / 2 - 1.5));
    const bars = months.map((m, k) => {
      const cx = X(m.i + 0.5);
      const hi1 = BY(Math.min(ins[k], bmax)), lo1 = BY(-Math.min(outs[k], bmax));
      const inc = ins[k] > 0 ? `<rect class="inc" x="${(cx - bw - 0.5).toFixed(1)}" y="${hi1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, b0 - hi1).toFixed(1)}" rx="${Math.min(2, bw / 3).toFixed(1)}"/>` : '';
      const exp = outs[k] > 0 ? `<rect class="exp" x="${(cx + 0.5).toFixed(1)}" y="${b0.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, lo1 - b0).toFixed(1)}" rx="${Math.min(2, bw / 3).toFixed(1)}"/>` : '';
      // Cut off: a break across the bar's end, and its value beside it.
      const cut = (x: number, y: number, v: number, up: boolean) => `<line class="cut" x1="${(x - 1).toFixed(1)}" x2="${(x + bw + 1).toFixed(1)}" y1="${(y + (up ? 5 : -5)).toFixed(1)}" y2="${(y + (up ? 3 : -7)).toFixed(1)}"/>
        <text class="axis" x="${(x + bw + 4).toFixed(1)}" y="${(y + (up ? 8 : -2)).toFixed(1)}">${short(up ? v : -v)}</text>`;
      const c1 = ins[k] > bmax ? cut(cx - bw - 0.5, hi1, ins[k], true) : '';
      const c2 = outs[k] > bmax ? cut(cx + 0.5, lo1, outs[k], false) : '';
      return inc + exp + c1 + c2;
    }).join('');
    const bAxis = `<line class="zero" x1="${L}" x2="${L + PW}" y1="${b0}" y2="${b0}"/>
      <text class="axis" x="${L - 8}" y="${(BY(bmax) + 3.5).toFixed(1)}" text-anchor="end">${short(bmax)}</text>
      <text class="axis" x="${L - 8}" y="${(b0 + 3.5).toFixed(1)}" text-anchor="end">$0</text>
      <text class="axis" x="${L - 8}" y="${(BY(-bmax) + 3.5).toFixed(1)}" text-anchor="end">−${short(bmax)}</text>`;
    // Year marks along the bottom.
    const years: string[] = [];
    const step = Math.max(1, Math.ceil((x1 - x0) / 12 / 10));
    for (let i = Math.ceil(x0 / 12) * 12; i <= x1; i += 12 * step) years.push(`<line class="tick" x1="${X(i).toFixed(1)}" x2="${X(i).toFixed(1)}" y1="${T + CH + GAP + BH}" y2="${T + CH + GAP + BH + 4}"/><text class="axis" x="${X(i).toFixed(1)}" y="${H - 5}" text-anchor="middle">${B.START_YEAR + i / 12}</text>`);
    if (!years.length) years.push(`<text class="axis" x="${L}" y="${H - 5}">${monthLabel(x0)}</text>`);
    const legend = `<g class="legend" transform="translate(${L + PW + 10}, ${T + CH + GAP + 10})">
      <rect class="inc" width="10" height="10" rx="2"/><text x="14" y="9">Income</text>
      <rect class="exp" y="${BH - 22}" width="10" height="10" rx="2"/><text x="14" y="${BH - 13}">Expenses</text></g>`;

    let tip = '';
    if (hover !== null) {
      const k = months.findIndex((m) => m.i === hover);
      if (k >= 0) {
        const m = months[k], isOpen = m === open;
        const cash = isOpen ? game.money : m.cash;
        const cx = X(m.i + 0.5);
        const rows = [
          `${monthLabel(m.i)}${isOpen ? ' (so far)' : ''}`,
          `Cash ${isOpen ? 'now' : 'at month end'}: ${money(cash)}`,
          ...(isOpen ? [`Net worth: ${money(game.netWorth())}`] : m.worth !== undefined ? [`Net worth: ${money(m.worth)}`] : []),
          ...((isOpen ? game.debt : m.debt ?? 0) > 0 ? [`Owed: ${money(isOpen ? game.debt : m.debt!)}`] : []),
          `Income: ${money(ins[k])}`,
          `Expenses: ${money(outs[k])}`,
          `${ins[k] - outs[k] >= 0 ? 'Profit' : 'Loss'}: ${money(Math.abs(ins[k] - outs[k]))}`,
        ];
        const tw = Math.max(...rows.map((r) => r.length)) * 6.3 + 16, th = rows.length * 15 + 10;
        const tx = cx + 12 + tw > W ? cx - 12 - tw : cx + 12;
        tip = `<rect class="hov" x="${(X(m.i)).toFixed(1)}" y="${T}" width="${(X(m.i + 1) - X(m.i)).toFixed(1)}" height="${CH + GAP + BH}"/>
          <g class="tip"><rect x="${tx.toFixed(1)}" y="${T + 4}" width="${tw.toFixed(1)}" height="${th}" rx="5"/>
          ${rows.map((r, j) => `<text x="${(tx + 8).toFixed(1)}" y="${T + 20 + j * 15}"${j === 0 ? ' class="b"' : ''}>${r}</text>`).join('')}</g>`;
      }
    }
    const aria = `Cash and net worth from ${monthLabel(x0)} (${money(books.startCash)}) to now (${money(game.money)}), with income and expenses for each of ${n} months.`;
    return `<svg class="finchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}" data-x0="${x0}" data-x1="${x1}">
      ${shade}${grid}${zeroCash}${wpts.length > 1 ? `<path class="worth" d="${wline}"/>` : ''}<path class="cash" d="${line}"/>
      <circle class="dot" cx="${X(last.x).toFixed(1)}" cy="${Y(last.v).toFixed(1)}" r="4"/>${cashLabel}
      ${bAxis}${bars}${years.join('')}${legend}${tip}
      <rect class="hit" x="${L}" y="0" width="${PW}" height="${H}"/>
    </svg>`;
  };

  // ---------------------------------------------------------------- statement
  const bar = (v: number, max: number, cls = 'inc') => `<span class="fin-bar ${cls}" style="width:${max > 0 ? Math.max(0, Math.min(100, (Math.abs(v) / max) * 100)).toFixed(1) : 0}%"></span>`;
  const statement = (tot: Totals) => {
    const row = (label: string, v: number, max: number, cls: string, sub = true) =>
      `<tr class="${sub ? 'sub' : ''}${v === 0 ? ' nil' : ''}"><td>${label}</td><td class="num">${v === 0 ? '—' : money(v)}</td><td class="barcell">${v ? bar(v, max, cls) : ''}</td></tr>`;
    const total = (label: string, v: number) => `<tr class="total"><td>${label}</td><td class="num">${money(v)}</td><td></td></tr>`;
    const up = (Object.keys(UPKEEP) as UpkeepKey[]).map((k) => row(UPKEEP[k], tot.upkeep[k], tot.expenses, 'exp')).join('');
    const bu = (Object.keys(BUILD) as BuildKey[]).map((k) => row(BUILD[k], tot.build[k], tot.expenses, 'exp')).join('');
    return `<table class="fin-table stmt">
      <tbody><tr class="head"><td colspan="3">Income</td></tr>
        ${row('Fares', tot.fares, tot.income, 'inc')}${tot.freight ? row('Freight', tot.freight, tot.income, 'inc') : ''}${tot.own ? row('Sold by your farms and plants', tot.own, tot.income, 'inc') : ''}${tot.goods - tot.own ? row(tot.own ? 'Freight sold off in town' : 'Goods sold', tot.goods - tot.own, tot.income, 'inc') : ''}${tot.tickets ? row('Theatre and arena tickets', tot.tickets, tot.income, 'inc') : ''}${tot.bonuses ? row('Order bonuses', tot.bonuses, tot.income, 'inc') : ''}${row('Sales and salvage', tot.sales, tot.income, 'inc')}${total('Total income', tot.income)}</tbody>
      <tbody><tr class="head"><td colspan="3">Running costs</td></tr>${up}${row('Interest on loans', tot.interest, tot.expenses, 'exp')}${total('Total running costs', tot.running)}</tbody>
      <tbody><tr class="head"><td colspan="3">Building and buying</td></tr>${bu}${total('Total building and buying', tot.construction)}</tbody>
      <tbody><tr class="net ${tot.profit < 0 ? 'neg' : ''}"><td>${tot.profit >= 0 ? 'Net profit' : 'Net loss'}</td><td class="num">${money(Math.abs(tot.profit))}</td><td></td></tr></tbody>
      ${tot.borrowed || tot.repaid ? `<tbody><tr class="head"><td colspan="3">Loans <small>(not income or expenses)</small></td></tr>
        ${row('Borrowed', tot.borrowed, Math.max(tot.borrowed, tot.repaid), 'inc')}${row('Repaid', tot.repaid, Math.max(tot.borrowed, tot.repaid), 'exp')}</tbody>` : ''}
    </table>`;
  };

  // ---------------------------------------------------------------- sortable tables
  const head = (table: string, cols: { key: string; label: string; num?: boolean }[]) => `<tr>${cols.map((c) => {
    const s = sort[table], on = s.col === c.key;
    return `<th class="${c.num ? 'num' : ''}"><button class="sort${on ? ' on' : ''}" data-sort="${table}:${c.key}" aria-sort="${on ? (s.desc ? 'descending' : 'ascending') : 'none'}">${c.label}${on ? (s.desc ? ' ▾' : ' ▴') : ''}</button></th>`;
  }).join('')}<th></th></tr>`;
  const order = <T,>(rows: T[], table: string, get: (r: T, col: string) => number | string) => {
    const s = sort[table];
    return rows.sort((a, b) => {
      const x = get(a, s.col), y = get(b, s.col);
      const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
      return s.desc ? -c : c;
    });
  };
  const empty = (what: string) => `<p class="muted small">No ${what} in this period.</p>`;

  /** A train's cars by what they carry: an icon each, with how many in brackets. */
  const cars = (consist: string[]) => {
    const groups = B.carGroups(consist);
    if (!groups.length) return '';
    const tip = groups.map((g) => `${g.n} × ${B.carById(g.id).name.toLowerCase()}`).join(', ');
    return `<span class="fin-cars" title="${escapeHtml(tip)}">${groups.map((g) => `<span>${B.carIcon(g.id)}<small>(${g.n})</small></span>`).join('')}</span>`;
  };

  /** A train's loads: 'pax' (passengers) or a cargo, with its icon and name. */
  const loadLabel = (k: string) => (k === 'empty' ? '◌ Empty boxcars, hoppers and gondolas' : k === 'pax' ? `${B.PAX_ICON} Passengers` : B.CARGO[k as B.Cargo] ? `${B.CARGO[k as B.Cargo].icon} ${B.CARGO[k as B.Cargo].name}` : k);
  const trainTable = (tot: Totals) => {
    const rows = [...tot.trains].map(([id, v]) => ({ id, name: books.trains[id]?.name ?? 'A train', sold: !!books.trains[id]?.sold || !game.trains.has(id), cars: game.trains.get(id)?.consist ?? books.trains[id]?.consist ?? [], loaded: v.miles > 0 ? v.full / v.miles : -1, ...v }));
    if (!rows.length) return empty('train income or running costs');
    const max = Math.max(...rows.map((r) => Math.abs(r.profit)));
    order(rows, 'trains', (r, c) => (c === 'name' ? r.name : c === 'cars' ? B.carGroups(r.cars).map((g) => g.id).join() : (r as never)[c]));
    return `<div class="fin-scroll"><table class="fin-table">${head('trains', [{ key: 'name', label: 'Train' }, { key: 'cars', label: 'Cars' }, { key: 'loaded', label: 'Loaded', num: true }, { key: 'fares', label: 'Fares', num: true }, { key: 'upkeep', label: 'Running costs', num: true }, { key: 'profit', label: 'Profit', num: true }])}
      ${rows.map((r) => {
        // More than one kind of load: click to see what each earned and cost.
        const loads = [...r.by].sort((a, b) => b[1].profit - a[1].profit);
        const split = loads.length > 1, isOpen = split && openTrains.has(r.id);
        const pm = (v: number) => (v < 0 ? '−' + money(-v).replace('−', '') : money(v));
        const main = `<tr class="${r.sold ? 'gone' : ''} ${split ? 'split' : ''} ${isOpen ? 'open' : ''}" ${split ? `data-train="${r.id}" title="${isOpen ? 'Hide' : 'Show'} what each kind of car earned"` : ''}><td>${split ? `<span class="caret">${isOpen ? '▾' : '▸'}</span>` : ''}${escapeHtml(r.name)}${r.sold ? ' <em>sold</em>' : ''}</td><td class="cars">${cars(r.cars)}</td><td class="num ${r.loaded >= 0 && r.loaded < 0.35 ? 'neg' : ''}" title="Car-miles run loaded">${r.loaded >= 0 ? Math.round(r.loaded * 100) + '%' : '–'}</td><td class="num">${money(r.fares)}</td><td class="num">${money(r.upkeep)}</td>
        <td class="num ${r.profit < 0 ? 'neg' : ''}">${pm(r.profit)}</td><td class="barcell">${bar(r.profit, max, r.profit < 0 ? 'exp' : 'inc')}${r.profit < 0 ? '<span class="loss">loss</span>' : ''}</td></tr>`;
        if (!isOpen) return main;
        return main + loads.map(([k, l]) => `<tr class="sub"><td>${loadLabel(k)}</td><td></td><td></td><td class="num">${money(l.fares)}</td><td class="num">${money(l.upkeep)}</td>
          <td class="num ${l.profit < 0 ? 'neg' : ''}">${pm(l.profit)}</td><td class="barcell">${bar(l.profit, max, l.profit < 0 ? 'exp' : 'inc')}</td></tr>`).join('');
      }).join('')}
    </table></div>`;
  };

  const industryTable = (tot: Totals) => {
    if (!game.industries.size && !tot.industries.size) return '<p class="muted small">You don\'t own any farms, plants or venues yet. Build one with the <b>Industry</b> tool: it sells what it makes, and gives your trains freight to carry.</p>';
    // Income and costs count raw goods your farms sent your plants: a sale for one, a cost for the other.
    const rows = [...tot.industries].map(([id, v]) => ({ id, name: books.industries?.[id]?.name ?? 'An industry', gone: !!books.industries?.[id]?.gone || !game.industries.has(id),
      ...v, income: v.income + v.sold, costs: v.costs + v.bought, cash: { income: v.income, costs: v.costs } }));
    const traded = rows.reduce((a, r) => a + r.sold, 0);
    if (!rows.length) return empty('income or costs from farms, plants or venues');
    const max = Math.max(...rows.map((r) => Math.abs(r.profit)));
    const pm = (v: number) => (v < 0 ? '−' + money(-v).replace('−', '') : money(v));
    order(rows, 'industries', (r, c) => (c === 'name' ? r.name : (r as never)[c]));
    return `<div class="fin-scroll"><table class="fin-table">${head('industries', [{ key: 'name', label: 'Industry' }, { key: 'income', label: 'Income', num: true }, { key: 'costs', label: 'Costs', num: true }, { key: 'profit', label: 'Profit', num: true }])}
      ${rows.map((r) => `<tr class="${r.gone ? 'gone' : ''}"><td>${escapeHtml(r.name)}${r.gone ? ' <em>demolished</em>' : ''}</td><td class="num"${r.sold > 0.5 ? ` title="${escapeHtml(`${money(r.cash.income)} sold · ${money(r.sold)} sent to your plants`)}"` : ''}>${money(r.income)}</td><td class="num"${r.bought > 0.5 ? ` title="${escapeHtml(`${money(r.cash.costs)} running costs and supplies bought · ${money(r.bought)} from your farms`)}"` : ''}>${money(r.costs)}</td>
        <td class="num ${r.profit < 0 ? 'neg' : ''}">${pm(r.profit)}</td><td class="barcell">${bar(r.profit, max, r.profit < 0 ? 'exp' : 'inc')}${r.profit < 0 ? '<span class="loss">loss</span>' : ''}</td></tr>`).join('')}
    </table></div>${traded > 0.5 ? `<p class="muted small">Includes ${money(traded)} of grain, cattle, fish, coal and timber your farms sent your own plants, at the usual price: income for the farm, a supply cost for the plant. No money changes hands, so it cancels out in the totals; it shows what each one earns of the whole.</p>` : ''}`;
  };

  const stationTable = (tot: Totals) => {
    const rows = [...tot.stations].map(([id, fares]) => ({ id, name: stationName(id), gone: !!books.stations[id]?.gone || !game.stations.has(id), fares }));
    if (!rows.length) return empty('fares');
    const max = Math.max(...rows.map((r) => r.fares));
    order(rows, 'stations', (r, c) => (c === 'name' ? r.name : r.fares));
    return `<div class="fin-scroll"><table class="fin-table">${head('stations', [{ key: 'name', label: 'Station' }, { key: 'fares', label: 'Fares', num: true }])}
      ${rows.map((r) => `<tr class="${r.gone ? 'gone' : ''}"><td>${escapeHtml(r.name)}${r.gone ? ' <em>demolished</em>' : ''}</td><td class="num">${money(r.fares)}</td><td class="barcell">${bar(r.fares, max)}</td></tr>`).join('')}
    </table></div>`;
  };

  const routeTable = (tot: Totals) => {
    const rows = [...tot.routes].map(([k, fares]) => {
      const [a, b] = k.split('-');
      const name = a === '?' ? `Earlier riders → ${stationName(+b)}` : `${stationName(+a)} ↔ ${stationName(+b)}`;
      const gone = [a, b].some((s) => s !== '?' && (!!books.stations[+s]?.gone || !game.stations.has(+s)));
      return { k, name, gone, fares };
    });
    if (!rows.length) return empty('fares');
    const max = Math.max(...rows.map((r) => r.fares));
    order(rows, 'routes', (r, c) => (c === 'name' ? r.name : r.fares));
    return `<div class="fin-scroll"><table class="fin-table">${head('routes', [{ key: 'name', label: 'Route' }, { key: 'fares', label: 'Fares', num: true }])}
      ${rows.map((r) => `<tr class="${r.gone ? 'gone' : ''}"><td>${escapeHtml(r.name)}</td><td class="num">${money(r.fares)}</td><td class="barcell">${bar(r.fares, max)}</td></tr>`).join('')}
    </table></div>`;
  };

  // ---------------------------------------------------------------- rivals
  /** You against each rival railroad over the period: takings, running costs, profit, and what each owns. */
  const rivalsSection = (tot: Totals, plabel: string) => {
    const R = game.rivals;
    if (!R.list.length) return '';
    const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    type Row = { name: string; color: string; you?: boolean; bust?: boolean; takings: number; running: number; built: number; cash: number; worth: number; miles: number; stations: number; trains: number };
    const rows: Row[] = [{
      name: game.company, color: 'var(--green)', you: true,
      takings: tot.income - tot.sales, running: sum(tot.upkeep), built: tot.construction,
      cash: game.money - game.debt, worth: game.netWorth(),
      miles: [...game.net.edges.values()].reduce((a, e) => a + e.len, 0), stations: game.stations.size, trains: game.trains.size,
    }];
    for (const r of R.list) {
      const ms = R.monthsIn(r, period);
      rows.push({
        name: r.name, color: hex(r.color), bust: r.bust !== undefined,
        takings: ms.reduce((a, m) => a + m.fares + m.freight + m.goods, 0), running: ms.reduce((a, m) => a + m.upkeep, 0), built: ms.reduce((a, m) => a + m.build, 0),
        cash: r.cash, worth: R.netWorth(r), miles: R.miles(r), stations: r.stations.size, trains: r.trains.size,
      });
    }
    const max = Math.max(1, ...rows.map((r) => Math.abs(r.takings - r.running)));
    const best = rows.reduce((a, b) => (b.worth > a.worth ? b : a));
    const body = rows.map((r) => {
      const profit = r.takings - r.running;
      return `<tr class="${r.you ? 'rv-you' : ''}">
        <td><span class="rv-dot" style="background:${r.color}"></span>${escapeHtml(r.name)}${r.you ? ' <small>(you)</small>' : ''}${r.bust ? ' <small class="neg">bust</small>' : ''}${r === best && rows.length > 1 ? ' <small title="Worth the most">&#9733;</small>' : ''}</td>
        <td class="num">${money(r.takings)}</td><td class="num">${money(r.running)}</td>
        <td class="num ${profit < 0 ? 'neg' : ''}">${money(profit)}</td><td class="barcell">${bar(profit, max, profit < 0 ? "exp" : "inc")}</td>
        <td class="num">${money(r.built)}</td>
        <td class="num ${r.cash < 0 ? 'neg' : ''}">${money(r.cash)}</td><td class="num ${r.worth < 0 ? 'neg' : ''}">${money(r.worth)}</td>
        <td class="num">${Math.round(r.miles)} mi</td><td class="num">${r.stations}</td><td class="num">${r.trains}</td></tr>`;
    }).join('');
    return `<section class="fin-rivals"><h4>Rival railroads <small>${plabel}: takings and running costs; cash and worth now</small> ${help('rivals')}</h4>
      <div class="fin-scroll"><table class="fin-table">
        <tr><th>Company</th><th class="num">Takings</th><th class="num">Running costs</th><th class="num">Profit</th><th></th><th class="num">Spent building</th><th class="num">Cash, less debt</th><th class="num">Net worth</th><th class="num">Track</th><th class="num">Stations</th><th class="num">Trains</th></tr>
        ${body}
      </table></div>
      <p class="muted small">Profit here is takings less running costs, before building and interest. Your takings include fares, freight, goods your farms and plants sold and show tickets.</p>
    </section>`;
  };

  // ---------------------------------------------------------------- interaction
  card.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const tr = t.closest<HTMLElement>('[data-train]');
    if (tr) { const id = Number(tr.dataset.train); if (!openTrains.delete(id)) openTrains.add(id); render(); return; }
    const p = t.closest<HTMLElement>('[data-period]');
    if (p) { period = p.dataset.period as Period; render(); return; }
    const s = t.closest<HTMLElement>('[data-sort]');
    if (s) {
      const [table, col] = s.dataset.sort!.split(':');
      const cur = sort[table];
      sort[table] = cur.col === col ? { col, desc: !cur.desc } : { col, desc: col !== 'name' };
      render();
      card.querySelector<HTMLElement>(`[data-sort="${table}:${col}"]`)?.focus();
      return;
    }
    if (t.closest('[data-act="close"]')) close();
    const act = t.closest<HTMLElement>('[data-act="borrow"], [data-act="repay"], [data-act="relay"]')?.dataset.act;
    if (act) { if (act === 'borrow') game.borrow(); else if (act === 'relay') game.relayTrack(); else game.repay(); render(); card.querySelector<HTMLElement>(`[data-act="${act}"]`)?.focus(); }
  });
  // Hover readout: the month under the pointer.
  card.addEventListener('pointermove', (e) => {
    const svg = (e.target as Element).closest?.('svg.finchart') as SVGSVGElement | null;
    let m: number | null = null;
    if (svg) {
      const r = svg.getBoundingClientRect();
      const vx = ((e.clientX - r.left) / r.width) * W;
      const x0 = Number(svg.dataset.x0), x1 = Number(svg.dataset.x1);
      const f = (vx - L) / PW;
      if (f >= 0 && f <= 1) m = Math.min(books.open.i, Math.floor(x0 + f * (x1 - x0)));
    }
    if (m !== hover) { hover = m; const c = card.querySelector('.fin-chart'); if (c) c.innerHTML = chart(); }
  });
  card.addEventListener('pointerleave', () => { if (hover !== null) { hover = null; const c = card.querySelector('.fin-chart'); if (c) c.innerHTML = chart(); } });
  render();
}
