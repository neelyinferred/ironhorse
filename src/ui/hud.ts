import * as B from '../game/balance';
import { LANDS, RESOURCES } from '../world/land';
import type { Game } from '../game/game';
import { el, fmtMoney } from '../core/util';

export type Tool = 'inspect' | 'track' | 'station' | 'double' | 'crossover' | 'bulldoze' | 'route';

export const TOOLS: { id: Tool; label: string; key: string; icon: string; hint: string }[] = [
  { id: 'inspect', label: 'Inspect', key: '1', icon: '&#9906;', hint: 'Click a train, station or town for details. Drag to pan, right-drag to rotate, scroll to zoom. WASD / QE also work.' },
  { id: 'track', label: 'Lay Track', key: '2', icon: '&#9552;', hint: 'Click to start, click again to lay a section. Keep clicking to continue. Right-click or Esc to stop. Start on existing track to branch off.' },
  { id: 'station', label: 'Station', key: '3', icon: '&#8962;', hint: 'Click on your track near a town. The circle shows which towns the station will serve.' },
  { id: 'double', label: 'Double Track', key: '4', icon: '&#8214;', hint: 'Click a single-track section to lay a second track beside it. Trains keep right, so they pass each other anywhere along it. Stations on double track get two platforms and crossovers at each end.' },
  { id: 'crossover', label: 'Crossover', key: '5', icon: '&#10799;', hint: 'Click double track to add a crossover with a signal each way. It splits a long stretch into sections, so trains following each other can run closer together.' },
  { id: 'bulldoze', label: 'Bulldoze', key: '6', icon: '&#10006;', hint: 'Click a track section, station or crossover to remove it (half the cost refunded).' },
];

/** Static DOM chrome: top bar, toolbar, side panel, hints, toasts, tooltip. */
export class Hud {
  root = el('div', 'hud');
  private money = el('div', 'stat money');
  private date = el('div', 'stat date');
  /** Shown under the balance while it is below zero: the way to the bank. */
  private overdrawn = el('button', 'money-note');
  private speedBtns: HTMLButtonElement[] = [];
  private toolBtns = new Map<Tool, HTMLButtonElement>();
  panel = el('div', 'panel');
  private hint = el('div', 'hint');
  private toasts = el('div', 'toasts');
  private tip = el('div', 'tooltip');
  onTool: (t: Tool) => void = () => {};
  onTrains: () => void = () => {};
  onSaves: () => void = () => {};
  onFinance: () => void = () => {};
  panelPressed = false;

