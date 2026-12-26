import { latestSlot, type Slot } from '../game/save';
import { showSaveDialog } from './saves';
import { escapeHtml } from './hud';
import { REGIONS, type MapConfig } from '../world/regions';
import { generateWorld, type World } from '../world/worldgen';
import { SEA } from '../world/heightmap';
import { randomSeed } from '../core/rng';
import { el, fmtMoney } from '../core/util';
import { landInfo } from '../world/land';
import { STARTS } from '../game/balance';

const DEFAULT_START = 'normal';
import { openManual } from './manual';

/** Draw a top-down color preview of a generated world. */
function drawPreview(canvas: HTMLCanvasElement, world: World) {
  const hm = world.hm.tiles.get(0, 0)!, land = world.land.tiles.get(0, 0)!, n = hm.n;
  canvas.width = n; canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const h = hm.h[z * n + x], i = (z * n + x) * 4;
      const shade = 1 + (hm.at(x - 1, z - 1) - h) * -0.25;
      let r: number, g: number, b: number;
      if (h < SEA) { const d = Math.min(1, -h / 2); r = 70 - 30 * d; g = 130 - 40 * d; b = 175 - 30 * d; }
      else { const c = landInfo(land.cells[z * n + x]).color; r = c >> 16; g = (c >> 8) & 255; b = c & 255; }
      img.data[i] = r * shade; img.data[i + 1] = g * shade; img.data[i + 2] = b * shade; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = 'rgba(30,60,30,0.25)';
  for (const t of world.trees) if (Math.random() < 0.35) ctx.fillRect(t.x, t.z, 1, 1);
  for (const t of world.towns) {
    const r = 1.5 + Math.sqrt(t.pop) / 30;
    ctx.fillStyle = '#7a2e22';
    ctx.beginPath(); ctx.arc(t.x, t.z, r, 0, Math.PI * 2); ctx.fill();
  }
}

