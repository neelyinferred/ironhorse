import * as B from '../game/balance';

/**
 * Population over time for a town's info panel: one line, a dashed reference at the size the
 * town settles around, and a hover crosshair with a readout. Plain SVG markup, so it can live
 * inside the panel's HTML.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const CHART_SPAN = 120; // months shown (ten years)
const W = 268, H = 104;
const L = 40, R = 10, T = 10, Bm = 20; // plot margins
const PW = W - L - R, PH = H - T - Bm;

/** history[i] = population at the end of month i (i = 0 is the founding size, January of the start year). */
const label = (i: number) => (i === 0 ? `Jan ${B.START_YEAR}` : `${MONTHS[i % 12]} ${B.START_YEAR + Math.floor(i / 12)}`);
const short = (v: number) => (v >= 10000 ? `${(v / 1000).toFixed(0)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const pct = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;

/** First month shown, so that the visible window holds the most recent CHART_SPAN months. */
export const chartStart = (n: number) => Math.max(0, n - CHART_SPAN - 1);

export function popChartHtml(history: number[], base: number, hover: number | null): string {
  const n = history.length;
  const now = history[n - 1];
  const yearAgo = history[Math.max(0, n - 13)];
  const span = Math.min(12, n - 1);
  const change = span > 0 ? (now - yearAgo) / yearAgo : 0;
  const trend = span === 0 ? '' : `<span class="trend ${change > 0.002 ? 'up' : change < -0.002 ? 'down' : ''}">${change > 0.002 ? '&#9650;' : change < -0.002 ? '&#9660;' : '&#9644;'} ${pct(change)}</span> over the last ${span === 12 ? 'year' : span === 1 ? 'month' : span + ' months'}`;
  const head = `<div class="pop-head"><b>${now.toLocaleString('en-US')}</b> ${trend}</div>`;
  if (n < 2) return `${head}<p class="muted small">The population chart starts filling in at the end of this month.</p>`;

  const s0 = chartStart(n);
  const data = history.slice(s0);
  // Keep at least ±6% of the base in view, so a few percent of wander reads as small
  // and real growth (from industry) stands out.
  let lo = Math.min(base * 0.94, ...data), hi = Math.max(base * 1.06, ...data);
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const x = (i: number) => L + (data.length === 1 ? PW : (i / (data.length - 1)) * PW);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * PH;

  const line = data.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = [lo + pad, base, hi - pad];
  const grid = ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>
    <text class="axis" x="${L - 6}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${short(v)}</text>`).join('');
  const baseLine = `<line class="base" x1="${L}" x2="${W - R}" y1="${y(base).toFixed(1)}" y2="${y(base).toFixed(1)}"/>`;
  const xl = `<text class="axis" x="${L}" y="${H - 5}">${label(s0)}</text><text class="axis" x="${W - R}" y="${H - 5}" text-anchor="end">${label(s0 + data.length - 1)}</text>`;
  const last = data.length - 1;
  const endDot = `<circle class="dot" cx="${x(last).toFixed(1)}" cy="${y(data[last]).toFixed(1)}" r="4"/>`;

  let tip = '';
  if (hover !== null && hover >= s0 && hover < n) {
    const i = hover - s0, v = history[hover];
    const cx = x(i), cy = y(v);
    const text = `${label(hover)} · ${v.toLocaleString('en-US')} (${pct((v - base) / base)} vs base)`;
    const tw = text.length * 5.6 + 12;
    const tx = Math.min(Math.max(cx - tw / 2, L - 30), W - tw - 2);
    const ty = cy - T > 26 ? cy - 26 : cy + 10;
    tip = `<line class="cross" x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${T}" y2="${T + PH}"/>
      <circle class="dot hover" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5"/>
      <g class="tip"><rect x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" width="${tw.toFixed(1)}" height="17" rx="4"/>
      <text x="${(tx + 6).toFixed(1)}" y="${(ty + 12).toFixed(1)}">${text}</text></g>`;
  }
  const aria = `Population from ${label(s0)} to ${label(n - 1)}: ${data[0].toLocaleString('en-US')} to ${now.toLocaleString('en-US')}. Base size ${Math.round(base).toLocaleString('en-US')}.`;
  return `${head}
    <svg class="popchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}" data-start="${s0}" data-count="${data.length}" data-l="${L}" data-pw="${PW}" data-w="${W}">
      ${grid}${baseLine}<path class="line" d="${line}"/>${endDot}${xl}${tip}
      <rect class="hit" x="${L - 6}" y="0" width="${PW + 12}" height="${H}"/>
    </svg>
    <p class="muted small">Dashed line: the size the town settles around. Without industry it only wanders a few percent either side. New industries will make it grow.</p>`;
}

/** Month index under a pointer over the chart, or null. */
export function chartIndexAt(svg: SVGSVGElement, clientX: number): number | null {
  const r = svg.getBoundingClientRect();
  const d = svg.dataset;
  const start = Number(d.start), count = Number(d.count), l = Number(d.l), pw = Number(d.pw), w = Number(d.w);
  if (!count || !r.width) return null;
  const vx = ((clientX - r.left) / r.width) * w; // to viewBox units
  const f = (vx - l) / pw;
  const i = Math.round(Math.max(0, Math.min(1, f)) * (count - 1));
  return start + i;
}
