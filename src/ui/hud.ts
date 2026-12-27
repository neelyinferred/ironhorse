import { helpText } from './help';
import * as B from '../game/balance';
import { LANDS, RESOURCES } from '../world/land';
import type { Game, Notice } from '../game/game';
import { el, fmtMoney } from '../core/util';

export type Tool = 'inspect' | 'track' | 'survey' | 'station' | 'double' | 'crossover' | 'commodities' | 'industry' | 'bulldoze' | 'route';

/** Where each tool is explained in the Player's Guide. */
const HINT_GUIDE: Partial<Record<Tool, string>> = {
  inspect: 'screen', track: 'laying-track', survey: 'survey', double: 'double', crossover: 'double#crossovers',
  bulldoze: 'laying-track#remove', station: 'stations', commodities: 'freight-sources', industry: 'plants',
};

export const TOOLS: { id: Tool; label: string; key: string; icon: string; hint: string }[] = [
  { id: 'inspect', label: 'Inspect', key: '?', icon: '&#9906;', hint: 'Click a train, station, town, farm or plant for details. Drag to pan, right-drag to rotate, scroll to zoom. Arrow keys pan and Q/E rotate too.' },
  { id: 'track', label: 'Lay Track', key: 'R', icon: '&#9552;', hint: 'Click to start, click again to lay a section. Keep clicking to continue. Right-click or Esc to stop. Start on existing track to branch off.' },
  { id: 'survey', label: 'Survey', key: 'R', icon: '&#9873;', hint: 'Click where a new line should start (on track to branch off it), then where it should end. For a fee, a survey party walks the ground and reports back routes to choose from, marked with flags for Lay Track. Or hire a builder to lay it for you.' },
  { id: 'double', label: 'Double Track', key: 'R', icon: '&#8214;', hint: 'Click a single-track section to lay a second track beside it. Trains keep right, so they pass each other anywhere along it. Stations on double track get two platforms and crossovers at each end.' },
  { id: 'crossover', label: 'Crossover', key: 'R', icon: '&#10799;', hint: 'Click double track to add a crossover with a signal each way. It splits a long stretch into sections, so trains following each other can run closer together.' },
  { id: 'bulldoze', label: 'Bulldoze', key: 'R', icon: '&#10006;', hint: 'Click a track section or crossover to remove it (half the cost refunded). Stations, farms and plants have a Demolish button in their panels.' },
  { id: 'station', label: 'Station', key: 'S', icon: '&#128649;', hint: 'Click on your track near a town. The circle shows which towns the station will serve. Pick Freight stop in the panel for a cheap loading dock out by the farms.' },
  { id: 'commodities', label: 'Commodities', key: 'C', icon: '&#127806;', hint: 'Pick what to build in the panel, then click the map. Farms go on good open land, fisheries on a shore, mines in coal country and logging camps in forest. A freight stop beside it, and a train with the right cars, carries what it makes.' },
  { id: 'industry', label: 'Industry', key: 'I', icon: '&#127981;', hint: 'Pick what to build in the panel, then click in a town (one of each kind per town). A station near it brings in the raw materials it needs by train.' },
];
/** The tools grouped under the Tracks button, in the order key 2 steps through them. */
export const TRACK_TOOLS: Tool[] = ['track', 'survey', 'double', 'crossover', 'bulldoze'];

