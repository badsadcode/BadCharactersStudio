/**
 * The joint markers on an imported model: balls you drag onto the joints, and the bones between
 * them. The rules (which markers exist, what mirroring means) belong to the core's rigger; this
 * only draws and moves them.
 */
import * as THREE from 'three';
import { FINGERTIPS, MARKER_IDS, MARKER_LABELS, MARKER_LINKS, moveMirrored, type MarkerId, type Markers } from '../../core/src/rigger/markers';
import { fingersOf } from '../../core/src/core/fingers';
import type { V3 } from '../../core/src/core/math';
import type { Pane, Views } from './views';

const COLOUR = (id: MarkerId) => (id.endsWith('.L') ? 0xff5c8a : id.endsWith('.R') ? 0x5cd6ff : 0xffe14a);
/** how big a ball is, and how far from it a click still counts (CSS pixels) */
const RADIUS = 6;
const REACH = 13;

export interface MarkerEvents {
  /** a drag or nudge; `done` = let go (one undo step) */
  moved(markers: Markers, done: boolean): void;
  selected(id: MarkerId): void;
}

export class MarkerLayer {
  markers: Markers | null = null;
  mirror = true;
  selected: MarkerId = 'hip.L';
  private group = new THREE.Group();
  private balls = new Map<MarkerId, THREE.Mesh>();
  private ring: THREE.Mesh;
  private lineGeo = new THREE.BufferGeometry();
  private drag: { id: MarkerId; plane: THREE.Plane; offset: THREE.Vector3; pane: Pane; moved: boolean } | null = null;
  private lastPane: Pane['kind'] = '3d';
  private height = 1;
  /** fingertip markers in use: none without fingers, the thumb and the rig's fingers with them */
  private used = new Set<MarkerId>(MARKER_IDS.filter((id) => !FINGERTIPS.some((f) => id.startsWith(`${f}.`))));

