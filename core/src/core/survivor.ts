/**
 * The survivor: fighting for your life, and getting through the day in between.
 *
 * - One-handed weapons (hatchet, hammer, pan, crowbar): OneHandSwing, OneHandOverhead, OneHandTired.
 * - KnifeStab, GroundFinish.
 * - In pairs with a zombie, on one clock: BreakFree + ZombieGrabFail, Bitten + ZombieGrabBite,
 *   StealthKill + ZombieStealthKilled.
 * - WindowSashOpen / Close (slides up and down), WindowHingeOpen / Close, SlideDoorOpen / Close.
 * - FenceVault (from standing), FenceVaultRun (Sprint → Sprint).
 * - RestSitDown → RestIdle → RestStandUp.
 *
 * Everything starts and ends in Idle unless it says otherwise. Built with the floor kit (horde.ts);
 * `info` carries hit times and where the window, fence or zombie is.
 */
import { worldPose, type Clip } from './anim';
import { drift, loose, quiver, settle, track, twitch, type Spring } from './alive';
import { bridge, dedupe, floorKit, measurer, type Ankle, type FloorKey, type Palm } from './horde';
import { DEG, qMul, qRotate, qx, qy, type V3 } from './math';
import type { SurvivalCtx } from './zombies';

export interface SurvivorBase {
  idle: Clip;
  sprint: Clip;
  zombieIdle: Clip;
  zombieBite: Clip;
  zombieDormant: Clip;
}

/** what every survivor clip is built from: the standing pose, feet, palms, and `act` to make a clip */
export function survivorKit(ctx: SurvivalCtx, base: Pick<SurvivorBase, 'idle'>) {
  const { sk, reach: r } = ctx;
  const d = sk.dims;
  const L = ctx.legLen;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  const kit = floorKit(ctx);
  const measure = measurer(ctx);
  const [ankleX, ankleY, ankleZ] = W('LeftFoot');
  const hipY = W('Hips')[1];
  const sx = W('LeftUpperArm')[0];
  const shY = W('LeftUpperArm')[1];
  const handH = d.handHT * 0.6;
  const leg = kit.thigh + kit.shin;
  const lowAnkle = 0.8 * kit.knee;
  const pi = measure(base.idle.sample(0));
  // feet turn and roll on their balls: the same spots, told that way round
  const toe: V3 = [W('LeftToes')[0] - ankleX, W('LeftToes')[1] - ankleY, W('LeftToes')[2] - ankleZ];
  for (const k of ['fL', 'fR'] as const) {
    const a = pi[k]!;
    const q = qRotate(qMul(qy(a.yaw! * DEG), qx(a.pitch! * DEG)), toe);
    pi[k] = { ...a, at: [0, 1, 2].map((i) => a.at[i] - toe[i] + q[i]) as V3, ball: 1 };
  }
  const straight = { pitch: 0, yaw: 0, roll: 0, spine: 0, chest: 0, spineYaw: 0, spineRoll: 0, neck: 0, head: 0, headYaw: 0, headRoll: 0 };
  const stand: FloorKey = { t: 0, ...straight, ...pi, plant: 1 };

  /** muscles, not dead weight: a little follow-through in the head */
  const head = (amount = 0.5): Spring[] => [{ bone: 'Head', hz: 3.2, damp: 0.55, amount }];
  /** a foot on the floor: out, forward (× leg length), turn, heel up (deg) */
  const ft = (x: number, z: number, yaw = 4, pitch = 0): Ankle => ({ at: [ankleX + x * L, ankleY, ankleZ + z * L], pitch, yaw, kneel: 0, splay: 0, ball: 1 });
  const step = (k: 'fL' | 'fR', t0: number, t1: number, a: Ankle, b: Ankle, h = 0.06): FloorKey[] => [
    { t: t0, [k]: a },
    { t: (t0 + t1) / 2, [k]: { at: [(a.at[0] + b.at[0]) / 2, ankleY + h * L, (a.at[2] + b.at[2]) / 2], pitch: 12 } },
    { t: t1, [k]: b },
  ] as FloorKey[];
  /** a palm from the standing shoulder, in arm lengths (out, up, forward), holding a tool along `axis` or open */
  const hold = (x: number, y: number, z: number, axis: V3, elbow: V3 = [0.7, -0.7, -0.2]): Palm => ({ at: [sx + x * r, shY + y * r, z * r], thumb: axis, fingers: [-0.3, -0.2, 0.9], elbow, mouth: 0, tool: 1, own: 1 });
  const open = (x: number, y: number, z: number, fingers: V3 = [0.1, 0.5, 0.8], thumb: V3 = [-0.85, 0.35, 0], elbow: V3 = [0.7, -0.7, -0.3]): Palm => ({ at: [sx + x * r, shY + y * r, z * r], fingers, thumb, elbow, mouth: 0, tool: 0, own: 1 });
  /** hips offset from standing (× leg length) */
  const hp = (x: number, y: number, z: number): V3 => [x * L, hipY + y * L, z * L];

  interface Act {
    info?: Clip['info'];
    from?: Clip;
    to?: Clip;
    travel?: V3;
    end?: FloorKey;
    springs?: Spring[];
    ends?: number;
    tweak?: (f: Record<string, number>, t: number) => void;
    /** 0: hands on scenery right in front of the chest may go there (the shoulder guard would shove them on through it) */
    guard?: number;
  }
  const act = (name: string, T: number, keys: FloorKey[], o: Act = {}) => {
    const all = [stand, ...keys, { ...(o.end ?? stand), t: T }].map((k) => (o.guard === undefined ? k : { ...k, guard: o.guard }));
    const c = kit.clip(name, T, dedupe(all), { travel: o.travel, info: o.info }, o.tweak, true);
    if (!o.travel) delete c.travel;
    const b = bridge(loose(sk, c, o.springs ?? head()), o.from ?? base.idle, o.to ?? base.idle, o.ends ?? 0.2);
    return b;
  };

  return { sk, d, r, L, W, kit, measure, ankleX, ankleY, ankleZ, hipY, sx, shY, handH, leg, lowAnkle, pi, straight, stand, head, ft, step, hold, open, hp, act };
}

