/**
 * What the viewport looks through: the free 3D camera, or flat (orthographic) front and side
 * views, alone or next to each other. Flat views are for placing things exactly: a drag moves a
 * point in that view's plane and nowhere else.
 *
 * The flat views share one centre and one zoom, so in "split" the same height lines up across both.
 */
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ViewMode = '3d' | 'front' | 'side' | 'split';

export interface Pane {
  kind: '3d' | 'front' | 'side';
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  /** CSS pixels inside the canvas, y down */
  x: number;
  w: number;
  h: number;
}

const FAR = 100;

export class Views {
  mode: ViewMode = '3d';
  private centre = new THREE.Vector3(0, 0.9, 0);
  /** half the visible height, metres */
  private half = 1.1;
  private front = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, FAR * 2);
  private side = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, FAR * 2);
  private panning: { pane: Pane; x: number; y: number } | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private persp: THREE.PerspectiveCamera,
    private controls: OrbitControls,
    private labels: HTMLElement,
  ) {
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      const pane = this.paneAt(e.offsetX);
      if (this.mode === '3d' || !pane) return;
      this.panning = { pane, x: e.offsetX, y: e.offsetY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.panning) return;
      const s = (2 * this.half) / Math.max(1, canvas.clientHeight);
      const dx = (e.offsetX - this.panning.x) * s;
      this.centre.y += (e.offsetY - this.panning.y) * s;
      if (this.panning.pane.kind === 'front') this.centre.x -= dx;
      else this.centre.z += dx; // seen from the character's left, +Z points left
      this.panning.x = e.offsetX;
      this.panning.y = e.offsetY;
    });
    const stop = () => (this.panning = null);
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }

  set(mode: ViewMode) {
    this.mode = mode;
    this.controls.enabled = mode === '3d';
    this.labels.replaceChildren(
      ...this.panes()
        .filter((p) => p.kind !== '3d')
        .map((p) => {
          const d = document.createElement('div');
          d.textContent = p.kind === 'front' ? 'Front' : 'Side (from the character’s left)';
          d.style.left = mode === 'split' && p.kind === 'side' ? '50%' : '0';
          return d;
        }),
    );
    this.labels.classList.toggle('split', mode === 'split');
  }

  panes(): Pane[] {
    const W = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    switch (this.mode) {
      case '3d':
        return [{ kind: '3d', camera: this.persp, x: 0, w: W, h }];
      case 'front':
        return [{ kind: 'front', camera: this.front, x: 0, w: W, h }];
      case 'side':
        return [{ kind: 'side', camera: this.side, x: 0, w: W, h }];
      case 'split': {
        const w = Math.floor(W / 2);
        return [
          { kind: 'front', camera: this.front, x: 0, w, h },
          { kind: 'side', camera: this.side, x: w, w: W - w, h },
        ];
      }
    }
  }

  paneAt(x: number): Pane | undefined {
    return this.panes().find((p) => x >= p.x && x < p.x + p.w);
  }

  /** metres per CSS pixel at a point, for things drawn at a constant size on screen */
  metresPerPixel(p: Pane, at: THREE.Vector3): number {
    if (p.kind !== '3d') return (2 * this.half) / Math.max(1, p.h);
    const depth = at.clone().sub(this.persp.position).dot(this.persp.getWorldDirection(new THREE.Vector3()));
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)) * Math.max(0.01, depth)) / Math.max(1, p.h);
  }

  /** point every camera at the box */
  frame(box: THREE.Box3) {
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const h = Math.max(size.y, 0.05);
    const dist = (h / (2 * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)))) * 1.35;
    const dir = this.persp.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(centre);
    this.persp.position.copy(centre).addScaledVector(dir, dist);
    this.centre.copy(centre);
    this.half = h * 0.56;
    for (const p of this.panes()) {
      if (p.kind !== '3d') this.half = Math.max(this.half, ((p.kind === 'front' ? size.x : size.z) * 0.56 * p.h) / Math.max(1, p.w));
    }
  }

  update() {
    for (const p of this.panes()) {
      const aspect = p.w / Math.max(1, p.h);
      if (p.kind === '3d') {
        if (this.persp.aspect !== aspect) {
          this.persp.aspect = aspect;
          this.persp.updateProjectionMatrix();
        }
        continue;
      }
      const c = p.camera as THREE.OrthographicCamera;
      c.top = this.half;
      c.bottom = -this.half;
      c.right = this.half * aspect;
      c.left = -c.right;
      c.position.copy(this.centre);
      if (p.kind === 'front') c.position.z += FAR;
      else c.position.x += FAR;
      c.lookAt(this.centre);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
    }
  }

  private onWheel(e: WheelEvent) {
    const pane = this.paneAt(e.offsetX);
    if (this.mode === '3d' || !pane) return;
    e.preventDefault();
    // zoom about the pointer: what's under it stays under it
    const k = Math.exp(e.deltaY * 0.0012);
    const shift = ((2 * this.half) / Math.max(1, pane.h)) * (1 - k);
    const dx = (e.offsetX - pane.x - pane.w / 2) * shift;
    const dy = (e.offsetY - pane.h / 2) * shift;
    this.half *= k;
    this.centre.y -= dy;
    if (pane.kind === 'front') this.centre.x += dx;
    else this.centre.z -= dx;
  }
}
