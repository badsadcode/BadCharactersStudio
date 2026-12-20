/**
 * Zombies for a survival game: two shambles, an idle, a lunge, a grab-and-bite, a stagger.
 *
 * A body nobody is driving: uneven steps, a leg that drags, arms and a head that hang on the joints
 * and swing on after the body has stopped, sudden twitches, and no breathing at all. Built on the
 * shared layer in alive.ts. Lunge, GrabBite and Stagger start and end in ZombieIdle's first frame
 * (moved by `travel`), so they chain with it and each other.
 */
import { worldPose, type Clip, type Pose } from './anim';
import { drift, footfalls, loose, quiver, settle, track, twitch, worldRot, type Spring } from './alive';
import type { Grip } from './actions';
import { add, cross, DEG, dot, len, norm, qAxis, qChain, qFromTo, qMul, qNorm, qx, qy, qz, scale, sub, type Quat, type V3 } from './math';
import { footClip, type BodyKeys, type FootKeys, type Keys, type NaturalCtx } from './natural';

export interface SurvivalCtx extends NaturalCtx {
  /** hands onto things (world or chest frame): the arm IK every other set uses */
  grips: (pose: Pose, list: Grip[]) => void;
  /** the same without making room for the body: for hands already held out in front */
  hold: (pose: Pose, list: Grip[]) => void;
  /** shoulder-to-wrist length */
  reach: number;
}

/** an arm: which way the upper arm points in the WORLD (x outward), the elbow's bend, the arm's roll (deg) */
export interface LooseArm {
  x: number;
  y: number;
  z: number;
  e: number;
  roll?: number;
}

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const nlerp = (a: Quat, b: Quat, w: number): Quat => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return qNorm([0, 1, 2, 3].map((i) => a[i] + (s * b[i] - a[i]) * w) as Quat);
};

/** point an arm in the world, however the chest leans: a hanging arm hangs */
export function hangArm(ctx: SurvivalCtx, pose: Pose, s: 1 | -1, a: LooseArm) {
  const { sk } = ctx;
  const d = sk.dims;
  const S = s > 0 ? 'Left' : 'Right';
  const dir: V3 = [d.armDir[0] * s, d.armDir[1], 0];
  const up = sk.index[`${S}UpperArm`];
  const parent = worldRot(sk, pose.rot, sk.bones[up].parent);
  const world = qMul(qFromTo(dir, norm([s * a.x, a.y, a.z])), qAxis(dir, -s * (a.roll ?? 0) * DEG));
  pose.rot[`${S}UpperArm`] = qMul(inv(parent), world);
  pose.rot[`${S}LowerArm`] = qAxis(cross([0, 0, 1], dir), -a.e * DEG);
}

/** halfway (w) between two arms */
export const mixArm = (a: LooseArm, b: LooseArm, w: number): LooseArm => ({
  x: a.x + (b.x - a.x) * w,
  y: a.y + (b.y - a.y) * w,
  z: a.z + (b.z - a.z) * w,
  e: a.e + (b.e - a.e) * w,
  roll: (a.roll ?? 0) + ((b.roll ?? 0) - (a.roll ?? 0)) * w,
});

/** hands on world targets, blended in over the arms as they are: w = 0 leaves the arm alone, 1 is exact */
export function reachFor(ctx: SurvivalCtx, pose: Pose, list: { grip: Grip; w: number }[]) {
  const on = list.filter((l) => l.w > 0.001);
  if (!on.length) return;
  const free = { ...pose.rot };
  // an arm never quite locks straight: past 80% of its reach it gives less and less (an elbow that
  // hits full stretch snaps)
  const wp = worldPose(ctx.sk, pose);
  const soft = (g: Grip): Grip => {
    const from = wp.pos[ctx.sk.index[g.side > 0 ? 'LeftUpperArm' : 'RightUpperArm']];
    const to = sub(g.at, from);
    const far = len(to);
    // the hand adds to the reach only as far as its fingers point that way (not with a palm held flat out)
    const along = Math.max(0, dot(norm(g.fingers), norm(to)));
    const most = 0.97 * (ctx.reach + 0.4 * ctx.sk.dims.handLen * along);
    const knee = 0.8 * most;
    if (!g.world || far <= knee) return g;
    return { ...g, at: add(from, scale(to, (knee + (most - knee) * (1 - Math.exp(-(far - knee) / (most - knee)))) / far)) };
  };
  ctx.hold(pose, on.map((l) => soft(l.grip)));
  for (const { grip, w } of on)
    for (const b of ['UpperArm', 'LowerArm', 'Hand']) {
      const n = `${grip.side > 0 ? 'Left' : 'Right'}${b}`;
      pose.rot[n] = nlerp(free[n] ?? [0, 0, 0, 1], pose.rot[n] ?? [0, 0, 0, 1], Math.min(1, w));
    }
}