export function survivorClips(ctx: SurvivalCtx, base: SurvivorBase): Clip[] {
  const s = survivorKit(ctx, base);
  const { sk, d, r, L, W, kit, measure, ankleX, ankleY, ankleZ, hipY, sx, shY, handH, leg, lowAnkle, pi, stand, head, ft, step, hold, open, hp } = s;
  const out: Clip[] = [];
  const act = (...a: Parameters<typeof s.act>) => {
    const b = s.act(...a);
    out.push(b);
    return b;
  };

  // ───────────────────────────────────────────────────────── one hand on the weapon
  const L0 = pi.fL!;
  const R0 = pi.fR!;
  {
    // weight back, hips, shoulder, arm, weapon: in that order, and it all has to be stopped again
    const T = 1.35;
    const hit = 0.44;
    const front = ft(0.02, 0.32, 2);
    act('OneHandSwing', T, [
      { t: 0.2, hips: hp(-0.04, -0.06, -0.05), pitch: 2, yaw: -20, spine: 2, spineYaw: -26, spineRoll: -5, headYaw: 40, head: -2, hR: hold(0.18, 0.4, -0.08, [0.25, 0.55, -0.8], [1, -0.2, -0.5]), hL: open(0.05, -0.3, 0.62, [0.1, 0.3, 0.9]), fR: { ...R0, yaw: -26 } },
      ...step('fL', 0.08, 0.33, L0, front),
      { t: 0.34, hips: hp(0, -0.07, 0.1), yaw: 2, spineYaw: -8, spine: 8, headYaw: 8, hR: hold(0.16, 0.44, 0.36, [0.25, 0.9, -0.35], [1, -0.1, -0.2]) },
      { t: hit, hips: hp(0.02, -0.09, 0.17), pitch: 8, yaw: 16, spine: 14, chest: 4, spineYaw: 14, spineRoll: 4, headYaw: -22, hR: hold(-0.32, 0.06, 0.96, [0, 0.35, 0.94]), hL: open(0.14, -0.5, 0.2, [0.2, -0.4, 0.9]), fR: { ...R0, yaw: -18, pitch: 26 } },
      { t: 0.56, hips: hp(0.04, -0.1, 0.19), pitch: 10, yaw: 24, spine: 19, spineYaw: 27, spineRoll: 7, head: -8, headYaw: -38, hR: hold(-0.95, -0.42, 0.66, [-0.75, -0.35, 0.55]), hL: open(0.28, -0.55, -0.12, [0.3, -0.6, 0.6]), fR: { ...R0, yaw: -10, pitch: 36 } },
      { t: 0.72, hR: hold(-0.98, -0.58, 0.4, [-0.85, -0.5, 0.1]), spineYaw: 30, spine: 18, yaw: 24, hips: hp(0.04, -0.09, 0.18) },
      { t: 0.98, hR: hold(-0.35, -0.5, 0.62, [-0.15, 0.55, 0.8]), hL: open(0.12, -0.55, 0.3, [0, -0.2, 0.9]), yaw: 8, spineYaw: 6, spine: 9, pitch: 4, headYaw: -10, head: -4, hips: hp(0, -0.05, 0.1), fR: { ...R0, pitch: 12 } },
      ...step('fL', 0.94, 1.2, front, L0, 0.04),
      { t: 1.12, fR: R0 },
    ], { info: { melee: 'one-handed, right hand', hitTime: hit, targetZ: 0.3 * L + 1.25 * r, target: 'a standing head' }, tweak: (f, t) => { f.spine -= 3 * settle(t, hit, 5, 0.09); } });
  }
  {
    // the one that ends it: up on the toes, and straight down
    const T = 1.7;
    const hit = 0.64;
    const front = ft(0.02, 0.34, 0);
    act('OneHandOverhead', T, [
      { t: 0.16, hips: hp(-0.02, -0.07, -0.04), pitch: 6, spine: 10, yaw: -8, hR: hold(0.12, -0.3, 0.3, [0.1, 0.6, 0.8]) },
      { t: 0.42, hips: hp(0, 0.015, 0.06), pitch: -4, yaw: -10, spine: -10, chest: -6, spineYaw: -14, head: 8, headYaw: 20, hR: hold(0.22, 0.82, -0.12, [0.1, 0.1, -1], [0.9, 0.4, 0.3]), hL: open(0.02, 0.1, 0.72, [0.1, 0.4, 0.9]), fR: { ...R0, pitch: 22 } },
      ...step('fL', 0.3, 0.56, L0, front, 0.1),
      { t: 0.54, hips: hp(0, -0.08, 0.18), pitch: 8, spine: 8, spineYaw: -2, hR: hold(0.12, 0.74, 0.5, [0.05, 0.85, 0.5], [0.9, 0.2, 0.2]) },
      { t: hit, hips: hp(0.01, -0.16, 0.22), pitch: 20, yaw: 6, spine: 26, chest: 10, spineYaw: 8, head: -14, headYaw: -10, hR: hold(-0.34, -0.2, 0.98, [0, 0.1, 1]), hL: open(0.2, -0.6, 0.05, [0.2, -0.6, 0.6]), fR: { ...R0, pitch: 34 } },
      { t: 0.76, hips: hp(0.02, -0.21, 0.22), pitch: 27, spine: 34, chest: 12, spineYaw: 12, head: -18, headYaw: -12, hR: hold(-0.42, -0.82, 0.7, [-0.1, -0.5, 0.85]), hL: open(0.3, -0.65, -0.18, [0.3, -0.7, 0.4]), fR: { ...R0, pitch: 42 } },
      { t: 1.0, hips: hp(0.02, -0.18, 0.2), pitch: 22, spine: 28, hR: hold(-0.36, -0.86, 0.6, [-0.1, -0.35, 0.9]) },
      { t: 1.32, hips: hp(0, -0.06, 0.1), pitch: 7, spine: 10, chest: 2, spineYaw: 0, yaw: 0, head: -4, headYaw: 0, hR: hold(0.0, -0.75, 0.4, [0, 0.1, 1]), hL: open(0.1, -0.75, 0.2, [0.1, -0.7, 0.6]), fR: { ...R0, pitch: 8 } },
      ...step('fL', 1.26, 1.54, front, L0, 0.04),
      { t: 1.46, fR: R0 },
    ], { info: { melee: 'one-handed, right hand', hitTime: hit, targetZ: 0.35 * L + 1.2 * r, target: 'a head: standing, kneeling or stunned' }, tweak: (f, t) => { f.spine -= 4 * settle(t, hit, 5, 0.1); f.head += 4 * settle(t, hit + 0.03, 4, 0.12); } });
  }
  {
    // nothing left: the weapon is dragged up, falls more than it's swung, and takes you with it
    const T = 3.1;
    const hit = 0.98;
    const front = ft(0.04, 0.3, 8);
    act('OneHandTired', T, [
      { t: 0.35, hips: hp(-0.03, -0.07, 0), pitch: 12, spine: 20, chest: 6, spineRoll: -8, neck: 8, head: 4, headYaw: 6, hR: hold(0.2, -0.82, 0.1, [0.2, -0.3, 0.9]), hL: open(0.1, -0.7, 0.2, [0.1, -0.7, 0.6]) },
      { t: 0.74, hips: hp(-0.05, -0.04, -0.05), pitch: 0, yaw: -16, spine: 0, spineYaw: -20, spineRoll: -10, neck: 2, head: -4, headYaw: 30, hR: hold(0.3, 0.18, -0.05, [0.5, 0.4, -0.75], [1, -0.5, -0.4]) },
      { t: hit, hips: hp(0.02, -0.1, 0.14), pitch: 13, yaw: 10, spine: 20, spineYaw: 10, spineRoll: 4, headYaw: -12, hR: hold(-0.3, -0.16, 0.88, [-0.2, 0.2, 0.95]) },
      ...step('fL', 0.78, 1.1, L0, front, 0.03),
      { t: 1.2, hips: hp(0.07, -0.15, 0.22), pitch: 22, yaw: 24, spine: 33, chest: 10, spineYaw: 30, spineRoll: 10, neck: 14, head: 8, headYaw: -10, hR: hold(-0.95, -0.78, 0.5, [-0.6, -0.7, 0.35]), hL: open(0.35, -0.5, -0.1, [0.5, -0.5, 0.5]), fR: { ...R0, pitch: 40 } },
      // a step it didn't plan on
      ...step('fR', 1.3, 1.58, { ...R0, pitch: 40 }, ft(0.07, 0.12, -22), 0.03),
      { t: 1.75, hips: hp(0.02, -0.17, 0.12), pitch: 30, yaw: 4, spine: 34, chest: 12, spineYaw: 4, spineRoll: 2, neck: 18, head: 10, headYaw: 0, hL: { at: [ankleX + 0.03 * L, 0.56 * L, 0.42 * L], fingers: [0.1, -0.7, 0.7], thumb: [-0.95, 0, 0.1], elbow: [1, 0.2, -0.4], mouth: 0, tool: 0 }, hR: hold(0.05, -1.05, 0.4, [0.1, -0.5, 0.85]) },
      { t: 2.35, hips: hp(0.01, -0.16, 0.12), pitch: 28, spine: 30, neck: 10, head: -6, hL: { at: [ankleX + 0.03 * L, 0.56 * L, 0.42 * L] }, hR: hold(0.06, -1.04, 0.38, [0.1, -0.5, 0.85]) },
      { t: 2.4, fR: ft(0.07, 0.12, -22), fL: front },
      ...step('fL', 2.45, 2.75, front, L0, 0.03),
      ...step('fR', 2.68, 2.95, ft(0.07, 0.12, -22), R0, 0.03),
      { t: 2.78, hips: hp(0, -0.04, 0.04), pitch: 8, spine: 12, chest: 4, neck: 4, head: -4, hL: open(0.1, -0.85, 0.15, [0.1, -0.8, 0.4]) },
    ], { info: { melee: 'one-handed, right hand, exhausted', hitTime: hit, targetZ: 0.25 * L + 1.15 * r }, tweak: (f, t) => {
      // out of breath: the whole back heaves
      const k = track([[0, 0.5], [1.4, 0.4], [1.8, 1], [2.5, 1], [T, 0]])(t);
      const b = Math.sin(2 * Math.PI * 1.55 * t);
      f.spine += 4 * k * b;
      f.chest -= 3 * k * b;
      f['hips.1'] += 0.008 * L * k * b;
    } });
  }
  // ───────────────────────────────────────────────────────── KnifeStab
  {
    const T = 1.15;
    const hit = 0.32;
    const front = ft(0.02, 0.3, 4);
    act('KnifeStab', T, [
      { t: 0.14, hips: hp(-0.02, -0.09, -0.03), pitch: 7, yaw: -18, spine: 10, spineYaw: -16, headYaw: 30, hR: hold(0.18, -0.6, -0.12, [0, 0.15, 1], [0.8, -0.3, -0.9]), hL: open(-0.02, -0.1, 0.6, [0, 0.6, 0.7]) },
      ...step('fL', 0.06, 0.26, L0, front, 0.05),
      { t: hit, hips: hp(0.02, -0.13, 0.2), pitch: 11, yaw: 20, spine: 12, spineYaw: 18, headYaw: -32, head: -6, hR: hold(-0.36, -0.36, 0.98, [0, 0.2, 1]), hL: open(0, -0.02, 0.78, [0, 0.7, 0.6]), fR: { ...R0, yaw: -10, pitch: 34 } },
      // in, up, and out
      { t: 0.44, hR: hold(-0.36, -0.24, 1.0, [0, 0.4, 0.95]), spineYaw: 20 },
      { t: 0.62, hips: hp(0, -0.1, 0.08), yaw: -2, spineYaw: -6, spine: 10, headYaw: 6, hR: hold(-0.02, -0.52, 0.3, [0, 0.25, 1], [0.8, -0.4, -0.8]), hL: open(0.02, -0.25, 0.6, [0, 0.5, 0.8]), fR: { ...R0, pitch: 12 } },
      ...step('fL', 0.68, 0.94, front, L0, 0.04),
      { t: 0.88, hips: hp(0, -0.03, 0.02), pitch: 2, spine: 3, spineYaw: 0, fR: R0 },
    ], { info: { melee: 'knife, right hand (blade forward)', hitTime: hit, targetZ: 0.25 * L + 1.1 * r, target: 'belly, then up' } });
  }
  // ───────────────────────────────────────────────────────── GroundFinish
  // a knee on it, a hand on its head, and down. Twice, to be sure
  {
    const T = 2.9;
    const [h1, h2] = [0.98, 1.5];
    const front = ft(0.05, 0.26, 10);
    const kz = ankleZ - 0.16 * L;
    const down: Ankle = { at: [ankleX + 0.04 * L, 0.15 * L, kz - 0.02 * L], pitch: 98, yaw: -14, kneel: 1, splay: 0, ball: 0 };
    const pin: Palm = { at: [0.06 * L, 0.2 * L, 0.64 * L], fingers: [-0.2, -0.5, 0.85], thumb: [-0.9, 0.2, 0.2], elbow: [1, 0.2, -0.2], mouth: 0, tool: 0 };
    const at = (y: number, z: number, axis: V3, x = 0.02): Palm => ({ at: [x * L, y * L, z * L], thumb: axis, fingers: [-0.5, -0.2, 0.7], elbow: [1, 0.2, -0.3], mouth: 0, tool: 1 });
    const strike = (t: number): FloorKey => ({ t, pitch: 34, spine: 34, chest: 12, spineYaw: 14, head: -2, neck: 8, hR: at(0.3, 0.68, [0, -0.75, 0.6]) });
    const lift = (t: number): FloorKey => ({ t, pitch: 24, spine: 12, chest: 0, spineYaw: -20, head: 12, neck: 14, hR: at(1.12, 0.3, [0.15, 0.6, -0.6], 0.3) });
    act('GroundFinish', T, [
      ...step('fL', 0.1, 0.38, L0, front),
      { t: 0.4, fR: { ...R0, pitch: 20 }, hips: hp(0, -0.26, 0.08), pitch: 20, spine: 22, hL: { ...pin, at: [0.2 * L, 0.5 * L, 0.5 * L] }, hR: hold(0.1, -0.5, 0.35, [0.1, 0.5, 0.7]) },
      { t: 0.46, fR: { kneel: 0 } as Ankle },
      { t: 0.66, fR: down, hips: [0, 0.5 * L, 0.1 * L], pitch: 28, spine: 24, hL: pin },
      lift(0.8),
      strike(h1),
      { ...strike(h1 + 0.12), spine: 33 },
      lift(h2 - 0.2),
      strike(h2),
      { ...strike(h2 + 0.3), spine: 30, hL: pin, fR: down, hips: [0, 0.5 * L, 0.1 * L] },
      // and up, looking round for the next one
      { t: 2.14, hL: { at: [0.16 * L, 0.6 * L, 0.36 * L], fingers: [0, -0.6, 0.8], thumb: [-0.9, 0, 0.2], elbow: [1, 0, -0.3], mouth: 0, tool: 0 }, hR: at(0.62, 0.42, [0, 0, 1], 0.2), pitch: 28, spine: 26, spineYaw: 0, head: -18, headYaw: 24 },
      { t: 2.3, fR: { kneel: 0 } as Ankle },
      { t: 2.36, fR: { at: [R0.at[0], ankleY + 0.1 * L, ankleZ - 0.04 * L], pitch: 40, yaw: -14, kneel: 0, ball: 1 }, hips: hp(0, -0.24, 0.12), headYaw: -16, hR: at(0.74, 0.36, [0, 0, 1], 0.22) },
      { t: 2.56, fR: R0, hips: hp(0, -0.08, 0.06), pitch: 9, spine: 12, chest: 2, neck: 0, head: -8, headYaw: -20 },
      ...step('fL', 2.5, 2.76, front, L0, 0.04),
    ], { info: { melee: 'knife or one-handed, right hand', hits: [h1, h2], targetZ: 0.7 * L, target: 'a head on the floor' }, tweak: (f, t) => { f.spine -= 4 * (settle(t, h1, 5, 0.08) + settle(t, h2, 5, 0.08)); } });
  }

  // ───────────────────────────────────────────────────────── BreakFree + ZombieGrabFail
  const zi = measure(base.zombieIdle.sample(0));
  const slouch = { pitch: 5, yaw: 4, roll: 4, spine: 13, chest: 9, spineYaw: 5, spineRoll: -6, neck: 9, head: -4, headYaw: -6, headRoll: 13 };
  const deadHead: Spring[] = [{ bone: 'Head', hz: 1.8, damp: 0.34, amount: 0.6 }];
  const chestAt = (c: Clip, t: number): V3 => worldPose(sk, c.sample(t)).pos[sk.index.UpperChest];
  {
    const T = 3.0;
    const GRAB = 0.5;
    const SHOVE = 1.72;
    const gap = 0.3 * L + 0.86 * r;
    const back = -0.42 * L;
    const on = (dx: number, dy: number, dz = 0): Palm => ({ at: [sx * 0.95 + dx * L, shY * 0.97 + dy * L, gap + dz * L], fingers: [0, -0.45, 1], thumb: [-0.9, 0.25, 0.1], elbow: [0.8, -0.6, -0.2], mouth: 0, tool: 0 });
    const zL1: Ankle = { ...zi.fL!, at: [zi.fL!.at[0], ankleY, zi.fL!.at[2] + 0.2 * L] };
    const zR1: Ankle = { ...zi.fR!, at: [zi.fR!.at[0] + 0.03 * L, ankleY, zi.fR!.at[2] - 0.46 * L] };
    const shifted = (a: Ankle): Ankle => ({ ...a, at: [a.at[0], a.at[1], a.at[2] + back] });
    const lost = (x: number, y: number, z: number): Palm => ({ at: [sx + x * r, shY + y * r, z * r], fingers: [0.2, 0.3, 0.9], thumb: [-0.7, 0.6, 0], elbow: [0.8, -0.5, -0.3], mouth: 0, tool: 0 });
    const zEnd = { hips: [zi.hips![0], zi.hips![1], zi.hips![2] + back] as V3, hL: { ...zi.hL!, at: [zi.hL!.at[0], zi.hL!.at[1], zi.hL!.at[2] + back] as V3 }, hR: { ...zi.hR!, at: [zi.hR!.at[0], zi.hR!.at[1], zi.hR!.at[2] + back] as V3 }, fL: shifted(zi.fL!), fR: shifted(zi.fR!) };
    const q = quiver(T, 211, 1, 12);
    const z = kit.clip('ZombieGrabFail', T, dedupe([
      { t: 0, ...slouch, ...zi, plant: 1 },
      ...step('fL', 0.14, 0.42, zi.fL!, zL1, 0.05),
      { t: 0.2, hips: hp(0.04, -0.05, -0.02), spine: 8 },
      { t: GRAB, hips: hp(0.02, -0.07, 0.14), pitch: 12, yaw: 0, roll: 0, spine: 15, chest: 4, spineYaw: 0, spineRoll: 0, neck: -6, head: -22, headYaw: 0, headRoll: 2, hL: on(0, 0), hR: on(0.01, -0.04) },
      // snapping at you, over your arms
      { t: 0.82, hips: hp(0.01, -0.08, 0.2), spine: 20, neck: 8, head: -20, headYaw: 10, headRoll: 12, spineYaw: 6, hL: on(0.02, 0.01, -0.06), hR: on(0, -0.02, -0.03) },
      { t: 1.02, spine: 12, head: -32, neck: -8, headYaw: -8, headRoll: -8, spineYaw: -8 },
      { t: 1.28, hips: hp(0, -0.09, 0.21), spine: 21, neck: 9, head: -18, headYaw: -10, headRoll: -14, spineYaw: -6, hL: on(-0.01, 0.02, -0.02), hR: on(0.02, 0, -0.06) },
      { t: 1.5, spine: 14, head: -26, neck: 0, headRoll: 0, spineYaw: 3 },
      { t: SHOVE - 0.04, hL: on(0, 0.01, -0.03), hR: on(0, -0.02, -0.03), hips: hp(0, -0.07, 0.17) },
      // and it has nothing to hold on to
      { t: SHOVE + 0.16, hips: hp(-0.02, -0.07, -0.16), pitch: -9, spine: -10, chest: -8, neck: 16, head: 12, headYaw: 6, hL: lost(0.1, 0.22, 0.52), hR: lost(0.25, 0.1, 0.44) },
      ...step('fR', SHOVE, SHOVE + 0.24, zi.fR!, zR1, 0.06),
      { t: SHOVE + 0.42, hips: hp(0.03, -0.12, back / L - 0.04), pitch: 4, spine: 14, chest: 6, neck: 14, head: 8, headRoll: 16, spineRoll: 8, hL: { ...lost(0.35, -0.35, 0.2), at: [sx + 0.35 * r, shY - 0.35 * r, 0.3 * r + back] }, hR: { ...lost(0.4, -0.4, 0.1), at: [sx + 0.4 * r, shY - 0.45 * r, 0.2 * r + back] } },
      ...step('fL', SHOVE + 0.26, SHOVE + 0.54, zL1, shifted(zi.fL!), 0.05),
      ...step('fR', SHOVE + 0.66, SHOVE + 0.94, zR1, shifted(zi.fR!), 0.03),
      { t: T, ...slouch, ...zEnd },
    ]), { travel: [0, 0, back], info: { zombie: 'yes', grabTime: GRAB, freeTime: SHOVE, victimZ: gap, victimTurn: 180, pairsWith: 'BreakFree' } }, (f, t) => {
      const k = t > GRAB && t < SHOVE ? 1 : 0;
      f.headYaw += 4 * q(t);
      f.spineYaw += 3 * q(t + 0.4) * k;
      f.spine += 5 * settle(t, SHOVE + 0.42, 2.2, 0.25);
    }, true);
    const zc = bridge(loose(sk, z, deadHead), base.zombieIdle, base.zombieIdle);
    out.push(zc);

    /** hands on its chest, wherever its chest is (it faces us: its left is our right) */
    const brace = (t: number, dy = -0.02, give = 0): Palm => {
      const c = chestAt(zc, t);
      return { at: [0.55 * sx, c[1] + dy * L, gap - c[2] - d.chestHD - handH - give * L], fingers: [0.1, 0.85, 0.5], thumb: [-0.9, 0.3, 0], elbow: [0.9, -0.5, -0.2], mouth: 0, tool: 0 };
    };
    const backFoot = ft(0.04, -0.34, -22, 14);
    const p = quiver(T, 223, 1, 12);
    act('BreakFree', T, [
      { t: 0.3, hL: open(0.0, -0.4, 0.4), hR: open(0.0, -0.45, 0.42), hips: hp(0, -0.02, -0.02), head: -4, spine: -4 },
      { t: GRAB, hips: hp(0, -0.04, -0.05), pitch: -5, spine: -6, chest: -2, neck: 6, head: 2, hL: brace(GRAB), hR: brace(GRAB, -0.06) },
      ...step('fR', 0.5, 0.74, R0, backFoot, 0.05),
      // arms locked, face turned away from the teeth
      { t: 0.82, hips: hp(-0.02, -0.1, -0.1), pitch: 3, spine: -2, spineYaw: -8, neck: -6, head: -10, headYaw: 30, headRoll: -10, hL: brace(0.82), hR: brace(0.82, -0.06) },
      { t: 1.02, spineYaw: 8, spine: 3, headYaw: 22, hL: brace(1.02), hR: brace(1.02, -0.06), hips: hp(0.02, -0.09, -0.06) },
      { t: 1.28, hips: hp(0.01, -0.12, -0.1), spine: -3, spineYaw: 9, headYaw: -28, headRoll: 10, hL: brace(1.28), hR: brace(1.28, -0.06) },
      // gets low, gets under it…
      { t: 1.54, hips: hp(0, -0.18, -0.08), pitch: 10, spine: 8, spineYaw: 0, headYaw: 0, headRoll: 0, head: -12, hL: brace(1.54, -0.05, 0.02), hR: brace(1.54, -0.08, 0.02) },
      // …and everything goes into it
      { t: SHOVE + 0.1, hips: hp(0, -0.12, 0.12), pitch: 16, spine: 14, chest: 8, head: -18, hL: open(-0.06, -0.06, 1.12, [0.1, 0.85, 0.5]), hR: open(-0.06, -0.1, 1.1, [0.1, 0.85, 0.5]), fR: { ...backFoot, pitch: 38 } },
      { t: 2.02, hips: hp(0, -0.09, 0.08), pitch: 11, spine: 12, hL: open(0.0, -0.16, 0.86), hR: open(0.02, -0.2, 0.8) },
      { t: 2.4, hips: hp(0, -0.05, 0), pitch: 4, spine: 6, chest: 2, head: -6, hL: open(0.02, -0.45, 0.5), hR: open(0.04, -0.5, 0.45), fR: { ...backFoot, pitch: 10 } },
      ...step('fR', 2.42, 2.68, { ...backFoot, pitch: 10 }, R0, 0.04),
    ], { info: { grabTime: GRAB, freeTime: SHOVE, zombieZ: gap, zombieTurn: 180, pairsWith: 'ZombieGrabFail' }, tweak: (f, t) => {
      const k = track([[0, 0], [GRAB, 0], [0.7, 1], [1.6, 1], [1.8, 0], [T, 0]])(t);
      f.spineYaw += 3 * k * p(t);
      f.spine += 2 * k * p(t + 0.3) + 3 * Math.sin(2 * Math.PI * 1.7 * t) * track([[0, 0], [1.9, 0], [2.2, 1], [2.7, 0.6], [T, 0]])(t);
    } });
  }

  // ───────────────────────────────────────────────────────── Bitten (with ZombieGrabBite)
  {
    const T = 3.8;
    const zb = base.zombieBite;
    const gap = Number(zb.info!.victimZ);
    const brace = (t: number, dy: number): Palm => {
      const c = chestAt(zb, t);
      return { at: [0.6 * sx, c[1] + dy * L, gap - c[2] - d.chestHD - handH], fingers: [0.1, 0.85, 0.5], thumb: [-0.9, 0.3, 0], elbow: [1, -0.4, -0.2], mouth: 0, tool: 0 };
    };
    // the bite is on the right side of the neck; the hand goes there and stays
    const neckY = W('Neck')[1] + 0.25 * (d.chinY - W('Neck')[1]);
    const wound = (z = 0): Palm => ({ at: [0.1 * L, neckY - 0.03 * L, 0.05 * L + z], fingers: [-0.35, 0.75, -0.5], thumb: [-0.2, 0.5, 0.8], elbow: [0.8, -0.6, 0.5], mouth: 0, tool: 0 });
    const worry = (t: number) => (t < 1.12 || t > 2.22 ? 0 : Math.sin(track([[1.12, 0], [1.34, 3.1], [1.5, 6.4], [1.78, 9.4], [1.94, 12.6], [2.22, 15.7]])(t)) * track([[1.12, 0], [1.3, 1], [1.85, 1], [2.22, 0]])(t));
    const backFoot = ft(0.05, -0.3, -24, 8);
    act('Bitten', T, [
      { t: 0.36, hips: hp(0, -0.02, -0.03), spine: -5, head: -4, hL: open(0, -0.5, 0.4), hR: open(0, -0.5, 0.36) },
      { t: 0.62, hips: hp(0, -0.04, 0.0), pitch: -2, spine: -6, neck: -4, hL: brace(0.62, -0.06), hR: brace(0.62, -0.1) },
      // hauled in
      { t: 0.95, hips: hp(0, -0.05, 0.08), pitch: 3, spine: -10, chest: -4, neck: -8, head: -6, headYaw: 14, hL: brace(0.95, -0.06), hR: brace(0.95, -0.1) },
      { t: 1.14, hips: hp(0.01, -0.07, 0.08), spine: -13, spineRoll: -5, neck: -6, head: -18, headYaw: 20, headRoll: -18, hL: brace(1.14, -0.06), hR: brace(1.14, -0.1) },
      ...step('fR', 1.2, 1.46, R0, backFoot, 0.04),
      { t: 1.7, hips: hp(0.02, -0.13, 0.02), pitch: -2, spine: -12, spineRoll: -9, head: -22, headYaw: 24, headRoll: -22, hL: brace(1.7, -0.08), hR: brace(1.7, -0.1) },
      { t: 2.16, hL: brace(2.16, -0.08), hR: brace(2.16, -0.1), hips: hp(0.02, -0.12, 0.02) },
      // it comes away
      { t: 2.4, hips: hp(0.03, -0.13, -0.16), pitch: 6, yaw: -14, spine: 14, spineYaw: -16, spineRoll: -10, head: 2, headYaw: 6, headRoll: -20, neck: 8, hR: wound(0.1 * L), hL: open(0.05, -0.1, 0.75, [0.1, 0.7, 0.6]) },
      { t: 2.62, hips: hp(0.02, -0.15, -0.18), pitch: 13, spine: 24, chest: 8, headRoll: -12, hR: wound(0.16 * L), hL: open(0.08, -0.2, 0.68, [0.1, 0.7, 0.6]), fR: { ...backFoot, pitch: 0 } },
      { t: 3.0, hips: hp(0, -0.1, -0.12), pitch: 9, spine: 16, spineYaw: -6, yaw: -5, head: -6, headYaw: 0, headRoll: -8, hR: wound(0.12 * L), hL: open(0.08, -0.5, 0.42, [0.1, 0.2, 0.9]) },
      { t: 3.1, fR: { ...backFoot, pitch: 4 } },
      ...step('fR', 3.14, 3.42, { ...backFoot, pitch: 4 }, R0, 0.03),
      { t: 3.34, hR: { ...wound(), at: [0.2 * L, neckY - 0.22 * L, 0.24 * L] }, hips: hp(0, -0.04, -0.04), pitch: 3, spine: 6, chest: 2, neck: 2, headRoll: -4 },
    ], { info: { grabTime: 0.56, biteTime: 1.12, tearTime: 2.3, zombieZ: gap, zombieTurn: 180, pairsWith: 'ZombieGrabBite' }, tweak: (f, t) => {
      const w = worry(t - 0.04);
      f['hips.0'] -= 0.014 * L * w;
      f.spineYaw += 6 * w;
      f.headYaw += 7 * worry(t - 0.07);
      f.spineRoll += 3 * w;
    } });
  }

  // ───────────────────────────────────────────────────────── StealthKill + ZombieStealthKilled
  {
    const HOLD = 0.62;
    const STAB = 0.98;
    const DROP = 1.5;
    const behind = 0.36 * L + d.chestHD;
    const T = 3.4;
    const zT = 3.4;
    const D = 0.82 * L;
    const lie = measure(base.zombieDormant.sample(0));
    const dz = (a: Ankle): Ankle => ({ ...a, at: [a.at[0], a.at[1], a.at[2] + D] });
    const h = (p: Palm): Palm => ({ ...p, at: [p.at[0], p.at[1], p.at[2] + D] });
    const lieTrunk = { pitch: 88, yaw: 3, roll: 3, spine: -2, chest: 0, spineYaw: 3, spineRoll: 5, neck: -12, head: -6, headYaw: 58, headRoll: 4 };
    const limpArm = (z: number, y: number, x = 0.1): Palm => ({ at: [sx + x * r, y * L, z * L], fingers: [0.1, -0.9, 0.2], thumb: [-0.3, 0.1, 0.9], elbow: [0.7, 0, -0.7], mouth: 0, tool: 0 });
    const kneel = (a: Ankle, z: number): Ankle => ({ at: [a.at[0], lowAnkle, z * L], pitch: 164, yaw: 0, kneel: 1, splay: 0 });
    const z = kit.clip('ZombieStealthKilled', zT, dedupe([
      { t: 0, ...slouch, ...zi, plant: 1 },
      { t: HOLD - 0.1, ...slouch, hips: zi.hips, hL: zi.hL, hR: zi.hR },
      // the head goes back
      { t: HOLD + 0.06, spine: -4, chest: -4, neck: -16, head: -30, headYaw: 0, headRoll: -4, hips: hp(0.02, -0.05, -0.05), hL: limpArm(0.3, 1.05, 0.2), hR: limpArm(0.36, 1.1, 0.25) },
      { t: STAB - 0.04, spine: -5, neck: -18, head: -30, hL: limpArm(0.34, 1.15, 0.16), hR: limpArm(0.3, 1.2, 0.2) },
      // stiff for a moment, then nobody
      { t: STAB + 0.06, spine: -10, chest: -8, headRoll: 14, roll: 0, spineRoll: 4, hips: hp(0.02, -0.04, -0.06), hL: limpArm(0.2, 0.9, 0.22), hR: limpArm(0.22, 0.95, 0.24) },
      { t: DROP, spine: 4, chest: 4, neck: 10, head: 16, headRoll: 18, hips: hp(0, -0.1, -0.03), pitch: 4, hL: limpArm(0.04, 0.82), hR: limpArm(0.05, 0.8), fL: zi.fL, fR: zi.fR, plant: 1 },
      { t: DROP + 0.14, fL: { ...zi.fL!, kneel: 0 }, fR: { ...zi.fR!, kneel: 0 } },
      { t: DROP + 0.4, fL: kneel(zi.fL!, -0.1), fR: kneel(zi.fR!, -0.14), hips: [0, 0.6 * L, 0.2 * L], pitch: 8, spine: 18, neck: 24, head: 20, hL: limpArm(0.3, 0.4), hR: limpArm(0.32, 0.38) },
      { t: DROP + 0.52, pitch: 14, spine: 22 },
      // and over
      { t: DROP + 0.86, hips: [0, 0.2 * L, 0.68 * L], pitch: 74, spine: 8, chest: 2, neck: 8, head: 4, headYaw: 20, headRoll: 0, fL: { ...dz(lie.fL!), at: [lie.fL!.at[0], lowAnkle, 0.68 * L - 0.93 * leg], kneel: 0, splay: 50 }, fR: { ...dz(lie.fR!), at: [lie.fR!.at[0], lowAnkle, 0.68 * L - 0.95 * leg], kneel: 0, splay: 50 }, hL: h({ ...lie.hL!, at: [lie.hL!.at[0], 0.05 * L, lie.hL!.at[2] - 0.12 * L] }), hR: h({ ...lie.hR!, at: [lie.hR!.at[0], 0.05 * L, lie.hR!.at[2]] }), plant: 0 },
      { t: DROP + 1.06, pitch: 89, spine: -5, neck: -14, headYaw: 40, hips: [0, lie.hips![1], lie.hips![2] + D - 0.03 * L] },
      { t: DROP + 1.22, spine: -1, neck: -10 },
      { t: zT, ...lieTrunk, hips: [lie.hips![0], lie.hips![1], lie.hips![2] + D], hL: h(lie.hL!), hR: h(lie.hR!), fL: { ...dz(lie.fL!), splay: 82 }, fR: { ...dz(lie.fR!), splay: 78 }, plant: 0 },
    ]), { travel: [0, 0, D], info: { zombie: 'yes', grabTime: HOLD, hitTime: STAB, killerZ: -behind, killerTurn: 0, endsLying: 'front', pairsWith: 'StealthKill' } }, (f, t) => {
      const k = twitch(t, STAB, 0.5);
      f.spineYaw += 5 * k * Math.sin(40 * t);
      f.headYaw += 4 * k * Math.sin(47 * t);
    }, true);
    const zk = bridge(loose(sk, z, [{ bone: 'Head', hz: 1.8, damp: 0.4, amount: 0.25 }]), base.zombieIdle, base.zombieDormant);
    out.push(zk);

    /** somewhere on its head, which the hands follow: out, up, forward from the head joint (m) */
    const onHead = (t: number, x: number, y: number, zz: number): V3 => {
      const p = worldPose(sk, zk.sample(t)).pos[sk.index.Head];
      return [x, p[1] + y, p[2] + behind + zz];
    };
    const face = (t: number): Palm => ({ at: onHead(t, -0.02 * L, 0.35 * d.headH, 0.8 * d.headHD + handH), fingers: [-1, 0.1, 0.15], thumb: [0, 1, 0.1], elbow: [1, 0.1, 0.3], mouth: 0, tool: 0 });
    const knife = (t: number, off: number, axis: V3): Palm => ({ at: onHead(t, d.headHW + 0.12 * L + off * L, 0.3 * d.headH, -0.02 * L), thumb: axis, fingers: [-0.4, -0.2, 0.8], elbow: [1, 0.2, -0.4], mouth: 0, tool: 1 });
    const front = ft(0.03, 0.12, 4);
    act('StealthKill', T, [
      // low and slow, until it isn't
      { t: 0.36, hips: hp(0, -0.1, 0.02), pitch: 8, spine: 12, head: -10, hL: open(0.02, -0.1, 0.5, [-0.3, 0.6, 0.6]), hR: hold(0.15, -0.35, 0.15, [-0.3, 0.6, 0.6]) },
      ...step('fL', 0.1, 0.42, L0, front, 0.05),
      { t: HOLD, hips: hp(0.02, -0.05, 0.08), pitch: 4, spine: 4, spineYaw: -10, head: -4, headYaw: 8, hL: face(HOLD), hR: hold(0.35, 0.3, 0.1, [-0.7, 0.5, 0.4], [1, 0.1, -0.4]) },
      { t: STAB - 0.14, hips: hp(0.01, -0.05, 0.02), pitch: 0, spine: -3, spineYaw: -16, hL: face(STAB - 0.14), hR: { ...knife(STAB, 0.34, [-1, 0.15, 0.1]) } },
      { t: STAB, spineYaw: 6, hL: face(STAB), hR: knife(STAB, 0, [-1, 0, 0.1]) },
      { t: STAB + 0.2, hL: face(STAB + 0.2), hR: knife(STAB + 0.2, 0, [-1, 0, 0.1]) },
      { t: DROP - 0.08, hL: face(DROP - 0.08), hR: knife(DROP - 0.08, 0.02, [-1, 0, 0.1]), hips: hp(0.01, -0.06, 0.04), spineYaw: 4, spine: 4 },
      // lets it down, and looks round
      { t: DROP + 0.14, hR: hold(0.4, 0.02, 0.35, [-0.8, 0.3, 0.5], [1, -0.2, -0.3]), hL: open(-0.02, -0.15, 0.75, [-0.2, -0.2, 0.95]) },
      { t: DROP + 0.45, hips: hp(0, -0.12, 0.02), pitch: 12, spine: 20, neck: 8, head: 6, spineYaw: 0, headYaw: 0, hL: open(0.0, -0.6, 0.6, [-0.1, -0.5, 0.8]), hR: hold(0.2, -0.65, 0.25, [0, 0.1, 1]) },
      { t: DROP + 0.95, hips: hp(0, -0.09, 0), pitch: 7, spine: 10, neck: 0, head: -10, headYaw: 42, spineYaw: 8, hL: open(0.05, -0.65, 0.4, [0, -0.3, 0.9]), hR: hold(0.14, -0.72, 0.2, [0, 0.1, 1]) },
      { t: DROP + 1.38, headYaw: -34, spineYaw: -6, hips: hp(0, -0.06, 0), spine: 7 },
      ...step('fL', DROP + 1.2, DROP + 1.5, front, L0, 0.04),
    ], { info: { melee: 'knife, right hand (blade along the thumb)', grabTime: HOLD, hitTime: STAB, dropTime: DROP, zombieZ: behind, zombieTurn: 0, pairsWith: 'ZombieStealthKilled' }, tweak: (f, t) => { f.spineYaw += 3 * settle(t, STAB, 4, 0.1); } });
  }

  // ───────────────────────────────────────────────────────── windows and sliding doors
  /** the same motion backwards, for closing */
  const reverse = (c: Clip, name: string, info: NonNullable<Clip['info']>): Clip => ({ ...c, name, info, sample: (t) => c.sample(c.duration - t) });
  {
    // slides up: heels of both hands under the rail. Painted shut; then it isn't
    const T = 2.6;
    const glass = 0.66 * r + 0.1 * L;
    const y0 = shY - 0.68 * r;
    const y1 = shY + 0.42 * r;
    const [t0, stuck, go, top] = [0.55, 0.95, 1.12, 1.72];
    const lift = track([[0, 0], [t0, 0], [0.74, 0.05], [0.86, 0.045], [stuck, 0.055], [go, 0.14], [1.4, 0.72], [top, 1], [T, 1]]);
    const rail = (t: number): Palm => ({ at: [0.17 * L, y0 + (y1 - y0) * lift(t), glass - handH], fingers: [0.05, 0.75, 0.65], thumb: [-0.95, 0, 0.1], elbow: [0.9, -0.7, -0.2], mouth: 0, tool: 0 });
    const c = act('WindowSashOpen', T, [
      { t: 0.3, hL: { ...rail(0), at: [0.18 * L, y0 - 0.05 * L, glass - 0.14 * L] }, hR: { ...rail(0), at: [0.18 * L, y0 - 0.04 * L, glass - 0.15 * L] } },
      ...[t0, 0.74, 0.86, stuck, go, 1.25, 1.4, 1.55, top].flatMap((t): FloorKey[] => [{ t, hL: rail(t), hR: rail(t) }]),
      { t: t0, hips: hp(0, -0.09, 0.04), pitch: 9, spine: 12, neck: 4, head: 2 },
      { t: 0.76, hips: hp(0, -0.06, 0.04), spine: 7, head: -2 },
      { t: 0.88, hips: hp(0, -0.12, 0.04), pitch: 11, spine: 15, roll: 1, head: 4 },
      { t: go, hips: hp(0, -0.05, 0.05), pitch: 6, spine: 6, head: -4 },
      { t: 1.45, hips: hp(0, 0.0, 0.06), pitch: 2, spine: -2, chest: -3, neck: -2, head: -8, fL: { ...L0, pitch: 12 }, fR: { ...R0, pitch: 16 } },
      { t: top, hips: hp(0, 0.01, 0.06), spine: -3, head: -10, fL: { ...L0, pitch: 14 }, fR: { ...R0, pitch: 18 } },
      { t: 1.98, hL: { ...rail(top), at: [0.2 * L, y1 - 0.08 * L, glass - 0.16 * L] }, hR: { ...rail(top), at: [0.2 * L, y1 - 0.12 * L, glass - 0.18 * L] }, hips: hp(0, -0.01, 0.02), spine: 2, head: -2, fL: L0, fR: R0 },
    ], { info: { windowZ: glass, railFrom: y0, railTo: y1, moveStart: 0.6, moveEnd: top, kind: 'sash: slides up' } });
    out.push(reverse(c, 'WindowSashClose', { windowZ: glass, railFrom: y1, railTo: y0, moveStart: T - top, moveEnd: T - 0.6, kind: 'sash: slides down' }));
  }
  {
    // on a hinge: turn the handle, push it out and away. Hinge on your left, opens outward
    const T = 2.4;
    const glass = 0.6 * r + 0.06 * L;
    const hinge: V3 = [0.3 * L, 0, glass];
    const R = 0.5 * L;
    const y = shY - 0.22 * r;
    const deg = 70;
    const [t0, turned, let_] = [0.5, 0.82, 1.6];
    const swing = track([[0, 0], [turned, 0], [0.96, 0.1], [let_, 0.86], [1.85, 1], [T, 1]]);
    /** the handle; x is outward for the right hand, so it counts the other way */
    const handle = (t: number): Palm => {
      const a = (swing(t) * deg * Math.PI) / 180;
      const k = track([[0, 0], [t0, 0], [turned, 1], [T, 1]])(t);
      return { at: [-(hinge[0] - R * Math.cos(a)), y, hinge[2] - 0.05 * L + R * Math.sin(a)], fingers: [-0.3, 0.1, 1], thumb: [-0.95 + 0.6 * k, 0.15 + 0.85 * k, 0], elbow: [0.8, -0.7, -0.2], mouth: 0, tool: 0 };
    };
    const c = act('WindowHingeOpen', T, [
      { t: 0.28, hR: { ...handle(0), at: [handle(0).at[0] + 0.05 * L, y - 0.08 * L, glass - 0.18 * L] }, spineYaw: 4 },
      ...[t0, turned, 0.96, 1.1, 1.25, 1.4, let_].map((t): FloorKey => ({ t, hR: handle(t) })),
      { t: t0, hips: hp(0, -0.01, 0.02), spine: 4, head: 4, spineYaw: 6, hL: pi.hL },
      { t: turned, spineRoll: -3, spineYaw: 5, head: 6 },
      // leans out after it
      { t: 1.15, hips: hp(-0.01, -0.03, 0.06), pitch: 6, spine: 9, spineYaw: 14, head: -4, headYaw: -4 },
      { t: let_, hips: hp(0, -0.05, 0.12), pitch: 13, spine: 17, spineYaw: 24, spineRoll: 2, neck: -4, head: -12, headYaw: -12, hL: open(0.02, -0.62, 0.52, [-0.2, 0.1, 0.95]), fR: { ...R0, pitch: 18 } },
      { t: 1.78, hR: { ...handle(let_), at: [handle(let_).at[0] + 0.02 * L, y - 0.03 * L, handle(let_).at[2] - 0.1 * L] } },
      { t: 2.05, hips: hp(0, -0.01, 0.03), pitch: 3, spine: 4, spineYaw: 4, spineRoll: 0, head: -2, headYaw: 0, neck: 0, fR: { ...R0, pitch: 4 } },
    ], { info: { windowZ: glass, hinge, handleFromHinge: R, handleHeight: y, openDeg: deg, moveStart: turned, moveEnd: 1.85, kind: 'hinged on the left, opens outward' } });
    out.push(reverse(c, 'WindowHingeClose', { windowZ: glass, hinge, handleFromHinge: R, handleHeight: y, openDeg: deg, moveStart: T - 1.85, moveEnd: T - turned, kind: 'hinged on the left, opens outward' }));
  }
  {
    // a heavy door on a rail: both hands on the handle, then the legs do it. Slides to your right
    const T = 2.4;
    const z0 = 0.52 * r + 0.06 * L;
    const y = shY - 0.42 * r;
    const x0 = 0.1 * L;
    const way = 0.78 * L;
    const [t0, end] = [0.5, 1.62];
    const slide = track([[0, 0], [t0, 0], [0.72, 0.02], [1.0, 0.28], [1.4, 0.85], [end, 1], [T, 1]]);
    const grip = (t: number, s: 1 | -1, dy: number): Palm => ({ at: [s * (x0 - way * slide(t)), y + dy * L, z0 - 0.03 * L], fingers: [s > 0 ? -0.9 : 0.5, 0, 0.6], thumb: [0, 1, 0.05], elbow: [0.9, -0.5, -0.3], mouth: 0, tool: 0 });
    const wide = ft(0.22, 0.02, -22);
    const cross = ft(-0.2, 0.04, -4);
    const c = act('SlideDoorOpen', T, [
      { t: 0.28, hL: { ...grip(0, 1, 0.06), at: [x0 + 0.03 * L, y, z0 - 0.16 * L] }, hR: { ...grip(0, -1, -0.04), at: [-x0 + 0.05 * L, y - 0.08 * L, z0 - 0.17 * L] } },
      ...[t0, 0.72, 0.86, 1.0, 1.13, 1.26, 1.4, end].flatMap((t): FloorKey[] => [{ t, hL: grip(t, 1, 0.06), hR: grip(t, -1, -0.04) }]),
      { t: t0, hips: hp(0.02, -0.04, 0), spine: 5, spineYaw: 6, yaw: 0, headYaw: -4 },
      // sets itself against the weight
      ...step('fR', 0.44, 0.68, R0, wide, 0.04),
      { t: 0.74, hips: hp(-0.06, -0.13, -0.03), roll: 4, yaw: -6, spine: 8, spineRoll: 8, spineYaw: 10, headYaw: -10 },
      { t: 1.1, hips: hp(-0.17, -0.13, -0.02), roll: 2, yaw: -16, spineRoll: 8, spineYaw: -2, headYaw: -14, fL: { ...L0, pitch: 18 } },
      ...step('fL', 1.12, 1.4, { ...L0, pitch: 18 }, cross, 0.03),
      { t: end, hips: hp(-0.24, -0.07, 0), roll: 0, yaw: -14, spineRoll: 2, spineYaw: -14, spine: 5 },
      { t: 1.84, hL: { ...grip(end, 1, 0.04), at: [grip(end, 1, 0).at[0] + 0.12 * L, y - 0.1 * L, z0 - 0.14 * L] }, hR: { ...grip(end, -1, 0), at: [grip(end, -1, 0).at[0] - 0.04 * L, y - 0.12 * L, z0 - 0.16 * L] }, hips: hp(-0.15, -0.05, 0), yaw: -4, spineYaw: -2, spineRoll: 0 },
      ...step('fR', 1.9, 2.2, wide, R0, 0.03),
      ...step('fL', 1.66, 1.94, cross, L0, 0.03),
    ], { info: { doorZ: z0, handleHeight: y, slideX: -way, moveStart: 0.72, moveEnd: end, kind: 'sliding: to the right' } });
    out.push(reverse(c, 'SlideDoorClose', { doorZ: z0, handleHeight: y, slideX: way, moveStart: T - end, moveEnd: T - 0.72, kind: 'sliding: back to the left' }));
  }

  // ───────────────────────────────────────────────────────── fences
  {
    // from standing: both hands on the rail, a hop, the legs swing over together on the right
    const T = 1.75;
    const F = 0.5 * L;
    const top = 0.62 * L;
    const D = 1.02 * L;
    const rail = (x: number): Palm => ({ at: [x * L, top + handH, F], fingers: [0.3, -0.35, 0.9], thumb: [-0.95, 0.1, 0.2], elbow: [0.8, 0.2, -0.7], mouth: 0, tool: 0 });
    const air = (x: number, y: number, z: number, pitch: number): Ankle => ({ at: [x * L, y * L, z * L], pitch, yaw: 0, kneel: 0, splay: 0, ball: 0 });
    const end: FloorKey = { ...stand, t: T, hips: [pi.hips![0], pi.hips![1], pi.hips![2] + D], ...(['hL', 'hR', 'fL', 'fR'] as const).reduce((o, k) => ({ ...o, [k]: { ...pi[k]!, at: [pi[k]!.at[0], pi[k]!.at[1], pi[k]!.at[2] + D] } }), {}) };
    act('FenceVault', T, [
      { t: 0.3, hL: rail(0.22), hR: rail(0.2), hips: hp(0, -0.17, 0.06), pitch: 18, spine: 20, head: -18, fL: L0, fR: R0 },
      { t: 0.46, hips: hp(-0.02, -0.02, 0.17), pitch: 24, spine: 18, fL: { ...L0, pitch: 36 }, fR: { ...R0, pitch: 40 }, plant: 1 },
      { t: 0.52, plant: 0, hR: rail(0.2) },
      // up on the arms, knees by the right hip
      { t: 0.66, hips: [-0.16 * L, 1.2 * L, 0.4 * L], pitch: 34, roll: 14, yaw: 10, spine: 16, spineRoll: 10, head: -20, fL: air(-0.24, 0.88, 0.16, 40), fR: air(0.44, 0.94, 0.14, 44) },
      { t: 0.7, hR: rail(0.26) },
      { t: 0.84, hips: [-0.16 * L, 1.22 * L, 0.66 * L], pitch: 20, roll: 13, yaw: 4, spine: 14, hL: rail(0.22), fL: air(-0.2, 0.96, 0.72, 16), fR: air(0.4, 0.97, 0.78, 14), hR: { ...open(0.45, 0.0, 0.8, [0.6, 0.1, 0.7]), at: [0.42 * L, 1.15 * L, 0.86 * L] } },
      { t: 1.0, hips: [-0.07 * L, 0.98 * L, 0.88 * L], pitch: 6, roll: 4, yaw: 0, spine: 10, spineRoll: 2, hL: { ...rail(0.22), at: [0.26 * L, 0.86 * L, F + 0.06 * L] }, fL: air(0.04, 0.24, 1.04, 8), fR: air(0.15, 0.3, 1.06, 10) },
      { t: 1.1, fL: { ...ft(0.02, 0, 4), at: [ankleX + 0.02 * L, ankleY, ankleZ + D] }, hips: [-0.02 * L, hipY - 0.1 * L, 0.96 * L] },
      { t: 1.16, fR: { ...ft(0.05, 0, -10), at: [ankleX + 0.05 * L, ankleY, ankleZ + D - 0.02 * L] }, plant: 1 },
      { t: 1.28, hips: [0, hipY - 0.23 * L, D - 0.02 * L], pitch: 16, roll: 0, spine: 22, spineRoll: 0, head: -16, hL: { at: [0.34 * L, 0.95 * L, D + 0.3 * L], fingers: [0.3, 0, 0.9], elbow: [0.8, -0.6, -0.2] } as Palm, hR: { at: [0.38 * L, 0.98 * L, D + 0.3 * L], fingers: [0.3, 0, 0.9], elbow: [0.8, -0.6, -0.2] } as Palm },
    ], { end, travel: [0, 0, D], info: { fenceZ: F, fenceHeight: top, takeOff: 0.5, landTime: 1.1 } });
  }
  {
    // at a run: one hand on the rail, legs through sideways, and gone
    const T = 1.15;
    const s0 = measure(base.sprint.sample(0));
    const D = 3.6 * L;
    const F = 1.55 * L;
    const top = 0.68 * L;
    const run = { pitch: 12, yaw: 0, roll: 0, spine: 10, chest: 4, spineYaw: 0, spineRoll: 0, neck: -4, head: -10, headYaw: 0, headRoll: 0 };
    const air = (x: number, y: number, z: number, pitch: number): Ankle => ({ at: [x * L, y * L, z * L], pitch, yaw: 0, kneel: 0, splay: 0, ball: 0 });
    const at = (x: number, y: number, z: number, fingers: V3 = [0.2, 0, 0.95]): Palm => ({ at: [x * L, y * L, z * L], fingers, thumb: [-0.7, 0.6, 0.2], elbow: [0.8, -0.5, -0.4], mouth: 0, tool: 0 });
    const plant: Palm = { at: [0.26 * L, top + handH, F], fingers: [0.5, -0.3, 0.8], thumb: [-0.9, 0, 0.45], elbow: [0.8, 0.2, -0.6], mouth: 0, tool: 0 };
    const far = (k: 'hL' | 'hR' | 'fL' | 'fR') => ({ ...s0[k]!, at: [s0[k]!.at[0], s0[k]!.at[1], s0[k]!.at[2] + D] as V3 });
    const c = kit.clip('FenceVaultRun', T, dedupe([
      { t: 0, ...run, ...s0 },
      // the left foot takes off
      { t: 0.1, hips: hp(0, -0.09, 0.34), fL: { ...s0.fL!, pitch: 14 }, fR: air(0.12, 0.42, 0.1, 50), spine: 14 },
      { t: 0.2, hips: hp(0, 0.04, 0.72), fL: { at: [s0.fL!.at[0], ankleY + 0.1 * L, s0.fL!.at[2] + 0.05 * L], pitch: 62, yaw: 0, kneel: 0 }, fR: air(0.2, 0.66, 0.86, 10), pitch: 16, hL: at(0.3, 1.2, 1.25) },
      { t: 0.32, hL: plant, hips: [0.02 * L, 1.14 * L, 1.18 * L], pitch: 22, yaw: 4, roll: -12, spine: 14, spineRoll: -10, fL: air(-0.12, 0.72, 0.62, 60), fR: air(0.34, 0.98, 1.5, -8), hR: at(0.5, 1.45, 1.25, [0.6, 0.3, 0.6]) },
      { t: 0.48, hL: plant, hips: [-0.06 * L, 1.2 * L, 1.72 * L], pitch: 14, yaw: 6, roll: -17, spineRoll: -10, head: -14, fL: air(-0.2, 0.95, 1.62, 20), fR: air(0.3, 0.92, 2.2, -6), hR: at(0.6, 1.5, 1.75, [0.8, 0.2, 0.4]) },
      { t: 0.62, hL: at(0.34, 0.98, 1.86, [0.2, -0.5, 0.2]), hips: [-0.03 * L, 1.06 * L, 2.18 * L], pitch: 8, roll: -6, yaw: 0, spine: 12, spineRoll: -3, fR: air(0.14, 0.36, 2.62, -8), fL: air(0.02, 0.72, 2.2, 24) },
      // lands on the right and runs on over it
      { t: 0.74, hips: hp(0, -0.12, 2.6), pitch: 12, roll: 0, spineRoll: 0, spine: 16, fR: { at: [ankleX, ankleY, 2.74 * L], pitch: -4, yaw: 0, kneel: 0 }, fL: air(0.1, 0.42, 2.3, 60), hL: at(0.32, 1.05, 2.35, [0.2, -0.6, 0.3]), hR: at(0.3, 1.1, 2.95, [0, 0.3, 0.9]) },
      { t: 0.86, hips: hp(0, -0.08, 3.0), fR: { at: [ankleX, ankleY, 2.74 * L], pitch: 18, yaw: 0, kneel: 0 }, fL: air(0.1, 0.36, 3.2, 30) },
      { t: 0.96, fR: { at: [ankleX, ankleY + 0.12 * L, 2.82 * L], pitch: 60, yaw: 0, kneel: 0 }, hips: hp(0, -0.03, 3.28) },
      { t: T, ...run, hips: [s0.hips![0], s0.hips![1], s0.hips![2] + D], hL: far('hL'), hR: far('hR'), fL: far('fL'), fR: far('fR') },
    ]), { travel: [0, 0, D], info: { fenceZ: F, fenceHeight: top, takeOff: 0.18, landTime: 0.74 } }, undefined, true);
    out.push(bridge(loose(sk, c, head(0.4)), base.sprint, base.sprint, 0.12));
  }

  // ───────────────────────────────────────────────────────── sitting down for a minute
  {
    const seat = 0.92 * Math.max(d.hipHD, 0.1 * L);
    const back = ankleZ - 0.6 * leg;
    const feet = { fL: ft(0.05, 0.04, 10), fR: ft(0.08, -0.02, -14) };
    const trunk = { pitch: -14, yaw: 0, roll: 0, spine: 28, chest: 14, spineYaw: 0, spineRoll: 0, neck: 14, head: 8, headYaw: 0, headRoll: 0 };
    const hips: V3 = [0, seat, back];
    const base0: FloorKey = { t: 0, hips, ...trunk, ...feet, plant: 0, hL: pi.hL, hR: pi.hR };
    const w = worldPose(sk, kit.pose(Object.fromEntries(flat(base0))));
    const kneeAt = (s: 1 | -1): V3 => { const p = w.pos[sk.index[s > 0 ? 'LeftLowerLeg' : 'RightLowerLeg']]; return [s * p[0], p[1], p[2]]; };
    // forearms over the knees, hands hanging
    const over = (s: 1 | -1, dz = 0.1): Palm => { const k = kneeAt(s); return { at: [k[0] - 0.05 * L, k[1] + 0.02 * L, k[2] + dz * L], fingers: [-0.25, -0.75, 0.5], thumb: [-0.8, 0.3, 0.2], elbow: [1, 0.1, -0.3], mouth: 0, tool: 0 }; };
    const sitting: FloorKey = { t: 0, hips, ...trunk, ...feet, plant: 0, hL: over(1), hR: over(-1, 0.07) };
    const T = 7.5;
    const n = drift(T, 229, 1, 4);
    const look = track([[0, 0], [2.2, 0], [2.8, 1], [4.2, 0.9], [4.8, 0], [T, 0]], T);
    const idle = kit.clip('RestIdle', T, [sitting], { loop: true, info: { seatHeight: 0, hipsZ: back } }, (f, t) => {
      const b = Math.sin((2 * Math.PI * 3 * t) / T);
      f.spine += 2.4 * b + 2 * n(t) - 9 * look(t);
      f.chest -= 2 * b;
      f.neck -= 14 * look(t);
      f.head += -12 * look(t) + 2 * n(t + 1);
      f.headYaw += 26 * look(t) * Math.sin(1.6 * (t - 2.4)) + 3 * n(t + 2);
      f.spineRoll += 1.5 * n(t + 3);
    });
    const rest = loose(sk, idle, head(0.4));
    // a hand goes down behind, and the rest follows it
    const floorHand = (s: number): Palm => ({ at: [0.3 * L + s * 0.02 * L, handH, back - 0.1 * L], fingers: [0.8, -0.1, -0.3], thumb: [-0.3, 0.1, 0.9], elbow: [0.4, 0.2, -1], mouth: 0, tool: 0 });
    const thighHand: Palm = { at: [0.14 * L, 0.6 * L, 0.2 * L], fingers: [-0.2, -0.3, 0.95], thumb: [-0.95, 0.1, 0], elbow: [1, 0, -0.4], mouth: 0, tool: 0 };
    act('RestSitDown', 2.6, [
      ...step('fL', 0.15, 0.45, L0, feet.fL, 0.04),
      ...step('fR', 0.4, 0.68, R0, feet.fR, 0.03),
      { t: 0.6, hips: hp(0, -0.14, -0.08), pitch: 18, spine: 18, head: 2, hL: { ...thighHand, at: [0.15 * L, 0.72 * L, 0.2 * L] }, plant: 1 },
      { t: 1.1, hips: [-0.06 * L, 0.46 * L, back * 0.72], pitch: 24, roll: 8, yaw: -8, spine: 24, spineRoll: 6, head: 4, headYaw: -18, hL: thighHand, hR: { ...floorHand(0), at: [0.3 * L, 0.18 * L, back - 0.04 * L] } },
      { t: 1.3, hR: floorHand(0) },
      { t: 1.62, hips: [-0.02 * L, seat, back], pitch: -10, roll: 2, yaw: -2, spine: 20, chest: 8, spineRoll: 2, neck: 6, head: 0, headYaw: -4, hR: floorHand(0), plant: 0 },
      // lets the air out
      { t: 1.85, spine: 12, chest: 2, head: -8 },
      { t: 2.0, hL: { ...thighHand, at: [0.18 * L, kneeAt(1)[1] + 0.06 * L, kneeAt(1)[2] - 0.02 * L] } },
      { t: 2.25, hR: { ...over(-1), at: [0.26 * L, 0.36 * L, kneeAt(-1)[2] - 0.12 * L] } },
    ], { end: sitting, to: rest, info: { seatHeight: 0, hipsZ: back, seatedTime: 1.62 } });
    out.push(rest);
    const T2 = 2.5;
    const c = kit.clip('RestStandUp', T2, dedupe([
      sitting,
      { t: 0.25, spine: 18, neck: 0, head: -6 },
      { t: 0.5, hR: floorHand(0), hips: [-0.02 * L, seat, back], spine: 22, spineRoll: 5, headYaw: -10, hL: { ...thighHand, at: [0.16 * L, kneeAt(1)[1] + 0.03 * L, kneeAt(1)[2] - 0.04 * L] } },
      { t: 0.62, plant: 0, pitch: -4 },
      // rocks forward over the feet and pushes
      { t: 1.0, hips: [-0.05 * L, 0.36 * L, back * 0.66], pitch: 30, roll: 7, yaw: -6, spine: 34, chest: 12, head: -14, hR: { ...floorHand(0), at: [0.3 * L, handH + 0.05 * L, back + 0.02 * L] }, hL: { ...thighHand, at: [0.15 * L, 0.56 * L, 0.24 * L] }, plant: 1 },
      { t: 1.4, hips: hp(0, -0.26, -0.1), pitch: 34, roll: 1, yaw: 0, spine: 28, spineRoll: 0, head: -16, headYaw: 0, hR: { ...thighHand, at: [0.17 * L, 0.66 * L, 0.2 * L] }, hL: { ...thighHand, at: [0.15 * L, 0.64 * L, 0.2 * L] } },
      { t: 1.85, hips: hp(0, -0.05, -0.02), pitch: 10, spine: 10, chest: 2, head: -4, hR: { ...pi.hR!, at: [0.22 * L, 0.82 * L, 0.16 * L] }, hL: { ...pi.hL!, at: [0.2 * L, 0.82 * L, 0.18 * L] } },
      { t: 1.7, fL: feet.fL, fR: feet.fR },
      ...step('fL', 1.74, 2.0, feet.fL, L0, 0.03),
      ...step('fR', 1.95, 2.2, feet.fR, R0, 0.03),
      { ...stand, t: T2 },
    ]), { info: { seatHeight: 0, hipsZ: back, liftTime: 0.75 } }, undefined, true);
    out.push(bridge(loose(sk, c, head(0.4)), rest, base.idle));
  }
  return out;
}

/** a key's numbers as [path, value] pairs */
function flat(k: FloorKey): [string, number][] {
  const o: [string, number][] = [];
  const walk = (x: object, p: string) => {
    for (const [n, v] of Object.entries(x)) {
      if (n === 't' || v === undefined) continue;
      if (typeof v === 'number') o.push([p + n, v]);
      else walk(v as object, `${p}${n}.`);
    }
  };
  walk(k, '');
  return o;
}
