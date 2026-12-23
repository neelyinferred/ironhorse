import { el, fmtMoney } from '../core/util';
import { SLOTS, slotMeta, deleteSlot, type Slot } from '../game/save';
import { escapeHtml } from './hud';

/**
 * The save/load window. In a game it can save into the three manual slots and load any slot;
 * from the main menu it only loads.
 */
export function showSaveDialog(root: HTMLElement, opts: { canSave: boolean; onSave?: (slot: Slot) => Promise<boolean>; onLoad: (slot: Slot) => void; onClose?: () => void }) {
  const wrap = el('div', 'save-overlay');
  const card = el('div', 'save-card');
  wrap.appendChild(card);
  root.appendChild(wrap);
  const close = () => { wrap.remove(); window.removeEventListener('keydown', onKey, true); opts.onClose?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });

  const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  let note = '';
  const render = () => {
    const rows = SLOTS.map((slot) => {
      const m = slotMeta(slot);
      const label = slot === 'auto' ? 'Autosave' : `Slot ${slot}`;
      const info = m
        ? `<b>${escapeHtml(m.company)}</b><small>${escapeHtml(m.map)} &middot; ${escapeHtml(m.date)} &middot; ${fmtMoney(m.money)} &middot; ${m.trains} train${m.trains === 1 ? '' : 's'}</small><small class="muted">Saved ${when(m.savedAt)}</small>`
        : `<small class="muted">${slot === 'auto' ? 'Saved automatically at the end of each month' : 'Empty'}</small>`;
      const save = opts.canSave && slot !== 'auto' ? `<button class="btn small" data-act="save" data-slot="${slot}">${m ? 'Overwrite' : 'Save here'}</button>` : '';
      const load = m ? `<button class="btn small primary" data-act="load" data-slot="${slot}">Load</button>` : '';
      const del = m ? `<button class="btn small danger" data-act="delete" data-slot="${slot}" title="Delete this save">&times;</button>` : '';
      return `<li><div class="slot-name">${label}</div><div class="slot-info">${info}</div><div class="slot-btns">${save}${load}${del}</div></li>`;
    }).join('');
    card.innerHTML = `<button class="x" data-act="close" title="Close">&times;</button>
      <h3>${opts.canSave ? 'Save or load' : 'Load a game'}</h3>
      ${opts.canSave ? '<p class="muted">Loading a game replaces the one you are playing. Anything since your last save is lost.</p>' : ''}
      <ul class="save-slots">${rows}</ul>
      ${note ? `<p class="save-note">${note}</p>` : ''}`;
  };
  card.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const slot = b.dataset.slot as Slot;
    switch (b.dataset.act) {
      case 'close': close(); return;
      case 'save': {
        if (slotMeta(slot) && !confirm(`Overwrite the save in slot ${slot}?`)) return;
        note = 'Saving…';
        render();
        void (opts.onSave?.(slot) ?? Promise.resolve(false)).then((ok) => {
          note = ok ? `Saved to slot ${slot}.` : 'Could not save: browser storage is full or turned off.';
          render();
        });
        return;
      }
      case 'load': close(); opts.onLoad(slot); return;
      case 'delete': if (confirm('Delete this save? This cannot be undone.')) { deleteSlot(slot); note = ''; } break;
    }
    render();
  });
  render();
}
