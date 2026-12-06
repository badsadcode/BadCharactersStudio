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
import type { HostMessage, PageMessage } from './protocol';
import type { WorkerIn } from './worker';

// ─────────────────────────────────────────────────────────────── host bridge ──
interface WebView {
  postMessage(msg: unknown): void;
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

// ─────────────────────────────────────────────────────────────────── actor ──
interface Actor {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  action?: THREE.AnimationAction;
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
  const anim = gltf.animations[0];
  if (anim) {
    a.action = mixer.clipAction(anim);
    a.action.play();
    a.action.paused = !playback.playing;
  }
  return a;
}

function swapActor(next: Actor) {
  const time = actor?.action?.time ?? 0;
  if (actor) {
    scene.remove(actor.root, actor.helper);
    actor.mixer.stopAllAction();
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
  if (!actor) return;
  const box = new THREE.Box3().setFromObject(actor.root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const h = Math.max(size.y, 0.5);
  const dist = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.35;
  const dir = camera.position.clone().sub(controls.target).normalize();
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
}

// ─────────────────────────────────────────────────────────────────── worker ──
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (m: WorkerIn) => worker.postMessage(m);

/**
 * Latest-wins building: while the worker is busy, newer recipes replace the waiting one, so a
 * dragged slider never queues up a backlog of stale characters.
 */
let busy = false;
let waiting: { recipe: unknown; frame: boolean } | null = null;
let seq = 0;
let frameNext = false;
function build(recipe: unknown, frame: boolean) {
  if (busy) {
    waiting = { recipe, frame: frame || (waiting?.frame ?? false) };
    return;
  }
  busy = true;
  frameNext = frame;
  toHost({ type: 'building' });
  send({ op: 'build', seq: ++seq, recipe: recipe as never, clip: wantedClip });
}
function next() {
  busy = false;
  if (waiting) {
    const w = waiting;
    waiting = null;
    build(w.recipe, w.frame);
  }
}

const pending = new Map<number, (reply: Record<string, unknown>) => void>();
let callId = 1_000_000;
function callWorker(m: { op: 'call'; call: never } | { op: 'export'; recipe: never }): Promise<Record<string, unknown>> {
  const id = ++callId;
  return new Promise((res) => {
    pending.set(id, res);
    send({ ...m, id } as WorkerIn);
  });
}

worker.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  switch (m.op) {
    case 'catalog':
      toHost({ type: 'ready', catalog: m.catalog });
      if (!webview) {
        const r = await callWorker({ op: 'call', call: { kind: 'preset', preset: '' } as never });
        build(r.recipe, true);
      }
      break;
    case 'built': {
      const a = await makeActor(m.glb, m.clip);
      swapActor(a);
      if (frameNext) frameCamera();
      toHost({ type: 'built', stats: m.stats, clips: m.clips, clip: m.clip });
      next();
      break;
    }
    case 'clip':
      swapActor(await makeActor(m.glb, m.clip));
      break;
    case 'reply': {
      const res = pending.get(m.id);
      pending.delete(m.id);
      res?.(m);
      break;
    }
    case 'error':
      toHost({ type: 'error', message: m.message });
      if (m.seq !== undefined) next();
      if (m.id !== undefined) {
        const res = pending.get(m.id);
        pending.delete(m.id);
        res?.({ error: m.message });
      }
      break;
  }
};

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ───────────────────────────────────────────────────────────── host messages ──
async function onHost(msg: HostMessage) {
  switch (msg.type) {
    case 'recipe':
      build(msg.recipe, !!msg.frame);
      break;
    case 'play':
      wantedClip = msg.clip;
      if (actor && actor.clip !== msg.clip) send({ op: 'clip', seq: ++seq, clip: msg.clip });
      break;
    case 'playback':
      if (msg.playing !== undefined) playback.playing = msg.playing;
      if (msg.speed !== undefined) playback.speed = msg.speed;
      if (actor?.action) {
        actor.action.paused = !playback.playing;
        if (msg.time !== undefined) {
          actor.action.time = msg.time;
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
      const r = await callWorker({ op: 'call', call: msg.op as never });
      // the worker's own reply carries its internal id: put the host's id back on top
      toHost({ ...r, op: undefined, type: 'reply', id: msg.id });
      break;
    }
    case 'export': {
      const r = await callWorker({ op: 'export', recipe: msg.recipe as never });
      if (r.error) toHost({ type: 'reply', id: msg.id, error: r.error });
      else {
        const glb = r.glb as Uint8Array;
        toHost({ type: 'reply', id: msg.id, glb: toBase64(glb), bytes: glb.byteLength });
      }
      break;
    }
  }
}
webview?.addEventListener('message', (e) => onHost((typeof e.data === 'string' ? JSON.parse(e.data) : e.data) as HostMessage));
// for poking at it from devtools
(window as unknown as { studio: unknown }).studio = { onHost };

// ───────────────────────────────────────────────────────────────────── loop ──
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
}
const clock = new THREE.Clock();
let lastTimePost = 0;
function loop() {
  requestAnimationFrame(loop);
  resize();
  const dt = clock.getDelta();
  if (actor) {
    actor.mixer.update(playback.playing ? dt * playback.speed : 0);
    const now = performance.now();
    if (actor.action && now - lastTimePost > 100) {
      lastTimePost = now;
      toHost({ type: 'time', time: actor.action.time, duration: actor.action.getClip().duration, playing: playback.playing });
    }
  }
  controls.update();
  renderer.render(scene, camera);
}
loop();
send({ op: 'catalog' });
