import { openManual } from './manual';

/**
 * Small links from the game into the Player's Guide: a round "?" beside a panel heading, or a
 * "Guide ›" text link, each opening the guide at a page (and heading): `help('freight-stops#reach')`.
 * One listener catches them all, so they work in any panel, however often it's redrawn.
 */
let opener: (to: string) => void = (to) => openManual(to);
/** In a game, the guide opens through the game (which holds its clock while it's open). */
export function setHelpOpener(f: (to: string) => void) { opener = f; }

const TITLE = "Read about this in the Player's Guide";
export const help = (to: string) => `<a class="help-link" href="#" data-help="${to}" title="${TITLE}" aria-label="${TITLE}">?</a>`;
export const helpText = (to: string, text = 'Guide ›') => `<a class="help-text" href="#" data-help="${to}" title="${TITLE}">${text}</a>`;

document.addEventListener('click', (e) => {
  const a = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-help]');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  opener(a.dataset.help!);
}, true);
