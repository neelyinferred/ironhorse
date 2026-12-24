import { helpText } from './help';
import type { Game } from '../game/game';
import * as B from '../game/balance';
import { isFarm, noCargo } from '../game/industry';

/**
 * The guide: a small card of hints for a first game. It never forces anything: each step says what
 * to try next and ticks itself off when the player has done it (in any order), and Next skips ahead.
 * Phase one is a first passenger line; phase two is farms and food.
 */
interface Step {
  phase: string;
  title: string;
  text: string;
  /** Where the Player's Guide says more. */
  more?: string;
  /** Done already? Then the guide moves on by itself. */
  done?: (g: Game) => boolean;
}

const fares = (g: Game) => (g.books.open.fares ?? 0) > 0 || g.books.months.some((m) => m.fares > 0);
const townStations = (g: Game) => [...g.stations.values()].filter((s) => s.towns.length).length;

const STEPS: Step[] = [
  { phase: 'Your first line', title: 'Welcome aboard', more: 'screen',
    text: 'Look around first: drag to pan, right-drag to turn, scroll to zoom. The number under each town is its people: bigger towns send more passengers. Two good-sized towns not too far apart make a fine first line.' },
  { phase: 'Your first line', title: 'Lay some track', more: 'laying-track',
    text: 'Press <kbd>R</kbd> (<b>Tracks</b>) and pick <b>Lay Track</b>. Click near one town to start, then click again toward the other; keep clicking to carry on. Hover first to see the cost: hills, forest and rivers cost more. Right-click or <kbd>Esc</kbd> stops.',
    done: (g) => g.net.edges.size > 0 },
  { phase: 'Your first line', title: 'A station at each end', more: 'stations',
    text: 'Press <kbd>S</kbd> (<b>Station</b>) and click your track near a town. The circle shows which towns it will serve. Build one near each town you joined.',
    done: (g) => townStations(g) >= 2 },
  { phase: 'Your first line', title: 'Buy a train', more: 'trains',
    text: 'Press <kbd>T</kbd> and choose <b>New train</b>. Click your stations on the map to make its route, pick an engine, and add a few <b>passenger cars</b> with <b>+</b>. Then press <b>Buy train</b> at the bottom of the panel: the guide moves on once it\'s running. (A faster engine earns higher fares; a stronger one pulls more cars.)',
    done: (g) => g.trains.size > 0 },
  { phase: 'Your first line', title: 'Watch it run', more: 'fares',
    text: 'Click your train to follow its trip. Fares are paid when it arrives, more for longer and quicker journeys, and the balance at the top goes up as each train pulls in.',
    done: fares },
  { phase: 'Your first line', title: 'Keep an eye on demand', more: 'stations#passengers',
    text: 'Click a station to see how many are waiting and how fast new travellers arrive. A crowded platform wants more cars or a second train; an empty one, fewer. Click the balance (or <kbd>F</kbd>) for the finance report, and borrow from the bank there if you run short. Click the population beside it (or <kbd>P</kbd>) to see how the towns are growing, and why.' },
  { phase: 'Farms and food', title: 'Feed a town', more: 'freight-sources',
    text: 'Towns grow when they\'re well fed. Press <kbd>C</kbd> (<b>Commodities</b>) and build a <b>grain farm</b> or <b>cattle ranch</b> on good land (the tooltip shows how good), or a <b>fishery</b> on a shore.',
    done: (g) => [...g.industries.values()].some(isFarm) },
  { phase: 'Farms and food', title: 'Something to make the food', more: 'plants',
    text: 'Build a <b>flour mill &amp; bakery</b> (for grain) or a <b>meat packing plant</b> (for cattle and fish) in a town. Wagons bring it a little from your farms by road, and local farmers a little more.',
    done: (g) => [...g.industries.values()].some((i) => !isFarm(i) && !noCargo(i)) },
  { phase: 'Farms and food', title: 'Bring it in by rail', more: 'freight-stops',
    text: 'A train carries far more. Put a <b>freight stop</b> by the farm (pick it in the <b>Station</b> panel; it can go close to other stations) and a station in the plant\'s town, then run a train with the right cars: grain cars, stock cars or fish cars.',
    done: (g) => [...g.trains.values()].some((t) => t.consist.some((c) => !B.isPaxCar(B.carById(c)) && B.carById(c).cargo !== 'food')) },
  { phase: 'Farms and food', title: 'Watch it grow', more: 'towns',
    text: 'Click the plant to see how busy it is and where its supplies come from; a busy plant expands. Click its town to see how well fed it is. Food the town can\'t eat can go by <b>food car</b> to feed other towns on your lines, and a town with no food plant of its own pays a premium for it.' },
];

