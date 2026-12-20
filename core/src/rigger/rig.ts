/**
 * The auto-rigger: imported GLB + markers → the same GLB, skinned to our humanoid skeleton and
 * carrying all our procedural clips. The file's materials, textures, images and samplers are
 * carried over untouched; only geometry is rewritten (baked into world space, because a skinned
 * mesh's node transform is ignored by the glTF spec) and skin + animations are added.
 */
import { buildClips, type Clip } from '../core/anim';
import { Buf, toGlb, writeAnimations, writeBones } from '../export/gltf';
import { fitSkeleton, type Fitted } from './fit';
import type { CoreMarkers } from './markers';
import type { Model } from './model';
import { computeWeights } from './weights';
import { canonicalSkeleton, computeRetarget, retargetClip, type RetargetOptions } from './retarget';
import { steadyElbows } from '../core/elbow';
import { plantStationaryFeet } from '../core/ik';
import { climbContact, flatFeet, headRoom, levelPelvis } from '../core/level';
import { withInteractions } from '../core/interact';
import { shapeHands, withoutFingers } from '../core/fingers';
import { idleFloor, torsoProfile } from '../core/torso';

/* eslint-disable @typescript-eslint/no-explicit-any */
const ARRAY_BUFFER = 34962;

export interface RigResult {
  fitted: Fitted;
  clips: Clip[];
  glb: Uint8Array;
  warnings: string[];
}

export interface RigOptions {
  /** sideways leg stance kept from the model: 1 = as modelled (default), 0 = feet under the hips */
  stance?: number;
  /** pin the feet in clips where they're meant to stay put (idles, gestures, tools…); default on */
  plantFeet?: boolean;
  /** turn forearms so modelled palms face the way the clips expect; default on */
  palms?: boolean;
  /** finger bones: how many fingers besides the thumb (0 = none, the 25-bone rig); their tips are markers */
  fingers?: number;
}

/** A model that has been rigged but not written yet: skeleton, skin weights and every clip. */
export interface RiggedModel {
  model: Model;
  name: string;
  fitted: Fitted;
  clips: Clip[];
  joints: Uint8Array;
  weights: Float32Array;
  options: Required<RigOptions>;
  warnings: string[];
}

export function rigModel(model: Model, markers: CoreMarkers, name = 'Imported', opts: RigOptions = {}): RigResult {
  const r = prepareRig(model, markers, name, opts);
  return { fitted: r.fitted, clips: r.clips, glb: writeRig(r), warnings: r.warnings };
}

/** Everything but the file: the part that has to run again when a marker or an option changes. */
export function prepareRig(model: Model, markers: CoreMarkers, name = 'Imported', opts: RigOptions = {}): RiggedModel {
  const fitted = fitSkeleton(markers, model, opts.fingers ?? 0);
  const sk = fitted.skeleton;
  // clips are written for straight legs and arms along armDir: play them on the model's own pose
  const ro: RetargetOptions = { stance: opts.stance ?? 1, palms: opts.palms === false ? undefined : fitted.palms };
  const rt = computeRetarget(sk, ro);
  // every clip is built (and its grips / IK solved) on the straightened skeleton, then played on
  // the model's own
  const canon = canonicalSkeleton(sk, rt);
  const { joints, weights } = computeWeights(model.positions, model.triangles, fitted);
  // arm room needs the torso as it really is, measured where the straightened skeleton has it
  // (the body rises by rt.raise when the legs straighten)
  const torso = torsoProfile(canon, [{
    positions: Array.from(model.positions, (v, i) => (i % 3 === 1 ? v + rt.raise : v)),
    joints: Array.from(joints), weights: Array.from(weights), normals: [], uvs: [], indices: [],
  }]);
  // the clip passes don't need the finger bones (leaves): without them they sample half the bones
  const lean = withoutFingers(canon);
  const base = buildClips(lean);
  idleFloor(lean, torso, base.find((c) => c.name === 'Idle')!);
  let clips = shapeHands(canon, headRoom(lean, climbContact(lean, levelPelvis(lean, withInteractions(lean, base, torso))))).map((c) => retargetClip(c, sk, rt));
  // feet on the floor stand flat, and stay exactly where they are while the body sways, as on
  // generated characters
  clips = flatFeet(withoutFingers(sk), clips);
  if (opts.plantFeet !== false) clips = plantStationaryFeet(withoutFingers(sk), clips);
  clips = steadyElbows(withoutFingers(sk), clips);
  return {
    model, name, fitted, clips, joints, weights,
    options: { stance: ro.stance ?? 1, plantFeet: opts.plantFeet !== false, palms: opts.palms !== false, fingers: opts.fingers ?? 0 },
    warnings: [...new Set(model.warnings)],
  };
}

