import { help } from './help';
import { el, fmtMoney } from '../core/util';
import type { Game } from '../game/game';
import type { Rival } from '../game/rivals';
import * as B from '../game/balance';
import { escapeHtml } from './hud';

/**
 * The Rivals report: found a new rival railroad, see how each one is doing (money, lines, the
 * towns it fights you for), and buy one out. The clock holds while it is open.
 */

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const pct = (v: number) => `${Math.round(v * 100)}%`;
const money = (v: number) => (v < 0 ? '−' : '') + fmtMoney(Math.abs(v));

/** How each difficulty's rivals behave, in a few words. */
const TEMPER: Record<string, string> = {
  easy: 'timid: they mostly keep to towns you don\u2019t serve, rarely cut fares, and grow slowly',
  normal: 'businesslike: they go wherever the travellers are, your towns included, and sometimes cut fares',
  hard: 'pushy: they seek out your towns, cut fares readily, and expand quickly',
  tycoon: 'ruthless: they go straight for your best towns, start fare wars at once, and expand fast',
};

export function showRivals(root: HTMLElement, game: Game, onClose: () => void, opts: { onTown?: (id: number) => void; onRival?: (id: number) => void } = {}) {
  const wrap = el('div', 'save-overlay fin-overlay');
  const card = el('div', 'save-card fin-card rivals-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Rival railroads');
  wrap.appendChild(card);
  root.appendChild(wrap);

  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); onClose(); };
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });

  const R = game.rivals;
  const style = B.rivalStyle(game.start);
  const diff = B.startById(game.start)?.name ?? 'Normal';
  const townName = (id: number) => game.world.towns[id - 1]?.name ?? '?';

  /** Towns you serve with passengers that a rival also has a station in. */
  const contested = () => {
    const mine = new Set<number>();
    for (const s of game.stations.values()) if (!s.freight) for (const t of s.towns) mine.add(t);
    const out: { town: number; mine: number; rivals: { rival: Rival; share: number }[] }[] = [];
    for (const [town] of R.rivalTowns()) {
      if (!mine.has(town)) continue;
      const c = R.contest(town);
      if (c) out.push({ town, mine: c.player, rivals: c.rivals });
    }
    return out.sort((a, b) => a.mine - b.mine);
  };

  const status = (r: Rival) => {
    if (r.bust !== undefined) {
      const left = Math.max(0, Math.ceil(B.SALE_MONTHS - (game.day - r.bust) / 30.4));
      return `<span class="rv-bust">Bust</span> <small>for sale: torn up in ${left} month${left === 1 ? '' : 's'}</small>`;
    }
    if (r.red > 0) return `<span class="neg">In trouble</span> <small>${r.red} month${r.red === 1 ? '' : 's'} deep in debt</small>`;
    if (r.cash < 0) return '<span class="neg">In debt</span>';
    if (r.stations.size >= style.stations) return 'Settled <small>no more new lines</small>';
    return r.history.length < 2 ? 'Starting out' : 'Growing';
  };

  const render = () => {
    const con = contested();
    const full = R.list.length >= B.MAX_RIVALS;
    const takings = R.list.reduce((a, r) => a + R.yearTakings(r), 0);
    const big = [...R.list].sort((a, b) => R.yearTakings(b) - R.yearTakings(a))[0];
    const avgShare = con.length ? con.reduce((a, c) => a + c.mine, 0) / con.length : 1;
    const tile = (label: string, value: string, sub: string, cls = '') => `<div class="fin-tile ${cls}"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
    card.innerHTML = `<button class="x" data-act="close" title="Close (Esc)">&times;</button>
      <h3>Rival railroads <small>${escapeHtml(game.world.name)} &middot; ${game.dateLabel()}</small> ${help('rivals')}</h3>
      <div class="rv-found">
        <p>On <b>${diff}</b>, rivals are ${TEMPER[game.start ?? 'normal'] ?? TEMPER.normal}. Each starts with ${fmtMoney(style.cash)} and grows to at most ${style.stations} stations.</p>
        <button class="btn" data-act="add" ${full ? 'disabled' : ''}>${full ? `${B.MAX_RIVALS} rivals: no room for more` : '+ Found a rival railroad'}</button>
      </div>
      <div class="fin-tiles">
        ${tile('Rivals', `${R.list.length} <small>of ${B.MAX_RIVALS}</small>`, R.list.length ? `${R.active.length} running` : 'none yet')}
        ${tile('Towns contested', String(con.length), con.length ? 'of the towns your passenger trains serve' : 'none of your towns yet')}
        ${tile('Your share there', con.length ? pct(avgShare) : '—', con.length ? 'of the travellers, on average' : 'every traveller is yours', con.length && avgShare < 0.5 ? 'neg' : '')}
        ${tile('Rivals\u2019 takings', fmtMoney(takings), 'fares and freight, last 12 months')}
        ${tile('Biggest rival', big ? `<span style="color:${hex(big.color)}">\u25A0</span> ${escapeHtml(big.short)}` : '—', big ? `${fmtMoney(R.yearTakings(big))} taken, ${big.stations.size} stations` : 'none yet')}
      </div>
      <section class="pop-wide"><h4>The companies</h4>${R.list.length ? table() : '<p class="muted">No rivals yet. Found one to see how you fare against the competition.</p>'}</section>
      ${con.length ? `<section class="pop-wide"><h4>Contested towns <small>who carries their travellers</small></h4>${towns(con)}</section>` : ''}
      <section class="pop-wide rv-how"><h4>Competing ${help('rivals#compete')}</h4>
        <ul>
          <li><b>Travellers</b> pick between railroads by how many trains call, how fast and punctual they are, and the fare. Run more, faster trains to win them back; cut the fare at a station (in its panel) as a last resort.</li>
          <li><b>Goods</b> stay with whoever owns the farm, mine or plant: a rival may haul from your farm, but it pays you for the goods. You pay it for goods from its own.</li>
          <li><b>Crossings</b>: your track may cross a rival line (it bridges over you), but not run alongside it or through its stations.</li>
          <li><b>Buying out</b> a rival gets you its track, stations, trains and industries. A bust one goes cheap.</li>
        </ul>
      </section>`;
  };

  const table = () => {
    const rows = R.list.map((r) => {
      const price = R.buyoutPrice(r);
      const afford = price <= game.money;
      const profit = R.yearProfit(r);
      return `<tr>
        <td><button class="rv-name" data-rival="${r.id}" title="Show its line on the map"><i style="background:${hex(r.color)}"></i>${escapeHtml(r.name)}</button><small>founded ${B.START_YEAR + Math.floor(r.founded / 365)}</small></td>
        <td>${status(r)}</td>
        <td class="num ${r.cash < 0 ? 'neg' : ''}">${money(r.cash)}</td>
        <td class="num">${fmtMoney(R.yearTakings(r))}</td>
        <td class="num ${profit < 0 ? 'neg' : ''}">${r.history.length ? money(profit) : '—'}</td>
        <td class="num">${r.lines.length} / ${r.stations.size} / ${r.trains.size}</td>
        <td class="num">${fmtMoney(price)}<br><button class="btn small" data-buy="${r.id}" ${afford ? '' : 'disabled'} title="${afford ? `Buy ${escapeHtml(r.name)}: its track, stations, trains and industries become yours` : 'Not enough money'}">Buy out</button></td>
      </tr>`;
    }).join('');
    return `<div class="fin-scroll"><table class="fin-table rv-table">
      <tr><th>Company</th><th>Status</th><th class="num">Cash</th><th class="num">Takings <small>12 mo</small></th><th class="num">Profit <small>12 mo</small></th><th class="num">Lines / stations / trains</th><th class="num">Price</th></tr>
      ${rows}</table></div>`;
  };

  const towns = (con: ReturnType<typeof contested>) => {
    const rows = con.map((c) => {
      const bar = `<span class="rv-bar"><i style="width:${pct(c.mine)};background:var(--green)"></i>${c.rivals.map((x) => `<i style="width:${pct(x.share)};background:${hex(x.rival.color)}"></i>`).join('')}</span>`;
      const cut = [...game.stations.values()].find((s) => !s.freight && s.towns.includes(c.town) && (s.fare ?? 0) > 0);
      const theirs = c.rivals.map((x) => {
        const st = [...x.rival.stations.values()].find((s) => s.towns.includes(c.town));
        const fare = st && st.fare ? ` <small class="neg">fares −${Math.round((1 - B.FARE_LEVELS[st.fare]) * 100)}%</small>` : '';
        return `<span class="rv-chip"><i style="background:${hex(x.rival.color)}"></i>${escapeHtml(x.rival.short)} ${pct(x.share)}${fare}</span>`;
      }).join(' ');
      return `<tr><td><button class="rv-town" data-town="${c.town}">${escapeHtml(townName(c.town))}</button></td><td>${bar}</td><td class="num ${c.mine < 0.5 ? 'neg' : ''}">${pct(c.mine)}${cut ? ` <small>fares −${Math.round((1 - B.FARE_LEVELS[cut.fare!]) * 100)}%</small>` : ''}</td><td>${theirs}</td></tr>`;
    }).join('');
    return `<div class="fin-scroll"><table class="fin-table rv-table"><tr><th>Town</th><th>Share</th><th class="num">Yours</th><th>Theirs</th></tr>${rows}</table></div>`;
  };

  card.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-act="close"]')) { close(); return; }
    if (t.closest('[data-act="add"]')) { R.add(); render(); return; }
    const buy = t.closest<HTMLElement>('[data-buy]');
    if (buy) {
      const r = R.get(Number(buy.dataset.buy));
      if (!r) return;
      const price = R.buyoutPrice(r);
      if (!confirm(`Buy out ${r.name} for ${fmtMoney(price)}? Its ${r.stations.size} stations, ${r.trains.size} trains, track and industries become yours.`)) return;
      R.buyout(r.id);
      render();
      return;
    }
    const town = t.closest<HTMLElement>('[data-town]');
    if (town && opts.onTown) { const id = Number(town.dataset.town); close(); opts.onTown(id); return; }
    const rv = t.closest<HTMLElement>('[data-rival]');
    if (rv && opts.onRival) { const id = Number(rv.dataset.rival); close(); opts.onRival(id); }
  });

  render();
}
