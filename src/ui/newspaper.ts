import { el } from '../core/util';
import type { Paper, Story } from '../game/news';
import { escapeHtml } from './hud';

/**
 * The year-end newspaper: pops up over the game (which holds its clock until it is folded away),
 * and once dismissed it is gone for good.
 */
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const story = (s: Story, cls = '') => `<article class="np-story ${cls}"><h3>${escapeHtml(s.head)}</h3>${s.deck ? `<p class="np-deck">${escapeHtml(s.deck)}</p>` : ''}<p>${escapeHtml(s.body)}</p></article>`;

export function showNewspaper(root: HTMLElement, paper: Paper, onClose: () => void) {
  const wrap = el('div', 'save-overlay np-overlay');
  const sheet = el('div', 'np-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', `${paper.name}, ${paper.year}`);
  wrap.appendChild(sheet);
  root.appendChild(wrap);

  const day = DAYS[new Date(Date.UTC(paper.year, 11, 31)).getUTCDay()];
  const lead = paper.lead;
  sheet.innerHTML = `
    <header class="np-mast">
      <div class="np-ears"><span>Vol. ${paper.volume}</span><span>Year-End Edition</span><span>Price ${escapeHtml(paper.price)}</span></div>
      <h1>${escapeHtml(paper.name)}</h1>
      <div class="np-dateline"><span>${day}, December 31, ${paper.year}</span><span>“All the News Fit to Set in Type”</span></div>
    </header>
    <section class="np-lead">
      <h2>${escapeHtml(lead.head)}</h2>
      ${lead.deck ? `<p class="np-deck big">${escapeHtml(lead.deck)}</p>` : ''}
      <p class="np-leadbody">${escapeHtml(lead.body)}</p>
    </section>
    <div class="np-cols">
      <div class="np-col">${paper.stories.map((s) => story(s)).join('')}</div>
      <div class="np-col">
        <h4 class="np-kicker">News from Back East</h4>
        ${paper.national.length ? paper.national.map((s) => story(s, 'small')).join('') : '<p class="np-quiet">The telegraph brings little of note this year. The editor blames the wires.</p>'}
        <h4 class="np-kicker">The Almanac</h4>
        <p class="np-quiet">${escapeHtml(paper.weather)}</p>
      </div>
      <div class="np-col">
        <h4 class="np-kicker">About the Valley</h4>
        ${paper.briefs.map((b) => `<p class="np-brief">${escapeHtml(b)}</p>`).join('<hr class="np-dash">')}
        ${paper.ads.map((a) => `<aside class="np-ad"><b>${escapeHtml(a.head)}</b><span>${escapeHtml(a.body)}</span></aside>`).join('')}
      </div>
    </div>
    <footer class="np-foot"><button class="btn primary" data-act="fold">Fold the paper and get back to work</button></footer>`;

  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); onClose(); };
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  sheet.querySelector('[data-act="fold"]')!.addEventListener('click', close);
  (sheet.querySelector('[data-act="fold"]') as HTMLButtonElement).focus();
}
