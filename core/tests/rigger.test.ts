import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { randomRecipe, StyleId } from '../src/core/recipe';
import { generateCharacter } from '../src/core/character';
import { buildGltf, toGlb } from '../src/export/gltf';
import { loadModel } from '../src/rigger/model';
import { autoMarkers, CORE_MARKERS, MARKER_IDS, moveMirrored } from '../src/rigger/markers';
import { fitSkeleton } from '../src/rigger/fit';
import { computeRetarget } from '../src/rigger/retarget';
import { prepareRig, rigModel, writeRig } from '../src/rigger/rig';
import { parseGlb, readAccessor } from '../src/rigger/glb';
import type { RaceId } from '../src/core/races';
import { worldPose } from '../src/core/anim';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const validator = require('gltf-validator');

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * One of our own characters with its skeleton stripped off: a plain static GLB, like something
 * from Blender. Returns it plus the generator's own dominant bone per vertex as ground truth.
 */
function unrigged(style: StyleId, theme: string, race: RaceId, pose: 'A' | 'T', wrap?: { scale: number; yaw: number }, fingers = 0) {
  const rc = randomRecipe(11, style, theme, race);
  rc.rig.restPose = pose;
  rc.rig.fingers = fingers;
  const ch = generateCharacter(rc);
  const { json, bin } = buildGltf(ch, { animations: false });
  const g = { json, bin };
  const truth: number[] = [];
  for (const p of json.meshes[0].primitives) {
    const J = readAccessor(g, p.attributes.JOINTS_0).data;
    const W = readAccessor(g, p.attributes.WEIGHTS_0).data;
    for (let i = 0; i < J.length; i += 4) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (W[i + k] > W[i + b]) b = k;
      let bone = J[i + b];
      if (ch.skeleton.bones[bone].name.includes('Thumb')) bone = ch.skeleton.bones[bone].parent; // we skin thumbs to the hand
      truth.push(bone);
    }
    delete p.attributes.JOINTS_0;
    delete p.attributes.WEIGHTS_0;
  }
  delete json.skins;
  const meshNode = json.nodes.findIndex((n: any) => n.mesh !== undefined);
  delete json.nodes[meshNode].skin;
  if (wrap) {
    // put the mesh under a parent with odd units and a turn, the way exporters often do
    const parent = json.nodes.length;
    const a = (wrap.yaw * Math.PI) / 180;
    json.nodes.push({ name: 'Armature_ish', children: [meshNode], scale: [wrap.scale, wrap.scale, wrap.scale], rotation: [0, Math.sin(a / 2), 0, Math.cos(a / 2)] });
    json.scenes[0].nodes = json.scenes[0].nodes.filter((n: number) => n !== meshNode).concat(parent);
  }
  return { ch, glb: toGlb(json, bin), truth };
}

function dominant(glb: Uint8Array): number[] {
  const g = parseGlb(glb);
  const out: number[] = [];
  for (const p of g.json.meshes[0].primitives) {
    const J = readAccessor(g, p.attributes.JOINTS_0).data;
    const W = readAccessor(g, p.attributes.WEIGHTS_0).data;
    for (let i = 0; i < J.length; i += 4) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (W[i + k] > W[i + b]) b = k;
      out.push(J[i + b]);
    }
  }
  return out;
}