/** the neck carries its own share of a look or a loll */
export const neck = (pose: Pose, pitch: number, yaw = 0, roll = 0) => {
  pose.rot.Neck = qChain(qy(yaw * DEG), qx(pitch * DEG), qz(roll * DEG));
};

export function zombieClips(ctx: SurvivalCtx): Clip[] {
  const { sk, reach } = ctx;
  const d = sk.dims;
  const L = ctx.legLen;
  const out: Clip[] = [];

  /** arms and head on springs: dead weight. `arms` / `head`: how much shows */
  const dead = (arms: Spring['amount'] = 1, head: Spring['amount'] = 1): Spring[] => [
    { bone: 'Head', hz: 1.7, damp: 0.34, amount: head },
    { bone: 'LeftUpperArm', hz: 1.25, damp: 0.2, amount: arms },
    { bone: 'LeftLowerArm', hz: 1.7, damp: 0.22, amount: arms },
    { bone: 'LeftHand', hz: 2.3, damp: 0.25, amount: arms },
    { bone: 'RightUpperArm', hz: 1.1, damp: 0.22, amount: arms },
    { bone: 'RightLowerArm', hz: 1.5, damp: 0.2, amount: arms },
    { bone: 'RightHand', hz: 2.1, damp: 0.25, amount: arms },
  ];

  // ── how a zombie stands: sagging onto its left leg, right foot turned out, head lolling
  const Z = { hx: 0.035 * L, hPitch: 5, hRoll: 4, hYaw: 4, spine: 13, chest: 9, spineRoll: -6, spineYaw: 5, head: -4, headYaw: -6, headRoll: 13, neck: 9, bend: 0.03 * L };
  const ZL = { x: 0.03, z: 0.05 * L, yaw: 8 };
  const ZR = { x: 0.06, z: -0.07 * L, yaw: -30 };
  const armL: LooseArm = { x: 0.14, y: -1, z: 0.16, e: 16 };
  const armR: LooseArm = { x: 0.2, y: -0.97, z: 0.24, e: 34, roll: 18 };
  const still = (f: typeof ZL): FootKeys => ({ x: () => f.x, z: () => f.z, yaw: () => f.yaw, pitch: () => 0, tuck: () => 0, plant: () => 1 });
  /** keys that start and end at v0 */
  const from = (v0: number, T: number, mid: Keys) => track([[0, v0], ...mid, [T, v0]]);

  // ───────────────────────────────────────────────────────── ZombieIdle
  // asleep on its feet: long, uneven sways, the head finding a new place to hang, two sudden jerks
  {
    const T = 9;
    const sx = drift(T, 11, 0.03 * L, 3);
    const sz = drift(T, 23, 0.022 * L, 3);
    const turn = drift(T, 31, 3, 3);
    const nod = drift(T, 41, 5, 4);
    const loll = drift(T, 43, 5, 3);
    const sag = drift(T, 47, 1, 3);
    const jerk = (t: number) => twitch(t, 2.7, 0.3) + 0.6 * twitch(t, 2.95, 0.45) - 0.8 * twitch(t, 6.8, 0.4);
    const look = track([[0, 0], [1.6, -5], [2.75, -3], [3.1, 16], [4.9, 19], [6.2, 8], [6.95, -14], [8, -9], [T, 0]], T);
    const body: BodyKeys = {
      hx: (t) => Z.hx + sx(t),
      hz: sz,
      hRoll: (t) => Z.hRoll + (60 / L) * sx(t) + 1.5 * jerk(t),
      hYaw: (t) => Z.hYaw + turn(t),
      hPitch: (t) => Z.hPitch + (50 / L) * sz(t),
      // the trunk gives way against the sway, a moment late
      spine: (t) => Z.spine - (70 / L) * sz(t - 0.35) + 4 * Math.abs(jerk(t)),
      chest: () => Z.chest,
      spineRoll: (t) => Z.spineRoll - (120 / L) * sx(t - 0.4) + 7 * jerk(t),
      spineYaw: (t) => Z.spineYaw + 0.25 * look(t - 0.3) + 9 * jerk(t),
      head: (t) => Z.head + nod(t) - 9 * Math.abs(jerk(t)),
      headYaw: (t) => Z.headYaw + look(t) + 10 * jerk(t - 0.03),
      headRoll: (t) => Z.headRoll + loll(t) - 15 * jerk(t),
      autoHips: { bend: (t) => Z.bend + 0.012 * L * (1 + sag(t)), ease: 0.16 },
    };
    const raw = footClip(ctx, 'ZombieIdle', T, body, { L: still(ZL), R: still(ZR) }, { loop: true, info: { zombie: 'yes' } }, (pose, t) => {
      neck(pose, Z.neck, 0, 4);
      hangArm(ctx, pose, 1, armL);
      hangArm(ctx, pose, -1, { ...armR, e: armR.e + 10 * twitch(t, 2.72, 0.5) + 14 * twitch(t, 6.82, 0.6) });
    });
    out.push(loose(sk, raw, dead()));
  }
  const idle = out[0];
  /** one-shots start and end in exactly ZombieIdle's first frame, springs and all */
  const oneShot = (clip: Clip, springs: Spring[]): Clip => {
    const c = loose(sk, clip, springs);
    let first: Pose | undefined;
    let mine: Pose | undefined;
    return {
      ...c,
      sample: (t) => {
        const p = c.sample(t);
        // the small difference between the keyed stance and the idle's frame, only near the ends
        const E = 0.22;
        const w = Math.max(0, 1 - t / E, 1 - (c.duration - t) / E);
        const k = w * w * (3 - 2 * w);
        if (k <= 0) return p;
        first ??= idle.sample(0);
        mine ??= clip.sample(0);
        const rot = { ...p.rot };
        for (const b of new Set([...Object.keys(rot), ...Object.keys(first.rot)])) {
          const a = mine.rot[b] ?? [0, 0, 0, 1];
          const f = first.rot[b] ?? [0, 0, 0, 1];
          rot[b] = qNorm(qMul(nlerp([0, 0, 0, 1], qMul(f, inv(a)), k), rot[b] ?? [0, 0, 0, 1]));
        }
        return { ...p, rot, hips: [0, 1, 2].map((i) => p.hips[i] + (first!.hips[i] - mine!.hips[i]) * k) as V3 };
      },
    };
  };

  // ───────────────────────────────────────────────────────── ZombieShambleDrag
  // the left leg does the walking; the right is hauled along, toes scraping, with a heave of the hip
  {
    const T = 3.7;
    const v = 0.335 * L;
    const feet = {
      L: footfalls(T, v, [
        { at: 0, off: 1.28, z: 0.24 * L, yaw: 10, lift: 0.07 * L, strike: -5, push: 24, carry: 12, x: 0.03 },
        { at: 1.78, off: 3.12, z: 0.28 * L, yaw: 4, lift: 0.1 * L, strike: -9, push: 28, carry: 10, x: 0.045 },
      ]),
      R: footfalls(T, v, [
        { at: 1.02, off: 1.95, z: 0.04 * L, x: 0.09, yaw: -38, lift: 0.012 * L, strike: 12, push: 30, carry: 30 },
        { at: 2.92, off: 3.72, z: 0, x: 0.11, yaw: -46, lift: 0.006 * L, strike: 14, push: 32, carry: 34 },
      ]),
    };
    // +1 standing on the good leg, −1 caught on the bad one (short, hurried)
    const w = track([[0, 0.2], [0.35, 1], [0.95, 0.75], [1.25, -0.2], [1.5, -1], [1.76, -0.2], [2.1, 1], [2.75, 0.8], [3.1, -0.3], [3.42, -1], [T, 0.2]], T);
    // hauling the leg through: the hip hikes and swings round
    const haul = track([[0, 0.5], [0.3, 0], [0.55, 0.9], [0.95, 1], [1.3, 0.1], [1.9, -0.2], [2.35, 0.7], [2.8, 1.15], [3.15, 0.1], [T, 0.5]], T);
    const n = drift(T, 5, 1);
    const body: BodyKeys = {
      hx: (t) => 0.02 * L + 0.05 * L * w(t),
      // falls forward onto the good leg, hangs back while the other drags
      hz: track([[0, -0.015 * L], [0.4, 0.035 * L], [1.0, 0], [1.5, -0.03 * L], [1.8, -0.02 * L], [2.2, 0.045 * L], [2.8, 0.005 * L], [3.4, -0.035 * L], [T, -0.015 * L]], T),
      hRoll: (t) => 3 + 5 * w(t) + 4 * haul(t),
      hYaw: (t) => -9 + 19 * haul(t - 0.04),
      hPitch: (t) => 6 + 2 * w(t - 0.2),
      spine: (t) => 14 - 5 * w(t - 0.22) + 3 * n(t),
      chest: () => 9,
      spineRoll: (t) => -7 - 9 * w(t - 0.16) - 4 * haul(t - 0.1),
      spineYaw: (t) => 6 - 13 * haul(t - 0.2),
      head: (t) => -8 + 5 * w(t - 0.4) + 3 * n(t + 1),
      headYaw: (t) => 2 - 7 * haul(t - 0.35) + 5 * n(t + 2),
      headRoll: (t) => 12 + 7 * w(t - 0.45),
      autoHips: { bend: track([[0, 0.05 * L], [0.5, 0.025 * L], [1.0, 0.03 * L], [1.5, 0.06 * L], [1.85, 0.055 * L], [2.4, 0.02 * L], [2.9, 0.035 * L], [3.4, 0.07 * L], [T, 0.05 * L]], T), ease: 0.16 },
    };
    const raw = footClip(ctx, 'ZombieShambleDrag', T, body, feet, { loop: true, info: { zombie: 'yes', inPlace: 'like Walk: the game moves the character', speed: v } }, (pose, t) => {
      neck(pose, 10, 0, 5);
      hangArm(ctx, pose, 1, { x: 0.16, y: -0.95, z: 0.3 + 0.06 * n(t + 0.5), e: 24 });
      // the right arm is held up by nothing in particular
      hangArm(ctx, pose, -1, { x: 0.2, y: -0.72, z: 0.62 + 0.07 * n(t), e: 52 + 6 * n(t + 2), roll: 20 });
    });
    out.push(loose(sk, raw, dead()));
  }

  // ───────────────────────────────────────────────────────── ZombieShambleHunched
  // bent double, short slapping steps, arms swinging underneath, face up at whatever it's following
  {
    const T = 2.3;
    const v = 0.5 * L;
    const feet = {
      L: footfalls(T, v, [
        { at: 0, off: 0.74, z: 0.19 * L, yaw: 12, lift: 0.05 * L, strike: -2, push: 20, carry: 10, x: 0.04 },
        { at: 1.2, off: 1.9, z: 0.14 * L, yaw: 5, lift: 0.035 * L, strike: 4, push: 24, carry: 14, x: 0.055 },
      ]),
      R: footfalls(T, v, [
        { at: 0.55, off: 1.36, z: 0.14 * L, yaw: -16, lift: 0.03 * L, strike: 5, push: 22, carry: 16, x: 0.06 },
        { at: 1.7, off: 2.44, z: 0.2 * L, yaw: -9, lift: 0.055 * L, strike: -3, push: 18, carry: 8, x: 0.045 },
      ]),
    };
    const w = track([[0, 0], [0.32, 1], [0.62, 0.1], [0.95, -0.9], [1.24, -0.1], [1.5, 0.8], [1.78, 0], [2.08, -1.1], [T, 0]], T);
    const n = drift(T, 9, 1);
    const body: BodyKeys = {
      hx: (t) => 0.03 * L * w(t),
      hz: (t) => -0.1 * L + 0.012 * L * n(t + 0.4),
      hRoll: (t) => 5 * w(t - 0.03),
      hYaw: (t) => 8 * w(t + 0.2),
      hPitch: (t) => 17 + 2 * n(t),
      spine: (t) => 25 + 2.5 * Math.abs(w(t - 0.1)) + 2 * n(t + 1),
      chest: () => 14,
      spineRoll: (t) => 4 - 7 * w(t - 0.12),
      spineYaw: (t) => -4 - 9 * w(t + 0.08),
      head: (t) => -30 + 4 * w(t - 0.2) + 3 * n(t + 1.4),
      headYaw: (t) => 7 * n(t + 0.8) + 4 * w(t - 0.15),
      headRoll: (t) => -7 + 6 * w(t - 0.25),
      autoHips: { bend: (t) => 0.1 * L + 0.015 * L * n(t), ease: 0.16 },
    };
    const raw = footClip(ctx, 'ZombieShambleHunched', T, body, feet, { loop: true, info: { zombie: 'yes', inPlace: 'like Walk: the game moves the character', speed: v } }, (pose) => {
      neck(pose, -14, 0, -4);
      hangArm(ctx, pose, 1, { x: 0.13, y: -0.98, z: 0.12, e: 26 });
      hangArm(ctx, pose, -1, { x: 0.18, y: -0.98, z: 0.02, e: 14 });
    });
    out.push(loose(sk, raw, dead()));
  }

  // ───────────────────────────────────────────────────────── ZombieLunge
  // sinks back, then throws itself at you: far too much weight, arms whipping up behind the body,
  // and two steps to catch what it started
  {
    const T = 2.1;
    const D = 0.8 * L;
    const q = quiver(T, 3, 1);
    const feet: { L: FootKeys; R: FootKeys } = {
      R: {
        x: track([[0, ZR.x], [0.24, ZR.x], [0.6, 0.02], [1.28, 0.02], [1.6, ZR.x], [T, ZR.x]]),
        z: track([[0, ZR.z], [0.24, ZR.z], [0.42, 0.42 * L], [0.6, D + 0.16 * L], [1.28, D + 0.16 * L], [1.6, D + ZR.z], [T, D + ZR.z]]),
        yaw: track([[0, ZR.yaw], [0.24, ZR.yaw], [0.6, -8], [1.28, -8], [1.6, ZR.yaw], [T, ZR.yaw]]),
        pitch: track([[0, 0], [0.16, 0], [0.24, 28], [0.42, 22], [0.6, -6], [0.68, 0], [1.2, 0], [1.3, 14], [1.5, 6], [1.6, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.24, 0], [0.42, 0.13 * L], [0.6, 0], [1.28, 0], [1.44, 0.03 * L], [1.6, 0], [T, 0]]),
        plant: (t) => ((t > 0.24 && t < 0.6) || (t > 1.28 && t < 1.6) ? 0 : 1),
      },
      L: {
        x: track([[0, ZL.x], [0.82, ZL.x], [1.14, 0.08], [1.74, 0.08], [1.92, ZL.x], [T, ZL.x]]),
        z: track([[0, ZL.z], [0.82, ZL.z], [0.98, 0.5 * L], [1.14, D + ZL.z], [T, D + ZL.z]]),
        yaw: track([[0, ZL.yaw], [0.8, ZL.yaw], [1.14, 18], [1.74, 18], [1.92, ZL.yaw], [T, ZL.yaw]]),
        pitch: track([[0, 0], [0.34, 0], [0.6, 34], [0.82, 56], [0.98, 34], [1.12, 4], [1.2, 0], [1.7, 0], [1.8, 10], [1.92, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.82, 0], [0.98, 0.05 * L], [1.14, 0], [1.74, 0], [1.83, 0.012 * L], [1.92, 0], [T, 0]]),
        plant: (t) => (t > 0.82 && t < 1.14 ? 0 : 1),
      },
    };
    const lean = track([[0, Z.spine], [0.24, 0], [0.48, 12], [0.78, 25], [1.0, 27], [1.35, 20], [1.75, 11], [T, Z.spine]]);
    const tip = from(Z.spineRoll, T, [[0.6, 4], [1.0, 9], [1.35, -10]]);
    const look = from(Z.headYaw, T, [[0.3, -4], [0.66, 0], [1.0, -4], [1.3, 6]]);
    const craned = from(Z.neck, T, [[0.6, -8], [0.95, -12], [1.4, 4]]);
    const body: BodyKeys = {
      hx: from(Z.hx, T, [[0.2, 0.05 * L], [0.6, -0.02 * L], [0.95, -0.05 * L], [1.25, 0.06 * L], [1.6, 0.01 * L]]),
      hz: track([[0, 0], [0.22, -0.055 * L], [0.4, 0.12 * L], [0.6, 0.52 * L], [0.8, 0.82 * L], [1.05, 0.95 * L], [1.35, 0.87 * L], [1.7, D - 0.01 * L], [T, D]]),
      hYaw: from(Z.hYaw, T, [[0.22, 14], [0.6, 16], [0.85, 4], [1.15, -14], [1.6, 0]]),
      hRoll: from(Z.hRoll, T, [[0.24, 6], [0.6, -5], [1.0, -6], [1.3, 6]]),
      hPitch: from(Z.hPitch, T, [[0.22, -3], [0.5, 11], [0.78, 16], [1.15, 12], [1.6, 7]]),
      spine: (t) => lean(t) + 4 * settle(t, 1.16, 2.6, 0.2),
      chest: from(Z.chest, T, [[0.24, -2], [0.75, 10], [1.2, 12]]),
      spineRoll: (t) => tip(t) + 2 * q(t),
      spineYaw: from(Z.spineYaw, T, [[0.24, -10], [0.66, -16], [0.95, 2], [1.25, 12], [1.6, 3]]),
      // the face leads: it never looks away from you
      head: from(Z.head, T, [[0.2, -6], [0.55, -26], [0.85, -38], [1.15, -24], [1.5, -2]]),
      headYaw: (t) => look(t) + 2 * q(t + 0.2),
      headRoll: from(Z.headRoll, T, [[0.3, 4], [0.7, -7], [1.15, 6], [1.5, 16]]),
      autoHips: { bend: from(Z.bend, T, [[0.22, 0.09 * L], [0.45, 0.05 * L], [0.78, 0.15 * L], [1.05, 0.13 * L], [1.4, 0.04 * L], [1.65, 0.05 * L]]), ease: 0.22 },
    };
    const back: LooseArm = { x: 0.3, y: -0.9, z: -0.35, e: 30 };
    const claw: LooseArm = { x: 0.16, y: -0.75, z: 0.75, e: 48, roll: 20 };
    const kBack = track([[0, 0], [0.22, 0.8], [0.36, 0.9], [0.6, 0], [T, 0]]);
    const kThrow = track([[0, 0], [0.3, 0], [0.62, 1], [0.8, 1], [1.02, 0.3], [1.2, 0], [T, 0]]);
    const kClaw = track([[0, 0], [0.76, 0], [0.96, 1], [1.12, 0.7], [1.5, 0], [T, 0]]);
    const raw = footClip(ctx, 'ZombieLunge', T, body, feet, { travel: [0, 0, D], info: { zombie: 'yes', hitTime: 0.72, reachZ: D + reach } }, (pose, t) => {
      neck(pose, craned(t), 0, 4);
      // the arms follow the body, the right one later and higher than the left
      const arm = (s: 1 | -1, a: LooseArm, late: number) => {
        const thrown: LooseArm = { x: s < 0 ? 0.18 : 0.1, y: s < 0 ? 0.18 : 0.06, z: 1, e: 12, roll: 10 };
        let p = mixArm(a, back, kBack(t - late));
        p = mixArm(p, thrown, kThrow(t - late));
        p = mixArm(p, claw, kClaw(t - late));
        hangArm(ctx, pose, s, p);
      };
      arm(1, armL, 0);
      arm(-1, armR, 0.07);
    });
    out.push(oneShot(raw, dead((t) => 0.55 + 0.45 * Math.max(0, Math.min(1, (t - 0.7) / 0.5)), 0.7)));
  }

  // ───────────────────────────────────────────────────────── ZombieGrabBite
  // gets hold of a victim standing in front, hauls them in, bites the side of the neck, worries at it
  // like a dog, tears its head back and chews
  {
    const T = 3.8;
    const q = quiver(T, 7, 1);
    // as far as the mouth gets (a big head gets there sooner), within the hands' reach
    const zV = Math.min(0.6 * L + sk.dims.headHD, 0.35 * L + 0.95 * reach);
    const step = 0.17 * L;
    /** a few hard, uneven shakes while the teeth are in */
    const phase = track([[1.12, 0], [1.34, 3.1], [1.5, 6.4], [1.78, 9.4], [1.94, 12.6], [2.22, 15.7]]);
    const force = track([[1.12, 0], [1.3, 1], [1.6, 0.7], [1.85, 1.15], [2.1, 0.8], [2.22, 0]]);
    const shake = (t: number) => (t < 1.12 || t > 2.22 ? 0 : Math.sin(phase(t)) * force(t));
    const feet: { L: FootKeys; R: FootKeys } = {
      L: {
        x: () => ZL.x,
        z: track([[0, ZL.z], [0.16, ZL.z], [0.46, ZL.z + step], [3.05, ZL.z + step], [3.4, ZL.z], [T, ZL.z]]),
        yaw: () => ZL.yaw,
        pitch: track([[0, 0], [0.1, 0], [0.18, 16], [0.42, -6], [0.5, 0], [2.95, 0], [3.08, -5], [3.3, 8], [3.42, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.16, 0], [0.3, 0.05 * L], [0.46, 0], [3.05, 0], [3.2, 0.03 * L], [3.4, 0], [T, 0]]),
        plant: (t) => ((t > 0.16 && t < 0.46) || (t > 3.05 && t < 3.4) ? 0 : 1),
      },
      // the back heel comes up as it leans in
      R: { ...still(ZR), pitch: track([[0, 0], [0.6, 0], [1.0, 20], [2.0, 24], [2.4, 6], [2.7, 0], [T, 0]]) },
    };
    const k = {
      hx: from(Z.hx, T, [[0.5, 0.01 * L], [1.1, 0.03 * L], [2.3, 0], [2.9, 0.04 * L]]),
      hYaw: from(Z.hYaw, T, [[0.5, -4], [1.1, 8], [2.2, 6], [2.4, -10], [3.0, -4]]),
      spine: from(Z.spine, T, [[0.2, 8], [0.55, 14], [0.85, 8], [1.1, 14], [2.12, 15], [2.36, -6], [2.6, 2], [3.1, 14]]),
      spineYaw: from(Z.spineYaw, T, [[1.1, 6], [2.2, 4], [2.42, -16], [3.0, -5]]),
      spineRoll: from(Z.spineRoll, T, [[1.1, -10], [2.2, -8], [2.42, 8], [3.0, 0]]),
      head: from(Z.head, T, [[0.4, -18], [0.86, -32], [1.1, -6], [2.12, 0], [2.34, -30], [2.62, -12], [3.2, -2]]),
      headYaw: from(Z.headYaw, T, [[0.5, 0], [1.1, 10], [2.12, 8], [2.38, -34], [2.75, -20], [3.2, -8]]),
      headRoll: from(Z.headRoll, T, [[0.5, 2], [1.08, 27], [2.12, 25], [2.4, -12], [2.9, 4]]),
      neck: from(Z.neck, T, [[0.5, 0], [0.86, -8], [1.1, 12], [2.1, 12], [2.36, -10], [2.9, 6]]),
      pull: track([[0, 0], [0.6, 0], [0.95, 1], [2.3, 1], [2.5, 0.7], [T, 0.7]]),
    };
    const chew = (t: number) => 5 * Math.sin(13 * (t - 2.65)) * twitch(t, 2.62, 0.75);
    const body: BodyKeys = {
      hx: (t) => k.hx(t) + 0.012 * L * shake(t - 0.05),
      hz: track([[0, 0], [0.16, -0.02 * L], [0.5, 0.1 * L], [0.85, 0.12 * L], [1.1, 0.19 * L], [2.15, 0.18 * L], [2.36, 0.07 * L], [2.9, 0.06 * L], [3.4, 0], [T, 0]]),
      hYaw: (t) => k.hYaw(t) - 5 * shake(t - 0.06),
      hRoll: from(Z.hRoll, T, [[1.1, -2], [2.2, 0]]),
      hPitch: from(Z.hPitch, T, [[0.5, 7], [1.1, 9], [2.1, 9], [2.38, -1], [2.9, 4]]),
      spine: (t) => k.spine(t) + 5 * settle(t, 2.38, 2.4, 0.22),
      chest: from(Z.chest, T, [[0.6, 4], [1.1, 9], [2.1, 9], [2.38, -5], [2.9, 8]]),
      spineYaw: (t) => k.spineYaw(t) - 8 * shake(t - 0.03),
      spineRoll: (t) => k.spineRoll(t) + 4 * shake(t - 0.04),
      // mouth to the side of the neck: the head tips over and drives in
      head: (t) => k.head(t) + chew(t) + 2 * q(t),
      headYaw: (t) => k.headYaw(t) + 17 * shake(t),
      headRoll: (t) => k.headRoll(t) - 6 * shake(t - 0.02),
      autoHips: { bend: from(Z.bend, T, [[0.5, 0.06 * L], [1.1, 0.05 * L], [2.2, 0.06 * L], [2.4, 0.03 * L]]), ease: 0.16 },
    };
    // the right hand is torn loose as it rears back
    const holds = ([[1, 0.5, 2.85], [-1, 0.6, 2.16]] as const).map(([s, t0, t1]) => ({
      s,
      w: track([[0, 0], [0.12, 0], [t0, 1], [t1, 1], [t1 + 0.5, 0], [T, 0]]),
      // comes down onto the shoulder from above
      drop: track([[0, 0.09 * L], [t0 - 0.08, 0.07 * L], [t0, 0], [T, -0.04 * L]]),
    }));
    const raw = footClip(ctx, 'ZombieGrabBite', T, body, feet, { info: { zombie: 'yes', victimZ: zV, grabTime: 0.56, biteTime: 1.12, tearTime: 2.3, releaseTime: 2.85 } }, (pose, t) => {
      neck(pose, k.neck(t), 5 * shake(t), 4);
      hangArm(ctx, pose, 1, armL);
      hangArm(ctx, pose, -1, armR);
      // the victim: hauled in between the grab and the bite, dragged about by the shakes, let go
      const pull = k.pull(t) * 0.1 * L;
      reachFor(
        ctx,
        pose,
        holds.map(({ s, w, drop }) => ({
          w: w(t),
          grip: {
            side: s,
            world: true,
            keep: true,
            at: [s * d.shoulderX * 0.95 - 0.03 * L * shake(t - 0.05), d.shoulderY * 0.96 + 0.02 * L * q(t + s) - (s < 0 ? 0.05 * L : 0) + drop(t), zV - pull + 0.015 * L * shake(t - 0.08) * s],
            // hooked over the shoulders: fingers forward and down the back, thumbs toward the neck
            axis: [-s * 0.9, 0.25, 0.1],
            fingers: [0, -0.45, 1],
            elbow: [0.75, -0.6, -0.2],
          },
        })),
      );
    });
    // the arms are holding on: until they let go, only the head swings
    out.push(oneShot(raw, dead((t) => Math.max(0, Math.min(1, (t - 3) / 0.4)), track([[0, 0.8], [0.7, 0.8], [1.1, 0.35], [2.1, 0.35], [2.5, 0.8], [T, 0.8]]))));
  }

  // ───────────────────────────────────────────────────────── ZombieStagger
  // hit in the face: the head goes first, the body folds back after it, the arms are left behind, and
  // the feet scramble to get underneath
  {
    const T = 2.0;
    const D = -0.42 * L;
    const q = quiver(T, 13, 1);
    const feet: { L: FootKeys; R: FootKeys } = {
      R: {
        x: track([[0, ZR.x], [0.13, ZR.x], [0.36, 0.12], [0.95, 0.12], [1.25, ZR.x], [T, ZR.x]]),
        z: track([[0, ZR.z], [0.13, ZR.z], [0.36, -0.52 * L], [0.95, -0.52 * L], [1.25, D + ZR.z], [T, D + ZR.z]]),
        yaw: track([[0, ZR.yaw], [0.13, ZR.yaw], [0.36, -48], [0.95, -48], [1.25, ZR.yaw], [T, ZR.yaw]]),
        pitch: track([[0, 0], [0.08, 0], [0.14, -8], [0.3, 24], [0.4, 10], [0.5, 0], [0.92, 0], [1.02, 12], [1.25, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.13, 0], [0.24, 0.06 * L], [0.36, 0], [0.95, 0], [1.08, 0.025 * L], [1.25, 0], [T, 0]]),
        plant: (t) => ((t > 0.13 && t < 0.36) || (t > 0.95 && t < 1.25) ? 0 : 1),
      },
      L: {
        x: track([[0, ZL.x], [0.42, ZL.x], [0.7, -0.01], [1.42, -0.01], [1.66, ZL.x], [T, ZL.x]]),
        z: track([[0, ZL.z], [0.42, ZL.z], [0.7, -0.5 * L], [1.42, -0.5 * L], [1.66, D + ZL.z], [T, D + ZL.z]]),
        yaw: track([[0, ZL.yaw], [0.42, ZL.yaw], [0.7, 22], [1.42, 22], [1.66, ZL.yaw], [T, ZL.yaw]]),
        pitch: track([[0, 0], [0.16, -4], [0.36, -20], [0.46, -14], [0.6, 20], [0.74, 6], [0.82, 0], [1.38, 0], [1.48, 12], [1.66, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.42, 0], [0.55, 0.08 * L], [0.7, 0], [1.42, 0], [1.53, 0.02 * L], [1.66, 0], [T, 0]]),
        plant: (t) => ((t > 0.42 && t < 0.7) || (t > 1.42 && t < 1.66) ? 0 : 1),
      },
    };
    const fold = from(Z.spine, T, [[0.06, 11], [0.24, -15], [0.42, -12], [0.72, 16], [1.0, 25], [1.45, 15]]);
    const tip = from(Z.spineRoll, T, [[0.2, 8], [0.45, 14], [0.8, -13], [1.3, -2]]);
    const snap = from(Z.neck, T, [[0.03, 8], [0.13, -14], [0.4, -8], [0.75, 14]]);
    const body: BodyKeys = {
      hx: from(Z.hx, T, [[0.2, 0], [0.42, -0.07 * L], [0.75, 0.06 * L], [1.1, 0.06 * L], [1.45, -0.02 * L]]),
      hz: track([[0, 0], [0.06, -0.005 * L], [0.2, -0.1 * L], [0.4, -0.31 * L], [0.7, -0.5 * L], [1.0, -0.52 * L], [1.35, -0.44 * L], [1.7, D], [T, D]]),
      hYaw: from(Z.hYaw, T, [[0.1, 6], [0.3, -14], [0.6, -20], [0.95, 8], [1.4, 8]]),
      hRoll: from(Z.hRoll, T, [[0.36, -7], [0.75, 7], [1.2, 2]]),
      hPitch: from(Z.hPitch, T, [[0.08, 4], [0.28, -9], [0.55, -4], [0.95, 13], [1.4, 8]]),
      spine: (t) => fold(t) + 4 * settle(t, 0.72, 2.2, 0.25),
      chest: from(Z.chest, T, [[0.06, 7], [0.2, -12], [0.42, -6], [0.9, 12]]),
      spineYaw: from(Z.spineYaw, T, [[0.05, 5], [0.2, -18], [0.5, -22], [0.95, 14], [1.45, 4]]),
      spineRoll: (t) => tip(t) + 2 * q(t),
      // the head takes the hit: back and round in a tenth of a second, then flops forward
      head: from(Z.head, T, [[0.03, -6], [0.12, -38], [0.3, -30], [0.62, 12], [0.95, 20], [1.4, 2]]),
      headYaw: from(Z.headYaw, T, [[0.03, -5], [0.12, -34], [0.35, -26], [0.75, 12], [1.2, 4]]),
      headRoll: from(Z.headRoll, T, [[0.03, 12], [0.14, -16], [0.4, -8], [0.8, 18]]),
      autoHips: { bend: from(Z.bend, T, [[0.15, 0.02 * L], [0.4, 0.09 * L], [0.76, 0.15 * L], [1.05, 0.1 * L], [1.5, 0.04 * L]]), ease: 0.16 },
    };
    const flung: LooseArm = { x: 0.42, y: -0.2, z: 0.85, e: 34 };
    const wide: LooseArm = { x: 0.85, y: -0.5, z: 0.1, e: 28 };
    const kFling = track([[0, 0], [0.08, 0], [0.28, 1], [0.42, 0.7], [0.7, 0], [T, 0]]);
    const kWide = track([[0, 0], [0.3, 0], [0.56, 0.9], [0.8, 0.35], [1.1, 0], [T, 0]]);
    const raw = footClip(ctx, 'ZombieStagger', T, body, feet, { travel: [0, 0, D], info: { zombie: 'yes', hitTime: 0.04, hitFrom: 'front' } }, (pose, t) => {
      neck(pose, snap(t), 0, 4);
      hangArm(ctx, pose, 1, mixArm(mixArm(armL, flung, kFling(t)), wide, kWide(t)));
      hangArm(ctx, pose, -1, mixArm(mixArm(armR, flung, kFling(t - 0.05)), wide, 0.65 * kWide(t - 0.05)));
    });
    out.push(oneShot(raw, dead(0.9, 0.5)));
  }
  return out;
}
