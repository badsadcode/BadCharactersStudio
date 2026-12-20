/**
 * The siege: zombies at the door, and the people behind it.
 *
 * Zombies: ZombieBang (walls, doors, fences) and ZombieBangLow (the same from the floor),
 * ZombieAnkleGrab, ZombieTurnLeft / Right / Around (it heard something), ZombieDormant → ZombieRise,
 * ZombieTrip (ZombieSprint → ZombieDormant).
 * Survivors: BangDoor, HoldDoor, AnkleGrabbed (runs in step with ZombieAnkleGrab), TurnStartled,
 * ScootBack, SprintTrip (Sprint → GetUpFromFront).
 *
 * Built with the floor kit from horde.ts: every ankle and palm on its own track. `info` says where the
 * wall, door or other body goes.
 */
import { worldPose, type Clip, type Pose } from './anim';
import { drift, footfalls, loose, quiver, settle, track, twitch, type Spring } from './alive';
import { bridge, dedupe, floorKit, measurer, type Ankle, type FloorKey, type Flat, type Palm } from './horde';
import { DEG, qMul, qRotate, qy, type V3 } from './math';
import { footClip, type BodyKeys, type FootKeys, type Keys } from './natural';
import { hangArm, neck, type LooseArm, type SurvivalCtx } from './zombies';

export interface SiegeBase {
  zombieIdle: Clip;
  zombieSprint: Clip;
  zombieCrawl: Clip;
  idle: Clip;
  sprint: Clip;
  /** its first frame is how the tripped player ends up */
  getUp: Clip;
}