  constructor(private game: Game, parent: HTMLElement) {
    const bar = el('div', 'topbar');
    const title = el('div', 'title', `<b>${escapeHtml(game.company)}</b><span>${escapeHtml(game.world.name)}</span>`);
    const speed = el('div', 'speed');
    const speeds: [string, number][] = [['&#10074;&#10074;', 0], ['1&times;', 1], ['2&times;', 2], ['4&times;', 4]];
    for (const [label, s] of speeds) {
      const b = el('button', 'btn small', label);
      b.title = s === 0 ? 'Pause (Space)' : `Speed ${s}x`;
      b.onclick = () => this.setSpeed(s);
      speed.appendChild(b);
      this.speedBtns.push(b);
    }
    const saveBtn = el('button', 'btn small', 'Save');
    saveBtn.title = 'Save or load a game (Ctrl+S)';
    saveBtn.onclick = () => this.onSaves();
    const menuBtn = el('button', 'btn small', 'Menu');
    menuBtn.onclick = () => { if (confirm('Leave this game and return to the main menu? Anything since your last save is lost.')) location.reload(); };
    this.money.setAttribute('role', 'button');
    this.money.tabIndex = 0;
    this.money.onclick = () => this.onFinance();
    this.money.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.onFinance(); } };
    const moneyBox = el('div', 'money-box');
    this.overdrawn.hidden = true;
    this.overdrawn.onclick = () => this.onFinance();
    moneyBox.append(this.money, this.overdrawn);
    bar.append(title, moneyBox, this.date, speed, saveBtn, menuBtn);

    const toolbar = el('div', 'toolbar');
    for (const t of TOOLS) {
      const b = el('button', 'tool', `<i>${t.icon}</i><span>${t.label}</span><kbd>${t.key}</kbd>`);
      b.onclick = () => this.onTool(t.id);
      toolbar.appendChild(b);
      this.toolBtns.set(t.id, b);
    }
    const trains = el('button', 'tool', `<i>&#128642;</i><span>Trains</span><kbd>T</kbd>`);
    trains.onclick = () => this.onTrains();
    toolbar.appendChild(trains);

    this.panel.addEventListener('pointerdown', () => (this.panelPressed = true));
    window.addEventListener('pointerup', () => setTimeout(() => (this.panelPressed = false), 0));

    // Map key: what the colours and markers mean. Collapsed to a button until asked for.
    const key = el('div', 'map-key');
    const keyBtn = el('button', 'btn small', 'Map key');
    keyBtn.setAttribute('aria-expanded', 'false');
    const keyBody = el('div', 'map-key-body');
    keyBody.hidden = true;
    keyBody.innerHTML = `<ul>${LANDS.filter((l) => l.key !== 'water').map((l) => `<li><i style="background:#${l.color.toString(16).padStart(6, '0')}"></i>${l.name}<small>${l.trackCost === 1 ? '' : `track +${Math.round((l.trackCost - 1) * 100)}%`}</small></li>`).join('')}</ul>
      <ul class="res">${Object.values(RESOURCES).map((r) => `<li><span>${r.icon}</span>${r.name}</li>`).join('')}<li><span>⚓</span>Harbour town</li></ul>`;
    keyBtn.onclick = () => { keyBody.hidden = !keyBody.hidden; keyBtn.setAttribute('aria-expanded', String(!keyBody.hidden)); };
    key.append(keyBody, keyBtn);

    this.root.append(bar, toolbar, this.panel, this.hint, this.toasts, this.tip, key);
    parent.appendChild(this.root);
    this.setSpeed(1);
  }

  setSpeed(s: number) {
    if (s === 0) this.game.paused = true;
    else { this.game.paused = false; this.game.speed = s; }
    const active = this.game.paused ? 0 : this.game.speed;
    this.speedBtns.forEach((b, i) => b.classList.toggle('active', [0, 1, 2, 4][i] === active));
  }

  togglePause() { this.setSpeed(this.game.paused ? this.game.speed : 0); }

  setTool(t: Tool) {
    for (const [id, b] of this.toolBtns) b.classList.toggle('active', id === t);
    const def = TOOLS.find((x) => x.id === t);
    this.hint.textContent = def ? def.hint : 'Click stations on the map to add them as stops, in order. The train loops back to the first stop.';
  }

  showPanel(html: string | null) {
    this.panel.classList.toggle('open', html !== null);
    if (html !== null && this.panel.innerHTML !== html) this.panel.innerHTML = html;
  }

  toast(text: string, kind: 'good' | 'bad' | 'info' = 'info') {
    const t = el('div', `toast ${kind}`, escapeHtml(text));
    this.toasts.appendChild(t);
    setTimeout(() => t.classList.add('fade'), kind === 'bad' ? 3500 : 5000);
    setTimeout(() => t.remove(), kind === 'bad' ? 4200 : 5700);
    while (this.toasts.children.length > 4) this.toasts.firstChild!.remove();
  }

  tooltip(html: string | null, x = 0, y = 0, bad = false) {
    this.tip.style.display = html ? 'block' : 'none';
    if (!html) return;
    this.tip.innerHTML = html;
    this.tip.classList.toggle('bad', bad);
    this.tip.style.left = `${x + 18}px`;
    this.tip.style.top = `${y + 14}px`;
  }

  update() {
    const g = this.game;
    this.money.textContent = fmtMoney(g.money);
    this.money.classList.toggle('neg', g.money < 0);
    const over = g.money < 0;
    if (this.overdrawn.hidden === over) { this.overdrawn.hidden = !over; this.root.classList.toggle('overdrawn', over); }
    if (over) {
      const more = g.creditLimit() - g.debt >= B.LOAN_STEP;
      const text = more ? 'Overdrawn: borrow from the bank in Finances &rsaquo;' : 'Overdrawn and at the credit limit: sell what you can spare';
      if (this.overdrawn.innerHTML !== text) this.overdrawn.innerHTML = text;
    }
    this.money.title = `Last month: fares ${fmtMoney(g.lastMonth.income)}, upkeep ${fmtMoney(g.lastMonth.upkeep)}, construction ${fmtMoney(g.lastMonth.build)}. Click for the finance report (F)`;
    this.date.textContent = g.dateLabel();
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
