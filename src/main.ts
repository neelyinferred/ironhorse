import * as THREE from 'three';
import './style.css';
import { showMenu } from './ui/menu';
import type { MapConfig } from './world/regions';
import { generateWorld } from './world/worldgen';
import { Game } from './game/game';
import { GameView } from './render/gameView';
import { Hud } from './ui/hud';
import { Controller } from './ui/controller';
import { buildDemo } from './dev/demo';

const app = document.getElementById('app')!;

function start(cfg: MapConfig, company: string) {
  const world = generateWorld(cfg);
  const game = new Game(world, company);
  const view = new GameView(app, game);
  const hud = new Hud(game, app);
  const ctrl = new Controller(game, view, hud);
  if (new URLSearchParams(location.search).get('demo')) {
    buildDemo(game, Number(new URLSearchParams(location.search).get('demo')) || 1, new URLSearchParams(location.search).get('bridge') ?? 'trestle');
    let st: { x: number; y: number; z: number } | undefined = [...game.stations.values()][0];
    // ?focus=bridge aims the camera at the first bridge instead of the first station.
    if (new URLSearchParams(location.search).get('focus') === 'bridge') {
      const e = [...game.net.edges.values()].sort((a, b) => b.bridges.reduce((s, x) => s + x.to - x.from, 0) - a.bridges.reduce((s, x) => s + x.to - x.from, 0))[0];
      const br = e?.bridges.reduce((m, x) => (x.to - x.from > m.to - m.from ? x : m), e.bridges[0]);
      if (br) st = e.pts[(br.from + br.to) >> 1];
    }
    // ?focus=N aims at the Nth station (0-based).
    const fs = new URLSearchParams(location.search).get('focus');
    if (fs && /^\d+$/.test(fs)) st = [...game.stations.values()][Number(fs)] ?? st;
    if (st) {
      const c = view.view.controls;
      const off = view.view.camera.position.clone().sub(c.target).setLength(Number(new URLSearchParams(location.search).get('dist')) || 28);
      c.target.set(st.x, st.y, st.z);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), Number(new URLSearchParams(location.search).get('rot')) || 0);
      view.view.camera.position.copy(c.target).add(off);
    }
  }

  // Handy for poking at the game from the browser console.
  (window as unknown as { ironhorse: unknown }).ironhorse = { game, view };

  // ?warm=2.5 fast-forwards that many seconds of animation before starting (for screenshots).
  const warm = Number(new URLSearchParams(location.search).get('warm')) || 0;
  for (let t = 0; t < warm; t += 1 / 30) { game.tick(1 / 30); ctrl.update(1 / 30); view.frame(1 / 30, false); }
  // ?sel=N opens the Nth train's panel (for screenshots).
  const sel = Number(new URLSearchParams(location.search).get('sel'));
  const selT = sel ? [...game.trains.values()][sel - 1] : undefined;
  if (selT) {
    const c = ctrl as unknown as { selection: unknown; renderPanel(force: boolean): void };
    c.selection = { kind: 'train', id: selT.id };
    c.renderPanel(true);
  }

  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    game.tick(dt);
    ctrl.update(dt);
    view.frame(dt);
    hud.update();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ?map=valley&seed=123 skips the menu (handy while developing).
const params = new URLSearchParams(location.search);
const quick = params.get('map');
if (quick) start({ kind: 'region', regionId: quick, seed: Number(params.get('seed')) || 1 }, 'Ironhorse Rail Co.');
else showMenu(app, start);