/** Static DOM chrome: top bar, toolbar, side panel, hints, toasts, tooltip. */
export class Hud {
  root = el('div', 'hud');
  private money = el('div', 'stat money');
  /** Everyone in the towns, with the change over the past year: opens the population report. */
  private pop = el('div', 'stat pop');
  private popKey = '';
  private date = el('div', 'stat date');
  private dateText = el('span', 'date-text');
  /** How far through the month we are. */
  private monthFill = el('i', '');
  /** Shown under the balance while it is below zero: the way to the bank. */
  private overdrawn = el('button', 'money-note');
  /** Shown while any trains are deadlocked, wherever they are: click to go to them. */
  private jamBtn = el('button', 'jam-alert');
  private jamKey = '';
  private jamNext = 0;
  private speedBtns: HTMLButtonElement[] = [];
  private toolBtns = new Map<Tool, HTMLButtonElement>();
  private tracksBtn!: HTMLButtonElement;
  private tracksGroup!: HTMLDivElement;
  /** The track tool Tracks (and key 2) picks up again. */
  lastTrack: Tool = 'track';
  panel = el('div', 'panel');
  private hint = el('div', 'hint');
  private toasts = el('div', 'toasts');
  private tip = el('div', 'tooltip');
  onTool: (t: Tool) => void = () => {};
  onTrains: () => void = () => {};
  onSaves: () => void = () => {};
  onFinance: () => void = () => {};
  onPopulation: () => void = () => {};
  onPaper: () => void = () => {};
  onGuide: () => void = () => {};
  onRivals: () => void = () => {};
  /** The deadlock alert was clicked: show this stuck train. */
  onDeadlock: (trainId: number) => void = () => {};
  /** A notice about a town was clicked: open the town. */
  onNoticeTown: (id: number) => void = () => {};
  private paperBtn = el('button', 'btn small icon-btn', '📰');
  private noticeBtn = el('button', 'btn small icon-btn', '🔔<b class="badge" hidden></b>');
  private noticeList = el('div', 'notice-list');
  /** The newest notice when the list was last opened: those above it are unread. */
  private seenTop: Notice | null = null;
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
    const guideBtn = el('button', 'btn small', '📖 Guide');
    guideBtn.title = "The Player's Guide (H)";
    guideBtn.onclick = () => this.onGuide();
    const rivalsBtn = el('button', 'btn small', '⚑ Rivals');
    rivalsBtn.title = 'Rival railroads: found one, see how they fare, buy one out';
    rivalsBtn.onclick = () => this.onRivals();
    const menuBtn = el('button', 'btn small', 'Menu');
    menuBtn.onclick = () => { if (confirm('Leave this game and return to the main menu? Anything since your last save is lost.')) location.reload(); };
    this.money.setAttribute('role', 'button');
    this.money.tabIndex = 0;
    this.money.onclick = () => this.onFinance();
    this.money.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.onFinance(); } };
    this.pop.setAttribute('role', 'button');
    this.pop.tabIndex = 0;
    this.pop.onclick = () => this.onPopulation();
    this.pop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.onPopulation(); } };
    const moneyBox = el('div', 'money-box');
    this.overdrawn.hidden = true;
    this.overdrawn.onclick = () => this.onFinance();
    moneyBox.append(this.money, this.overdrawn);
    const track = el('span', 'month-bar');
    track.appendChild(this.monthFill);
    this.date.append(this.dateText, track);
    this.paperBtn.title = 'Read the latest year-end newspaper again';
    this.paperBtn.onclick = () => this.onPaper();
    this.noticeBtn.title = 'Recent notices';
    this.noticeBtn.onclick = (e) => { e.stopPropagation(); this.toggleNotices(); };
    this.noticeList.hidden = true;
    this.noticeList.addEventListener('pointerdown', (e) => e.stopPropagation());
    window.addEventListener('pointerdown', () => { if (!this.noticeList.hidden) this.toggleNotices(false); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.noticeList.hidden) this.toggleNotices(false); });
    const news = el('div', 'news-btns');
    news.append(this.paperBtn, this.noticeBtn, this.noticeList);
    this.jamBtn.hidden = true;
    this.jamBtn.onclick = () => {
      // Each click goes to the next tangle (or the next train in it).
      const groups = this.jamGroups();
      if (!groups.length) return;
      const g = groups[this.jamNext++ % groups.length];
      this.onDeadlock(g[0]);
    };
    bar.append(title, this.pop, moneyBox, this.date, this.jamBtn, speed, news, rivalsBtn, guideBtn, saveBtn, menuBtn);

    const toolbar = el('div', 'toolbar');
    const button = (t: (typeof TOOLS)[number], key = true) => {
      const b = el('button', 'tool', `<i>${t.icon}</i><span>${t.label}</span>${key ? `<kbd>${t.key}</kbd>` : ''}`);
      b.title = t.hint;
      b.onclick = () => this.onTool(t.id);
      this.toolBtns.set(t.id, b);
      return b;
    };
    const byId = (id: Tool) => TOOLS.find((t) => t.id === id)!;
    toolbar.appendChild(button(byId('inspect')));
    // Tracks: one button, with laying, doubling, crossovers and bulldozing in a row beside it.
    this.tracksGroup = el('div', 'tool-group');
    this.tracksBtn = el('button', 'tool', `<i>&#128740;&#65039;</i><span>Tracks</span><kbd>R</kbd>`);
    this.tracksBtn.onclick = () => this.onTool(TRACK_TOOLS.includes(this.current) ? 'inspect' : this.lastTrack);
    const fly = el('div', 'flyout');
    for (const id of TRACK_TOOLS) fly.appendChild(button(byId(id), false));
    this.tracksGroup.append(this.tracksBtn, fly);
    toolbar.appendChild(this.tracksGroup);
    toolbar.appendChild(button(byId('station')));
    const trains = this.trainsBtn = el('button', 'tool', `<i>&#128642;</i><span>Trains</span><kbd>T</kbd>`);
    trains.onclick = () => this.onTrains();
    toolbar.appendChild(trains);
    toolbar.appendChild(button(byId('commodities')));
    toolbar.appendChild(button(byId('industry')));

    this.panel.addEventListener('pointerdown', () => (this.panelPressed = true));
    window.addEventListener('pointerup', () => setTimeout(() => (this.panelPressed = false), 0));

    // Map key: what the colours and markers mean. Collapsed to a button until asked for.
    const key = el('div', 'map-key');
    const keyBtn = el('button', 'btn small', 'Map key');
    keyBtn.setAttribute('aria-expanded', 'false');
    const keyBody = el('div', 'map-key-body');
    keyBody.hidden = true;
    keyBody.innerHTML = `<ul>${LANDS.filter((l) => l.key !== 'water').map((l) => `<li><i style="background:#${l.color.toString(16).padStart(6, '0')}"></i>${l.name}<small>${l.trackCost === 1 ? '' : `track +${Math.round((l.trackCost - 1) * 100)}%`}</small></li>`).join('')}</ul>
      <ul class="res">${Object.values(RESOURCES).map((r) => `<li><span>${r.icon}</span>${r.name}</li>`).join('')}<li><span>⚓</span>Harbour town</li></ul>
      <ul class="res ind">${B.INDUSTRIES.map((i) => `<li><span class="industry-label good">${i.icon}</span>${i.name}</li>`).join('')}
        <li class="rings"><b class="good"></b>thriving <b class="ok"></b>steady <b class="warn"></b>short <b class="bad"></b>struggling</li></ul>`;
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

  private current: Tool = 'inspect';
  private trainsBtn!: HTMLElement;
  private trainsOn = false;

  /** Trains isn't a map tool: it lights up while the train list, a train or a route is open. */
  setTrainsActive(on: boolean) {
    if (on === this.trainsOn) return;
    this.trainsOn = on;
    this.trainsBtn.classList.toggle('active', on);
    this.toolBtns.get('inspect')?.classList.toggle('active', !on && this.current === 'inspect');
  }

  setTool(t: Tool) {
    this.current = t;
    const tracks = TRACK_TOOLS.includes(t);
    if (tracks) this.lastTrack = t;
    for (const [id, b] of this.toolBtns) b.classList.toggle('active', id === t && !(this.trainsOn && t === 'inspect'));
    this.tracksBtn.classList.toggle('active', tracks);
    this.tracksGroup.classList.toggle('open', tracks);
    const def = TOOLS.find((x) => x.id === t);
    const text = def ? def.hint : 'Click stations on the map to add them as stops, in order. The train loops back to the first stop.';
    this.hint.innerHTML = `${text} ${helpText(HINT_GUIDE[t] ?? 'routes')}`;
  }

  showPanel(html: string | null) {
    this.panel.classList.toggle('open', html !== null);
    if (html !== null && this.panel.innerHTML !== html) this.panel.innerHTML = html;
  }

  toast(text: string, kind: 'good' | 'bad' | 'info' = 'info', onClick?: () => void) {
    const t = el('div', `toast ${kind}`, escapeHtml(text));
    if (onClick) {
      // Advice stays up longer, and opens what it is about.
      t.classList.add('clickable');
      t.title = 'Click to open';
      t.addEventListener('click', () => { onClick(); t.remove(); });
      setTimeout(() => t.classList.add('fade'), 9000);
      setTimeout(() => t.remove(), 9700);
      this.toasts.appendChild(t);
      while (this.toasts.children.length > 4) this.toasts.firstChild!.remove();
      return;
    }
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
    // Beside the cursor, flipped to its left (or above) where it would run off the screen.
    this.tip.style.left = '0px'; this.tip.style.top = '0px';
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    this.tip.style.left = `${x + 18 + w > innerWidth - 8 ? Math.max(8, x - 14 - w) : x + 18}px`;
    this.tip.style.top = `${y + 14 + h > innerHeight - 8 ? Math.max(8, y - 10 - h) : y + 14}px`;
  }

  /** Open (or close) the list of recent notices, newest first; opening it marks them all read. */
  toggleNotices(open: boolean = this.noticeList.hidden === true) {
    this.noticeList.hidden = !open;
    this.noticeBtn.classList.toggle('on', open);
    if (!open) return;
    const g = this.game;
    const when = (day: number) => { const d = new Date(Date.UTC(B.START_YEAR, 0, 1) + Math.floor(day) * 86_400_000); return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }); };
    const unread = this.unread();
    this.noticeList.innerHTML = `<h4>Notices <small>the latest ${B.NOTICES_KEEP}, newest first</small></h4>` + (g.notices.length
      ? `<ul>${g.notices.map((n, i) => { const town = n.town ?? g.townNamed(n.text); return `<li class="${n.kind}${town !== undefined ? ' clickable' : ''}${i < unread ? ' new' : ''}" ${town !== undefined ? `data-town="${town}" title="Show ${escapeHtml(g.world.towns[town - 1]?.name ?? 'the town')} on the map"` : ''}><time>${when(n.day)}</time>${escapeHtml(n.text)}${town !== undefined ? ' <span class="pin">📍</span>' : ''}</li>`; }).join('')}</ul>`
      : '<p class="muted">No notices yet.</p>');
    this.noticeList.querySelectorAll<HTMLElement>('li[data-town]').forEach((li) => { li.onclick = () => { this.toggleNotices(false); this.onNoticeTown(Number(li.dataset.town)); }; });
    this.seenTop = g.notices[0] ?? null;
  }
  private unread(): number {
    const g = this.game;
    if (!this.seenTop) return g.notices.length;
    const i = g.notices.indexOf(this.seenTop);
    return i < 0 ? g.notices.length : i;
  }

  /** Deadlocked trains, by tangle. */
  private jamGroups(): number[][] {
    const seen = new Map<string, number[]>();
    for (const t of this.game.trains.values()) if (t.deadlock?.length) seen.set(t.deadlock.join(','), t.deadlock);
    return [...seen.values()];
  }

  private updateJam() {
    const groups = this.jamGroups();
    const key = groups.map((g) => g.join(',')).join(';');
    if (key === this.jamKey) return;
    this.jamKey = key;
    this.jamBtn.hidden = !groups.length;
    if (!groups.length) { this.jamNext = 0; return; }
    const n = groups.reduce((a, g) => a + g.length, 0);
    const names = groups.flat().map((id) => this.game.trains.get(id)?.name).filter(Boolean);
    this.jamBtn.innerHTML = `<b>&#9888; Deadlock</b> ${n} train${n === 1 ? '' : 's'} stuck${groups.length > 1 ? ` in ${groups.length} places` : ''} &rsaquo;`;
    this.jamBtn.title = `${names.join(', ')} can't move: each is waiting for another. Click to go to ${groups.length > 1 ? 'each place in turn' : 'them'}.`;
  }

  update() {
    const g = this.game;
    this.updateJam();
    this.paperBtn.disabled = !g.lastPaper;
    const unread = this.noticeList.hidden ? this.unread() : 0, badge = this.noticeBtn.querySelector('.badge') as HTMLElement;
    const count = unread > 9 ? '9+' : String(unread);
    if (badge.hidden !== !unread) badge.hidden = !unread;
    if (unread && badge.textContent !== count) badge.textContent = count;
    const shown = fmtMoney(g.shownMoney);
    if (this.money.textContent !== shown) this.money.textContent = shown;
    this.money.classList.toggle('neg', g.shownMoney < 0);
    const over = g.shownMoney < 0;
    if (this.overdrawn.hidden === over) { this.overdrawn.hidden = !over; this.root.classList.toggle('overdrawn', over); }
    if (over) {
      const more = g.creditLimit() - g.debt >= B.LOAN_STEP;
      const text = more ? 'Overdrawn: borrow from the bank in Finances &rsaquo;' : 'Overdrawn and at the credit limit: sell what you can spare';
      if (this.overdrawn.innerHTML !== text) this.overdrawn.innerHTML = text;
    }
    this.money.title = `Last month: income ${fmtMoney(g.lastMonth.income)}, upkeep ${fmtMoney(g.lastMonth.upkeep)}, construction ${fmtMoney(g.lastMonth.build)}. Click for the finance report (F)`;
    // Population: only changes at month end, so rebuilt only when the history grows.
    const towns = g.world.towns;
    const key = `${towns.length}:${towns.reduce((a, t) => a + (t.history?.length ?? 0), 0)}`;
    if (key !== this.popKey) {
      this.popKey = key;
      let now = 0, then = 0;
      const months = Math.min(12, Math.max(0, ...towns.map((t) => (t.history?.length ?? 1) - 1)));
      for (const t of towns) {
        const h = t.history ?? [t.pop];
        now += h[h.length - 1];
        if (h.length - 1 >= months) then += h[h.length - 1 - months];
        else then += h[h.length - 1]; // new towns count as unchanged here
      }
      const d = now - then, p = then > 0 ? (d / then) * 100 : 0;
      const arrow = !months ? '' : d > 0 ? `<i class="up">&#9650;${Math.abs(p).toFixed(1)}%</i>` : d < 0 ? `<i class="down">&#9660;${Math.abs(p).toFixed(1)}%</i>` : '<i>&plusmn;0%</i>';
      this.pop.innerHTML = `<span class="pop-ico" aria-hidden="true">&#128101;</span>${now.toLocaleString('en-US')}${arrow}`;
      this.pop.title = `${now.toLocaleString('en-US')} people in ${towns.length} towns${months ? `, ${d >= 0 ? '+' : '−'}${Math.abs(d).toLocaleString('en-US')} over the past ${months === 1 ? 'month' : `${months} months`}` : ''}. Click for the population report (P)`;
    }
    const label = g.dateLabel();
    if (this.dateText.textContent !== label) this.dateText.textContent = label;
    const d = g.date(), days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    this.monthFill.style.width = `${(g.monthFrac() * 100).toFixed(1)}%`;
    this.date.title = `Day ${d.getUTCDate()} of ${days}`;
  }
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
