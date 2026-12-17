/**
 * Our procedural clips are written for a canonical rest pose: legs straight down, each arm along
 * `dims.armDir`. An imported model is posed however its artist posed it (A-pose with the legs a
 * bit apart, slightly bent elbows...). Retargeting puts every limb in the canonical direction
 * first and plays the clip on top, so a walk is a walk and not a wide-legged waddle.
 *
 * With identity bone rests, a bone's world rotation is the product of local rotations down the
 * chain. For each bone we pick an alignment A_b (world rotation from the model's rest direction to
 * the canonical one) and play local = A_parent⁻¹ · C_b · A_b, so the world rotation becomes
 * C_chain · A_b: "straighten, then animate".
 */
import { cross, dot, norm, qAxis, qFromTo, qMul, QI, qRotate, Quat, scale, sub, V3 } from '../core/math';
import type { Clip, Pose } from '../core/anim';
import type { Skeleton } from '../core/skeleton';
import { FINGER_BONE } from '../core/fingers';

export interface Retarget {
  /** world alignment per bone (missing = identity) */
  align: Record<string, Quat>;
  /** how much the hips rise once the legs are straight (straight legs are longer than splayed ones) */
  raise: number;
}

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

export interface RetargetOptions {
  /**
   * How much of the model's own leg stance to keep, sideways: 1 = legs at the angle they were
   * modelled (a wide stance walks wide), 0 = feet tucked straight under the hip joints. Front to
   * back the legs are always straightened (the clips do the bending). Unbounded.
   */
  stance?: number;
  /** each hand's palm normal as modelled (see fit.ts): the forearm and hand are turned so the
   *  palm faces the way the clips expect (palm down, as the generator builds hands) */
  palms?: { L?: V3; R?: V3 };
}

export function computeRetarget(sk: Skeleton, opts: RetargetOptions = {}): Retarget {
  const stance = opts.stance ?? 1;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  const align: Record<string, Quat> = {};
  let raise = 0;
  for (const s of [1, -1]) {
    const side = s > 0 ? 'Left' : 'Right';
    // legs: thigh and shin straight down; feet keep their modelled orientation (soles stay flat)
    const hip = W(`${side}UpperLeg`);
    const knee = W(`${side}LowerLeg`);
    const ankle = W(`${side}Foot`);
    // the whole leg's line in the front view, hip to ankle, keeps `stance` of its sideways lean
    const lean = Math.atan2(ankle[0] - hip[0], Math.max(1e-6, hip[1] - ankle[1])) * stance;
    const legDir: V3 = [Math.sin(lean), -Math.cos(lean), 0];
    align[`${side}UpperLeg`] = qFromTo(norm(sub(knee, hip)), legDir);
    align[`${side}LowerLeg`] = qFromTo(norm(sub(ankle, knee)), legDir);
    const straight = Math.hypot(...sub(knee, hip)) + Math.hypot(...sub(ankle, knee));
    raise += (straight * Math.cos(lean) - (hip[1] - ankle[1])) / 2;
    // arms: upper arm and forearm along the canonical arm direction; the hand follows the forearm
    const canon: V3 = norm([sk.dims.armDir[0] * s, sk.dims.armDir[1], 0]);
    const sh = W(`${side}UpperArm`);
    const el = W(`${side}LowerArm`);
    const wr = W(`${side}Hand`);
    align[`${side}UpperArm`] = qFromTo(norm(sub(el, sh)), canon);
    let fore = qFromTo(norm(sub(wr, el)), canon);
    // palm: turn the forearm about its own axis so the modelled palm faces the way the generator's
    // does (its thinnest direction straight up from the canonical arm). Unsigned, so never more
    // than a quarter turn.
    const palm = opts.palms?.[s > 0 ? 'L' : 'R'];
    if (palm) {
      const want = norm(sub([0, 1, 0], scale(canon, canon[1])));
      const p0 = qRotate(fore, palm);
      const have = norm(sub(p0, scale(canon, dot(p0, canon))));
      let ang = Math.atan2(dot(cross(have, want), canon), dot(have, want));
      if (ang > Math.PI / 2) ang -= Math.PI;
      if (ang < -Math.PI / 2) ang += Math.PI;
      fore = qMul(qAxis(canon, ang), fore);
    }
    align[`${side}LowerArm`] = fore;
    align[`${side}Hand`] = fore;
    align[`${side}ThumbProximal`] = fore;
    // the fingers are part of the hand: straightened with it
    for (const b of sk.bones) if (b.name.startsWith(side) && FINGER_BONE.test(b.name)) align[b.name] = fore;
  }
  return { align, raise };
}

/** play `clip` on the model's own rest pose (RestPose itself stays the bind pose) */
export function retargetClip(clip: Clip, sk: Skeleton, rt: Retarget): Clip {
  if (clip.name === 'RestPose') return clip;
  const A = (name: string) => rt.align[name] ?? QI;
  return {
    ...clip,
    sample: (t) => {
      const p = clip.sample(t);
      const rot: Pose['rot'] = {};
      for (const b of sk.bones) {
        const parent = b.parent >= 0 ? sk.bones[b.parent].name : null;
        const Ap = parent ? A(parent) : QI;
        const Ab = A(b.name);
        const C = p.rot[b.name] ?? QI;
        if (Ab === QI && Ap === QI) {
          if (p.rot[b.name]) rot[b.name] = C;
          continue;
        }
        rot[b.name] = qMul(qMul(inv(Ap), C), Ab);
      }
      return { ...p, rot, hips: [p.hips[0], p.hips[1] + rt.raise, p.hips[2]] };
    },
  };
}

/**
 * The skeleton the clips should be BUILT on: the model's own, with every limb straightened into
 * the direction the clips expect (each bone's offset from its parent turned by the parent's
 * alignment) and the body raised so straightened legs still stand on the floor. Same bone lengths,
 * names and dims. Clips that place hands or feet in the world (grips, wall hugs, tools, climbing)
 * solve their IK on this, and retargetClip then plays them on the real, bent skeleton.
 */
export function canonicalSkeleton(sk: Skeleton, rt: Retarget): Skeleton {
  const world: V3[] = [];
  const bones = sk.bones.map((b, i) => {
    if (b.parent < 0) {
      world[i] = b.world;
      return { ...b };
    }
    const p = sk.bones[b.parent];
    let off: V3 = [b.world[0] - p.world[0], b.world[1] - p.world[1], b.world[2] - p.world[2]];
    const A = rt.align[p.name];
    if (A) off = qRotate(A, off);
    if (b.name === 'Hips') off = [off[0], off[1] + rt.raise, off[2]];
    const pw = world[b.parent];
    world[i] = [pw[0] + off[0], pw[1] + off[1], pw[2] + off[2]];
    return { ...b, world: world[i] };
  });
  const sockets = sk.sockets.map((so) => {
    const bi = sk.index[so.bone];
    const old = sk.bones[bi].world;
    const nw = world[bi];
    return { ...so, world: [so.world[0] - old[0] + nw[0], so.world[1] - old[1] + nw[1], so.world[2] - old[2] + nw[2]] as V3 };
  });
  return { ...sk, bones, sockets };
}