  constructor(
    scene: THREE.Scene,
    private canvas: HTMLCanvasElement,
    private views: Views,
    private tip: HTMLElement,
    private on: MarkerEvents,
  ) {
    const sphere = new THREE.SphereGeometry(1, 20, 14);
    const flat = (color: number) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95, toneMapped: false });
    const lines = new THREE.LineSegments(this.lineGeo, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.6, toneMapped: false }));
    lines.renderOrder = 19;
    lines.frustumCulled = false;
    this.group.add(lines);
    this.ring = new THREE.Mesh(sphere, flat(0xffffff));
    this.ring.renderOrder = 20;
    this.group.add(this.ring);
    for (const id of MARKER_IDS) {
      const m = new THREE.Mesh(sphere, flat(COLOUR(id)));
      m.renderOrder = 21;
      this.balls.set(id, m);
      this.group.add(m);
    }
    this.group.visible = false;
    scene.add(this.group);

    // capture phase: a grab on a ball must win over orbiting and panning
    const stage = canvas.parentElement!;
    stage.addEventListener('pointerdown', (e) => this.down(e), true);
    stage.addEventListener('pointermove', (e) => this.move(e), true);
    stage.addEventListener('pointerup', (e) => this.up(e), true);
    stage.addEventListener('pointercancel', (e) => this.up(e), true);
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) this.tip.hidden = true;
    });
    canvas.addEventListener('keydown', (e) => this.key(e));
  }

  get visible() {
    return this.group.visible;
  }
  set visible(v: boolean) {
    this.group.visible = v && !!this.markers;
    if (!v) {
      this.tip.hidden = true;
      this.canvas.style.cursor = '';
    }
  }

  /** how many fingers the rig has (besides the thumb): which fingertip markers show */
  setFingers(n: number) {
    const tips = n > 0 ? ['thumb', ...fingersOf(n).map((f) => f.toLowerCase())] : [];
    this.used = new Set(MARKER_IDS.filter((id) => {
      const f = FINGERTIPS.find((t) => id.startsWith(`${t}.`));
      return !f || tips.includes(f);
    }));
    if (this.markers) this.set(this.markers);
  }

  set(markers: Markers, height = this.height) {
    this.markers = markers;
    this.height = height;
    for (const [id, m] of this.balls) {
      m.visible = this.used.has(id) && !!markers[id];
      if (markers[id]) m.position.set(...markers[id]);
    }
    if (!this.used.has(this.selected)) this.selected = 'hip.L';
    const pts: number[] = [];
    for (const [a, b] of MARKER_LINKS) if (this.used.has(a) && this.used.has(b) && markers[a] && markers[b]) pts.push(...markers[a], ...markers[b]);
    this.lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }

  /** put one marker at a point; its twin follows when mirroring */
  place(id: MarkerId, p: V3, done: boolean) {
    if (!this.markers) return;
    const v: V3 = [p[0], Math.max(0, p[1]), p[2]];
    this.set(this.mirror ? moveMirrored(this.markers, id, v) : { ...this.markers, [id]: v });
    this.on.moved(this.markers, done);
  }

  /** called before each pane is drawn: balls keep the same size on screen at any zoom */
  sizeFor(pane: Pane) {
    if (!this.group.visible) return;
    for (const [id, m] of this.balls) {
      const s = this.views.metresPerPixel(pane, m.position) * RADIUS;
      m.scale.setScalar(s);
      if (id === this.selected) {
        this.ring.position.copy(m.position);
        this.ring.scale.setScalar(s * 1.55);
      }
    }
  }

  select(id: MarkerId, tell = true) {
    if (this.selected === id) return;
    this.selected = id;
    if (tell) this.on.selected(id);
  }

  // ─────────────────────────────────────────────────────────── pointer ──
  private at(e: PointerEvent): { pane: Pane; x: number; y: number } | null {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const pane = this.views.paneAt(x);
    return pane ? { pane, x: x - pane.x, y: e.clientY - r.top } : null;
  }

  private ray(pane: Pane, x: number, y: number): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((x / pane.w) * 2 - 1, 1 - (y / pane.h) * 2), pane.camera);
    return rc.ray;
  }

  /** the ball nearest the pointer on screen; where several overlap, the selected one, then the nearest to the eye */
  private pick(pane: Pane, x: number, y: number): MarkerId | null {
    let best: { id: MarkerId; score: number } | null = null;
    for (const [id, m] of this.balls) {
      if (!m.visible) continue;
      const p = m.position.clone().project(pane.camera);
      const d = Math.hypot(((p.x + 1) / 2) * pane.w - x, ((1 - p.y) / 2) * pane.h - y);
      if (d > REACH) continue;
      const score = d + p.z * 0.5 - (id === this.selected ? 3 : 0);
      if (!best || score < best.score) best = { id, score };
    }
    return best?.id ?? null;
  }

  private down(e: PointerEvent) {
    if (!this.group.visible || e.button !== 0) return;
    const a = this.at(e);
    if (!a) return;
    this.lastPane = a.pane.kind;
    const id = this.pick(a.pane, a.x, a.y);
    if (!id) return;
    const ball = this.balls.get(id)!.position;
    const n = a.pane.camera.getWorldDirection(new THREE.Vector3()).negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, ball);
    const hit = this.ray(a.pane, a.x, a.y).intersectPlane(plane, new THREE.Vector3());
    this.drag = { id, plane, offset: hit ? ball.clone().sub(hit) : new THREE.Vector3(), pane: a.pane, moved: false };
    this.select(id);
    this.canvas.focus();
    this.canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  }

  private move(e: PointerEvent) {
    if (!this.group.visible) return;
    if (!this.drag) {
      const a = this.at(e);
      const id = a && e.buttons === 0 ? this.pick(a.pane, a.x, a.y) : null;
      this.canvas.style.cursor = id ? 'grab' : '';
      this.showTip(id, e);
      return;
    }
    e.stopPropagation();
    const r = this.canvas.getBoundingClientRect();
    const { pane, plane, offset, id } = this.drag;
    const hit = this.ray(pane, e.clientX - r.left - pane.x, e.clientY - r.top).intersectPlane(plane, new THREE.Vector3());
    if (!hit) return;
    hit.add(offset);
    this.drag.moved = true;
    this.canvas.style.cursor = 'grabbing';
    this.place(id, [hit.x, hit.y, hit.z], false);
    this.showTip(id, e);
  }

  private up(e: PointerEvent) {
    if (!this.drag) return;
    const moved = this.drag.moved;
    this.drag = null;
    this.canvas.style.cursor = 'grab';
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    e.stopPropagation();
    if (moved && this.markers) this.on.moved(this.markers, true);
  }

  private showTip(id: MarkerId | null, e: PointerEvent) {
    this.tip.hidden = !id;
    if (!id) return;
    this.tip.textContent = MARKER_LABELS[id];
    this.tip.style.left = `${e.clientX + 14}px`;
    this.tip.style.top = `${e.clientY + 12}px`;
  }

  /** arrow keys nudge the selected marker in the plane of the view last clicked (Shift fine, Ctrl coarse) */
  private key(e: KeyboardEvent) {
    const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const dir = dirs[e.key];
    if (!dir || !this.group.visible) return;
    e.preventDefault();
    const step = this.height * 0.002 * (e.shiftKey ? 0.1 : e.ctrlKey ? 10 : 1);
    const panes = this.views.panes();
    const { camera } = panes.find((p) => p.kind === this.lastPane) ?? panes[0];
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const p = this.balls.get(this.selected)!.position.clone().addScaledVector(right, dir[0] * step).addScaledVector(up, dir[1] * step);
    this.place(this.selected, [p.x, p.y, p.z], true);
  }
}