export function showMenu(root: HTMLElement, onStart: (cfg: MapConfig, company: string, start: string) => void, onLoad?: (slot: Slot) => void) {
  const wrap = el('div', 'menu');
  wrap.innerHTML = `
    <div class="menu-card">
      <div class="menu-title"><h1>IRONHORSE</h1><p>Lay track. Run trains. Build an empire.</p></div>
      <div class="menu-body">
        <div class="menu-maps"></div>
        <div class="menu-detail">
          <canvas class="menu-preview"></canvas>
          <div class="menu-blurb"></div>
          <div class="menu-opts"></div>
        </div>
      </div>
      <div class="menu-starts-head">Difficulty <span>Every company starts with ${fmtMoney(STARTS[0].cash)}. Harder levels cost more to run and borrow.</span></div>
      <div class="menu-starts" role="radiogroup" aria-label="Difficulty">
        ${STARTS.map((s) => `<button class="start-btn${s.id === DEFAULT_START ? ' active' : ''}" role="radio" aria-checked="${s.id === DEFAULT_START}" data-start="${s.id}">
          <b>${s.name} <em>${s.tag}</em></b><span class="start-cash${s.costs > 1 ? ' neg' : ''}">Costs ${Math.round(s.costs * 100)}%<i>${s.rate ? `interest ${s.rate > 0 ? '+' : '−'}${Math.abs(s.rate * 100)} point${Math.abs(s.rate) > 0.01 ? "s" : ""}` : 'interest 5–9%'}</i></span><small>${s.blurb}</small></button>`).join('')}
      </div>
      <div class="menu-foot">
        <label>Company <input class="menu-company" maxlength="32" value="Ironhorse Rail Co."></label>
        <div class="menu-actions">
          <button class="btn menu-guide">📖 Player's guide</button>
          <button class="btn menu-load">Load game</button>
          <button class="btn menu-continue" hidden></button>
          <button class="btn primary menu-start">Start game</button>
        </div>
      </div>
    </div>`;
  root.appendChild(wrap);

  const maps = wrap.querySelector('.menu-maps')!;
  const canvas = wrap.querySelector('canvas')!;
  const blurb = wrap.querySelector('.menu-blurb')!;
  const opts = wrap.querySelector('.menu-opts')!;

  let selected = REGIONS[0].id;
  const custom = { hilliness: 0.45, water: 0.3, towns: 12 };
  let seed = randomSeed();

  const config = (): MapConfig =>
    selected === 'custom' ? { kind: 'custom', seed, ...custom } : { kind: 'region', regionId: selected, seed };

  let pending = 0;
  const refresh = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => drawPreview(canvas, generateWorld(config())));
  };

  const options = [...REGIONS.map((r) => ({ id: r.id, name: r.name, blurb: r.blurb })),
    { id: 'custom', name: 'Fictional Map', blurb: 'A brand-new territory generated from scratch. Shape it with the sliders below.' }];
  const renderList = () => {
    maps.innerHTML = '';
    for (const o of options) {
      const b = el('button', 'map-btn' + (o.id === selected ? ' active' : ''), o.name);
      b.onclick = () => { selected = o.id; renderList(); renderOpts(); refresh(); };
      maps.appendChild(b);
    }
    blurb.textContent = options.find((o) => o.id === selected)!.blurb;
  };

  const renderOpts = () => {
    opts.innerHTML = '';
    const seedRow = el('div', 'opt-row');
    seedRow.innerHTML = `<span>${selected === 'custom' ? 'Map seed' : 'Variation'}</span>`;
    const seedIn = el('input') as HTMLInputElement;
    seedIn.type = 'number'; seedIn.value = String(seed); seedIn.className = 'seed-in';
    seedIn.onchange = () => { seed = Math.max(1, Math.floor(Number(seedIn.value) || 1)); refresh(); };
    const dice = el('button', 'btn small', 'New');
    dice.title = 'Roll a new variation';
    dice.onclick = () => { seed = randomSeed(); seedIn.value = String(seed); refresh(); };
    seedRow.append(seedIn, dice);
    opts.appendChild(seedRow);
    if (selected !== 'custom') return;
    const slider = (label: string, key: 'hilliness' | 'water' | 'towns', min: number, max: number, step: number) => {
      const row = el('div', 'opt-row');
      const val = el('b');
      const fmt = () => (val.textContent = key === 'towns' ? String(custom[key]) : `${Math.round(custom[key] * 100)}%`);
      const s = el('input') as HTMLInputElement;
      s.type = 'range'; s.min = String(min); s.max = String(max); s.step = String(step); s.value = String(custom[key]);
      s.oninput = () => { custom[key] = Number(s.value); fmt(); };
      s.onchange = refresh;
      row.append(el('span', '', label), s, val);
      fmt();
      opts.appendChild(row);
    };
    slider('Hills', 'hilliness', 0, 1, 0.05);
    slider('Water', 'water', 0, 1, 0.05);
    slider('Towns', 'towns', 5, 22, 1);
  };

  renderList(); renderOpts(); refresh();
  const latest = latestSlot();
  const cont = wrap.querySelector<HTMLButtonElement>('.menu-continue')!;
  wrap.querySelector<HTMLButtonElement>('.menu-guide')!.onclick = () => openManual();
  const loadBtn = wrap.querySelector<HTMLButtonElement>('.menu-load')!;
  const load = (slot: Slot) => { wrap.remove(); onLoad?.(slot); };
  if (latest && onLoad) {
    cont.hidden = false;
    cont.innerHTML = `Continue <small>${escapeHtml(latest.company)}, ${escapeHtml(latest.date)}</small>`;
    cont.onclick = () => load(latest.slot);
  }
  loadBtn.hidden = !latest || !onLoad;
  loadBtn.onclick = () => showSaveDialog(root, { canSave: false, onLoad: load });
  let start = DEFAULT_START;
  for (const b of wrap.querySelectorAll<HTMLButtonElement>('.start-btn')) b.onclick = () => {
    start = b.dataset.start!;
    for (const o of wrap.querySelectorAll<HTMLButtonElement>('.start-btn')) { o.classList.toggle('active', o === b); o.setAttribute('aria-checked', String(o === b)); }
  };
  wrap.querySelector<HTMLButtonElement>('.menu-start')!.onclick = () => {
    const name = wrap.querySelector<HTMLInputElement>('.menu-company')!.value.trim() || 'Ironhorse Rail Co.';
    wrap.remove();
    onStart(config(), name, start);
  };
}
