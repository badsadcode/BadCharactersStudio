/**
 * BadCharacters Studio viewport: a three.js scene that shows what the generator worker builds,
 * driven entirely by the WPF host through WebView2 messages (see protocol.ts).
 *
 * Opened in a plain browser (npm run dev) it has no host, so it shows the first preset by
 * itself: handy for working on the viewport without the Studio.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MarkerId, Markers } from '../../core/src/rigger/markers';
import { MarkerLayer } from './markers';
import type { HostMessage, PageMessage, RigOptions, Subject } from './protocol';
import { Views } from './views';
import type { WorkerIn } from './worker';

// ─────────────────────────────────────────────────────────────── host bridge ──
interface WebView {
  postMessage(msg: unknown): void;
  postMessageWithAdditionalObjects?(msg: unknown, objects: ArrayLike<unknown>): void;
  addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void;
}
const webview: WebView | undefined = (window as unknown as { chrome?: { webview?: WebView } }).chrome?.webview;
const toHost = (msg: PageMessage) => (webview ? webview.postMessage(msg) : console.log('→ host', msg));

// ──────────────────────────────────────────────────────────────────── scene ──
const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
camera.position.set(1.6, 1.4, 3.6);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.target.set(0, 0.85, 0);
scene.add(new THREE.HemisphereLight(0xe8e4ff, 0x3a2f45, 0.9));
const sun = new THREE.DirectionalLight(0xfff0e0, 2.4);
sun.position.set(2.5, 5, 3.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
scene.add(sun);
const rim = new THREE.DirectionalLight(0x9d8cff, 1.1);
rim.position.set(-3, 2.5, -3);
scene.add(rim);
const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.ShadowMaterial({ opacity: 0.35 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.002;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(30, 60, 0x4a3f6b, 0x2e2843);
(grid.material as THREE.Material).transparent = true;
(grid.material as THREE.Material).opacity = 0.7;
grid.position.y = -0.001;
scene.add(grid);

const views = new Views(canvas, camera, controls, document.getElementById('labels')!);
const markers = new MarkerLayer(scene, canvas, views, document.getElementById('tip')!, {
  moved(m, done) {
    rig.markers = m;
    rig.dirty = true;
    toHost({ type: 'rigMarkers', markers: m, done });
    if (done) showClip();
  },
  selected: (marker) => toHost({ type: 'rigSelected', marker }),
});

// ─────────────────────────────────────────────────────────────────── actor ──
interface Actor {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  action?: THREE.AnimationAction;
  /** a gun's own moving parts (magazine, bolt, slide), kept in step with the body */
  gun?: GunPart[];
  clip: string;
  meshes: THREE.Mesh[];
  helper: THREE.SkeletonHelper;
  sockets: THREE.Object3D[];
  lit: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
}
let actor: Actor | null = null;
const loader = new GLTFLoader();
const view = { shading: 'lit' as 'lit' | 'unlit' | 'wire', bones: false, sockets: false, grid: true };
const playback = { playing: true, speed: 1 };
let wantedClip = 'Idle';

/**
 * A gun's own clips (Weapon_Fire, Weapon_Reload, Weapon_Cycle) beside the body's: the body clip says which
 * ones it goes with, when they start and how fast (core/src/core/guns.ts), and they follow its time.
 */
interface GunPart {
  action: THREE.AnimationAction;
  starts: number[];
  rate: number;
}
function gunParts(mixer: THREE.AnimationMixer, all: THREE.AnimationClip[], info: { extras?: { props?: object } } | undefined): GunPart[] {
  const p = (info?.extras?.props ?? {}) as Record<string, number | number[] | string | undefined>;
  const out: GunPart[] = [];
  const part = (name: unknown, starts: number[], rate: unknown) => {
    const clip = all.find((x) => x.name === `Weapon_${String(name)}`);
    if (!clip) return;
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    action.paused = true;
    out.push({ action, starts, rate: typeof rate === 'number' ? rate : 1 });
  };
  const start = typeof p.weaponStart === 'number' ? p.weaponStart : 0;
  // once, once per shot (full auto), or once per rack (a jam)
  const again = (p.shots ?? p.racks) as number[] | undefined;
  if (p.weaponClip) part(p.weaponClip, Array.isArray(again) ? again.map((t) => start + t - again[0]) : [start], p.weaponRate);
  if (p.cycleClip) part(p.cycleClip, [p.cycleStart as number], p.cycleRate);
  return out;
}
function followGun(a: Actor) {
  if (!a.gun || !a.action) return;
  const t = a.action.time;
  for (const g of a.gun) {
    const from = g.starts.filter((s) => s <= t).pop();
    g.action.paused = true;
    g.action.enabled = true;
    g.action.time = from === undefined ? 0 : Math.min(g.action.getClip().duration, (t - from) * g.rate);
  }
}

