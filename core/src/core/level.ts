/**
 * Level pelvis: the hips in many clips sway, turn and dip a few degrees (walks, runs, idles, tools,
 * fighting stances, gestures). Everything below the hips hangs off them, so without this the legs
 * and feet rock along as one stiff piece: feet rolling off flat, toes swivelling, the whole
 * character tipping round its middle.
 *
 * Here the legs swing as if from a level pelvis: the hips keep their sway (and the hip joints still
 * ride up and down with it), but each thigh takes back the pelvis's turn and tilt. Only the
 * bending forward / back (pitch) passes through, since that's how crouches and lunges place the
 * legs. Clips that turn or tip the WHOLE body on purpose are left alone (deaths, falls, turning on
 * the spot, prone, swimming, climbing, riding, sitting, kicks, hit reactions, fighting and
 * sword stances and strikes, dodges, spells, soccer kicks / tackles / traps, the goalkeeper),
 * and so is any clip whose pelvis turns or tips more than `MAX_DEG`.
 */
import { type Clip, worldPose } from './anim';
import { solveArm } from './hold';
import { DEG, lerp3, norm, qFromTo, qMul, qRotate, Quat, V3 } from './math';
import type { Skeleton } from './skeleton';

const WHOLE_BODY = /^(Upper_)?(Death|Fall|DropDown|Corpse|Turn|Prone|Crawl|Swim|Float|Dive|Climb|RockClimb|Ladder|Ledge|WallHug|Ride|Drive|Sit|StandUp|Sleep|GetUp|Vault|Slide|Kick|EnterCar|ExitCar|Hit|Lie|Roll|Flip|Cartwheel|Dodge|Fight|GK|Rpg(Sword|Shield|Greatsword|Cast|Dodge)|Soccer(Pass|Shot|Chip|Cross|Volley|Tackle|SlideTackle|Header|JumpHeader|Trap))/;
/** a pelvis that turns or tips further than this is moving the whole body on purpose */
const MAX_DEG = 20;

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** split q into its twist about +X (pitch) and the rest (turn + tilt): q = swing · twist */
function swingTwistX(q: Quat): { swing: Quat; twist: Quat } {
  const [x, , , w] = q;
  const n = Math.hypot(x, w);
  const twist: Quat = n < 1e-9 ? [0, 0, 0, 1] : [x / n, 0, 0, w / n];
  return { swing: qMul(q, inv(twist)), twist };
}
const angle = (q: Quat) => 2 * Math.acos(Math.min(1, Math.abs(q[3])));

export function levelPelvis(_sk: Skeleton, clips: Clip[]): Clip[] {
  return clips.map((c) => {
    if (c.name === 'RestPose' || c.mask || WHOLE_BODY.test(c.name)) return c;
    // how far does this clip turn / tip the pelvis? (sampled; clips are smooth)
    let worst = 0;
    let any = false;
    for (let i = 0; i <= 24 && worst <= MAX_DEG * DEG; i++) {
      const H = c.sample((i / 24) * c.duration).rot.Hips;
      if (!H) continue;
      any = true;
      worst = Math.max(worst, angle(swingTwistX(H).swing));
    }
    if (!any || worst < 0.05 * DEG || worst > MAX_DEG * DEG) return c;
    return {
      ...c,
      sample: (t: number) => {
        const p = c.sample(t);
        const H = p.rot.Hips;
        if (!H) return p;
        const { twist } = swingTwistX(H);
        // thigh world = H · local; we want twist · original local, so local' = H⁻¹ · twist · local
        const fix = qMul(inv(H), twist);
        const rot = { ...p.rot };
        for (const k of ['LeftUpperLeg', 'RightUpperLeg']) rot[k] = qMul(fix, rot[k] ?? [0, 0, 0, 1]);
        return { ...p, rot };
      },
    };
  });
}

/**
 * Flat feet: a foot standing on the floor doesn't tilt sideways (onto its outer or inner edge),
 * whatever the leg above it is doing (strafing legs swinging out, a body leaning on a wall or
 * sitting at a slant). Toes-up / heel-up is kept (heel strikes, push-offs, crouches). Fades in
 * over the last `FADE` of height above the foot's rest height, so a lifting foot never pops, and
 * only while the shin isn't lying down (within ~65° of upright) (a body lying down keeps its feet as they are).
 */
