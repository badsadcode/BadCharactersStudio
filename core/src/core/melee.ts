/**
 * Fighting zombies up close: a bat stance and swing (head height), a two-handed shove, a stomp on
 * something lying on the floor. The whole body does the work: weight goes back before it goes
 * forward, the hips turn before the shoulders and the shoulders before the hands, the arms arrive
 * last, overshoot, and take their time coming back.
 *
 * Right-handed, the target straight ahead (+Z). BatSwing starts and ends in BatReady's stance; Shove
 * and Stomp start and end in the same relaxed stance as each other.
 */
import { worldPose, type Clip, type Pose } from './anim';
import { drift, loose, quiver, settle, track, type Spring } from './alive';
import type { Grip } from './actions';
import { add, norm, scale, sub, type V3 } from './math';
import { footClip, type BodyKeys, type FootKeys, type Keys } from './natural';
import { hangArm, mixArm, neck, reachFor, type LooseArm, type SurvivalCtx } from './zombies';

export function meleeClips(ctx: SurvivalCtx): Clip[] {
  const { sk, reach } = ctx;
  const d = sk.dims;
  const L = ctx.legLen;
  const out: Clip[] = [];
  /** keys that start and end at v0 */
  const back = (v0: number, T: number, mid: Keys) => track([[0, v0], ...mid, [T, v0]]);
  const limit = (x: number, m: number) => Math.max(-m, Math.min(m, x));

  // ───────────────────────────────────────────────────────── the bat
  // side-on, left foot leading, the bat up over the right shoulder. Positions are from the upper
  // chest in arm lengths, along world axes: the torso turning never drags the bat off its path
  const B = { hYaw: -36, spineYaw: -12, hPitch: 6, spine: 8, chest: 2, head: 3, hx: -0.01 * L, hz: -0.02 * L, bend: 0.08 * L };
  const BL = { x: 0.01, z: 0.24 * L, yaw: -18, pitch: 0 };
  const BR = { x: 0.05, z: -0.22 * L, yaw: -54, pitch: 9 };
  interface BatKey {
    t: number;
    base: V3;
    axis: V3;
  }
  const ready: Omit<BatKey, 't'> = { base: [-0.34, 0, 0.4], axis: [-0.22, 0.93, -0.28] };
  /** both hands on the handle: the left at the knob (`base`), the right just above it */
  const holdBat = (pose: Pose, base: V3, axis: V3) => {
    const wp = worldPose(sk, pose);
    const ax = norm(axis);
    const knob = add(wp.pos[sk.index.UpperChest], scale(base, reach));
    const gap = Math.max(0.095 * L, d.handHW * 2.1);
    ctx.grips(
      pose,
      ([[1, 0], [-1, gap]] as const).map(([side, at]): Grip => {
        const palm = add(knob, scale(ax, at));
        const shoulder = wp.pos[sk.index[side > 0 ? 'LeftUpperArm' : 'RightUpperArm']];
        return { side, world: true, at: palm, axis: ax, fingers: sub(palm, shoulder), elbow: [0.6, -0.9, 0.1], slide: true };
      }),
    );
  };
  /** the eyes stay on the target whatever the hips and shoulders do */
  const eyes = (hips: (t: number) => number, spine: (t: number) => number) => (t: number) => limit(-(hips(t) + spine(t)), 72);
  {
    const T = 3.2;
    const n = drift(T, 3, 1, 3);
    const w = drift(T, 17, 1, 3);
    const breath = (t: number) => Math.sin((2 * Math.PI * 2 * t) / T);
    const hYaw = (t: number) => B.hYaw + 2 * n(t + 1);
    const spineYaw = (t: number) => B.spineYaw - 1.5 * n(t + 0.6);
    const foot = (f: typeof BL, k: number): FootKeys => ({ x: () => f.x, z: () => f.z, yaw: () => f.yaw, pitch: (t) => Math.max(0, f.pitch + k * n(t)), tuck: () => 0, plant: () => 1 });
    const body: BodyKeys = {
      hx: (t) => B.hx + 0.012 * L * n(t),
      hz: (t) => B.hz + 0.02 * L * n(t + 0.9),
      hYaw,
      spineYaw,
      hPitch: () => B.hPitch,
      hRoll: (t) => -1.5 * n(t),
      spine: (t) => B.spine + 1.4 * breath(t),
      chest: (t) => B.chest - 1.6 * breath(t),
      spineRoll: (t) => 2 * n(t - 0.2),
      head: (t) => B.head - 0.8 * breath(t),
      headYaw: eyes(hYaw, spineYaw),
      autoHips: { bend: (t) => B.bend + 0.012 * L * n(t + 0.4), ease: 0.16 },
    };
    out.push(
      footClip(ctx, 'BatReady', T, body, { L: foot(BL, 0), R: foot(BR, 4) }, { loop: true, info: { melee: 'two-handed, right-handed', prop: 'bat in the right hand' } }, (pose, t) =>
        // the bat is never quite still: little circles, the hands riding on the breath
        holdBat(pose, [ready.base[0] + 0.015 * w(t), ready.base[1] + 0.02 * breath(t - 0.1), ready.base[2]], [ready.axis[0] + 0.07 * w(t + 0.5), ready.axis[1], ready.axis[2] + 0.09 * w(t + 1.3)]),
      ),
    );
  }
  {
    const T = 1.55;
    const hit = 0.47;
    const frames: BatKey[] = [
      { t: 0, ...ready },
      { t: 0.2, base: [-0.5, 0.06, 0.2], axis: [-0.2, 0.74, -0.65] },
      { t: 0.31, base: [-0.54, 0.05, 0.22], axis: [-0.45, 0.45, -0.78] },
      { t: 0.4, base: [-0.34, 0.2, 0.6], axis: [-0.95, 0.16, 0.1] },
      { t: hit, base: [0, 0.32, 0.82], axis: [-0.28, 0.16, 0.95] },
      { t: 0.54, base: [0.26, 0.32, 0.78], axis: [0.72, 0.14, 0.7] },
      { t: 0.66, base: [0.5, 0.26, 0.46], axis: [0.85, 0.26, -0.46] },
      { t: 0.82, base: [0.46, 0.16, 0.36], axis: [0.35, 0.45, -0.84] },
      { t: 1.0, base: [0.34, 0.08, 0.42], axis: [0.25, 0.75, -0.55] },
      { t: 1.2, base: [0, 0.02, 0.5], axis: [0.05, 0.98, 0.12] },
      { t: 1.4, base: [-0.3, 0, 0.42], axis: [-0.24, 0.94, -0.16] },
      { t: T, ...ready },
    ];
    const path = (g: (f: BatKey) => number) => track(frames.map((f) => [f.t, g(f)] as [number, number]));
    const bx = [0, 1, 2].map((i) => path((f) => f.base[i]));
    const ax = [0, 1, 2].map((i) => path((f) => f.axis[i]));
    const hYaw = back(B.hYaw, T, [[0.2, -52], [0.27, -50], [0.4, -6], [0.5, 14], [0.68, 24], [0.9, 12], [1.2, -22]]);
    const spineYaw = back(B.spineYaw, T, [[0.22, -27], [0.33, -27], [0.44, 2], [0.54, 22], [0.72, 38], [0.9, 30], [1.2, 0]]);
    const bendOver = back(B.spine, T, [[0.2, 4], [0.48, 11], [0.75, 14], [1.1, 9]]);
    const tip = back(0, T, [[0.2, 6], [0.48, -9], [0.76, -6], [1.1, 2]]);
    const q = quiver(T, 5, 1);
    const feet: { L: FootKeys; R: FootKeys } = {
      L: {
        x: () => BL.x,
        z: track([[0, BL.z], [0.1, BL.z], [0.3, 0.38 * L], [1.02, 0.38 * L], [1.3, BL.z], [T, BL.z]]),
        yaw: track([[0, BL.yaw], [0.1, BL.yaw], [0.3, -4], [1.02, -4], [1.3, BL.yaw], [T, BL.yaw]]),
        pitch: track([[0, 0], [0.06, 6], [0.2, 4], [0.29, -5], [0.36, 0], [0.98, 0], [1.08, -6], [1.28, 4], [1.34, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.1, 0], [0.2, 0.05 * L], [0.3, 0], [1.02, 0], [1.15, 0.03 * L], [1.3, 0], [T, 0]]),
        plant: (t) => ((t > 0.1 && t < 0.3) || (t > 1.02 && t < 1.3) ? 0 : 1),
      },
      // drives off the back foot: it turns on its ball and the heel comes round
      R: {
        x: () => BR.x,
        z: () => BR.z,
        yaw: back(BR.yaw, T, [[0.26, BR.yaw], [0.5, -14], [0.9, -12], [1.25, -44]]),
        pitch: back(BR.pitch, T, [[0.2, 3], [0.32, 10], [0.5, 36], [0.7, 44], [0.95, 34], [1.25, 12]]),
        tuck: () => 0,
        plant: () => 1,
      },
    };
    const body: BodyKeys = {
      hx: back(B.hx, T, [[0.18, -0.045 * L], [0.48, 0.02 * L], [0.75, 0.04 * L], [1.1, 0.015 * L]]),
      hz: back(B.hz, T, [[0.18, -0.075 * L], [0.32, 0.02 * L], [0.48, 0.11 * L], [0.72, 0.14 * L], [1.05, 0.07 * L], [1.3, -0.01 * L]]),
      hYaw,
      spineYaw,
      hPitch: back(B.hPitch, T, [[0.2, 3], [0.48, 9], [0.8, 10]]),
      hRoll: back(0, T, [[0.2, -4], [0.48, 3], [0.8, 4]]),
      spine: (t) => bendOver(t) + 2.5 * settle(t, hit, 5, 0.09),
      chest: back(B.chest, T, [[0.48, 5], [0.8, 5]]),
      spineRoll: (t) => tip(t) + q(t),
      head: back(B.head, T, [[0.25, 5], [0.5, 1], [0.85, -2]]),
      headYaw: eyes(hYaw, spineYaw),
      headRoll: back(0, T, [[0.48, 5], [0.9, 2]]),
      autoHips: { bend: back(B.bend, T, [[0.2, 0.1 * L], [0.36, 0.11 * L], [0.5, 0.07 * L], [0.8, 0.06 * L], [1.1, 0.09 * L]]), ease: 0.16 },
    };
    out.push(
      footClip(ctx, 'BatSwing', T, body, feet, { info: { melee: 'two-handed, right-handed', prop: 'bat in the right hand', hitTime: hit, targetZ: 1.0 * L + 0.5 * reach, target: 'a standing head' } }, (pose, t) =>
        holdBat(pose, bx.map((f) => f(t)) as V3, ax.map((f) => f(t)) as V3),
      ),
    );
  }

  // ───────────────────────────────────────────────────────── the relaxed stance (shove, stomp)
  const S = { hPitch: 3, spine: 5, chest: 1, head: -2, headYaw: 3, hYaw: -6, spineYaw: 2, neck: 2, bend: 0.018 * L };
  const SL = { x: 0.005, z: 0.07 * L, yaw: 6 };
  const SR = { x: 0.025, z: -0.07 * L, yaw: -16 };
  const armL: LooseArm = { x: 0.2, y: -0.97, z: 0.08, e: 26 };
  const armR: LooseArm = { x: 0.22, y: -0.97, z: 0.04, e: 32 };
  const still = (f: typeof SL): FootKeys => ({ x: () => f.x, z: () => f.z, yaw: () => f.yaw, pitch: () => 0, tuck: () => 0, plant: () => 1 });
  /** living arms and head: the same follow-through as a zombie's, with muscles in it */
  const alive = (arms: Spring['amount']): Spring[] => [
    { bone: 'Head', hz: 3.2, damp: 0.55, amount: 0.7 },
    { bone: 'LeftUpperArm', hz: 2.6, damp: 0.45, amount: arms },
    { bone: 'LeftLowerArm', hz: 3, damp: 0.4, amount: arms },
    { bone: 'RightUpperArm', hz: 2.4, damp: 0.45, amount: arms },
    { bone: 'RightLowerArm', hz: 2.8, damp: 0.4, amount: arms },
  ];

  // ───────────────────────────────────────────────────────── Shove
  {
    const T = 1.25;
    const hit = 0.36;
    const z1 = 0.36 * L;
    const feet: { L: FootKeys; R: FootKeys } = {
      L: {
        x: () => SL.x,
        z: track([[0, SL.z], [0.12, SL.z], [0.34, z1], [0.68, z1], [0.98, SL.z], [T, SL.z]]),
        yaw: () => SL.yaw,
        pitch: track([[0, 0], [0.06, 0], [0.14, 10], [0.32, -8], [0.4, 0], [0.64, 0], [0.74, -8], [0.94, 6], [1.0, 0], [T, 0]]),
        tuck: () => 0,
        lift: track([[0, 0], [0.12, 0], [0.22, 0.06 * L], [0.34, 0], [0.68, 0], [0.82, 0.035 * L], [0.98, 0], [T, 0]]),
        plant: (t) => ((t > 0.12 && t < 0.34) || (t > 0.68 && t < 0.98) ? 0 : 1),
      },
      R: { ...still(SR), pitch: track([[0, 0], [0.14, 0], [0.36, 32], [0.52, 36], [0.78, 14], [0.95, 0], [T, 0]]) },
    };
    const push = back(S.spine, T, [[0.14, 1], [0.24, 4], [0.38, 15], [0.5, 16], [0.8, 6]]);
    const body: BodyKeys = {
      hx: back(0, T, [[0.14, -0.03 * L], [0.4, 0.015 * L], [0.8, 0.01 * L]]),
      hz: back(0, T, [[0.14, -0.06 * L], [0.36, 0.2 * L], [0.46, 0.235 * L], [0.66, 0.16 * L], [0.95, 0.01 * L]]),
      hYaw: back(S.hYaw, T, [[0.15, -14], [0.38, 3], [0.6, 2]]),
      spineYaw: back(S.spineYaw, T, [[0.15, -5], [0.4, 5], [0.65, 1]]),
      hPitch: back(S.hPitch, T, [[0.14, -2], [0.36, 12], [0.48, 13], [0.8, 5]]),
      spine: (t) => push(t) - 3 * settle(t, hit, 4, 0.1),
      chest: back(S.chest, T, [[0.15, -4], [0.4, 8], [0.75, 3]]),
      head: back(S.head, T, [[0.15, 3], [0.37, -9], [0.5, -12], [0.8, -3]]),
      headYaw: back(S.headYaw, T, [[0.15, 15], [0.4, -6], [0.65, -2]]),
      spineRoll: back(0, T, [[0.16, 3], [0.4, -2], [0.8, 1]]),
      autoHips: { bend: back(S.bend, T, [[0.14, 0.075 * L], [0.36, 0.07 * L], [0.52, 0.06 * L], [0.85, 0.035 * L]]), ease: 0.16 },
    };
    const go = track([[0, 0], [0.2, 0.04], [0.27, 0.32], [hit, 0.86], [0.45, 1], [0.6, 0.72], [0.85, 0.25], [T, 0]]);
    const on = track([[0, 0], [0.17, 1], [0.6, 1], [0.95, 0], [T, 0]]);
    const chestY = worldPose(sk, { rot: {}, hips: [0, 0, 0] }).pos[sk.index.UpperChest][1];
    const raw = footClip(ctx, 'Shove', T, body, feet, { info: { melee: 'bare hands', hitTime: hit, targetZ: 0.2 * L + reach, targetY: chestY } }, (pose, t) => {
      neck(pose, S.neck);
      hangArm(ctx, pose, 1, armL);
      hangArm(ctx, pose, -1, armR);
      const chest = worldPose(sk, pose).pos[sk.index.UpperChest];
      const hand = (s: 1 | -1, late: number): { grip: Grip; w: number } => {
        const g = go(t - late);
        return {
          w: on(t - late),
          grip: {
            side: s,
            world: true,
            keep: true,
            // from beside the ribs to flat on their chest
            at: [chest[0] + s * (0.36 - 0.12 * g) * reach, chest[1] + (-0.16 + 0.12 * g) * reach, chest[2] + (0.34 + 0.84 * g) * reach],
            axis: [-s * 0.85, 0.4, 0.05],
            fingers: [s * 0.15, 0.9, 0.4 - 0.1 * g],
            elbow: [0.65, -0.9, -0.2],
          },
        };
      };
      reachFor(ctx, pose, [hand(1, 0), hand(-1, 0.018)]);
    });
    out.push(loose(sk, raw, alive((t) => Math.max(0, Math.min(1, (t - 0.85) / 0.15)))));
  }

  // ───────────────────────────────────────────────────────── Stomp
  {
    const T = 1.7;
    const hit = 0.74;
    const zT = 0.32 * L;
    const h = 0.085 * L;
    const feet: { L: FootKeys; R: FootKeys } = {
      L: still(SL),
      R: {
        x: track([[0, SR.x], [0.14, SR.x], [0.5, -0.02], [hit, -0.035], [1.06, -0.035], [1.42, SR.x], [T, SR.x]]),
        z: track([[0, SR.z], [0.14, SR.z], [0.5, 0.13 * L], [0.6, 0.17 * L], [hit, zT], [1.06, zT], [1.42, SR.z], [T, SR.z]]),
        yaw: track([[0, SR.yaw], [0.14, SR.yaw], [0.5, -6], [1.06, -10], [1.42, SR.yaw], [T, SR.yaw]]),
        pitch: track([[0, 0], [0.08, 0], [0.18, 26], [0.4, 16], [0.58, -10], [hit, -3], [0.82, 0], [1.04, 4], [1.2, 14], [1.38, 4], [1.44, 0], [T, 0]]),
        tuck: () => 0,
        // up with the knee, a beat at the top, down hard; it gives a little and grinds
        lift: track([[0, 0], [0.14, 0], [0.48, 0.52 * L], [0.58, 0.53 * L], [0.68, 0.24 * L], [hit, h], [0.82, 0.6 * h], [1.04, 0.6 * h], [1.18, 0.14 * L], [1.42, 0], [T, 0]]),
        plant: (t) => (t > 0.14 && t < 1.42 ? 0 : 1),
      },
    };
    const drive = back(S.spine, T, [[0.2, 8], [0.5, 4], [0.6, 5], [0.79, 25], [1.0, 23], [1.4, 8]]);
    const look = back(S.neck, T, [[0.2, 10], [0.5, 14], [0.8, 8], [1.1, 10]]);
    const body: BodyKeys = {
      hx: back(0, T, [[0.2, 0.06 * L], [0.46, 0.085 * L], [0.6, 0.075 * L], [0.8, 0.045 * L], [1.05, 0.06 * L], [1.4, 0.03 * L]]),
      hz: back(0, T, [[0.2, 0.02 * L], [0.5, 0.02 * L], [0.6, 0.03 * L], [0.78, 0.16 * L], [1.0, 0.14 * L], [1.35, 0.01 * L]]),
      hYaw: back(S.hYaw, T, [[0.48, 3], [0.78, 13], [1.05, 10]]),
      spineYaw: back(S.spineYaw, T, [[0.48, -8], [0.78, -13], [1.1, -6]]),
      hRoll: back(0, T, [[0.2, 3], [0.5, -5], [0.78, 3], [1.1, 2]]),
      hPitch: back(S.hPitch, T, [[0.5, -5], [0.78, 13], [1.02, 12], [1.35, 4]]),
      spine: (t) => drive(t) + 4 * settle(t, hit, 4.5, 0.1),
      chest: back(S.chest, T, [[0.5, -2], [0.79, 9], [1.05, 7]]),
      spineRoll: back(0, T, [[0.22, -5], [0.5, -6], [0.78, 4], [1.1, -3]]),
      // eyes on the thing on the floor
      head: back(S.head, T, [[0.15, 14], [0.5, 20], [0.78, 10], [1.1, 14], [1.4, 4]]),
      headYaw: back(S.headYaw, T, [[0.5, 2], [0.8, 0]]),
      autoHips: { bend: back(S.bend, T, [[0.14, 0.04 * L], [0.5, 0.004 * L], [0.6, 0.01 * L], [0.78, 0.13 * L], [1.0, 0.11 * L], [1.3, 0.035 * L]]), ease: 0.16 },
    };
    // arms out for balance on one leg, then driven down and back with the stomp
    const kUp = track([[0, 0], [0.12, 0], [0.48, 1], [0.6, 1], [0.82, 0], [T, 0]]);
    const kDown = track([[0, 0], [0.6, 0], [0.82, 1], [1.02, 0.7], [1.45, 0], [T, 0]]);
    const raw = footClip(ctx, 'Stomp', T, body, feet, { info: { melee: 'boot', hitTime: hit, targetZ: zT, targetY: h } }, (pose, t) => {
      neck(pose, look(t));
      const arm = (s: 1 | -1, rest: LooseArm, up: LooseArm, down: LooseArm, late: number) => hangArm(ctx, pose, s, mixArm(mixArm(rest, up, kUp(t - late)), down, kDown(t - late)));
      arm(1, armL, { x: 0.78, y: -0.45, z: 0.42, e: 44 }, { x: 0.5, y: -0.85, z: -0.35, e: 48 }, 0);
      arm(-1, armR, { x: 0.66, y: -0.62, z: -0.3, e: 58 }, { x: 0.45, y: -0.8, z: 0.4, e: 62 }, 0.05);
    });
    out.push(loose(sk, raw, alive(0.8)));
  }
  return out;
}