async function makeActor(glb: Uint8Array, clip: string): Promise<Actor> {
  const ab = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  const gltf = await new Promise<import('three/examples/jsm/loaders/GLTFLoader.js').GLTF>((res, rej) => loader.parse(ab, '', res, rej));
  const root = gltf.scene;
  const meshes: THREE.Mesh[] = [];
  const sockets: THREE.Object3D[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      meshes.push(m);
    }
    if (o.name.startsWith('Socket_')) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.025), new THREE.MeshBasicMaterial({ color: 0xffb35c, depthTest: false }));
      s.renderOrder = 10;
      o.add(s);
      sockets.push(s);
    }
  });
  const helper = new THREE.SkeletonHelper(root);
  (helper.material as THREE.LineBasicMaterial).depthTest = false;
  helper.renderOrder = 9;
  const mixer = new THREE.AnimationMixer(root);
  const a: Actor = { root, mixer, clip, meshes, helper, sockets, lit: new Map(meshes.map((m) => [m, m.material])) };
  // (a gun in the hands brings its own clips, named Weapon_…)
  const anim = gltf.animations.find((x) => x.name === clip) ?? gltf.animations[0];
  if (anim) {
    a.action = mixer.clipAction(anim);
    a.action.play();
    a.action.paused = !playback.playing;
    // (the loader drops a clip's extras: they're read from the file itself)
    const defs = (gltf.parser.json as { animations?: { name?: string; extras?: { props?: object } }[] }).animations;
    a.gun = gunParts(mixer, gltf.animations, defs?.find((x) => x.name === anim.name));
  }
  return a;
}

/** an imported model brings its own textures along on every clip: let the old ones go */
function dispose(a: Actor) {
  a.helper.dispose();
  for (const m of a.meshes) {
    m.geometry.dispose();
    const orig = a.lit.get(m)!;
    for (const mat of Array.isArray(orig) ? orig : [orig]) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  }
}

function swapActor(next: Actor) {
  const time = actor?.action?.time ?? 0;
  if (actor) {
    scene.remove(actor.root, actor.helper);
    actor.mixer.stopAllAction();
    dispose(actor);
  }
  actor = next;
  scene.add(next.root, next.helper);
  // keep the animation phase across rebuilds, so dragging a slider doesn't restart the walk
  if (next.action && time) next.action.time = time % next.action.getClip().duration;
  applyView();
}

function applyView() {
  grid.visible = view.grid;
  if (!actor) return;
  actor.helper.visible = view.bones;
  for (const s of actor.sockets) s.visible = view.sockets;
  for (const m of actor.meshes) {
    const orig = actor.lit.get(m)!;
    const list = Array.isArray(orig) ? orig : [orig];
    if (view.shading === 'unlit') {
      const basic = list.map((o) => {
        const src = o as THREE.MeshStandardMaterial;
        return new THREE.MeshBasicMaterial({ color: src.color, map: src.map, transparent: src.transparent, opacity: src.opacity });
      });
      m.material = Array.isArray(orig) ? basic : basic[0];
    } else {
      m.material = orig;
      for (const o of list) (o as THREE.MeshStandardMaterial).wireframe = view.shading === 'wire';
    }
  }
}

function frameCamera() {
  if (actor) views.frame(new THREE.Box3().setFromObject(actor.root));
}

// ─────────────────────────────────────────────────────────────────── worker ──
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (m: WorkerIn) => worker.postMessage(m);

/**
 * Latest-wins building: while the worker is busy, newer requests replace the waiting one, so a
 * dragged slider never queues up a backlog of stale characters. Results for a subject that is no
 * longer on stage are dropped.
 */
type Job = { subject: 'character'; recipe: unknown; frame: boolean } | { subject: 'model'; frame: boolean };
let subject: Subject = 'character';
let busy = false;
let waiting: Job | null = null;
let seq = 0;
let frameNext = false;
function build(job: Job) {
  if (busy) {
    waiting = { ...job, frame: job.frame || (waiting?.subject === job.subject && waiting.frame) };
    return;
  }
  busy = true;
  frameNext = job.frame;
  toHost({ type: 'building' });
  if (job.subject === 'model') {
    rig.dirty = false;
    send({ op: 'rigBuild', seq: ++seq, markers: rig.markers!, options: rig.options, clip: clipNow() });
  } else send({ op: 'build', seq: ++seq, recipe: job.recipe as never, clip: clipNow() });
}
function next() {
  busy = false;
  const w = waiting;
  waiting = null;
  if (w && w.subject === subject) build(w);
}