const FADE = 0.03;
export function flatFeet(sk: Skeleton, clips: Clip[]): Clip[] {
  const feet = (['Left', 'Right'] as const).map((s) => ({
    foot: sk.index[`${s}Foot`],
    shin: sk.index[`${s}LowerLeg`],
    name: `${s}Foot`,
    restY: sk.bones[sk.index[`${s}Foot`]].world[1],
  }));
  const fade = FADE * (sk.dims.H / 1.75);
  return clips.map((c) => {
    if (c.name === 'RestPose' || c.mask) return c;
    return {
      ...c,
      sample: (t: number) => {
        const p = c.sample(t);
        let wp: ReturnType<typeof worldPose> | undefined;
        let rot = p.rot;
        for (const f of feet) {
          wp ??= worldPose(sk, p);
          const y = wp.pos[f.foot][1];
          const w = Math.max(0, Math.min(1, 1 - (y - f.restY) / fade));
          if (w <= 0) continue;
          // the shin's actual direction, ankle → knee (bones may lean at rest on imported models)
          const shinUp = norm([wp.pos[f.shin][0] - wp.pos[f.foot][0], wp.pos[f.shin][1] - wp.pos[f.foot][1], wp.pos[f.shin][2] - wp.pos[f.foot][2]]);
          if (shinUp[1] < 0.4) continue;
          const Fw = wp.rot[f.foot];
          const up = qRotate(Fw, [0, 1, 0]);
          const flat: V3 = norm([0, up[1], up[2]]);
          const target = norm(lerp3(up, flat, w));
          const R = qFromTo(up, target);
          const parent = wp.rot[sk.bones[f.foot].parent];
          const newWorld = qMul(R, Fw);
          if (rot === p.rot) rot = { ...p.rot };
          rot[f.name] = qMul([-parent[0], -parent[1], -parent[2], parent[3]], newWorld);
        }
        return rot === p.rot ? p : { ...p, rot };
      },
    };
  });
}

/**
 * Climbing contact: ladders, climbing walls and rock faces. The clips swing the arms by angle, so
 * where a hand ends up depends on the character's proportions; short arms or a deep chest left
 * hands floating in front of the wall or sunk into it, and narrow shoulders brought both hands
 * onto the same spot on a ladder. Here each clip's wall is where the toes reach, and every frame
 * each hand is solved (arm IK) onto that wall at the height the clip animates it, one hand per
 * side, gripping the way the clip turns it.
 *
 * Runs on skeletons in the clips' straight-limbed rest (generated characters, or an imported
 * model's canonical skeleton before retargeting).
 */
const CLIMBS = /^(Climb(Up|Down|Left|Right)|Ladder(Up|Down)|RockClimb(Up|Down|Left|Right))$/;
export function climbContact(sk: Skeleton, clips: Clip[]): Clip[] {
  const d = sk.dims;
  return clips.map((c) => {
    if (!CLIMBS.test(c.name)) return c;
    const rock = c.name.startsWith('Rock');
    // the wall: as far forward as the toes ever reach, plus the toe ahead of the toe bone
    let toeZ = -Infinity;
    for (let i = 0; i <= 24; i++) {
      const w = worldPose(sk, c.sample((i / 24) * c.duration));
      for (const n of ['LeftToes', 'RightToes']) toeZ = Math.max(toeZ, w.pos[sk.index[n]][2]);
    }
    const wall = toeZ + 0.12 * d.footLen;
    // wrist distance from the wall: fingers curled over a rung / a palm flat on the rock
    const gap = rock ? 0.18 * d.handLen : 0.45 * d.handLen;
    const minX = rock ? 0 : 0.75 * d.shoulderX;
    return {
      ...c,
      sample: (t: number) => {
        const p = c.sample(t);
        const rot = { ...p.rot };
        const pose = { ...p, rot };
        for (const s of [1, -1] as const) {
          const w = worldPose(sk, pose);
          const hi = sk.index[s > 0 ? 'LeftHand' : 'RightHand'];
          const P = w.pos[hi];
          const target: V3 = [s * Math.max(s * P[0], minX), P[1], wall - gap];
          solveArm(sk, pose, s, target, w.rot[hi], rot);
        }
        return pose;
      },
    };
  });
}