/** The GLB, with all the clips or just some of them (a preview only needs the one it plays). */
export function writeRig(rigged: RiggedModel, clips: Clip[] = rigged.clips): Uint8Array {
  const { model, name, fitted, joints, weights, options } = rigged;
  const sk = fitted.skeleton;
  const src = model.gltf;
  const json: any = JSON.parse(JSON.stringify(src.json));
  const bb = new Buf({ bin: src.bin, views: json.bufferViews ?? [], accessors: json.accessors ?? [] });

  json.nodes = [];
  writeBones(json, sk);
  const meshes: any[] = [];
  const meshNodes: number[] = [];
  model.instances.forEach((ins, ii) => {
    const srcMesh = src.json.meshes[ins.mesh];
    const prims: any[] = [];
    model.prims.forEach((mp, pi) => {
      if (mp.inst !== ii) return;
      const p = srcMesh.primitives[mp.prim];
      const off = model.offsets[pi];
      const n = mp.positions.length / 3;
      const attributes: any = { ...p.attributes };
      attributes.POSITION = bb.f32(mp.positions, 'VEC3', ARRAY_BUFFER, true);
      if (mp.normals) attributes.NORMAL = bb.f32(mp.normals, 'VEC3', ARRAY_BUFFER);
      if (mp.tangents) attributes.TANGENT = bb.f32(mp.tangents, 'VEC4', ARRAY_BUFFER);
      // any skinning the file already had is replaced by ours
      for (const k of Object.keys(attributes)) if (/^(JOINTS|WEIGHTS)_/.test(k)) delete attributes[k];
      attributes.JOINTS_0 = bb.u8vec4(joints.subarray(off * 4, (off + n) * 4), ARRAY_BUFFER);
      attributes.WEIGHTS_0 = bb.f32(weights.subarray(off * 4, (off + n) * 4), 'VEC4', ARRAY_BUFFER);
      const prim: any = { ...p, attributes, indices: bb.indices(mp.indices, n), mode: 4 };
      if (mp.targets.length) {
        prim.targets = mp.targets.map((t) => {
          const o: any = {};
          if (t.POSITION) o.POSITION = bb.f32(t.POSITION, 'VEC3', ARRAY_BUFFER, true);
          if (t.NORMAL) o.NORMAL = bb.f32(t.NORMAL, 'VEC3', ARRAY_BUFFER);
          return o;
        });
      } else delete prim.targets;
      prims.push(prim);
    });
    if (!prims.length) return;
    const mesh: any = { name: srcMesh.name ?? `mesh_${ins.mesh}`, primitives: prims };
    // shape keys keep their default weights and names
    if (srcMesh.weights) mesh.weights = srcMesh.weights;
    if (srcMesh.extras) mesh.extras = srcMesh.extras;
    meshes.push(mesh);
    meshNodes.push(json.nodes.length);
    json.nodes.push({ name: src.json.nodes[ins.node].name ?? `${name}_mesh_${ii}`, mesh: meshes.length - 1, skin: 0 });
  });
  json.meshes = meshes;

  const ibm: number[] = [];
  for (const b of sk.bones) ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.world[0], -b.world[1], -b.world[2], 1);
  json.skins = [{ name: 'Humanoid', skeleton: 0, joints: sk.bones.map((_, i) => i), inverseBindMatrices: bb.f32(ibm, 'MAT4') }];
  delete json.animations;
  writeAnimations(json, bb, sk, clips);
  delete json.cameras;
  json.scene = 0;
  json.scenes = [
    {
      name,
      nodes: [0, ...meshNodes],
      extras: {
        badcharacters: {
          schema: 'badcharacters/1',
          source: 'auto-rigged import',
          units: 'metres',
          up: '+Y',
          forward: '+Z',
          humanoid: Object.fromEntries(sk.bones.filter((b) => b.name !== 'Root').map((b) => [b.name, b.name])),
          sockets: sk.sockets.map((s) => s.name),
          clips: clips.map((c) => ({ name: c.name, duration: c.duration, loop: c.loop, ...(c.travel ? { travel: c.travel } : {}) })),
          markers: fitted.markers,
          rig: options,
        },
      },
    },
  ];
  json.asset = { ...json.asset, generator: `BadCharacters auto-rigger (Bad Ideas Works), from ${src.json.asset?.generator ?? 'unknown'}` };
  const bin = bb.concat();
  json.buffers = [{ byteLength: bin.byteLength }];
  json.bufferViews = bb.views;
  json.accessors = bb.accessors;
  return toGlb(json, bin);
}