/** your own model: markers and options as the Studio last set them (the mesh lives in the worker) */
const rig = {
  loaded: false,
  markers: null as Markers | null,
  options: {} as RigOptions,
  /** placing markers: the model stands in its own pose with the balls on it */
  placing: false,
  /** changed since the last build */
  dirty: false,
};
const clipNow = () => (subject === 'model' && rig.placing ? 'RestPose' : wantedClip);
function buildModel(frame: boolean) {
  if (subject === 'model' && rig.loaded) build({ subject: 'model', frame });
}
/** clips of whatever is on stage */
let clipList: string[] = [];
/** play what should be playing now; a changed rig is rebuilt first (not while placing: nothing to see yet) */
function showClip() {
  if (subject === 'model' && rig.dirty && !rig.placing) return buildModel(false);
  if (busy) return; // checked again when the running build lands
  if (actor && actor.clip !== clipNow() && clipList.includes(clipNow())) send({ op: 'clip', seq: ++seq, clip: clipNow(), subject });
}

const pending = new Map<number, (reply: Record<string, unknown>) => void>();
let callId = 1_000_000;
type WithoutId<T> = T extends { id: number } ? Omit<T, 'id'> : never;
function callWorker(m: WithoutId<WorkerIn>, transfer: Transferable[] = []): Promise<Record<string, unknown>> {
  const id = ++callId;
  return new Promise((res) => {
    pending.set(id, res);
    worker.postMessage({ ...m, id }, transfer);
  });
}

worker.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  switch (m.op) {
    case 'catalog':
      toHost({ type: 'ready', catalog: m.catalog });
      if (!webview) {
        const r = await callWorker({ op: 'call', call: { kind: 'preset', preset: '' } });
        build({ subject: 'character', recipe: r.recipe, frame: true });
      }
      break;
    case 'built': {
      if (m.subject === subject) {
        const a = await makeActor(m.glb, m.clip);
        if (m.subject === subject) {
          swapActor(a);
          clipList = m.clips;
          if (frameNext) frameCamera();
          toHost({ type: 'built', subject: m.subject, stats: m.stats, clips: m.clips, clip: m.clip });
        }
      }
      next();
      showClip(); // another clip may have been picked while this was being built
      break;
    }
    case 'clip': {
      // only the newest request counts: clips can be clicked faster than a big model loads
      const a = m.subject === subject && m.seq === seq ? await makeActor(m.glb, m.clip) : null;
      if (a && m.subject === subject && m.seq === seq) swapActor(a);
      break;
    }
    case 'reply': {
      const res = pending.get(m.id);
      pending.delete(m.id);
      res?.(m);
      break;
    }
    case 'error':
      toHost({ type: 'error', message: m.message });
      if (m.seq !== undefined) {
        if (subject === 'model') rig.dirty = true; // it never got built: try again on the next change
        next();
      }
      if (m.id !== undefined) {
        const res = pending.get(m.id);
        pending.delete(m.id);
        res?.({ error: m.message });
      }
      break;
  }
};