const KEY = 'ironhorse.guide';

export class Guide {
  private card: HTMLDivElement;
  private reopen: HTMLButtonElement;
  private step = 0;
  private shown = -1;
  /** A step the player went back to: shown even if it's done. */
  private held = -1;

  constructor(parent: HTMLElement, private game: Game, fresh: boolean) {
    const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as { off?: boolean; step?: number }; } catch { return {}; } })();
    this.step = fresh ? 0 : Math.min(saved.step ?? 0, STEPS.length);
    this.card = document.createElement('div');
    this.card.className = 'guide';
    this.reopen = document.createElement('button');
    this.reopen.className = 'btn small guide-open';
    this.reopen.textContent = 'Show guide';
    this.reopen.onclick = () => { if (this.step >= STEPS.length) this.step = 0; this.setOff(false); };
    this.card.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('[data-guide]')?.getAttribute('data-guide');
      if (act === 'next') { this.held = -1; this.go(this.step + 1); }
      else if (act === 'back') { this.go(this.step - 1); this.held = this.step; }
      else if (act === 'hide') this.setOff(true);
    });
    parent.append(this.card, this.reopen);
    this.setOff(fresh ? !!saved.off : saved.off ?? true);
  }

  private save(off: boolean) { try { localStorage.setItem(KEY, JSON.stringify({ off, step: this.step })); } catch { /* storage full: not worth a fuss */ } }

  private setOff(off: boolean) {
    this.card.hidden = off || this.step >= STEPS.length;
    this.reopen.hidden = !this.card.hidden;
    this.shown = -1;
    this.save(off);
  }

  private go(i: number) {
    this.step = Math.max(0, i);
    if (this.step >= STEPS.length) { this.game.message('That\'s the guide done. Show it again any time from the button at the bottom left.', 'good'); this.setOff(true); return; }
    this.save(false);
  }

  /** Each frame: move on past anything already done, and redraw when the step changes. */
  update() {
    if (this.card.hidden) return;
    while (this.step < STEPS.length && this.step !== this.held && STEPS[this.step].done?.(this.game)) this.step++;
    if (this.step >= STEPS.length) { this.go(this.step); return; }
    if (this.shown === this.step) return;
    const prevPhase = this.shown >= 0 ? STEPS[this.shown].phase : null;
    this.shown = this.step;
    this.save(false);
    const s = STEPS[this.step];
    const inPhase = STEPS.filter((x) => x.phase === s.phase);
    const n = inPhase.indexOf(s) + 1;
    this.card.innerHTML = `
      <div class="guide-head"><span>${s.phase} &middot; ${n} of ${inPhase.length}</span><button class="mini" data-guide="hide" title="Hide the guide">&times;</button></div>
      <h4>${s.title}</h4>
      <p>${s.text}${s.more ? ` ${helpText(s.more, 'Read more ›')}` : ''}</p>
      <div class="guide-foot">${s.done ? '<small class="muted">Ticks itself off when you\'ve done it.</small>' : '<span></span>'}
        <span>${this.step > 0 ? '<button class="btn small" data-guide="back">Back</button>' : ''}<button class="btn small primary" data-guide="next">${this.step === STEPS.length - 1 ? 'Done' : 'Next'}</button></span></div>`;
    if (prevPhase !== null) { this.card.classList.remove('pulse'); void this.card.offsetWidth; this.card.classList.add('pulse'); }
  }
}
