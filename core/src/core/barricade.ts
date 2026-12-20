/**
 * Getting in, and keeping them out.
 *
 * - WindowSmash: an elbow through the glass, then a sleeve along the sill to clear the shards.
 * - WindowClimbThrough: hands on the sill, a knee up, sit on it, and drop down the other side.
 * - DoorPry: a crowbar (right hand) into the gap by the lock, two heaves, and it gives.
 * - BarricadeNail: a plank from against the wall, pressed over the window, nailed at both ends
 *   (hammer in the right hand).
 * - FurniturePush: hands on a wardrobe, lean in, and the legs walk it forward.
 * - PeekCornerRight / PeekCornerLeft: a hand on the cover's edge, an eye round it, and back quick.
 * - ListenDoor: an ear and both hands to the door, and holding still.
 *
 * Everything starts and ends in Idle. Built with the floor kit (horde.ts) through survivorKit;
 * `info` says where the window, door, plank or wardrobe is and when things happen, so a game can
 * put its own scenery there. Palms placed on scenery are given in world x (+ is the character's
 * left); everything about a hand's direction is told outward for either hand, as everywhere.
 */
import { worldPose, type Clip } from './anim';
import { quiver, settle, track } from './alive';
import type { Ankle, FloorKey, Palm } from './horde';
import { qRotate, type V3 } from './math';
import { survivorKit } from './survivor';
import type { SurvivalCtx } from './zombies';