describe('auto-rigger', () => {
  const cases: [StyleId, string, RaceId, 'A' | 'T', number][] = [
    ['realistic', 'athlete', 'human', 'A', 0.95],
    ['realistic', 'athlete', 'human', 'T', 0.93],
    ['blocky', 'athlete', 'human', 'A', 0.93],
    ['chibi', 'athlete', 'human', 'A', 0.88],
    ['stylized', 'explorer', 'elf', 'T', 0.92],
    ['heroic', 'knight', 'orc', 'A', 0.92],
  ];
  for (const [style, theme, race, pose, min] of cases) {
    it(`${style} ${race} (${pose}-pose): skins like the generator would, validator-clean, all clips`, async () => {
      const { ch, glb, truth } = unrigged(style, theme, race, pose);
      const model = loadModel(glb);
      const r = rigModel(model, autoMarkers(model.positions, model.triangles));
      // dominant bone is the generator's, or its parent / child (where blends legitimately differ)
      const got = dominant(r.glb);
      const bones = ch.skeleton.bones;
      let ok = 0;
      for (let i = 0; i < truth.length; i++) if (got[i] === truth[i] || bones[got[i]].parent === truth[i] || bones[truth[i]].parent === got[i]) ok++;
      expect(ok / truth.length).toBeGreaterThan(min);
      const report = await validator.validateBytes(r.glb);
      expect(report.issues.numErrors).toBe(0);
      const g = parseGlb(r.glb);
      expect(g.json.animations.map((a: any) => a.name)).toEqual(ch.clips.map((c) => c.name));
      // weights: 4 per vertex, summing to 1, only real joints
      for (const p of g.json.meshes[0].primitives) {
        const W = readAccessor(g, p.attributes.WEIGHTS_0).data;
        const J = readAccessor(g, p.attributes.JOINTS_0).data;
        for (let i = 0; i < W.length; i += 4) expect(Math.abs(W[i] + W[i + 1] + W[i + 2] + W[i + 3] - 1)).toBeLessThan(1e-5);
        for (const j of J) expect(j).toBeLessThan(g.json.skins[0].joints.length);
      }
    });
  }

  it('keeps the original materials, textures and images byte for byte', () => {
    const { glb } = unrigged('stylized', 'explorer', 'human', 'A');
    const src = parseGlb(glb);
    const model = loadModel(glb);
    const out = parseGlb(rigModel(model, autoMarkers(model.positions, model.triangles)).glb);
    expect(out.json.materials).toEqual(src.json.materials);
    expect(out.json.textures).toEqual(src.json.textures);
    expect(out.json.images.length).toBe(src.json.images.length);
    src.json.images.forEach((im: any, i: number) => {
      const a = src.json.bufferViews[im.bufferView];
      const b = out.json.bufferViews[out.json.images[i].bufferView];
      expect(Buffer.from(out.bin.subarray(b.byteOffset, b.byteOffset + b.byteLength)).equals(Buffer.from(src.bin.subarray(a.byteOffset, a.byteOffset + a.byteLength)))).toBe(true);
    });
  });

  it('carries morph targets (shape keys) through, transformed with the mesh', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A', { scale: 100, yaw: 0 });
    const src = parseGlb(glb);
    const model = loadModel(glb, { height: 1.8 });
    const out = parseGlb(rigModel(model, autoMarkers(model.positions, model.triangles)).glb);
    const names = src.json.meshes[0].extras.targetNames;
    expect(out.json.meshes[0].extras.targetNames).toEqual(names);
    expect(out.json.meshes[0].primitives[0].targets.length).toBe(names.length);
    // deltas scale with the mesh: the file was in centimetres (×100), we brought it back to metres
    const a = readAccessor(src, src.json.meshes[0].primitives[0].targets[0].POSITION).data;
    const b = readAccessor(out, out.json.meshes[0].primitives[0].targets[0].POSITION).data;
    const k = model.height / model.sourceHeight;
    let maxA = 0;
    let err = 0;
    for (let i = 0; i < a.length; i++) {
      maxA = Math.max(maxA, Math.abs(a[i]));
      err = Math.max(err, Math.abs(b[i] - a[i] * 100 * k));
    }
    expect(maxA).toBeGreaterThan(0);
    expect(err).toBeLessThan(1e-4);
  });

  it('handles centimetre units and a model facing away (node transforms baked in)', () => {
    const { glb, truth, ch } = unrigged('realistic', 'athlete', 'human', 'A', { scale: 100, yaw: 180 });
    const model = loadModel(glb, { yaw: 180, height: 1.8 });
    expect(model.height).toBeCloseTo(1.8, 5);
    let minY = Infinity;
    for (let i = 1; i < model.positions.length; i += 3) minY = Math.min(minY, model.positions[i]);
    expect(minY).toBeCloseTo(0, 5);
    const mk = autoMarkers(model.positions, model.triangles);
    // facing +Z again: the character's left hand is on +X, the toes point forward
    expect(mk['wrist.L'][0]).toBeGreaterThan(0.2);
    expect(mk['toes.L'][2]).toBeGreaterThan(mk['ankle.L'][2]);
    const got = dominant(rigModel(model, mk).glb);
    const bones = ch.skeleton.bones;
    let ok = 0;
    for (let i = 0; i < truth.length; i++) if (got[i] === truth[i] || bones[got[i]].parent === truth[i] || bones[truth[i]].parent === got[i]) ok++;
    expect(ok / truth.length).toBeGreaterThan(0.95);
  });

  it('places the markers near the true joints', () => {
    const { ch, glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    const W = (n: string) => ch.skeleton.bones[ch.skeleton.index[n]].world;
    const H = model.height;
    const pairs: [string, string][] = [
      ['shoulder.L', 'LeftUpperArm'], ['elbow.L', 'LeftLowerArm'], ['wrist.L', 'LeftHand'],
      ['knee.L', 'LeftLowerLeg'], ['ankle.L', 'LeftFoot'], ['knee.R', 'RightLowerLeg'], ['wrist.R', 'RightHand'],
    ];
    for (const [m, b] of pairs) {
      const p = mk[m as keyof typeof mk];
      const q = W(b);
      expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / H, `${m}`).toBeLessThan(0.06);
    }
    expect(Math.abs(mk.groin[1] - (W('Hips')[1] - 0.045 * H)) / H).toBeLessThan(0.05);
  });

  it('stance 0: plays clips on straightened legs when the model stands with its legs apart', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    // splay the legs: knees and ankles move outward, like a model standing with feet apart
    for (const [id, dx] of [['knee', 0.05], ['ankle', 0.1], ['toes', 0.1]] as const) {
      mk[`${id}.L`] = [mk[`${id}.L`][0] + dx, mk[`${id}.L`][1], mk[`${id}.L`][2]];
      mk[`${id}.R`] = [mk[`${id}.R`][0] - dx, mk[`${id}.R`][1], mk[`${id}.R`][2]];
    }
    const r = rigModel(model, mk, 'Imported', { stance: 0 });
    const sk = r.fitted.skeleton;
    const clip = (n: string) => r.clips.find((c) => c.name === n)!;
    const rest = worldPose(sk, clip('RestPose').sample(0));
    const hipGap = rest.pos[sk.index.LeftUpperLeg][0] - rest.pos[sk.index.RightUpperLeg][0];
    expect(rest.pos[sk.index.LeftFoot][0] - rest.pos[sk.index.RightFoot][0]).toBeGreaterThan(hipGap + 0.15); // bind pose untouched
    const restAnkle = rest.pos[sk.index.LeftFoot][1];
    const idle = worldPose(sk, clip('Idle').sample(0));
    // feet come in under the hips, and stay on the floor (not sunk, not floating)
    expect(Math.abs(idle.pos[sk.index.LeftFoot][0] - idle.pos[sk.index.RightFoot][0] - hipGap)).toBeLessThan(0.03);
    for (const n of ['Idle', 'Walk', 'Crouch']) {
      let lo = Infinity;
      for (let i = 0; i < 16; i++) {
        const wp = worldPose(sk, clip(n).sample((i / 16) * clip(n).duration));
        lo = Math.min(lo, wp.pos[sk.index.LeftFoot][1], wp.pos[sk.index.RightFoot][1]);
      }
      expect(Math.abs(lo - restAnkle), n).toBeLessThan(0.04 * model.height);
    }
  });

  it('stance 1 (default): a wide stance stays as wide as modelled, feet on the floor and planted', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    for (const [id, dx] of [['knee', 0.05], ['ankle', 0.1], ['toes', 0.1]] as const) {
      mk[`${id}.L`] = [mk[`${id}.L`][0] + dx, mk[`${id}.L`][1], mk[`${id}.L`][2]];
      mk[`${id}.R`] = [mk[`${id}.R`][0] - dx, mk[`${id}.R`][1], mk[`${id}.R`][2]];
    }
    const r = rigModel(model, mk);
    const sk = r.fitted.skeleton;
    const clip = (n: string) => r.clips.find((c) => c.name === n)!;
    const restGap = mk['ankle.L'][0] - mk['ankle.R'][0];
    const restAnkle = mk['ankle.L'][1];
    const idle0 = worldPose(sk, clip('Idle').sample(0));
    const gap = idle0.pos[sk.index.LeftFoot][0] - idle0.pos[sk.index.RightFoot][0];
    expect(Math.abs(gap - restGap)).toBeLessThan(0.03 * model.height);
    // planted: the feet don't wander while the body sways
    let drift = 0;
    for (let i = 0; i <= 24; i++) {
      const wp = worldPose(sk, clip('Idle').sample((i / 24) * clip('Idle').duration));
      for (const n of ['LeftFoot', 'RightFoot']) drift = Math.max(drift, Math.hypot(...([0, 1, 2].map((j) => wp.pos[sk.index[n]][j] - idle0.pos[sk.index[n]][j])) as [number, number, number]));
    }
    expect(drift).toBeLessThan(0.006 * model.height);
    for (const n of ['Idle', 'Walk', 'Crouch']) {
      let lo = Infinity;
      for (let i = 0; i < 16; i++) {
        const wp = worldPose(sk, clip(n).sample((i / 16) * clip(n).duration));
        lo = Math.min(lo, wp.pos[sk.index.LeftFoot][1], wp.pos[sk.index.RightFoot][1]);
      }
      expect(Math.abs(lo - restAnkle), n).toBeLessThan(0.04 * model.height);
    }
  });

  it('hip, pelvis, chest and head markers place their bones; old marker sets still rig', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    expect(MARKER_IDS.every((id) => mk[id].every(Number.isFinite))).toBe(true);
    const moved = { ...mk, 'hip.L': [0.14, mk['hip.L'][1] + 0.02, 0.01] as [number, number, number], head: [0, mk.head[1] - 0.03, 0.02] as [number, number, number] };
    const sk = fitSkeleton(moved, model).skeleton;
    expect(sk.bones[sk.index.LeftUpperLeg].world).toEqual(moved['hip.L']);
    expect(sk.bones[sk.index.Head].world[1]).toBeCloseTo(moved.head[1], 6);
    // a set saved before these markers existed: only the original fifteen
    const old = Object.fromEntries(CORE_MARKERS.map((id) => [id, mk[id]])) as typeof mk;
    const r = rigModel(model, old);
    expect(r.clips.length).toBeGreaterThan(100);
    expect(r.fitted.markers['hip.R'].every(Number.isFinite)).toBe(true);
  });

  it('palms: our own hands (built palm-down) need no turning; a model turned palms-in does', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const f = fitSkeleton(autoMarkers(model.positions, model.triangles), model);
    const plain = computeRetarget(f.skeleton).align;
    const turned = computeRetarget(f.skeleton, { palms: f.palms }).align;
    const angle = (k: string, p: { L?: [number, number, number]; R?: [number, number, number] }) => {
      const a = plain[k];
      const b = computeRetarget(f.skeleton, { palms: p }).align[k];
      return (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;
    };
    expect(turned.LeftLowerArm).toBeDefined();
    expect(angle('LeftLowerArm', f.palms as never)).toBeLessThan(12);
    // a palm facing forward (+z) instead of down: a quarter turn
    expect(angle('LeftLowerArm', { L: [0, 0, 1] })).toBeGreaterThan(70);
  });

  it('clips placing hands in the world land exactly the same on the bent model as on its straightened skeleton', async () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    for (const [id, dx] of [['elbow', 0.03], ['knee', 0.04], ['ankle', 0.08]] as const) {
      mk[`${id}.L`] = [mk[`${id}.L`][0] + dx, mk[`${id}.L`][1], mk[`${id}.L`][2] - 0.02];
      mk[`${id}.R`] = [mk[`${id}.R`][0] - dx, mk[`${id}.R`][1], mk[`${id}.R`][2] - 0.02];
    }
    const { canonicalSkeleton } = await import('../src/rigger/retarget');
    const { buildClips } = await import('../src/core/anim');
    const { withInteractions } = await import('../src/core/interact');
    const f = fitSkeleton(mk, model);
    const rt = computeRetarget(f.skeleton, { palms: f.palms });
    const canon = canonicalSkeleton(f.skeleton, rt);
    const clips = withInteractions(canon, buildClips(canon));
    const { retargetClip } = await import('../src/rigger/retarget');
    for (const n of ['WallHugBack', 'LadderUp', 'Hammer']) {
      const c = clips.find((x) => x.name === n)!;
      const r = retargetClip(c, f.skeleton, rt);
      for (const t of [0, 0.3, 0.7]) {
        const a = worldPose(canon, c.sample(t * c.duration));
        const b = worldPose(f.skeleton, r.sample(t * c.duration));
        for (const bn of ['LeftHand', 'RightHand', 'LeftFoot']) {
          const p = a.pos[canon.index[bn]];
          const q = b.pos[f.skeleton.index[bn]];
          expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${n} ${bn}`).toBeLessThan(1e-4);
        }
      }
    }
  });

  it('writes one clip for a preview, or all of them, from the same rig', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    const rig = prepareRig(model, mk, 'Test', { stance: 0.5, palms: false });
    const one = parseGlb(writeRig(rig, rig.clips.filter((c) => c.name === 'Walk'))).json as any;
    expect(one.animations.map((a: any) => a.name)).toEqual(['Walk']);
    expect(one.scenes[0].extras.badcharacters.rig).toEqual({ stance: 0.5, palms: false, plantFeet: true, fingers: 0 });
    // writing a preview leaves the rig as it was: the full file is the one rigModel makes
    expect(writeRig(rig)).toEqual(rigModel(model, mk, 'Test', { stance: 0.5, palms: false }).glb);
  });

  it('fingers: tips guessed on the hands, finger bones skinned, hands shaped in the clips, valid GLB', async () => {
    // a model with real fingers: one of ours, built with them, then stripped of its skeleton
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A', undefined, 4);
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    for (const k of ['L', 'R'] as const)
      for (const f of ['thumb', 'index', 'middle', 'ring', 'little'] as const) {
        const tip = mk[`${f}.${k}`];
        const wr = mk[`wrist.${k}`];
        // past the wrist, on the hand's own side, within a hand's reach
        expect(Math.sign(tip[0]), `${f}.${k}`).toBe(k === 'L' ? 1 : -1);
        expect(Math.hypot(tip[0] - wr[0], tip[1] - wr[1], tip[2] - wr[2]) / model.height, `${f}.${k}`).toBeLessThan(0.16);
      }
    // each guess is by its own finger: the generator's fingertips are the truth (compared across
    // the hand, front to back, relative to the hand's middle: a loaded model is re-centred)
    const { ch } = unrigged('realistic', 'athlete', 'human', 'A', undefined, 4);
    const F = ['Index', 'Middle', 'Ring', 'Little'] as const;
    const truthZ = F.map((f) => ch.skeleton.bones[ch.skeleton.index[`Left${f}Distal`]].world[2]);
    const guessZ = F.map((f) => mk[`${f.toLowerCase() as 'index'}.L`][2]);
    const mid = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    F.forEach((f, i) => expect(Math.abs(guessZ[i] - mid(guessZ) - (truthZ[i] - mid(truthZ))), f).toBeLessThan(0.008));
    const r = rigModel(model, mk, 'Fingers', { fingers: 4 });
    const sk = r.fitted.skeleton;
    expect(sk.bones.length).toBe(53);
    const report = await validator.validateBytes(r.glb);
    expect(report.issues.numErrors).toBe(0);
    // every finger segment leads somewhere on the mesh (it's the strongest bone of some vertices)
    const json: any = parseGlb(r.glb).json;
    const g = { json, bin: parseGlb(r.glb).bin };
    const owned = new Set<number>();
    for (const p of json.meshes[0].primitives) {
      const J = readAccessor(g, p.attributes.JOINTS_0).data;
      const W = readAccessor(g, p.attributes.WEIGHTS_0).data;
      for (let i = 0; i < J.length; i += 4) {
        let b = 0;
        for (let k = 1; k < 4; k++) if (W[i + k] > W[i + b]) b = k;
        owned.add(J[i + b]);
      }
    }
    for (const n of ['LeftIndexProximal', 'RightMiddleIntermediate', 'LeftLittleDistal', 'RightThumbDistal']) expect(owned.has(sk.index[n]), n).toBe(true);
    // a fist curls the fingers closer to the wrist than pointing does
    const reach = (clip: string, t: number) => {
      const c = r.clips.find((x) => x.name === clip)!;
      const w = worldPose(sk, c.sample(t * c.duration));
      const a = w.pos[sk.index.RightHand];
      const b = w.pos[sk.index.RightIndexDistal];
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    expect(reach('PunchRightHigh', 0.05)).toBeLessThan(reach('Point', 0.5));
  }, 120_000);

  it('mirrors marker moves and keeps centre markers on the centre line', () => {
    const { glb } = unrigged('realistic', 'athlete', 'human', 'A');
    const model = loadModel(glb);
    const mk = autoMarkers(model.positions, model.triangles);
    const moved = moveMirrored(mk, 'elbow.L', [0.4, 1.1, 0.05]);
    expect(moved['elbow.R']).toEqual([-0.4, 1.1, 0.05]);
    const c = moveMirrored(mk, 'chin', [0.1, 1.6, 0.02]);
    expect(c.chin[0]).toBe(0);
    expect(MARKER_IDS.every((id) => moved[id].every(Number.isFinite))).toBe(true);
  });

  it('rejects things that are not a GLB', () => {
    expect(() => loadModel(new TextEncoder().encode('{"asset":{"version":"2.0"}}'))).toThrow(/GLB/);
  });
});
