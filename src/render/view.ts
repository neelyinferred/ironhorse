import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

/** Renderer, camera, lights and camera controls. */
export class View {
  renderer: THREE.WebGLRenderer;
  labels: CSS2DRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: MapControls;
  private keys = new Set<string>();
  private sun: THREE.DirectionalLight;
  /** The camera's target stays over this box (the map). */
  bounds = { x0: 0, z0: 0, x1: 0, z1: 0 };

  constructor(private container: HTMLElement, size: number) {
    const c = size / 2;
    this.bounds = { x0: 0, z0: 0, x1: size, z1: size };
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(container.clientWidth, container.clientHeight);
    this.labels.domElement.className = 'label-layer';
    container.appendChild(this.labels.domElement);

    const sky = 0xb9d4e6;
    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(sky, 260, 560);

    this.camera = new THREE.PerspectiveCamera(40, container.clientWidth / container.clientHeight, 0.15, 1500);
    this.camera.position.set(c - 15, 70, c + 85);

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.target.set(c, 0, c);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 2; // close enough to see a car's detail at the railway's scale
    this.controls.maxDistance = 240;
    this.controls.maxPolarAngle = 1.3;
    this.controls.zoomToCursor = true;

    this.scene.add(new THREE.HemisphereLight(0xdcecff, 0x6b5a3a, 1.1));
    const sun = this.sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(c - 70, 110, c - 50);
    sun.target.position.set(c, 0, c);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -125; sc.right = 125; sc.top = 125; sc.bottom = -125; sc.near = 10; sc.far = 400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  /** Arrow keys pan, Q/E rotate. (Letters are tool shortcuts.) */
  update(dt: number) {
    const k = this.keys, cam = this.camera, tgt = this.controls.target;
    const fwd = new THREE.Vector3().subVectors(tgt, cam.position).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, cam.up).normalize();
    const speed = cam.position.distanceTo(tgt) * 0.9 * dt;
    const move = new THREE.Vector3();
    if (k.has('arrowup')) move.add(fwd);
    if (k.has('arrowdown')) move.sub(fwd);
    if (k.has('arrowright')) move.add(right);
    if (k.has('arrowleft')) move.sub(right);
    if (move.lengthSq()) {
      move.normalize().multiplyScalar(speed);
      cam.position.add(move); tgt.add(move);
    }
    const rot = (k.has('q') ? 1 : 0) - (k.has('e') ? 1 : 0);
    if (rot) {
      const off = cam.position.clone().sub(tgt).applyAxisAngle(cam.up, rot * dt * 1.4);
      cam.position.copy(tgt).add(off);
    }
    // Keep the view over the map.
    const b = this.bounds;
    const cx = THREE.MathUtils.clamp(tgt.x, b.x0, b.x1), cz = THREE.MathUtils.clamp(tgt.z, b.z0, b.z1);
    if (cx !== tgt.x || cz !== tgt.z) {
      cam.position.x += cx - tgt.x; cam.position.z += cz - tgt.z;
      tgt.x = cx; tgt.z = cz;
    }
    this.controls.update();
    // The sun's shadows cover the ground round wherever the camera looks (snapped, so they don't shimmer).
    const sx = Math.round(tgt.x / 8) * 8, sz = Math.round(tgt.z / 8) * 8;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx - 70, 110, sz - 50);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