function replyGlb(id: number, r: Record<string, unknown>) {
  if (r.error) return toHost({ type: 'reply', id, error: r.error });
  const glb = r.glb as Uint8Array;
  toHost({ type: 'reply', id, glb: toBase64(glb), bytes: glb.byteLength });
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ───────────────────────────────────────────────────────────── host messages ──
async function onHost(msg: HostMessage) {
  switch (msg.type) {
    case 'recipe':
      build({ subject: 'character', recipe: msg.recipe, frame: !!msg.frame });
      break;
    case 'play':
      wantedClip = msg.clip;
      showClip();
      break;
    case 'playback':
      if (msg.playing !== undefined) playback.playing = msg.playing;
      if (msg.speed !== undefined) playback.speed = msg.speed;
      if (actor?.action) {
        actor.action.paused = !playback.playing;
        if (msg.time !== undefined) {
          actor.action.time = msg.time;
          followGun(actor);
          actor.mixer.update(0);
        }
      }
      break;
    case 'view':
      Object.assign(view, Object.fromEntries(Object.entries(msg).filter(([k, v]) => k !== 'type' && v !== undefined)));
      applyView();
      break;
    case 'frame':
      frameCamera();
      break;
    case 'op': {
      const r = await callWorker({ op: 'call', call: msg.op });
      // the worker's own reply carries its internal id: put the host's id back on top
      toHost({ ...r, op: undefined, type: 'reply', id: msg.id });
      break;
    }
    case 'export':
      replyGlb(msg.id, await callWorker({ op: 'export', recipe: msg.recipe as never }));
      break;
    case 'camera':
      views.set(msg.mode);
      frameCamera();
      break;
    case 'subject':
      if (subject === msg.subject) break;
      subject = msg.subject;
      markers.visible = subject === 'model' && rig.placing;
      buildModel(true); // (a character comes with its own 'recipe' message)
      break;
    case 'rigLoad': {
      try {
        const res = await fetch(msg.url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`the file can't be read (${res.status})`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const r = await callWorker(
          { op: 'rigLoad', bytes, name: msg.name, height: msg.height, yaw: msg.yaw, markers: msg.markers as Markers | undefined, markersHeight: msg.markersHeight },
          [bytes.buffer],
        );
        if (r.error) throw new Error(String(r.error).split('\n')[0]);
        Object.assign(rig, { loaded: true, markers: r.markers, options: msg.options, placing: msg.placing, dirty: true });
        markers.setFingers(msg.options.fingers ?? 0);
        markers.set(r.markers as Markers, r.height as number);
        markers.visible = subject === 'model' && rig.placing;
        toHost({ ...r, op: undefined, type: 'reply', id: msg.id });
        buildModel(true);
      } catch (err) {
        toHost({ type: 'reply', id: msg.id, error: (err as Error).message });
      }
      break;
    }
    case 'rigSet':
      if (msg.mirror !== undefined) markers.mirror = msg.mirror;
      if (msg.selected !== undefined) markers.select(msg.selected as MarkerId, false);
      if (msg.markers) {
        rig.markers = msg.markers as Markers;
        rig.dirty = true;
        markers.set(rig.markers);
      }
      if (msg.options) {
        rig.options = msg.options;
        rig.dirty = true;
        markers.setFingers(msg.options.fingers ?? 0);
      }
      if (msg.placing !== undefined) rig.placing = msg.placing;
      markers.visible = subject === 'model' && rig.placing;
      if (rig.loaded && subject === 'model') showClip();
      break;
    case 'rigMove':
      markers.place(msg.marker as MarkerId, [msg.x, msg.y, msg.z], true);
      break;
    case 'rigAuto':
      toHost({ ...(await callWorker({ op: 'rigAuto' })), op: undefined, type: 'reply', id: msg.id });
      break;
    case 'rigExport':
      if (rig.markers) replyGlb(msg.id, await callWorker({ op: 'rigExport', markers: rig.markers, options: rig.options, clips: msg.clips }));
      else toHost({ type: 'reply', id: msg.id, error: 'No model is loaded' });
      break;
  }
}
webview?.addEventListener('message', (e) => onHost((typeof e.data === 'string' ? JSON.parse(e.data) : e.data) as HostMessage));
// a model file dropped on the viewport: the Studio gets the file itself, so it knows the path
canvas.addEventListener('dragover', (e) => e.preventDefault());
canvas.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files;
  if (f?.length) webview?.postMessageWithAdditionalObjects?.({ type: 'drop' }, f);
});
// the Studio's shortcuts, pressed while the viewport has the focus (a key the Studio already handled
// never gets here, so nothing happens twice)
const PLAIN = new Set(['Space', 'KeyF']);
const CTRL = new Set(['KeyZ', 'KeyY', 'KeyS', 'KeyO', 'KeyE', 'KeyN']);
canvas.addEventListener('keydown', (e) => {
  if (e.altKey || !(e.ctrlKey ? CTRL : PLAIN).has(e.code)) return;
  e.preventDefault();
  toHost({ type: 'key', key: e.code, ctrl: e.ctrlKey, shift: e.shiftKey });
});
// for poking at it from devtools
(window as unknown as { studio: unknown }).studio = { onHost };

// ───────────────────────────────────────────────────────────────────── loop ──
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
  }
}
const clock = new THREE.Clock();
let lastTimePost = 0;
function loop() {
  requestAnimationFrame(loop);
  resize();
  const dt = clock.getDelta();
  if (actor) {
    followGun(actor);
    actor.mixer.update(playback.playing ? dt * playback.speed : 0);
    const now = performance.now();
    if (actor.action && now - lastTimePost > 100) {
      lastTimePost = now;
      toHost({ type: 'time', time: actor.action.time, duration: actor.action.getClip().duration, playing: playback.playing });
    }
  }
  if (views.mode === '3d') controls.update();
  views.update();
  renderer.setScissorTest(true);
  for (const p of views.panes()) {
    renderer.setViewport(p.x, 0, p.w, p.h);
    renderer.setScissor(p.x, 0, p.w, p.h);
    markers.sizeFor(p);
    renderer.render(scene, p.camera);
  }
}
loop();
send({ op: 'catalog' });