export function barricadeClips(ctx: SurvivalCtx, base: { idle: Clip }): Clip[] {
  const s = survivorKit(ctx, base);
  const { sk, d, r, L, ankleX, ankleY, hipY, shY, handH, pi, stand, ft, step, hold, open, hp } = s;
  const out: Clip[] = [];
  const act = (...a: Parameters<typeof s.act>) => {
    const b = s.act(...a);
    out.push(b);
    return b;
  };
  const L0 = pi.fL!;
  const R0 = pi.fR!;
  const u = d.u;
  /** a palm on something in the world: `x` is the world's (+ left); the directions are outward ones, as for any palm */
  const put = (side: 1 | -1, x: number, y: number, z: number, fingers: V3, thumb: V3, elbow: V3 = [0.8, -0.6, -0.3], tool = 0): Palm => ({ at: [side * x, y, z], fingers, thumb, elbow, mouth: 0, tool });
  /** a tool along a world direction, in the right hand: the direction told outward */
  const rightAxis = (a: V3): V3 => [-a[0], a[1], a[2]];
  const bone = (c: Clip, t: number, n: string) => worldPose(sk, c.sample(t)).pos[sk.index[n]];
  /** the same foot, moved forward */
  const fwd = (a: Ankle, dz: number): Ankle => ({ ...a, at: [a.at[0], a.at[1], a.at[2] + dz] });
  /** standing again, `D` further on */
  const standAt = (D: number): FloorKey => ({
    ...stand,
    hips: [pi.hips![0], pi.hips![1], pi.hips![2] + D],
    ...(['hL', 'hR', 'fL', 'fR'] as const).reduce((o, k) => ({ ...o, [k]: { ...pi[k]!, at: [pi[k]!.at[0], pi[k]!.at[1], pi[k]!.at[2] + D] } }), {}),
  });
  /** how far forward the face or chest gets between t0 and t1, less `shift(t)` for scenery that moves away */
  const reachOf = (c: Clip, t0: number, t1: number, shift: (t: number) => number = () => 0) => {
    const h = sk.index.Head;
    let m = -Infinity;
    for (let t = t0; t <= t1 + 1e-6; t += 0.05) {
      const w = worldPose(sk, c.sample(t));
      const face = qRotate(w.rot[h], [0, 0.5 * d.headH, (d.headCZ ?? 0) - sk.bones[h].world[2] + d.headHD]);
      m = Math.max(m, w.pos[h][2] + face[2] - shift(t), w.pos[sk.index.UpperChest][2] + d.chestHD - shift(t));
    }
    return m;
  };
  /** scenery goes where it was meant to, or further out if a big head or chest would get there first */
  const clear = (meant: number, build: (z: number, keep: boolean) => Clip, t0: number, t1: number, shift?: (t: number) => number) => build(Math.max(meant, reachOf(build(meant, false), t0, t1, shift) + 0.03 * L), true);
  const make = (keep: boolean) => (keep ? act : s.act);
  /** a flat palm against a wall facing us, fingers up */
  const flat = (side: 1 | -1, x: number, y: number, z: number): Palm => put(side, x, y, z - handH, [0.05, 0.95, 0.15], [-0.95, 0.15, 0], [0.75, -0.6, -0.3]);

  // ───────────────────────────────────────────────────────── WindowSmash
  {
    const T = 2.9;
    const hit = 0.6;
    const front = ft(0.02, 0.22, 4);
    const sill = 0.92 * L;
    /** palm down on the sill, fingers forward: the sleeve does the work */
    const sweep = (x: number, lift: number, glass: number): Palm => put(-1, x * L, sill + handH + lift * L, glass - 0.03 * L, [0.05, -0.2, 0.95], [-0.95, 0, 0.1], [0.7, -0.4, -0.5]);
    const keys = (glass: number): FloorKey[] => [
      // the right forearm across the chest, elbow first
      {
        t: 0.32,
        hips: hp(0.03, -0.07, -0.05),
        yaw: -12,
        spine: 5,
        spineYaw: -24,
        spineRoll: -3,
        head: -4,
        headYaw: 22,
        hR: open(-0.5, -0.12, 0.1, [-0.95, 0.05, 0.25], [0, 1, 0], [0.3, -0.1, -1]),
        hL: open(0.05, -0.2, 0.45),
      },
      ...step('fL', 0.3, 0.54, L0, front, 0.05),
      {
        t: hit,
        hips: hp(0.02, -0.1, 0.15),
        pitch: 7,
        yaw: 13,
        spine: 9,
        spineYaw: 22,
        spineRoll: 2,
        head: -12,
        headYaw: -34,
        headRoll: 6,
        hR: open(-0.42, -0.04, 0.38, [-0.95, 0.05, 0.2], [0, 1, 0], [0.15, 0, 1]),
        hL: open(-0.3, 0.38, 0.32, [-0.2, 0.9, 0.3]),
        fR: { ...R0, pitch: 26 },
      },
      // the glass is gone: back off it, shake it out
      {
        t: 0.82,
        hips: hp(0.01, -0.07, 0.07),
        pitch: 3,
        yaw: 4,
        spine: 4,
        spineYaw: 6,
        head: -4,
        headYaw: -12,
        headRoll: 0,
        hR: open(0.0, -0.38, 0.28, [0, -0.6, 0.8]),
        hL: open(0.05, -0.3, 0.35),
        fR: { ...R0, pitch: 10 },
      },
      { t: 1.05, hR: open(0.02, -0.45, 0.3, [0.1, -0.9, 0.4]), yaw: 0, spineYaw: 0 },
      // round the frame with the sleeve: along the sill, there and back
      { t: 1.25, hR: sweep(-0.4, 0.04, glass), hL: flat(1, 0.44 * L, shY - 0.25 * r, glass), hips: hp(0, -0.09, 0.1), pitch: 9, spine: 12, head: -10, headYaw: 0 },
      { t: 1.4, hR: sweep(-0.38, 0, glass) },
      { t: 1.72, hR: sweep(0.14, 0, glass), hips: hp(0.03, -0.12, 0.13), pitch: 12, spine: 17, spineYaw: 12, yaw: 6, headYaw: 8 },
      { t: 1.86, hR: sweep(0.12, 0.05, glass) },
      { t: 2.0, hR: sweep(-0.18, 0.01, glass), hips: hp(0.01, -0.11, 0.11), spineYaw: 2, yaw: 2 },
      { t: 2.12, hR: sweep(-0.36, 0, glass), spineYaw: -4 },
      { t: 2.3, hR: open(0.02, -0.5, 0.35, [0.1, -0.8, 0.5]), hL: open(0.05, -0.5, 0.3), hips: hp(0, -0.05, 0.06), pitch: 4, spine: 6, head: -4, spineYaw: 0, yaw: 0, headYaw: 0 },
      ...step('fL', 2.25, 2.55, front, L0, 0.04),
      { t: 2.45, fR: R0 },
    ];
    // where the glass is: just in front of the elbow at the hit
    const trial = s.act('WindowSmash', T, keys(0.5 * L));
    const glass = Math.max(bone(trial, hit, 'RightLowerArm')[2] + 0.04 * L, reachOf(trial, 0, hit) + 0.02 * L);
    act('WindowSmash', T, keys(glass), {
      info: { glassZ: glass, sillHeight: sill, hitTime: hit, sweepStart: 1.4, sweepEnd: 2.12, kind: 'right elbow, then the right sleeve along the sill' },
      tweak: (f, t) => {
        f.spine -= 3 * settle(t, hit, 5, 0.08);
        // shaking the sting out of the arm
        const k = track([
          [0, 0],
          [0.86, 0],
          [0.95, 1],
          [1.15, 0],
          [T, 0],
        ])(t);
        f['hR.at.1'] += 0.025 * L * k * Math.sin(2 * Math.PI * 7 * t);
      },
    });
  }

  // ───────────────────────────────────────────────────────── WindowClimbThrough
  {
    // the sill is a high step; the wall is thick enough to sit on
    const T = 3.4;
    const top = 0.82 * L;
    const F = 0.48 * L;
    const D = F + 0.8 * L;
    const onSill = (x: number, z = 0.04): Palm => ({ at: [x * L, top + handH, F + z * L], fingers: [0.3, -0.35, 0.9], thumb: [-0.95, 0.1, 0.2], elbow: [0.8, 0.2, -0.7], mouth: 0, tool: 0 });
    const beside = (x: number): Palm => ({ at: [x * L, top + handH, F + 0.08 * L], fingers: [0.1, -0.4, 0.9], thumb: [-0.9, 0.2, 0.3], elbow: [0.4, 0.2, -1], mouth: 0, tool: 0 });
    const air = (x: number, y: number, z: number, pitch: number): Ankle => ({ at: [ankleX + x * L, y, z], pitch, yaw: 0, kneel: 0, splay: 0, ball: 0 });
    const near = ft(0, 0.14, 4);
    act(
      'WindowClimbThrough',
      T,
      [
        ...step('fL', 0.06, 0.32, L0, near, 0.05),
        { t: 0.36, hL: onSill(0.24), hR: onSill(0.22), hips: hp(0, -0.08, 0.08), pitch: 16, spine: 16, head: -10, plant: 1 },
        { t: 0.62, hips: hp(0, -0.17, 0.12), pitch: 24, spine: 20, head: -16, fR: { ...R0, pitch: 30 }, fL: near },
        { t: 0.68, plant: 0 },
        // up on the arms, the right knee onto the sill
        { t: 0.92, hips: [0, top + 0.3 * L, F - 0.18 * L], pitch: 38, spine: 22, head: -22, fR: air(-0.02, 0.62 * L, F - 0.28 * L, 70), fL: { ...near, pitch: 44 } },
        { t: 1.12, hips: [0, top + 0.46 * L, F - 0.04 * L], pitch: 46, spine: 26, neck: 8, head: -26, fR: air(-0.04, top + 0.14 * L, F - 0.34 * L, 100) },
        { t: 1.18, fL: { ...near, pitch: 58 } },
        { t: 1.36, fL: air(0, top * 0.62, F - 0.4 * L, 75) },
        // the left foot up beside it, ducked under the sash
        { t: 1.58, fL: air(0.02, top + ankleY, F + 0.06 * L, 4), hips: [0, top + 0.44 * L, F + 0.02 * L], pitch: 54, spine: 34, chest: 10, neck: 12, head: -30, hL: onSill(0.26, 0.1), hR: onSill(0.24, 0.1) },
        // round onto the sill, legs out the far side
        { t: 1.88, fR: air(0.02, top - 0.32 * L, F + 0.45 * L, 18), hips: [0, top + 0.22 * L, F + 0.05 * L], pitch: 30, spine: 24, head: -18 },
        { t: 2.12, fL: air(0.04, top - 0.34 * L, F + 0.44 * L, 20), hips: [0, top + 0.12 * L, F + 0.08 * L], pitch: 6, spine: 16, chest: 4, neck: 4, head: -10, hL: beside(0.3), hR: beside(0.3) },
        // and off it
        { t: 2.36, hips: [0, top + 0.06 * L, F + 0.28 * L], pitch: 14, spine: 18, fL: air(0.04, ankleY + 0.1 * L, D - 0.04 * L, 18), fR: air(0.02, ankleY + 0.12 * L, D - 0.1 * L, 18) },
        { t: 2.5, fL: { ...fwd(L0, D - 0.04 * L), pitch: 0 }, fR: { ...fwd(R0, D - 0.1 * L), pitch: 0 }, hips: [0, hipY - 0.2 * L, D - 0.06 * L], pitch: 22, spine: 22, head: -14, plant: 1 },
        { t: 2.62, hL: { ...pi.hL!, at: [0.3 * L, 0.6 * L, D + 0.05 * L] }, hR: { ...pi.hR!, at: [0.3 * L, 0.62 * L, D + 0.03 * L] } },
        { t: 2.95, hips: [0, hipY - 0.05 * L, D - 0.02 * L], pitch: 6, spine: 6, head: -4 },
        { t: 2.98, fR: fwd(R0, D - 0.1 * L) },
        ...step('fR', 2.98, 3.24, fwd(R0, D - 0.1 * L), fwd(R0, D), 0.03),
      ],
      { end: standAt(D), travel: [0, 0, D], info: { sillHeight: top, wallZ: F, wallDepth: 0.2 * L, handsOn: 0.36, sitTime: 2.12, landTime: 2.5, kind: 'climb through an open window, knee first, sitting on the sill' } },
    );
  }

  // ───────────────────────────────────────────────────────── DoorPry
  {
    const T = 3.6;
    const bar = 0.4 * u;
    // the fist a forearm in front of the chest, the bar's length on from there
    const lock = shY - 0.42 * r;
    const pry = (z0: number, keep: boolean) => {
      const gap: V3 = [-0.12 * L, lock, z0];
      /** the bar about its tip, swung `deg` to the right, held `back` behind it and `dy` down */
      const lever = (deg: number, back = 0, dy = 0): { hR: Palm; hL: Palm } => {
        const a = (deg * Math.PI) / 180;
        const dir: V3 = [Math.sin(a), 0, Math.cos(a)];
        const fist: V3 = [gap[0] - (bar + back) * dir[0], gap[1] - dy, gap[2] - (bar + back) * dir[2]];
        const mid: V3 = [fist[0] + 0.16 * L * dir[0], fist[1], fist[2] + 0.16 * L * dir[2]];
        return { hR: put(-1, fist[0], fist[1], fist[2], [0, -0.3, 0.9], rightAxis(dir), [0.8, -0.5, -0.4], 1), hL: put(1, mid[0], mid[1], mid[2], [0, -0.3, 0.9], dir, [0.8, -0.5, -0.4], 1) };
      };
      const wide = ft(0.12, -0.12, -16);
      const [h1, h2] = [1.45, 2.3];
      return make(keep)(
        'DoorPry',
        T,
        [
          ...step('fR', 0.2, 0.46, R0, wide, 0.04),
          { t: 0.4, hR: hold(0.05, -0.3, 0.45, [0, 0.3, 0.95]), hips: hp(-0.02, -0.04, 0.02), spine: 6, head: -8 },
          // in by the lock, and a shove to seat it
          { t: 0.68, ...lever(0, 0.08), hips: hp(-0.01, -0.08, 0.1), pitch: 12, spine: 13, spineYaw: -4, head: -12 },
          { t: 0.84, ...lever(0, 0), hips: hp(-0.01, -0.09, 0.13), pitch: 14, spine: 15 },
          { t: 0.98, ...lever(3, 0.01) },
          { t: 1.08, ...lever(0, -0.005) },
          // first heave: everything leans away, and it holds
          { t: h1, ...lever(32, 0, 0.02), hips: hp(-0.08, -0.13, -0.04), pitch: 4, yaw: -14, roll: 3, spine: 6, spineYaw: -16, spineRoll: 8, head: -6, headYaw: 10 },
          { t: 1.66, ...lever(24, 0, 0.01), hips: hp(-0.05, -0.11, 0.0), yaw: -9, spineYaw: -10, spineRoll: 4 },
          { t: 1.86, ...lever(14, 0), hips: hp(-0.02, -0.1, 0.05), pitch: 8, yaw: -4, roll: 0, spine: 10, spineYaw: -4, spineRoll: 0, headYaw: 2 },
          // the second one with the legs in it, and it goes
          { t: 2.18, ...lever(44, 0, 0.03), hips: hp(-0.1, -0.15, -0.06), pitch: 2, yaw: -18, roll: 4, spine: 4, spineYaw: -20, spineRoll: 10, head: -4, headYaw: 14 },
          { t: h2, ...lever(58, 0.04, 0.04) },
          {
            t: 2.48,
            hR: put(-1, -0.5 * L, lock - 0.06 * L, z0 - bar - 0.2 * L, [0, -0.3, 0.9], rightAxis([0.7, 0.1, 0.7]), [0.8, -0.5, -0.4], 1),
            hL: open(0.1, -0.2, 0.5, [0.2, 0.3, 0.9]),
            hips: hp(-0.12, -0.1, -0.12),
            pitch: -3,
            yaw: -20,
            spine: -2,
            spineYaw: -18,
            spineRoll: 6,
            head: 4,
            headYaw: 18,
            fL: { ...L0, pitch: 16 },
          },
          ...step('fL', 2.48, 2.72, L0, ft(-0.02, -0.12, 6), 0.04),
          { t: 2.9, hR: hold(0.05, -0.62, 0.3, [0, 0.2, 1]), hL: open(0.05, -0.6, 0.3), hips: hp(-0.03, -0.05, -0.04), pitch: 4, yaw: -4, spine: 6, spineYaw: -2, spineRoll: 0, head: -6, headYaw: 0 },
          ...step('fR', 2.86, 3.12, wide, R0, 0.04),
          ...step('fL', 3.04, 3.3, ft(-0.02, -0.12, 6), L0, 0.03),
        ],
        {
          guard: 0,
        info: { tool: 'crowbar, right hand', doorZ: z0, gapX: gap[0], lockHeight: lock, heaves: [h1, h2], giveTime: h2, kind: 'pried at the lock side, on your right' },
          tweak: (f, t) => {
            // straining: a tremor in the back while it holds
            const k = track([
              [0, 0],
              [1.3, 0],
              [1.45, 1],
              [1.62, 0],
              [2.08, 0],
              [2.18, 1],
              [2.3, 0],
              [T, 0],
            ])(t);
            f.spineYaw += 2.5 * k * Math.sin(2 * Math.PI * 9 * t);
            f.spine += 3 * settle(t, h2 + 0.05, 3, 0.2);
          },
        },
      );
    };
    clear(bar + 0.5 * r, pry, 0.5, 2.4);
  }

  // ───────────────────────────────────────────────────────── BarricadeNail
  {
    const T = 4.9;
    const y = shY - 0.3 * r;
    const plank = 0.03 * L;
    const nail = (wall: number, keep: boolean) => {
      const face = wall - plank;
      const head = 0.27 * u;
      const nails = [-0.42 * L, 0.26 * L];
      const blows = [
        [1.5, 1.86, 2.22],
        [3.06, 3.42, 3.78],
      ];
      /** the hammer: up and a little in at the nail, or cocked back. Turned by hand (tool < 0.5), so the face meets the nail square even reaching across */
      const strike = (x: number): Palm => put(-1, x - 0.02 * L, y - head, face - 0.06 * L - 0.07 * u, [0, -0.25, 0.97], rightAxis([0.05, 0.96, 0.25]), [0.7, -0.6, -0.4], 0.4);
      const cock = (x: number, k = 1): Palm => put(-1, x + 0.02 * L, y - head + 0.06 * L * k, face - (0.1 + 0.2 * k) * L - 0.07 * u, [0, 0.86, 0.5], rightAxis([0.05, 0.5, -0.86]), [0.7, -0.4, -0.6], 0.4);
      const press = (x: number): Palm => flat(1, x, y, face);
      const grab: V3 = [0.7 * L, 0.74 * L, wall - 0.06 * L];
      const aside = ft(0.12, 0.04, 12);
      const blowKeys = (n: number, x: number): FloorKey[] =>
        blows[n].flatMap((t, i) => [
          { t: t - (i ? 0.2 : 0.28), hR: cock(x, i ? 1 : 0.6) },
          { t, hR: strike(x) },
          { t: t + 0.07, hR: { ...strike(x), at: [-(x - 0.02 * L), y - head + 0.01 * L, face - 0.08 * L - 0.07 * u] } as Palm },
        ]);
      return make(keep)(
        'BarricadeNail',
        T,
        [
          // a plank from where it leans against the wall, on the left
          ...step('fL', 0.12, 0.38, L0, aside, 0.04),
          {
            t: 0.5,
            hips: hp(0.07, -0.13, -0.02),
            pitch: 14,
            yaw: 12,
            spine: 16,
            spineYaw: 18,
            spineRoll: 4,
            head: -10,
            headYaw: 20,
            hL: put(1, grab[0], grab[1], grab[2], [0.1, 0.2, 0.95], [-0.9, 0.3, 0], [0.8, -0.5, -0.3]),
          },
          { t: 0.62, hL: put(1, grab[0], grab[1] + 0.02 * L, grab[2], [0.1, 0.2, 0.95], [-0.9, 0.3, 0], [0.8, -0.5, -0.3]) },
          // up over the window, and pressed flat
          { t: 0.95, hL: press(0.08 * L), hips: hp(0.02, -0.07, 0.04), pitch: 8, yaw: 2, spine: 8, spineYaw: 2, spineRoll: 0, head: -4, headYaw: -8 },
          { t: 1.12, hR: cock(nails[0], 0.4), spineYaw: -6, yaw: -4, headYaw: -18 },
          ...blowKeys(0, nails[0]),
          { t: 2.3, hips: hp(0.01, -0.07, 0.04), spineYaw: -6 },
          // along to the other end
          { t: 2.62, hL: press(0.62 * L), hR: cock(nails[1], 0.4), hips: hp(0.05, -0.08, 0.04), yaw: 8, spineYaw: 12, headYaw: 10 },
          ...blowKeys(1, nails[1]),
          { t: 4.05, hR: hold(0.06, -0.72, 0.3, [0, 0.15, 1]), hL: press(0.6 * L), headYaw: 0 },
          { t: 4.25, hL: open(0.05, -0.55, 0.3), hips: hp(0, -0.04, 0.02), pitch: 4, yaw: 0, spine: 4, spineYaw: 0 },
          ...step('fL', 4.15, 4.45, aside, L0, 0.03),
        ],
        {
          info: {
            tool: 'hammer, right hand',
            wallZ: wall,
            plankHeight: y,
            plankThickness: plank,
            plankFrom: -0.62 * L,
            plankTo: 0.72 * L,
            grabTime: 0.56,
            pressTime: 0.95,
            nailX: nails,
            hits: blows.flat(),
            releaseTime: 4.2,
            kind: 'plank picked up from against the wall on the left, left hand holds it',
          },
          tweak: (f, t) => {
            for (const b of blows.flat()) f.spine -= 2 * settle(t, b, 6, 0.06);
          },
          guard: 0,
        },
      );
    };
    // (z is the plank's face: nothing comes past it)
    clear(0.58 * r + 0.08 * L, (z, keep) => nail(z + plank, keep), 0.4, 4.1);
  }

  // ───────────────────────────────────────────────────────── FurniturePush
  {
    const T = 3.7;
    const D = 0.6 * L;
    const y = shY - 0.18 * r;
    const move = track([
      [0, 0],
      [0.8, 0],
      [0.95, 0.04],
      [1.15, 0.2],
      [1.3, 0.3],
      [1.45, 0.35],
      [1.62, 0.4],
      [1.8, 0.53],
      [2.0, 0.66],
      [2.15, 0.71],
      [2.32, 0.79],
      [2.5, 0.95],
      [2.6, 1],
      [T, 1],
    ]);
    const push = (face: number, keep: boolean) => {
      const on = (side: 1 | -1, t: number): Palm => flat(side, side * 0.22 * L, y, face + D * move(t));
      const hipsAt = (t: number, dy: number, lean = -0.14): V3 => [0, hipY + dy * L, lean * L + D * move(t)];
      const back = ft(0, -0.3, -6, 0);
      return make(keep)(
        'FurniturePush',
        T,
        [
          ...Array.from({ length: 23 }, (_, i) => 0.42 + i * 0.1).filter((t) => t < 2.62).map((t): FloorKey => ({ t, hL: on(1, t), hR: on(-1, t) })),
          { t: 0.42, hips: hp(0, -0.04, 0.02), spine: 4, head: -6 },
          ...step('fR', 0.45, 0.72, R0, back, 0.04),
          // shoulders into it, and the weight goes forward
          { t: 0.8, hips: hipsAt(0.8, -0.12, -0.1), pitch: 14, spine: 8, chest: 4, neck: -2, head: -8, fR: { ...back, pitch: 20 } },
          { t: 1.25, hips: hipsAt(1.25, -0.14, -0.08), pitch: 19, spine: 10, head: -12 },
          ...step('fL', 0.98, 1.22, L0, ft(0, 0.12, 4), 0.03),
          { t: 1.45, hips: hipsAt(1.45, -0.12, -0.1), pitch: 15, spine: 8 },
          ...step('fR', 1.45, 1.72, { ...back, pitch: 20 }, ft(0, -0.02, -6), 0.03),
          { t: 1.95, hips: hipsAt(1.95, -0.14, -0.08), pitch: 20, spine: 11, head: -14 },
          ...step('fL', 1.9, 2.14, ft(0, 0.12, 4), ft(0, 0.44, 4), 0.03),
          { t: 2.15, hips: hipsAt(2.15, -0.12, -0.1), pitch: 16 },
          ...step('fR', 2.3, 2.56, ft(0, -0.02, -6), ft(0, 0.34, -6), 0.03),
          { t: 2.6, hips: hipsAt(2.6, -0.13, -0.09), pitch: 18, spine: 10 },
          // done: off it, and stand
          {
            t: 2.95,
            hL: { ...pi.hL!, at: [pi.hL!.at[0], pi.hL!.at[1] + 0.08 * L, pi.hL!.at[2] + D + 0.12 * L] },
            hR: { ...pi.hR!, at: [pi.hR!.at[0], pi.hR!.at[1] + 0.08 * L, pi.hR!.at[2] + D + 0.12 * L] },
            hips: [0, hipY - 0.06 * L, D - 0.03 * L],
            pitch: 6,
            spine: 6,
            head: -4,
          },
          { t: 2.95, fL: ft(0, 0.44, 4) },
          ...step('fL', 2.95, 3.2, ft(0, 0.44, 4), fwd(L0, D), 0.03),
          ...step('fR', 3.12, 3.38, ft(0, 0.34, -6), fwd(R0, D), 0.03),
        ],
        {
          end: standAt(D),
          travel: [0, 0, D],
          info: { faceZ: face, handHeight: y, distance: D, handsOn: 0.42, moveStart: 0.8, moveEnd: 2.6, handsOff: 2.95, kind: 'pushed from the front, in two shoves' },
          tweak: (f, t) => {
            const k = track([
              [0, 0],
              [0.8, 0],
              [1.0, 1],
              [2.6, 1],
              [2.8, 0],
              [T, 0],
            ])(t);
            f.spine += 2 * k * Math.sin(2 * Math.PI * 1.9 * t);
          },
          guard: 0,
        },
      );
    };
    clear(0.56 * r + 0.1 * L, push, 0.42, 2.95, (t) => D * move(t));
  }

  // ───────────────────────────────────────────────────────── PeekCornerRight / Left
  {
    // cover in front, its edge just to one side: lean out past it, look, and get back
    const T = 3.6;
    const edge = 0.1 * L;
    const y = shY - 0.1 * r;
    const n = quiver(T, 239, 1, 3);
    const peek = (side: 1 | -1, wall: number, keep: boolean) => {
      /** the side numbers, for looking out to the right (side -1) or left (side 1) */
      const m = (v: number) => -side * v;
      // the leaning hand is on the edge, fingers round it; the other one flat on the cover
      const edgeHand = put(side, side * edge, y, wall - handH, [-0.05, 0.9, 0.3], [-0.95, 0.1, 0], [0.75, -0.55, -0.4]);
      const other = flat(side > 0 ? -1 : 1, -side * 0.16 * L, y - 0.12 * r, wall);
      const [hE, hO] = side > 0 ? (['hL', 'hR'] as const) : (['hR', 'hL'] as const);
      const out_ = ft(0.1, 0.03, 8);
      const foot = side > 0 ? 'fL' : 'fR';
      const rest = side > 0 ? L0 : R0;
      return make(keep)(
        side > 0 ? 'PeekCornerLeft' : 'PeekCornerRight',
        T,
        [
          { t: 0.42, [hE]: edgeHand, [hO]: other, hips: hp(0, -0.05, 0.02), spine: 4, head: -4 },
          ...step(foot, 0.3, 0.56, rest, out_, 0.03),
          // out, slowly
          { t: 0.8, hips: [m(-0.04) * L, hipY - 0.06 * L, 0.02 * L], roll: m(2), spineRoll: m(5), headRoll: m(-2) },
          { t: 1.3, hips: [m(-0.11) * L, hipY - 0.08 * L, 0.03 * L], roll: m(5), spine: 5, spineRoll: m(20), spineYaw: m(-6), neck: 2, head: -4, headRoll: m(-9), headYaw: m(-6) },
          { t: 1.75, headYaw: m(-18), head: -2 },
          { t: 2.15, headYaw: m(-4), head: -5 },
          // something moves: back in, fast
          { t: 2.42, hips: [m(-0.1) * L, hipY - 0.08 * L, 0.03 * L], spineRoll: m(18), headYaw: m(-10) },
          { t: 2.6, hips: [m(0.03) * L, hipY - 0.07 * L, 0.0], roll: m(-1), spineRoll: m(-4), spineYaw: m(2), headRoll: m(2), headYaw: m(4), head: -6 },
          { t: 2.85, hips: hp(0, -0.05, 0.01), roll: 0, spineRoll: 0, spineYaw: 0, headRoll: 0, headYaw: 0, spine: 3 },
          { t: 3.0, [hE]: { ...edgeHand, at: [edgeHand.at[0], y - 0.02 * L, wall - handH - 0.06 * L] }, [hO]: { ...other, at: [other.at[0], other.at[1] - 0.03 * L, wall - handH - 0.08 * L] } },
          ...step(foot, 2.95, 3.25, out_, rest, 0.03),
        ] as FloorKey[],
        {
          info: { wallZ: wall, edgeX: side * edge, side: side > 0 ? 'left' : 'right', outTime: 1.3, backTime: 2.6, kind: 'cover in front, its edge to that side' },
          tweak: (f, t) => {
            const k = track([
              [0, 0],
              [1.2, 0],
              [1.4, 1],
              [2.35, 1],
              [2.5, 0],
              [T, 0],
            ])(t);
            f.headYaw += 2 * k * n(t);
          },
          guard: 0,
        },
      );
    };
    for (const side of [-1, 1] as const) clear(0.38 * r + 0.1 * L, (z, keep) => peek(side, z, keep), 0.4, 3.0);
  }

  // ───────────────────────────────────────────────────────── ListenDoor
  {
    const T = 4.4;
    const front = ft(0.02, 0.16, 4);
    const keys = (door: number): FloorKey[] => [
      ...step('fL', 0.16, 0.44, L0, front, 0.03),
      { t: 0.62, hL: flat(1, 0.3 * L, shY - 0.2 * r, door), hR: flat(-1, -0.2 * L, shY - 0.45 * r, door), hips: hp(0.01, -0.04, 0.07), spine: 4 },
      // ear to the wood, and stop breathing
      { t: 1.1, hips: hp(0.04, -0.05, 0.11), pitch: 5, yaw: 3, spine: 9, spineYaw: 10, spineRoll: -2, neck: 4, head: -2, headYaw: 62, headRoll: -6 },
      { t: 2.0, headYaw: 64, head: -4 },
      { t: 2.9, headYaw: 61, head: -1, spine: 8 },
      { t: 3.25, hips: hp(0.04, -0.05, 0.1), spine: 9, headYaw: 58 },
      // nothing. Or something
      { t: 3.6, hips: hp(0.01, -0.04, 0.03), pitch: 2, yaw: 0, spine: 4, spineYaw: 0, spineRoll: 0, neck: 0, head: -4, headYaw: 6, headRoll: 0 },
      {
        t: 3.7,
        hL: { ...flat(1, 0.3 * L, shY - 0.2 * r, door), at: [0.28 * L, shY - 0.3 * r, door - handH - 0.12 * L] },
        hR: { ...flat(-1, -0.2 * L, shY - 0.45 * r, door), at: [0.2 * L, shY - 0.52 * r, door - handH - 0.12 * L] },
      },
      ...step('fL', 3.6, 3.9, front, L0, 0.03),
    ];
    // the door is where the ear gets to
    const trial = s.act('ListenDoor', T, keys(0.5 * L), { guard: 0 });
    const ear = (t: number) => {
      const w = worldPose(sk, trial.sample(t));
      const i = sk.index.Head;
      const o = qRotate(w.rot[i], [-d.headHW, 0.35 * d.headH, 0]);
      return w.pos[i][2] + o[2];
    };
    const door = Math.max(ear(1.6), ear(2.4));
    const breath = quiver(T, 241, 1, 4);
    act('ListenDoor', T, keys(door), {
      guard: 0,
      info: { doorZ: door, earTime: 1.1, leaveTime: 3.3, kind: 'right ear to the door, both hands on it' },
      tweak: (f, t) => {
        // held breath: almost nothing moves, and then it all comes out
        const hold = track([
          [0, 0],
          [1.0, 0],
          [1.2, 1],
          [3.2, 1],
          [3.4, 0],
          [T, 0],
        ])(t);
        f.chest += 0.8 * hold * breath(t);
        f.spine += 3 * settle(t, 3.45, 2, 0.3);
      },
    });
  }

  return out;
}