export function siegeClips(ctx: SurvivalCtx, base: SiegeBase): Clip[] {
  const { sk, reach } = ctx;
  const d = sk.dims;
  const L = ctx.legLen;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  const kit = floorKit(ctx);
  const measure = measurer(ctx);
  const { knee, thigh, shin } = kit;
  const out: Clip[] = [];
  const ankleX = W('LeftFoot')[0];
  const ankleY = W('LeftFoot')[1];
  const ankleZ = W('LeftFoot')[2];
  const hipY = W('Hips')[1];
  const lowAnkle = 0.8 * knee;
  const handH = d.handHT * 0.6;
  const flatH = d.hipHD * 0.95;
  const legLen = thigh + shin;
  const step01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const head = (amount: Spring['amount'], hz = 1.9, damp = 0.36): Spring[] => [{ bone: 'Head', hz, damp, amount }];
  const shoulder = (f: FloorKey) => worldPose(sk, kit.pose({ ...flat(f) })).pos[sk.index.LeftUpperArm];
  const flat = (f: FloorKey): Flat => {
    const o: Flat = {};
    const walk = (x: object, p: string) => Object.entries(x).forEach(([n, v]) => (n === 't' || v === undefined ? 0 : typeof v === 'number' ? (o[p + n] = v) : walk(v as object, `${p}${n}.`)));
    walk(f, '');
    return o;
  };

  /** where a wall goes: at arm's length × `far`, but never through the face */
  const wallAt = (f: FloorKey, far: number) => {
    const w = worldPose(sk, kit.pose(flat(f)));
    const face = kit.mouth(kit.pose(flat(f)))[2] + 0.03 * L;
    const from = w.pos[sk.index.LeftUpperArm][2];
    return Math.max(from + far * reach, Math.min(face, from + 0.95 * reach));
  };

  /** an arm winding up and coming down on something at `hit`: 0 on the wall, 1 drawn right back */
  const blow = (t: number, hit: number, wind = 0.3) => {
    const s = t - hit;
    if (s < -wind - 0.11 || s > 0) return 0;
    if (s < -0.11) return step01((s + wind + 0.11) / wind);
    const k = -s / 0.11;
    return k * (2 - k) * 0.9 + 0.1 * k;
  };
  interface Hit {
    t: number;
    /** how hard (1 = all it has) */
    k: number;
  }
  /** the sum over a loop's neighbours, so a blow at the start winds up before the end */
  const around = (T: number, f: (t: number) => number) => (t: number) => f(t - T) + f(t) + f(t + T);

  // ───────────────────────────────────────────────────────── ZombieBang, BangDoor
  /** pounding on something upright in front */
  const pound = (o: {
    name: string;
    T: number;
    stand: FloorKey;
    far: number;
    /** heights of the two hands (× shoulder height) and how far apart (× shoulder width) */
    yL: number;
    yR: number;
    wide: number;
    wind: number;
    hits: { L: Hit[]; R: Hit[]; body: Hit[] };
    info: NonNullable<Clip['info']>;
    jolt: number;
    /** how far back a full blow is drawn (× arm length) */
    pull: number;
    tweak: (f: Flat, t: number) => void;
    springs: Spring[];
  }) => {
    const sh = shoulder(o.stand);
    const wall = wallAt(o.stand, o.far);
    const palm = (y: number): Palm => ({ at: [o.wide * d.shoulderX, y * sh[1], wall - handH], fingers: [0.12, 0.95, 0.22], thumb: [-0.9, 0.2, 0.1], elbow: [0.75, -0.75, -0.2], mouth: 0 });
    const arm = (hits: Hit[]) => around(o.T, (t) => hits.reduce((s, h) => s + h.k * blow(t, h.t, o.wind), 0));
    const shock = around(o.T, (t) => [...o.hits.L, ...o.hits.R, ...o.hits.body].reduce((s, h) => s + h.k * settle(t, h.t, 5, 0.09), 0));
    const lean = around(o.T, (t) => o.hits.body.reduce((s, h) => s + h.k * (twitch(t, h.t - 0.12, 0.5) - 0.8 * step01((t - h.t + 0.6) / 0.35) * step01((h.t - 0.08 - t) / 0.2)), 0));
    const aL = arm(o.hits.L);
    const aR = arm(o.hits.R);
    const n = drift(o.T, 131, 1, 4);
    const c = kit.clip(o.name, o.T, [{ ...o.stand, t: 0, hL: palm(o.yL), hR: palm(o.yR) }], { loop: true, info: { ...o.info, wallZ: wall, hits: [...o.hits.L, ...o.hits.R, ...o.hits.body].map((h) => h.t).sort((a, b) => a - b) } }, (f, t) => {
      for (const [h, a, s] of [['hL', aL(t), 1], ['hR', aR(t), -1]] as const) {
        f[`${h}.at.2`] -= o.pull * reach * a;
        f[`${h}.at.1`] += 0.5 * o.pull * reach * a + 0.03 * L * n(t + s) * (1 - Math.min(1, a));
        f[`${h}.at.0`] += 0.08 * reach * a;
        f[`${h}.fingers.2`] -= 0.75 * a;
      }
      // the shoulder goes with the arm
      f.spineYaw += 13 * (aL(t - 0.02) - aR(t - 0.02));
      f.spine += -6 * Math.max(aL(t), aR(t)) + o.jolt * shock(t) + 9 * lean(t);
      f.pitch += 5 * lean(t);
      f['hips.2'] += 0.05 * L * lean(t);
      f['hips.0'] += 0.018 * L * n(t);
      f.roll += 2 * n(t + 0.2);
      f.head += 1.5 * o.jolt * shock(t - 0.03);
      o.tweak(f, t);
    });
    out.push(loose(sk, c, o.springs));
  };
  const zi = measure(base.zombieIdle.sample(0));
  {
    const n = drift(5.2, 137, 1, 5);
    const look = track([[0, -8], [1.2, -14], [2.1, 4], [3.2, 16], [4.1, 6], [5.2, -8]], 5.2);
    pound({
      name: 'ZombieBang',
      T: 5.2,
      stand: {
        t: 0, hips: [0.02 * L, 0.93 * L, 0.04 * L], pitch: 11, yaw: 2, roll: 2, spine: 10, chest: 6, spineYaw: 0, spineRoll: -4, neck: 4, head: 2, headYaw: 0, headRoll: 12,
        fL: { ...zi.fL!, at: [zi.fL!.at[0], ankleY, ankleZ + 0.12 * L], pitch: 0 },
        fR: { ...zi.fR!, at: [zi.fR!.at[0], ankleY, ankleZ - 0.2 * L], pitch: 0 },
      },
      far: 0.84, yL: 1.0, yR: 1.1, wide: 1.3, wind: 0.42, jolt: 2.4, pull: 0.56,
      // no rhythm to it: one, another, both with the whole body, a rest, and again
      hits: { L: [{ t: 1.22, k: 0.75 }, { t: 2.42, k: 1 }, { t: 4.3, k: 0.6 }], R: [{ t: 0.55, k: 0.9 }, { t: 2.36, k: 1.05 }, { t: 3.62, k: 0.85 }, { t: 4.86, k: 0.7 }], body: [{ t: 2.4, k: 0.55 }] },
      info: { zombie: 'yes', target: 'a wall, door, window or fence at wallZ' },
      tweak: (f, t) => {
        f.headYaw += look(t) + 4 * n(t);
        f.headRoll += 6 * n(t + 1.2);
        // one hand drags down the wall between blows
        f['hL.at.1'] -= 0.12 * L * (track([[0, 0], [2.5, 0], [3.7, 1], [4.0, 0], [5.2, 0]])(t));
      },
      springs: head(0.5),
    });
  }
  const pi = measure(base.idle.sample(0));
  const standFeet = (zL: number, zR: number, hR = 0): Pick<FloorKey, 'fL' | 'fR'> => ({
    fL: { at: [ankleX + 0.02 * L, ankleY, ankleZ + zL * L], pitch: 0, yaw: 5, kneel: 0 },
    fR: { at: [ankleX + 0.03 * L, ankleY + Math.sin(hR * DEG) * (W('LeftToes')[2] - ankleZ), ankleZ + zR * L], pitch: hR, yaw: -14, kneel: 0 },
  });
  {
    const T = 4.4;
    const n = drift(T, 139, 1, 5);
    // somebody is behind you
    const behind = track([[0, 0], [1.75, 0], [2.0, 1], [2.75, 1], [3.0, 0], [T, 0]]);
    pound({
      name: 'BangDoor',
      T,
      stand: { t: 0, hips: [0, 0.955 * hipY, 0.03 * L], pitch: 7, yaw: 0, roll: 0, spine: 6, chest: 3, spineYaw: 0, spineRoll: 0, neck: 2, head: -4, headYaw: 0, headRoll: 0, ...standFeet(0.14, -0.12) },
      far: 0.66, yL: 1.0, yR: 1.06, wide: 1.1, wind: 0.17, jolt: 1.4, pull: 0.36,
      hits: {
        L: [{ t: 0.48, k: 0.65 }, { t: 1.02, k: 0.75 }, { t: 1.52, k: 0.9 }, { t: 3.62, k: 0.9 }],
        R: [{ t: 0.2, k: 0.7 }, { t: 0.76, k: 0.75 }, { t: 1.28, k: 0.8 }, { t: 1.55, k: 0.95 }, { t: 3.6, k: 1 }, { t: 4.1, k: 0.8 }],
        // (no throwing the whole body at it: the face is too close)
        body: [],
      },
      info: { doorKnock: 'pounding with both fists' },
      tweak: (f, t) => {
        const b = behind(t);
        f.headYaw += 62 * b + 3 * n(t);
        f.spineYaw += 24 * b;
        f.yaw += 9 * b;
        f['hips.1'] -= 0.015 * L * b;
        f.spine += 1.6 * Math.sin((2 * Math.PI * 6 * t) / T);
      },
      springs: head(0.5, 3.2, 0.55),
    });
  }

  // ───────────────────────────────────────────────────────── HoldDoor
  // everything leaned against it, feet dug in; each blow from the other side drives you back a little
  {
    const T = 4.6;
    const stand: FloorKey = { t: 0, hips: [0, 0.84 * hipY, -0.12 * L], pitch: 23, yaw: 7, roll: 0, spine: 5, chest: 0, spineYaw: 4, spineRoll: 0, neck: 2, head: 4, headYaw: 24, headRoll: 6, ...standFeet(0.08, -0.52, 30) };
    const sh = shoulder(stand);
    const wall = wallAt(stand, 0.6);
    const palm = (x: number, y: number): Palm => ({ at: [x * d.shoulderX, sh[1] + y * L, wall - handH], fingers: [0.15, 0.95, 0.2], thumb: [-0.9, 0.2, 0.1], elbow: [0.9, -0.6, -0.3], mouth: 0 });
    const jolts = [{ t: 0.5, k: 0.8 }, { t: 1.35, k: 1 }, { t: 1.75, k: 0.6 }, { t: 3.1, k: 1.1 }];
    const give = around(T, (t) => jolts.reduce((s, j) => s + j.k * twitch(t, j.t, 0.6), 0));
    const ring = around(T, (t) => jolts.reduce((s, j) => s + j.k * settle(t, j.t, 5, 0.12), 0));
    const n = drift(T, 149, 1, 5);
    const c = kit.clip('HoldDoor', T, [
      { ...stand, hL: palm(1.05, 0.04), hR: palm(1.0, -0.06) },
      // checks the other way once
      { t: 2.0, headYaw: 24 }, { t: 2.35, headYaw: -22 }, { t: 2.95, headYaw: -18 }, { t: 3.3, headYaw: 20 },
    ], { loop: true, info: { wallZ: wall, jolts: jolts.map((j) => j.t), target: 'a door at wallZ, opening toward the character' } }, (f, t) => {
      const g = give(t);
      f['hips.2'] -= 0.045 * L * g;
      f['hips.1'] -= 0.02 * L * g;
      // the door moves, and the hands with it
      f['hL.at.2'] -= 0.04 * L * g;
      f['hR.at.2'] -= 0.04 * L * g;
      f.spine += 3 * g + 3 * ring(t) + 1.5 * Math.sin((2 * Math.PI * 5 * t) / T);
      f.head += 8 * g + 3 * ring(t);
      f.spineYaw += 3 * n(t);
      f['hips.0'] += 0.01 * L * n(t + 1);
    });
    out.push(loose(sk, c, head(0.5, 3.2, 0.5)));
  }

  // ───────────────────────────────────────────────────────── ZombieBangLow
  // the same door, from the floor: one arm holds it up, the other keeps slapping
  const zc = measure(base.zombieCrawl.sample(0));
  const proneTrunk = { pitch: 84, yaw: 0, roll: 0, spine: -17, chest: -13, spineYaw: 0, spineRoll: 0, neck: -28, head: -24, headYaw: 0, headRoll: 0 };
  const proneFeet = {
    fL: { at: [ankleX + 0.05 * L, lowAnkle, -0.955 * legLen] as V3, pitch: 162, yaw: 4, kneel: 0, splay: 82 },
    fR: { at: [ankleX + 0.02 * L, lowAnkle, -0.985 * legLen] as V3, pitch: 166, yaw: -8, kneel: 0, splay: 78 },
  };
  const floorPalm = (x: number, z: number, y = 0): Palm => ({ at: [x, handH + y, z], fingers: [0.25, -0.1, 1], thumb: [-1, 0.05, 0.25], elbow: [1, 0.35, -0.5], mouth: 0 });
  const crawlSh = shoulder({ t: 0, hips: [0, flatH, 0], ...proneTrunk, ...proneFeet, hL: floorPalm(0.3, 0.8), hR: floorPalm(0.3, 0.8) });
  {
    const T = 4.8;
    const trunk = { ...proneTrunk, spine: -24, chest: -18 };
    const sh = shoulder({ t: 0, hips: [0, flatH, 0], ...trunk, ...proneFeet, hL: floorPalm(0.3, 0.8), hR: floorPalm(0.3, 0.8) });
    const wall = sh[2] + 0.66 * reach;
    const on = (y: number, x = 0.8): Palm => ({ at: [x * sh[0], sh[1] + y * reach, wall - handH], fingers: [0.1, 0.9, 0.35], thumb: [-0.9, 0.2, 0.1], elbow: [0.9, -0.3, -0.4], mouth: 0 });
    const prop = floorPalm(1.15 * sh[0], sh[2] + 0.12 * reach);
    const swing = { elbow: prop.elbow };
    const R: Hit[] = [{ t: 0.6, k: 1 }, { t: 1.15, k: 0.8 }, { t: 2.5, k: 0.7 }, { t: 4.2, k: 0.9 }];
    const a = around(T, (t) => R.reduce((s, h) => s + h.k * blow(t, h.t, 0.36), 0));
    const shock = around(T, (t) => [...R, { t: 3.35, k: 0.8 }].reduce((s, h) => s + h.k * settle(t, h.t, 5, 0.09), 0));
    const n = drift(T, 151, 1, 4);
    const c = kit.clip('ZombieBangLow', T, [
      { t: 0, hips: [0, flatH, 0], ...trunk, ...proneFeet, headRoll: 8, hL: prop, hR: on(0.3) },
      { t: 1.9, hR: on(0.34) },
      // the other one has a go, leaning on the first
      { t: 2.5, hL: prop, spineYaw: 0, hR: on(0.1) },
      { t: 3.12, hL: { ...on(0.5, 1.3), ...swing, at: [1.5 * sh[0], sh[1] + 0.42 * reach, wall - 0.36 * reach] }, spineYaw: 9, spineRoll: -6 },
      { t: 3.35, hL: { ...on(0.3, 1.2), ...swing }, spineYaw: -5 },
      { t: 3.55, hL: { ...on(0.26, 1.2), ...swing }, hR: on(0.12) },
      { t: 4.05, hL: prop, spineRoll: 0, hR: on(0.3) },
    ], { loop: true, info: { zombie: 'yes', wallZ: wall, hits: [0.6, 1.15, 2.5, 3.35, 4.2], target: 'a wall, door, window or fence at wallZ' } }, (f, t) => {
      const b = a(t);
      f['hR.at.2'] -= 0.38 * reach * b;
      f['hR.at.1'] += 0.22 * reach * b;
      f['hR.at.0'] += 0.2 * reach * b;
      f['hR.fingers.2'] -= 0.5 * b;
      f.spineYaw -= 9 * b;
      f.chest += -4 * b + 2 * shock(t);
      f.head += 4 * shock(t - 0.03) + 3 * n(t);
      f.headYaw += 8 * n(t + 1);
      f.headRoll += 6 * n(t + 2);
      f.roll += 3 * n(t + 0.5) - 3 * b;
      f['fL.at.0'] += 0.02 * L * n(t - 0.4);
    });
    out.push(loose(sk, c, head(0.5)));
  }

  // ───────────────────────────────────────────────────────── ZombieAnkleGrab + AnkleGrabbed
  // two clips, one clock. The zombie lies behind, both facing the same way; its right hand takes the right ankle
  const GRAB = 0.68;
  const FREE = 2.02;
  /** how far back the held foot has been hauled */
  const haul = track([[0, 0], [0.9, 0], [1.04, 0.13 * L], [1.24, 0.1 * L], [1.4, 0.2 * L], [1.62, 0.17 * L], [FREE, 0.12 * L], [3.2, 0.12 * L]]);
  const footX = ankleX + 0.02 * L;
  const grabZ = crawlSh[2] + 0.86 * reach;
  const grabY = ankleY + 0.05 * L;
  // the palm is behind the ankle, not in it
  const victimZ = grabZ + 0.045 * L - ankleZ;
  {
    const T = 3.2;
    const trunk = { yaw: 2, roll: 2, spineRoll: 4, headYaw: -2, headRoll: 10 };
    const grip = (z: number): Palm => ({ at: [footX, grabY, grabZ - z], fingers: [0.45, -0.05, 0.9], thumb: [-0.75, 0.6, 0.2], elbow: [1, 0.25, -0.3], mouth: 0 });
    const zcFeet = { fL: { ...proneFeet.fL, at: zc.fL!.at }, fR: { ...proneFeet.fR, at: zc.fR!.at } };
    const start: FloorKey = { t: 0, ...proneTrunk, ...trunk, ...zc, ...zcFeet };
    const c = kit.clip('ZombieAnkleGrab', T, dedupe([
      start,
      { t: 0.1, hL: zc.hL, hips: zc.hips },
      // out wide, off the floor…
      { t: 0.4, hR: { at: [crawlSh[0] + 0.72 * reach, 0.24 * L, crawlSh[2] + 0.12 * reach], fingers: [0.8, 0, 0.6], thumb: [-0.5, 0.6, 0.6], elbow: [0.6, 0.7, -0.5] }, spineYaw: -15, spineRoll: 9, roll: 7, spine: -20, headYaw: 4, head: -28 },
      // …round low, and shut
      { t: 0.56, hR: { at: [crawlSh[0] + 0.5 * reach, 0.1 * L, crawlSh[2] + 0.66 * reach], fingers: [0.1, -0.1, 1], thumb: [-0.7, 0.6, 0.3], elbow: [1, 0.4, -0.3] }, spineYaw: 2 },
      { t: GRAB, hR: grip(0), spineYaw: 9, spineRoll: -8, hips: [zc.hips![0], flatH, zc.hips![2] + 0.04 * L] },
      { t: 0.9, hR: grip(0), hL: zc.hL },
      { t: 1.04, hR: grip(haul(1.04)), spineYaw: -4, spine: -12, head: -18, roll: -3 },
      { t: 1.24, hR: grip(haul(1.24)), spineYaw: 2 },
      { t: 1.4, hR: grip(haul(1.4)), spineYaw: -9, spine: -10, roll: -5, headRoll: -4 },
      { t: 1.62, hR: grip(haul(1.62)), spineYaw: -2, head: -26 },
      { t: FREE - 0.1, hR: grip(haul(FREE - 0.1)), spineYaw: -1 },
      // kicked off
      { t: FREE + 0.16, hR: { at: [footX + 0.22 * reach, 0.17 * L, grabZ - 0.3 * reach], fingers: [0.5, 0.3, 0.7], thumb: [-0.6, 0.6, 0.2] }, spine: -6, chest: -6, spineYaw: -14, head: -8, headYaw: -16, headRoll: -10 },
      { t: 2.5, hR: floorPalm(1.2 * crawlSh[0], crawlSh[2] + 0.3 * reach), spine: -15, chest: -13, spineYaw: -3, head: -20, headYaw: -4, roll: 0 },
      { ...start, t: T },
    ]), { info: { zombie: 'yes', grabTime: GRAB, freeTime: FREE, victimZ, victimTurn: 0, pairsWith: 'AnkleGrabbed' } }, (f, t) => {
      f.head += 4 * settle(t, 1.04, 2.6, 0.2) + 6 * settle(t, FREE + 0.02, 2.4, 0.22);
    });
    out.push(bridge(loose(sk, c, head(0.4)), base.zombieCrawl, base.zombieCrawl));
  }
  {
    const T = 3.2;
    const hand = (x: number, y: number, z: number, o: Partial<Palm> = {}): Palm => ({ at: [x * L, y * L, z * L], fingers: [0.3, 0.2, 0.9], thumb: [-0.6, 0.7, 0.2], elbow: [0.6, -0.7, -0.4], mouth: 0, ...o });
    const held = (t: number): Ankle => ({ at: [footX, ankleY, ankleZ - haul(t)], pitch: 0, yaw: -6, kneel: 0 });
    const toe = W('LeftToes')[2] - ankleZ;
    const start: FloorKey = { t: 0, ...pi, pitch: 0, yaw: 0, roll: 0, spine: 2, chest: 0, spineYaw: 0, spineRoll: 0, neck: 0, head: 0, headYaw: 0, headRoll: 0 };
    const fL0 = pi.fL!;
    const lead: Ankle = { at: [ankleX + 0.04 * L, ankleY, ankleZ + 0.2 * L], pitch: 0, yaw: 10, kneel: 0 };
    const c = kit.clip('AnkleGrabbed', T, dedupe([
      start,
      { t: 0.4, ...pi, fR: { ...held(0), yaw: pi.fR!.yaw }, spine: 2, headYaw: 0 },
      // what…
      { t: GRAB, fR: held(0), hips: [pi.hips![0], 0.985 * hipY, pi.hips![2] + 0.03 * L] },
      { t: 0.86, spine: 12, spineYaw: -16, neck: 12, head: 16, headYaw: -42, headRoll: -6, hips: [0.05 * L, 0.955 * hipY, 0.04 * L], hL: hand(0.45, 1.15, 0.2), hR: hand(0.42, 1.0, 0.02), fR: held(0.86) },
      // …and it pulls
      { t: 1.06, hips: [0.06 * L, 0.89 * hipY, 0.0], pitch: 14, yaw: -8, spine: 20, spineRoll: -5, fL: { ...fL0 }, hL: hand(0.58, 1.12, 0.48, { fingers: [0.5, 0.3, 0.8] }), hR: hand(0.6, 1.0, 0.1, { fingers: [0.8, 0, 0.5] }), headYaw: -30 },
      { t: 1.18, fL: { at: [lead.at[0], ankleY + 0.07 * L, ankleZ + 0.1 * L], pitch: 8, yaw: 8, kneel: 0 } },
      { t: 1.3, fL: lead },
      { t: 1.42, hips: [0.05 * L, 0.84 * hipY, 0.03 * L], pitch: 20, yaw: -14, spine: 18, spineYaw: -20, neck: 14, head: 14, headYaw: -50, hL: hand(0.62, 0.96, 0.5), hR: hand(0.5, 0.82, -0.12) },
      ...[0.95, 1.04, 1.14, 1.24, 1.33, 1.4, 1.5, 1.62].map((t) => ({ t, fR: held(t) })),
      // weight onto the free leg, tears it up, and stamps back down on the hand
      { t: 1.74, hips: [0.09 * L, 0.9 * hipY, 0.09 * L], pitch: 12, spine: 14, hL: hand(0.66, 1.1, 0.36), hR: hand(0.55, 1.05, 0.05) },
      { t: 1.8, fR: { at: [footX, ankleY + 0.6 * toe, ankleZ - haul(1.8) + 0.02 * L], pitch: 34, yaw: -8, kneel: 0 } },
      { t: 1.92, fR: { at: [footX, ankleY + 0.27 * L, ankleZ - 0.06 * L], pitch: 30, yaw: -8, kneel: 0 } },
      { t: FREE + 0.02, fR: { at: [footX, ankleY + 0.1 * L, ankleZ - 0.17 * L], pitch: -4, yaw: -8, kneel: 0 }, hips: [0.06 * L, 0.89 * hipY, 0.05 * L] },
      // away from it
      { t: 2.22, fR: { at: [footX, ankleY + 0.12 * L, ankleZ + 0.0 * L], pitch: 16, yaw: -10, kneel: 0 }, spine: 10, pitch: 8, yaw: -8 },
      { t: 2.42, fR: pi.fR, hips: [0, 0.95 * hipY, 0.04 * L], spineYaw: -12, neck: 8, head: 10, headYaw: -44, headRoll: 0, hL: hand(0.4, 0.95, 0.25), hR: hand(0.4, 0.95, 0.1) },
      { t: 2.5, fL: lead }, { t: 2.64, fL: { at: [ankleX + 0.02 * L, ankleY + 0.045 * L, ankleZ + 0.1 * L], pitch: 4, yaw: 6, kneel: 0 } }, { t: 2.78, fL: fL0 },
      { ...start, t: T },
    ]), { info: { grabTime: GRAB, freeTime: FREE, zombieZ: -victimZ, zombieTurn: 0, pairsWith: 'ZombieAnkleGrab' } }, (f, t) => {
      f.spine += 4 * settle(t, 1.04, 3.4, 0.14) + 4 * settle(t, FREE, 3.6, 0.12);
    });
    out.push(bridge(loose(sk, c, head(0.5, 3.2, 0.55)), base.idle, base.idle));
  }

  // ───────────────────────────────────────────────────────── turning round
  /** a standing clip's first frame, turned on the spot */
  const turned = (c: Clip, deg: number): Clip => ({
    ...c,
    sample: (t) => {
      const p = c.sample(t);
      return { ...p, rot: { ...p.rot, Hips: qMul(qy(deg * DEG), p.rot.Hips ?? [0, 0, 0, 1]) }, hips: qRotate(qy(deg * DEG), p.hips) };
    },
  });
  interface Turn {
    name: string;
    T: number;
    deg: number;
    from: Clip;
    /** small steps: when each foot leaves and lands, and how far round it goes */
    steps: { L: [number, number, number][]; R: [number, number, number][] };
    /** how far round the hips, shoulders and eyes are (0…1) */
    hips: Keys;
    chest: Keys;
    eyes: Keys;
    lift: number;
    stance: { L: { x: number; z: number; yaw: number }; R: { x: number; z: number; yaw: number } };
    info: NonNullable<Clip['info']>;
    body: (yaw: (t: number) => number, shuffle: (t: number) => number) => Partial<BodyKeys> & Pick<BodyKeys, 'spine' | 'head'>;
    post: (p: Pose, t: number) => void;
    springs: Spring[];
  }
  const turn = (o: Turn) => {
    const foot = (s: 1 | -1): FootKeys => {
      const st = s > 0 ? o.stance.L : o.stance.R;
      const steps = s > 0 ? o.steps.L : o.steps.R;
      const ball = W(s > 0 ? 'LeftToes' : 'RightToes');
      const rest: V3 = [ball[0] + s * st.x, 0, ball[2] + st.z];
      const keys: Keys = [[0, 0]];
      let at = 0;
      for (const [a, b, to] of steps) {
        keys.push([a, at], [b, to]);
        at = to;
      }
      keys.push([o.T, at]);
      const round = track(keys);
      const where = (t: number) => qRotate(qy(o.deg * round(t) * DEG), rest);
      const air = (t: number) => steps.reduce((k, [a, b]) => (t > a && t < b ? (t - a) / (b - a) : k), -1);
      return {
        x: (t) => s * (where(t)[0] - ball[0]),
        z: (t) => where(t)[2] - ball[2],
        yaw: (t) => st.yaw + o.deg * round(t),
        pitch: (t) => {
          const k = air(t);
          return k < 0 ? 0 : 14 * Math.sin(Math.PI * k);
        },
        tuck: () => 0,
        lift: (t) => {
          const k = air(t);
          return k < 0 ? 0 : o.lift * L * Math.sin(Math.PI * k) ** 2;
        },
        plant: (t) => (air(t) < 0 ? 1 : 0),
      };
    };
    const hips = track(o.hips);
    const chest = track(o.chest);
    const eyes = track(o.eyes);
    // the weight goes onto whichever foot stays down
    const shuffle = (t: number) => {
      const s = (list: [number, number, number][]) => list.reduce((m, [a, b]) => m + step01((t - a + 0.18) / 0.22) * step01((b + 0.14 - t) / 0.22), 0);
      return s(o.steps.R) - s(o.steps.L);
    };
    const yaw = (t: number) => o.deg * hips(t);
    const b = o.body(yaw, shuffle);
    const sway = (t: number): V3 => qRotate(qy(yaw(t) * DEG), [0.045 * L * shuffle(t) + (typeof b.hx === 'function' ? b.hx(t) : 0), 0, typeof b.hz === 'function' ? b.hz(t) : 0]);
    const extra = (tr: BodyKeys['hYaw'], t: number) => (typeof tr === 'function' ? tr(t) : 0);
    const body: BodyKeys = {
      ...b,
      hx: (t) => sway(t)[0],
      hz: (t) => sway(t)[2],
      hYaw: (t) => yaw(t) + extra(b.hYaw, t),
      spineYaw: (t) => o.deg * (chest(t) - hips(t)) + extra(b.spineYaw, t),
      headYaw: (t) => Math.max(-72, Math.min(72, o.deg * (eyes(t) - chest(t)))) + extra(b.headYaw, t),
    };
    const c = footClip(ctx, o.name, o.T, body, { L: foot(1), R: foot(-1) }, { info: { ...o.info, turnDeg: o.deg } }, o.post);
    out.push(bridge(loose(sk, c, o.springs), o.from, turned(o.from, o.deg)));
  };
  const zArmL: LooseArm = { x: 0.14, y: -1, z: 0.16, e: 16 };
  const zArmR: LooseArm = { x: 0.2, y: -0.97, z: 0.24, e: 34, roll: 18 };
  /** arms that hang relative to where the body now faces */
  const hangTurned = (p: Pose, s: 1 | -1, a: LooseArm, deg: number) => {
    // (turn the body back, hang the arm, turn it again: the elbow bends the right way too)
    const facing = p.rot.Hips;
    p.rot.Hips = qMul(qy(-deg * DEG), facing);
    hangArm(ctx, p, s, a);
    p.rot.Hips = facing;
  };
  const deadArms: Spring[] = (['Left', 'Right'] as const).flatMap((S, i) => [
    { bone: `${S}UpperArm`, hz: 1.25 - 0.12 * i, damp: 0.2, amount: 1 },
    { bone: `${S}LowerArm`, hz: 1.7 - 0.2 * i, damp: 0.22, amount: 1 },
    { bone: `${S}Hand`, hz: 2.2, damp: 0.25, amount: 1 },
  ]);
  const zombieTurn = (name: string, deg: number, T: number, steps: Turn['steps'], hips: Keys, chest: Keys, eyes: Keys) => {
    const n = quiver(T, Math.round(Math.abs(deg)) + 7, 1);
    const side = Math.sign(deg);
    const facing = track(hips);
    // it hears you: everything stops swaying, the head comes up and tilts, and only then does it move
    const alert = track([[0, 0], [0.3, 0], [0.42, 1], [1.0, 0.85], [T * 0.6, 0.35], [T - 0.5, 0], [T, 0]]);
    turn({
      name, T, deg, steps, hips, chest, eyes, lift: 0.028, from: base.zombieIdle,
      stance: { L: { x: 0.03, z: 0.05 * L, yaw: 8 }, R: { x: 0.06, z: -0.07 * L, yaw: -30 } },
      info: { zombie: 'yes', hearTime: 0.32 },
      body: (_, shuffle) => ({
        hx: () => 0.035 * L,
        hz: () => 0,
        hYaw: () => 4,
        hPitch: () => 5,
        hRoll: (t) => 4 + 3 * shuffle(t),
        spine: (t) => 13 - 5 * alert(t) + 2 * n(t),
        chest: () => 9,
        spineYaw: () => 5,
        spineRoll: (t) => -6 - 7 * shuffle(t - 0.1),
        head: (t) => -4 - 14 * alert(t) + 3 * n(t + 1),
        headYaw: () => -6,
        headRoll: (t) => 13 - (13 + 12 * side) * alert(t),
        autoHips: { bend: (t) => 0.03 * L + 0.012 * L * Math.abs(shuffle(t)), ease: 0.16 },
      }),
      post: (p, t) => {
        neck(p, 9 - 8 * alert(t), 0, 4);
        const f = deg * facing(t);
        hangTurned(p, 1, zArmL, f);
        hangTurned(p, -1, { ...zArmR, e: zArmR.e + 8 * alert(t) }, f);
      },
      springs: [{ bone: 'Head', hz: 1.7, damp: 0.34, amount: 0.8 }, ...deadArms],
    });
  };
  // a quarter turn: two shuffles and a last drag of the foot
  for (const s of [1, -1] as const) {
    const inner: [number, number, number][] = [[1.15, 1.6, 0.62], [2.4, 2.75, 1]];
    const outer: [number, number, number][] = [[1.75, 2.25, 1]];
    zombieTurn(s > 0 ? 'ZombieTurnLeft' : 'ZombieTurnRight', 90 * s, 3.6, s > 0 ? { L: inner, R: outer } : { R: inner, L: outer },
      [[0, 0], [0.95, 0.03], [1.6, 0.42], [2.2, 0.85], [2.8, 1.02], [3.6, 1]],
      [[0, 0], [0.7, 0.04], [1.4, 0.45], [2.05, 0.88], [2.6, 1.06], [3.6, 1]],
      [[0, 0], [0.3, 0], [0.5, 0.16], [0.75, 0.18], [1.25, 0.8], [2, 1.08], [2.8, 1.02], [3.6, 1]]);
  }
  zombieTurn('ZombieTurnAround', 180, 6.0,
    { L: [[1.2, 1.65, 0.3], [2.6, 3.05, 0.68], [4.1, 4.5, 1]], R: [[1.85, 2.4, 0.4], [3.3, 3.85, 0.86], [4.8, 5.1, 1]] },
    [[0, 0], [1.0, 0.02], [1.75, 0.22], [2.35, 0.34], [3.1, 0.6], [3.8, 0.78], [4.6, 1.01], [6, 1]],
    [[0, 0], [0.8, 0.03], [1.5, 0.26], [2.2, 0.42], [2.9, 0.68], [3.6, 0.86], [4.4, 1.04], [6, 1]],
    [[0, 0], [0.3, 0], [0.5, 0.07], [0.8, 0.09], [1.4, 0.5], [2.2, 0.66], [2.9, 0.94], [3.6, 1.06], [4.6, 1.01], [6, 1]]);

  // ── TurnStartled: a person hears the same thing. Round in half a second, hands up, and a step back
  {
    const T = 2.3;
    const up = track([[0, 0], [0.1, 0.1], [0.5, 1], [1.35, 0.85], [2.0, 0], [T, 0]]);
    const faced = track([[0, 0], [0.12, 0.02], [0.58, 1.03], [0.8, 1], [T, 1]]);
    const back = track([[0, 0], [0.5, 0], [0.78, 1], [1.5, 0.9], [2.05, 0], [T, 0]]);
    const shake = quiver(T, 163, 1, 14);
    turn({
      name: 'TurnStartled', T, deg: 180, from: base.idle, lift: 0.06,
      steps: { L: [[0.14, 0.4, 0.72], [0.66, 0.86, 1]], R: [[0.34, 0.62, 1]] },
      hips: [[0, 0], [0.12, 0.02], [0.58, 1.03], [0.8, 1], [T, 1]],
      chest: [[0, 0], [0.08, 0.02], [0.5, 1.06], [0.75, 1], [T, 1]],
      eyes: [[0, 0], [0.05, 0.02], [0.36, 0.98], [0.5, 1.04], [0.7, 1], [T, 1]],
      stance: { L: { x: 0, z: 0, yaw: pi.fL!.yaw! }, R: { x: 0, z: 0, yaw: pi.fR!.yaw! } },
      info: { hearTime: 0.05, facedTime: 0.58 },
      body: () => ({
        hx: () => 0,
        hz: (t) => -0.07 * L * back(t),
        hPitch: (t) => 5 * up(t),
        hRoll: () => 0,
        spine: (t) => 2 + 9 * up(t) + shake(t),
        chest: (t) => 3 * up(t),
        spineRoll: track([[0, 0], [0.3, -6], [0.7, 3], [1.1, 0], [T, 0]]),
        head: (t) => -8 * up(t),
        autoHips: { bend: (t) => 0.004 * L + 0.075 * L * up(t), ease: 0.12 },
      }),
      post: (p, t) => {
        const f = 180 * faced(t);
        const u = up(t);
        for (const s of [1, -1] as const) {
          const m = (a: number, b: number) => a + (b - a) * u;
          hangTurned(p, s, { x: m(0.2, 0.34), y: m(-0.97, -0.42), z: m(0.05, 0.8), e: m(12, s > 0 ? 82 : 96), roll: m(0, 12) }, f);
        }
      },
      springs: [...head(0.5, 3.4, 0.55), ...(['Left', 'Right'] as const).flatMap((S) => [{ bone: `${S}UpperArm`, hz: 2.9, damp: 0.5, amount: 0.7 }, { bone: `${S}LowerArm`, hz: 3.2, damp: 0.45, amount: 0.7 }])],
    });
  }

  // ───────────────────────────────────────────────────────── ZombieDormant, ZombieRise
  // face down, and as far as anyone can tell, dead
  const lieTrunk = { pitch: 88, yaw: 3, roll: 3, spine: -2, chest: 0, spineYaw: 3, spineRoll: 5, neck: -12, head: -6, headYaw: 58, headRoll: 4 };
  const lieHands = {
    hL: { at: [crawlSh[0] + 0.3 * reach, handH, crawlSh[2] + 0.42 * reach], fingers: [-0.2, -0.05, 1], thumb: [-1, 0, -0.2], elbow: [1, 0.3, -0.2], mouth: 0 } as Palm,
    hR: { at: [crawlSh[0] + 0.28 * reach, handH, crawlSh[2] - 0.82 * reach], fingers: [0.3, -0.05, -1], thumb: [-1, 0, -0.3], elbow: [1, 0.3, 0.2], mouth: 0 } as Palm,
  };
  const lying: FloorKey = { t: 0, hips: [0, flatH, 0], ...lieTrunk, ...lieHands, ...proneFeet };
  {
    const T = 9;
    const jerk = (t: number) => twitch(t, 3.1, 0.25) + 0.6 * twitch(t, 3.32, 0.3);
    const finger = (t: number) => twitch(t, 6.4, 0.22) + 0.8 * twitch(t, 6.7, 0.2) + 0.7 * twitch(t, 0.9, 0.2);
    const c = kit.clip('ZombieDormant', T, [lying], { loop: true, info: { zombie: 'yes', lying: 'front' } }, (f, t) => {
      f.spineYaw += 4 * jerk(t);
      f['hR.at.0'] += 0.05 * L * jerk(t - 0.03);
      f['hL.at.2'] -= 0.018 * L * finger(t);
      f['hL.at.1'] += 0.015 * L * finger(t);
      f.headYaw -= 5 * jerk(t - 0.05);
    });
    out.push(c);
  }
  const dormant = out[out.length - 1];
  {
    const T = 5.6;
    const D = 0.04 * L;
    const z = (k: number) => D + k * L;
    const end: FloorKey = { t: T, pitch: 5, yaw: 4, roll: 4, spine: 13, chest: 9, spineYaw: 5, spineRoll: -6, neck: 9, head: -4, headYaw: -6, headRoll: 13, hips: [zi.hips![0], zi.hips![1], zi.hips![2] + D], ...(['hL', 'hR', 'fL', 'fR'] as const).reduce((o, k) => ({ ...o, [k]: { ...zi[k]!, at: [zi[k]!.at[0], zi[k]!.at[1], zi[k]!.at[2] + D] } }), {}) };
    const kz = z(-0.12) + 0.06 * L;
    const on = (f: Ankle, dz: number): Ankle => ({ at: [f.at[0] + 0.02 * L, lowAnkle, kz - shin + dz], pitch: 164, yaw: f.yaw! > 0 ? 8 : -10, kneel: 1, splay: 0 });
    const kL = on(proneFeet.fL, 0);
    const kR = on(proneFeet.fR, -0.05 * L);
    const n = quiver(T, 167, 1, 8);
    const c = kit.clip('ZombieRise', T, dedupe([
      lying,
      // a hand closes. Then the arm remembers what it's for
      { t: 0.55, hL: lieHands.hL, hR: lieHands.hR, headYaw: 58, hips: [0, flatH, 0], ...proneFeet, pitch: 88 },
      { t: 1.0, hR: { at: [crawlSh[0] + 0.62 * reach, 0.1 * L, crawlSh[2] - 0.35 * reach], fingers: [0.9, -0.1, 0.3], thumb: [-0.2, 0.4, 0.9], elbow: [0.6, 0.8, -0.2] }, spineRoll: -5, roll: -3 },
      { t: 1.35, hR: floorPalm(crawlSh[0] + 0.2 * reach, crawlSh[2] + 0.02 * reach), hL: floorPalm(crawlSh[0] + 0.24 * reach, crawlSh[2] + 0.12 * reach), headYaw: 30, neck: 0, head: 4 },
      // shoulders first, the head left hanging
      { t: 2.05, hips: [0.02 * L, 1.1 * flatH, -0.02 * L], pitch: 80, spine: -22, chest: -14, neck: 26, head: 18, headYaw: 4, headRoll: -10, spineRoll: 7, roll: 3, fL: proneFeet.fL, fR: proneFeet.fR },
      { t: 2.75, hips: [0.03 * L, 0.5 * L, z(-0.14)], pitch: 62, spine: 2, chest: 4, neck: 30, head: 20, headYaw: -4, spineRoll: -4, fL: kL, fR: kR, hL: floorPalm(crawlSh[0] + 0.12 * reach, crawlSh[2] - 0.06 * reach), hR: floorPalm(crawlSh[0] + 0.12 * reach, crawlSh[2] - 0.1 * reach) },
      // up on its knees; now it looks
      { t: 3.2, hips: [0, 0.52 * L, z(-0.13)], pitch: 30, spine: 24, chest: 10, neck: 10, head: -12, headYaw: 10, headRoll: 14, fL: kL, fR: kR, hL: { ...zi.hL!, at: [0.26 * L, 0.42 * L, z(0.26)], elbow: [0.8, 0, -0.6] }, hR: { ...zi.hR!, at: [0.3 * L, 0.46 * L, z(0.3)], elbow: [0.8, 0, -0.6] } },
      { t: 3.5, fR: { at: [kR.at[0] + 0.05 * L, 0.2 * L, z(-0.3)], pitch: 58, yaw: -24, kneel: 0, splay: 0 }, hips: [0.06 * L, 0.56 * L, z(-0.13)], roll: 7, pitch: 22 },
      { t: 3.82, fR: { ...end.fR!, splay: 0 }, hips: [0.02 * L, 0.6 * L, z(-0.12)], pitch: 34, spine: 30, roll: 1, head: -20 },
      { t: 4.0, fL: { ...kL, pitch: 120, at: [kL.at[0], 0.09 * L, kL.at[2] + 0.02 * L], kneel: 0.9 } },
      { t: 4.26, fL: { at: [end.fL!.at[0], 0.16 * L, end.fL!.at[2] - 0.32 * L], pitch: 66, yaw: 8, kneel: 0, splay: 0 }, hips: [-0.06 * L, 0.74 * L, z(-0.02)], pitch: 42, spine: 34, chest: 14, neck: -10, head: -24, headRoll: 4, spineRoll: 5, hL: { at: [0.3 * L, 0.5 * L, z(0.2)] }, hR: { at: [0.28 * L, 0.55 * L, z(0.2)] } },
      { t: 4.62, fL: { ...end.fL!, splay: 0 }, hips: [-0.02 * L, 0.9 * L, z(0.03)], pitch: 22, spine: 26, chest: 12, neck: -6, head: -16, spineRoll: -8 },
      { t: 5.1, hips: [0.05 * L, 0.955 * L, z(-0.02)], pitch: 6, spine: 10, chest: 8, neck: 2, head: -14, headRoll: 6 },
      end,
    ]), { travel: [0, 0, D], info: { zombie: 'yes', startsLying: 'front', upTime: 4.7 } }, (f, t) => {
      f.spineRoll += 3 * n(t);
      f.headRoll += 4 * n(t + 1);
      f['hL.at.2'] -= 0.018 * L * twitch(t, 0.2, 0.25);
      f.spine += 4 * settle(t, 4.62, 2, 0.28);
    });
    out.push(bridge(loose(sk, c, head(0.5)), dormant, base.zombieIdle));
  }

  // ───────────────────────────────────────────────────────── tripping at a sprint
  /** the right toe catches; what happens next depends on whether anyone's home to put their hands out */
  const trip = (name: string, from: Clip, to: Clip, zombie: boolean, trunk: FloorKey, final: FloorKey) => {
    const T = zombie ? 2.4 : 2.0;
    const s0 = measure(from.sample(0));
    const D = (zombie ? 2.25 : 2.1) * L;
    const z = (k: number) => D + k;
    const shZ = crawlSh[2];
    const land = zombie ? 0.66 : 0.62;
    const fin = { ...final, t: T, hips: [final.hips![0], final.hips![1], final.hips![2] + D] as V3, ...(['hL', 'hR', 'fL', 'fR'] as const).reduce((o, k) => ({ ...o, [k]: { ...final[k]!, at: [final[k]!.at[0], final[k]!.at[1], final[k]!.at[2] + D] } }), {}) } as FloorKey;
    const trail = (hz: number, y: number, s: 'fL' | 'fR', lift = 0): Ankle => ({ ...proneFeet[s], at: [proneFeet[s].at[0], lowAnkle + lift, hz - Math.sqrt(Math.max(0.01, (0.97 * legLen) ** 2 - (y - lowAnkle) ** 2))] });
    const reachOut = (y: number, hz: number, x = 0): Palm => ({ at: [d.shoulderX + x * L, y * L, hz], fingers: [0.1, 0.35, 0.9], thumb: [-0.9, 0.2, 0], elbow: [1, -0.4, -0.3], mouth: 0 });
    // a zombie's arms just stay behind
    const flop = (y: number, hz: number, x = 0): Palm => ({ at: [d.shoulderX * 1.1 + x * L, y * L, hz], fingers: [0.3, -0.5, -0.4], thumb: [-0.8, 0.2, 0.4], elbow: [1, 0.2, -0.4], mouth: 0 });
    const keys: FloorKey[] = [
      { ...trunk, t: 0, ...s0 },
      // the toe stops; nothing else does
      { t: 0.14, hips: [0, 0.92 * hipY, 0.42 * L], fL: { ...s0.fL!, pitch: 8 } },
      { t: 0.2, fR: { at: [ankleX, 0.17 * L, 0.02 * L], pitch: 62, yaw: -6, kneel: 0, splay: 0 }, fL: { at: [s0.fL!.at[0], 0.14 * L, s0.fL!.at[2] + 0.02 * L], pitch: 54, kneel: 0, splay: 0 }, spine: 26, pitch: 26, neck: -8, head: -18, hL: zombie ? flop(0.9, 0.45 * L) : reachOut(1.15, 0.95 * L, 0.1), hR: zombie ? flop(0.8, 0.3 * L, 0.1) : reachOut(1.0, 0.85 * L, 0.16) },
      { t: 0.42, hips: [0, 0.62 * hipY, 1.25 * L], pitch: 56, yaw: -4, roll: -4, spine: 14, chest: 4, spineYaw: 0, neck: -24, head: -24, fL: { at: [ankleX + 0.04 * L, 0.36 * L, 0.5 * L], pitch: 112, yaw: 4, kneel: 0, splay: 10 }, fR: { at: [ankleX + 0.02 * L, 0.26 * L, 0.46 * L], pitch: 118, yaw: -6, kneel: 0, splay: 10 } },
      { t: 0.46, hL: zombie ? flop(0.5, 1.45 * L, 0.06) : reachOut(0.2, z(shZ) - 0.1 * L, 0.02), hR: zombie ? flop(0.5, 1.3 * L, 0.12) : reachOut(0.14, z(shZ) - 0.2 * L, 0.05) },
      { t: land, hips: [0, 1.25 * flatH, z(-0.2 * L)], pitch: zombie ? 88 : 80, roll: 0, spine: zombie ? -2 : -16, chest: zombie ? -4 : -8, neck: zombie ? -30 : -34, head: zombie ? -20 : -20, fL: trail(z(-0.2 * L), 1.25 * flatH, 'fL', 0.14 * L), fR: trail(z(-0.2 * L), 1.25 * flatH, 'fR', 0.2 * L) },
      ...(zombie
        ? [
            { t: land + 0.02, hL: { ...lieHands.hL, at: [crawlSh[0] + 0.45 * reach, handH, z(shZ) - 0.2 * reach], fingers: [0.8, -0.05, 0.5] as V3 }, hR: { ...lieHands.hR, at: [crawlSh[0] + 0.3 * reach, handH, z(shZ) - 0.95 * reach] } } as FloorKey,
            // the face finds the floor, and bounces
            { t: land + 0.08, neck: 4, head: 2, spine: 0, headYaw: 14 },
            { t: land + 0.2, neck: -14, head: -10, spine: -7, headYaw: 30 },
            { t: land + 0.36, neck: -10, head: -5, spine: -2, headYaw: 46 },
            { t: 1.5, hL: fin.hL },
          ]
        : [
            { t: land - 0.04, hL: { ...floorPalm(crawlSh[0] * 1.05, z(shZ) + 0.2 * reach), elbow: [0.4, 1, -0.1] }, hR: { ...floorPalm(crawlSh[0] * 1.5, z(shZ) + 0.08 * reach), elbow: [0.4, 1, -0.1] } } as FloorKey,
            { t: land + 0.14, spine: -2, chest: 0, neck: -22, head: -12, pitch: 87, spineRoll: 0 },
            { t: 1.05, neck: -8, head: -4, headYaw: 10, spine: 0, hL: { at: [crawlSh[0] * 1.2, handH, z(shZ) + 0.35 * reach] }, hR: { at: [crawlSh[0] * 1.75, handH, z(shZ) + 0.2 * reach] } } as FloorKey,
            // winded; the head comes up
            { t: 1.45, neck: -10, head: -6, headYaw: 6 },
          ]),
      // the legs come down last, and it all slides to a stop
      { t: land + 0.16, hips: [0, flatH, z(-0.1 * L)] },
      { t: land + 0.24, fL: trail(z(-0.07 * L), flatH, 'fL'), fR: trail(z(-0.07 * L), flatH, 'fR', 0.03 * L) },
      { t: land + 0.55, hips: [0, flatH, D], fL: trail(D, flatH, 'fL'), fR: trail(D, flatH, 'fR') },
      fin,
    ];
    const c = kit.clip(name, T, dedupe(keys), { travel: [0, 0, D], info: { ...(zombie ? { zombie: 'yes' } : {}), tripTime: 0.16, landTime: land, endsLying: 'front' } }, (f, t) => {
      f.spine += 4 * settle(t, land + 0.04, 3.4, 0.12);
    });
    out.push(bridge(loose(sk, c, head(0.3)), from, to, 0.16));
  };
  {
    trip('ZombieTrip', base.zombieSprint, dormant, true, { t: 0, pitch: 16, yaw: 5, roll: 2, spine: 14, chest: 8, spineYaw: -14, spineRoll: -6, neck: -13, head: -19, headYaw: 8, headRoll: 10 }, lying);
    const gu = measure(base.getUp.sample(0));
    trip('SprintTrip', base.sprint, base.getUp, false, { t: 0, pitch: 12, yaw: 0, roll: 0, spine: 10, chest: 4, spineYaw: 0, spineRoll: 0, neck: -4, head: -10, headYaw: 0, headRoll: 0 }, { t: 0, pitch: 88, yaw: 0, roll: 0, spine: 0, chest: 0, spineYaw: 0, spineRoll: 0, neck: -45, head: 0, headYaw: 0, headRoll: 0, ...gu,
      // (elbows up off the floor all the way there)
      hL: { ...gu.hL!, elbow: [0.4, 1, -0.1] }, hR: { ...gu.hR!, elbow: [0.4, 1, -0.1] } });
  }

  // ───────────────────────────────────────────────────────── ScootBack
  // on your backside, pushing away from it with your heels and not taking your eyes off it
  {
    const T = 1.5;
    const v = 0.62 * L;
    const seat = 0.95 * Math.max(d.hipHD, 0.1 * L);
    const trunk = { pitch: -34, yaw: 0, roll: 0, spine: 14, chest: 8, spineYaw: 0, spineRoll: 0, neck: 8, head: -2, headYaw: 0, headRoll: 0 };
    const heels = (z: number): Ankle => ({ at: [ankleX + 0.07 * L, ankleY, z], pitch: -6, yaw: 12, kneel: 0, splay: 4 });
    const sh = shoulder({ t: 0, hips: [0, seat, 0], ...trunk, fL: heels(0.6 * legLen), fR: heels(0.6 * legLen), hL: floorPalm(0.3, -0.5), hR: floorPalm(0.3, -0.5) });
    // the ground runs the other way: planted heels and hands slide forward
    const near = 0.46 * legLen;
    const feet = { fL: footfalls(T, -v, [{ at: 0, off: 0.95, z: near, lift: 0.09 * L, strike: 0, push: 0, carry: 0 }]), fR: footfalls(T, -v, [{ at: 0.74, off: 0.74 + 0.95, z: near + 0.03 * L, lift: 0.07 * L, strike: 0, push: 0, carry: 0 }]) };
    const behind = sh[2] - 0.34 * reach;
    const hands = { hL: footfalls(T, -v, [{ at: 0.8, off: 0.8 + 0.98, z: behind, lift: 0.08 * L }]), hR: footfalls(T, -v, [{ at: 0.05, off: 0.05 + 0.98, z: behind - 0.03 * L, lift: 0.07 * L }]) };
    const w = track([[0, 0], [0.35, 1], [0.75, 0], [1.1, -1], [T, 0]], T);
    const push = track([[0, 0], [0.28, 1], [0.62, 0.1], [1.02, 1], [1.36, 0.1], [T, 0]], T);
    const n = drift(T, 173, 1, 3);
    const palm: Palm = { at: [1.25 * sh[0], handH, behind], fingers: [0.75, -0.1, -0.6], thumb: [-0.5, 0.1, -0.85], elbow: [0.5, 0.2, -1], mouth: 0 };
    const c = kit.clip('ScootBack', T, [{ t: 0, hips: [0, seat, 0], ...trunk, fL: heels(near), fR: heels(near), hL: palm, hR: palm }], { loop: true, info: { inPlace: 'like Walk: the game moves the character (backward)', speed: -v } }, (f, t) => {
      const val = (tr: unknown) => (tr as (t: number) => number)(t);
      for (const k of ['fL', 'fR'] as const) {
        f[`${k}.at.2`] = val(feet[k].z);
        f[`${k}.at.1`] = ankleY + val(feet[k].lift);
      }
      for (const k of ['hL', 'hR'] as const) {
        f[`${k}.at.2`] = val(hands[k].z);
        f[`${k}.at.1`] = handH + val(hands[k].lift);
      }
      f['hips.0'] += 0.025 * L * w(t);
      f['hips.1'] += 0.028 * L * push(t);
      f['hips.2'] -= 0.02 * L * push(t - 0.05);
      f.yaw += 8 * w(t + 0.1);
      f.roll += 5 * w(t);
      f.spineYaw -= 11 * w(t + 0.05);
      f.spine += 4 * push(t - 0.1);
      f.headYaw += 4 * w(t) + 3 * n(t);
      f.head -= 4 * push(t - 0.1);
    });
    out.push(loose(sk, c, head(0.4, 3.4, 0.5)));
  }
  return out;
}
