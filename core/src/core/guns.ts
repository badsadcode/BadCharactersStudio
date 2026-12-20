/**
 * Using a gun, not just holding it: fire, full auto, reload, clear a jam, and hit something with the butt.
 *
 * Built on top of the character's own aim clip for the weapon in their hands (weaponClips in hold.ts),
 * so every clip starts and ends exactly in that aim, whatever the weapon and the body: the gun is moved,
 * and the left hand either stays where it was on it or goes off to do something and comes back.
 * The right hand never leaves the grip: the weapon is attached to it, and would go with it. So the left
 * hand works everything, a bolt too.
 *
 * BadGun weapons bring their own Fire / Reload / Cycle clips (the magazine, bolt, pump, slide), with the
 * moments things happen. The body keeps to those moments, at `weaponRate`: play the weapon's clip
 * (Weapon_Reload…) at that speed, starting at `weaponStart`, and the hand is on the magazine when it moves.
 *
 * PistolFire, PistolReload, PistolJam; RifleFire, RifleFireAuto, RifleReload, RifleJam, RifleButt (any long
 * gun: a pump or a bolt is worked after the shot, a shotgun that breaks open is loaded that way).
 */
import { worldPose, type Clip, type Pose } from './anim';
import { settle, track } from './alive';
import { followElbow } from './elbow';
import { frameMap, handWeaponFrame, solveArm, type WeaponHold } from './hold';
import { solveLeg } from './ik';
import { add, DEG, dot, norm, qChain, qMul, qNorm, qRotate, qx, qy, qz, scale, sub, type Quat, type V3 } from './math';
import { spline, type Keys } from './natural';
import type { Skeleton } from './skeleton';
import { elbowRoom, handRoom, type TorsoProfile } from './torso';

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const QI: Quat = [0, 0, 0, 1];

interface Frame {
  pos: V3;
  rot: Quat;
}
/** where something is at a moment, worked out live (the gun and the body it depends on are moving) */
interface Stop {
  t: number;
  at: (s: Scene) => Frame;
  /** where this arm's elbow points (x outward) */
  elbow?: V3;
}
interface Scene {
  /** the gun */
  gun: Frame;
  /** between the shoulders, facing forward */
  shoulders: V3;
  hips: Frame;
}
/** body on top of the aim stance: degrees, and hips in leg lengths */
interface Body {
  spine?: Keys;
  turn?: Keys;
  tip?: Keys;
  head?: Keys;
  headTurn?: Keys;
  headTip?: Keys;
  x?: Keys;
  y?: Keys;
  z?: Keys;
}
interface Act {
  name: string;
  T: number;
  loop?: boolean;
  body: Body;
  /** the gun's way through the clip (none: it stays in the aim) */
  gun?: Stop[];
  left?: Stop[];
  /** a kick on top: metres back, degrees up, degrees of roll */
  kick?: (t: number) => { back: number; up: number; roll: number };
  shake?: (t: number) => number;
  info: NonNullable<Clip['info']>;
}

/** `torso`: the body as it really is, clothes and vests included (the left arm keeps out of it) */
export function gunClips(sk: Skeleton, clips: Clip[], hold: WeaponHold, torso?: TorsoProfile): Clip[] {
  const pistol = hold.kind === 'pistol';
  const P = pistol ? 'Pistol' : 'Rifle';
  const aim = clips.find((c) => c.name === `${P}Aim`);
  if (!aim) return [];
  const d = sk.dims;
  const L = d.hipY;
  const arm = d.upperArmLen + d.foreArmLen;
  const ix = (n: string) => sk.index[n];
  const grip = handWeaponFrame(sk, -1);

  // ── the aim this all starts from
  const base = aim.sample(0);
  const w0 = worldPose(sk, base);
  const bone = (w: ReturnType<typeof worldPose>, n: string): Frame => ({ pos: w.pos[ix(n)], rot: w.rot[ix(n)] });
  /** a in b's frame, and back */
  const within = (a: Frame, b: Frame): Frame => ({ pos: qRotate(inv(b.rot), sub(a.pos, b.pos)), rot: qMul(inv(b.rot), a.rot) });
  const out = (a: Frame, b: Frame): Frame => ({ pos: add(b.pos, qRotate(b.rot, a.pos)), rot: qMul(b.rot, a.rot) });
  const rh = bone(w0, 'RightHand');
  const gun0: Frame = { pos: add(rh.pos, qRotate(rh.rot, grip.offset)), rot: qMul(rh.rot, grip.rot) };
  const gunOnChest = within(gun0, bone(w0, 'UpperChest'));
  const held = { L: within(bone(w0, 'LeftHand'), gun0), R: within(rh, gun0) };
  const elbow0 = (s: 1 | -1): V3 => {
    const S = s > 0 ? 'Left' : 'Right';
    const A = w0.pos[ix(`${S}UpperArm`)];
    const ax = norm(sub(w0.pos[ix(`${S}Hand`)], A));
    const e = sub(w0.pos[ix(`${S}LowerArm`)], A);
    const v = norm(sub(e, scale(ax, dot(e, ax))));
    return [s * v[0], v[1], v[2]];
  };
  const pole0 = { L: elbow0(1), R: elbow0(-1) };
  const feet = ([1, -1] as const).map((s) => ({ s, ...bone(w0, s > 0 ? 'LeftFoot' : 'RightFoot') }));

  /** a hand with its palm at `p`, fingers and thumb pointing these ways (all in some frame) */
  const hand = (s: 1 | -1, p: V3, fingers: V3, thumb: V3): Frame => {
    const dir = norm([d.armDir[0] * s, d.armDir[1], 0]);
    const rot = frameMap(dir, [0, 0, 1], norm(fingers), norm(thumb));
    return { pos: sub(p, qRotate(rot, scale(dir, 0.4 * d.handLen))), rot };
  };
  const onGun = (s: 1 | -1, p: V3, fingers: V3, thumb: V3) => (c: Scene): Frame => out(hand(s, p, fingers, thumb), c.gun);
  const onBelt = (s: 1 | -1) => (c: Scene): Frame => out(hand(s, [s * 1.02 * d.hipHW, 0.02 * d.H, 0.85 * d.hipHD], [-s * 0.25, -0.95, 0.15], [-s * 0.3, 0.1, 0.95]), { pos: c.hips.pos, rot: QI });
  /** to the belt and back, round the side of the body instead of through it */
  const aside = (t: number): Stop => ({ t, at: (c) => ({ pos: add(c.shoulders, [1.25 * d.chestHW + 0.03, -0.17 * d.H, d.chestHD + 0.13]), rot: hand(1, [0, 0, 0], [-0.1, -0.5, 0.8], [-0.85, 0.2, 0.3]).rot }), elbow: [0.9, -0.6, -0.4] });
  const pocket = (from: number, to: number): Stop[] => [aside(from - 0.17), { t: from, at: onBelt(1), elbow: [0.9, -0.2, -0.8] }, { t: to, at: onBelt(1), elbow: [0.9, -0.2, -0.8] }, aside(to + 0.17)];
  /** the gun held somewhere from the shoulders, the barrel and its top pointing these ways */
  const place = (p: V3, barrel: V3, top: V3) => (c: Scene): Frame => ({ pos: add(c.shoulders, p), rot: frameMap([0, 0, 1], [0, 1, 0], norm(barrel), top) });

  const through = (stops: Stop[], t: number, c: Scene): Frame => {
    let last: Quat | undefined;
    const at = stops.map((s) => {
      const f = s.at(c);
      let q = f.rot;
      if (last && last[0] * q[0] + last[1] * q[1] + last[2] * q[2] + last[3] * q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
      last = q;
      return { t: s.t, pos: f.pos, q };
    });
    return {
      pos: [0, 1, 2].map((a) => spline(at.map((k) => [k.t, k.pos[a]]), t)) as V3,
      rot: qNorm([0, 1, 2, 3].map((a) => spline(at.map((k) => [k.t, k.q[a]]), t)) as Quat),
    };
  };

  const make = (o: Act): Clip => {
    const b = (k?: Keys) => (k ? track(k) : () => 0);
    const tr = { spine: b(o.body.spine), turn: b(o.body.turn), tip: b(o.body.tip), head: b(o.body.head), headTurn: b(o.body.headTurn), headTip: b(o.body.headTip), x: b(o.body.x), y: b(o.body.y), z: b(o.body.z) };
    const sample = (t: number, elbow?: V3): Pose => {
        const rot: Record<string, Quat> = { ...base.rot };
        const s = tr.spine(t) + (o.shake?.(t) ?? 0);
        const part = (n: string, k: number) => (rot[n] = qMul(qChain(qy(tr.turn(t) * k * DEG), qx(s * k * DEG), qz(tr.tip(t) * k * DEG)), rot[n] ?? QI));
        part('Spine', 0.5);
        part('Chest', 0.3);
        part('UpperChest', 0.2);
        rot.Head = qMul(qChain(qy(tr.headTurn(t) * DEG), qx(tr.head(t) * DEG), qz(tr.headTip(t) * DEG)), rot.Head ?? QI);
        const p: Pose = { ...base, rot, hips: add(base.hips, [tr.x(t) * L, tr.y(t) * L, tr.z(t) * L]) };
        // the feet stay where they were
        if (tr.x(t) || tr.y(t) || tr.z(t)) for (const f of feet) solveLeg(sk, p, f.s, f.pos, f.rot, rot);
        const w = worldPose(sk, p);
        const chest = bone(w, 'UpperChest');
        const aimed = out(gunOnChest, chest);
        const c: Scene = { gun: aimed, shoulders: scale(add(w.pos[ix('LeftUpperArm')], w.pos[ix('RightUpperArm')]), 0.5), hips: bone(w, 'Hips') };
        if (o.gun) c.gun = through([{ t: 0, at: () => aimed }, ...o.gun, { t: o.T, at: () => aimed }], t, c);
        const k = o.kick?.(t);
        if (k) {
          // kicks about the shoulder (long) or the wrists
          const pivot: V3 = pistol ? [0, -0.02, -0.04] : (hold.shoulder ?? [0, 0.02, -0.3]);
          const q = qChain(qx(-k.up * DEG), qz(k.roll * DEG));
          c.gun = out({ pos: add(sub(pivot, qRotate(q, pivot)), [0, 0, -k.back]), rot: q }, c.gun);
        }
        for (const side of ['R', 'L'] as const) {
          const sg = side === 'L' ? 1 : -1;
          const stops = side === 'L' ? o.left : undefined;
          const on = (x: Scene) => out(held[side], x.gun);
          let f = on(c);
          let pole = pole0[side];
          if (stops) {
            const all: Stop[] = [{ t: 0, at: on }, ...stops, { t: o.T, at: on }];
            f = through(all, t, c);
            pole = norm([0, 1, 2].map((a) => spline(all.map((x) => [x.t, (x.elbow ?? pole0[side])[a]]), t)) as V3);
          }
          if (stops && torso) {
            // how much of this the hand is doing away from the aim: none at either end
            const free = Math.min(1, t / 0.12, (o.T - t) / 0.12);
            const palm = add(f.pos, qRotate(f.rot, scale(norm([d.armDir[0] * sg, d.armDir[1], 0]), 0.4 * d.handLen)));
            f = { ...f, pos: add(f.pos, scale(handRoom(sk, torso, w, palm, w.pos[ix('LeftUpperArm')]), free)) };
            solveArm(sk, p, sg, f.pos, f.rot, rot, elbow ?? pole);
            if (!elbow && free >= 1) elbowRoom(sk, torso, p, sg, f.pos, f.rot, [pole[0] * sg, pole[1], pole[2]]);
            continue;
          }
          solveArm(sk, p, sg, f.pos, f.rot, rot, pole);
        }
        return p;
    };
    // the elbow steps aside for the body a little at a time, instead of all at once where it would touch
    const N = Math.max(8, Math.round(o.T * 60));
    let table: V3[] | undefined;
    const elbowAt = (t: number): V3 | undefined => {
      if (!o.left || !torso) return undefined;
      table ??= followElbow(
        Array.from({ length: N + 1 }, (_, i) => {
          const w = worldPose(sk, sample((i / N) * o.T));
          const A = w.pos[ix('LeftUpperArm')];
          const axis = norm(sub(w.pos[ix('LeftHand')], A));
          const e = sub(w.pos[ix('LeftLowerArm')], A);
          const side = sub(e, scale(axis, dot(e, axis)));
          return { axis, side: Math.sqrt(dot(side, side)) < 0.08 * arm ? undefined : side };
        }),
        4,
      );
      const x = Math.max(0, Math.min(1, t / o.T)) * N;
      const i = Math.min(N - 1, Math.floor(x));
      const v = [0, 1, 2].map((a) => table![i][a] + (table![i + 1][a] - table![i][a]) * (x - i)) as V3;
      // (exactly the aim's own elbow at both ends)
      const k = Math.min(1, t / 0.12, (o.T - t) / 0.12);
      return norm([0, 1, 2].map((a) => pole0.L[a] + (v[a] - pole0.L[a]) * Math.max(0, k)) as V3);
    };
    return { name: o.name, duration: o.T, loop: !!o.loop, info: { weapon: pistol ? 'pistol' : 'long gun', ...o.info }, sample: (t) => sample(t, elbowAt(t)) };
  };

  // ── what the weapon does when it's worked, in the body's time
  const parts = hold.parts ?? {};
  const ev = hold.reload?.events ?? {};
  const onSupport = (t: number): Stop => ({ t, at: (c) => out(held.L, c.gun) });
  const list: Clip[] = [];
  const byMag = ev.magOut !== undefined;
  const own = (n: string) => !!hold.cycle?.parts.includes(n) || !!hold.reload?.parts.includes(n);
  /**
   * no magazine to swap (a tube under the barrel, a cylinder): rounds go in one at a time, out of a pocket
   */
  const loose = (o: { name: string; gun: (t: number) => Stop; port: V3; fingers: V3; thumb: V3; rounds: number; finish: (t: number) => { left: Stop[]; gun: Stop[]; end: number; info?: Act['info'] } }): Clip => {
    const each = 0.66;
    const first = 1.0;
    const times = Array.from({ length: o.rounds }, (_, i) => first + i * each);
    const last = times[times.length - 1];
    const f = o.finish(last + 0.2);
    const T = f.end;
    const at = (t: number, back: number): Stop => ({ t, at: onGun(1, add(o.port, scale(norm(o.fingers), -back)), o.fingers, o.thumb), elbow: [0.8, -0.8, -0.1] });
    const belt = (t: number): Stop => ({ t, at: onBelt(1), elbow: [0.9, -0.2, -0.8] });
    return make({
      name: o.name, T,
      body: {
        spine: [[0, 0], [0.45, 6], ...times.map((t) => [t, 6.5] as [number, number]), [T, 0]],
        // eyes down to the port for each one, up again to see who's coming
        head: [[0, 0], [0.4, 10], ...times.flatMap((t, i) => [[t - 0.14, 13], [t + 0.16, i % 2 ? 1 : 9]] as Keys), [T, 0]],
        headTurn: [[0, 0], [0.4, 5], ...times.flatMap((t, i) => [[t - 0.14, 5], [t + 0.16, i % 2 ? -9 : 3]] as Keys), [T, 0]],
        y: [[0, 0], [0.45, -0.025], [last, -0.025], [T, 0]],
      },
      gun: [o.gun(0.42), ...times.flatMap((t) => [o.gun(t)]), ...f.gun],
      left: [aside(0.38), belt(0.54), aside(0.71), ...times.flatMap((t, i) => [at(t - 0.13, 0.05), at(t, 0), at(t + 0.07, 0.008), ...(i < times.length - 1 ? [aside(t + 0.2), belt(t + 0.3), aside(t + 0.4)] : [])]), ...f.left],
      info: { rounds: times.map((t) => +t.toFixed(3)), ...(f.info ?? {}) },
    });
  };
  const SHOT = 0.06;

  /** recoil: up and back at once, then slowly down again, a little past, and still */
  const recoil = (shots: number[], back: number, up: number, ease: number) => (t: number) => {
    let k = 0;
    let n = 0;
    for (const [i, s] of shots.entries()) {
      if (t < s) continue;
      const x = t - s;
      k += x < 0.035 ? x / 0.035 : Math.exp(-(x - 0.035) / ease) * (1 - 0.16 * Math.sin(Math.min(Math.PI, (x - 0.035) * 9)));
      n += (i % 2 ? -1 : 1) * Math.exp(-x / 0.08) * Math.min(1, x / 0.03);
    }
    return { back: back * k, up: up * k, roll: 1.8 * n };
  };

  /** working a part with the left hand: there, back, let go */
  const rack = (t0: number, pull: number, off: number, at: V3, travel: number, high: boolean): Stop[] => {
    // over the top with the palm (a slide, a charging handle), or the fist round a pump
    const f: V3 = high ? [-0.85, -0.1, 0.35] : [-0.75, -0.35, 0];
    const th: V3 = high ? [0, 0.15, -1] : [0, 0, 1];
    const e: V3 = high ? [1, 0.1, 0.35] : pole0.L;
    return [
      { t: t0, at: onGun(1, at, f, th), elbow: e },
      { t: pull, at: onGun(1, add(at, [0, 0, -travel]), f, th), elbow: e },
      { t: off, at: onGun(1, add(at, [0.02, 0.01, -travel * 0.6]), f, th), elbow: e },
    ];
  };
  const slideAt: V3 = add(parts.Slide ?? [0, 0.06, 0], [0, 0.022, -0.02]);
  const handleAt: V3 = add(parts.ChargingHandle ?? [0, 0.08, -0.06], [0, 0.015, 0]);

  if (pistol) {
    const magAt: V3 = parts.SOCKET_Magazine ?? [0, -0.08, 0];
    // ───────────────────────────────────────────────────────── PistolFire
    const T = 0.6;
    list.push(make({
      name: 'PistolFire', T,
      body: { spine: [[0, 0], [SHOT, 0], [0.11, -3.5], [0.28, 0.8], [T, 0]], head: [[0, 0], [SHOT, 0], [0.12, 2.5], [0.3, -0.5], [T, 0]], z: [[0, 0], [SHOT, 0], [0.12, -0.008], [T, 0]] },
      kick: (t) => { const r = recoil([SHOT], 0.03, 13, 0.1)(t); const end = Math.min(1, (T - t) / 0.12); return { back: r.back * end, up: r.up * end, roll: r.roll * end }; },
      info: { shotTime: SHOT, weaponClip: 'Fire', weaponStart: 0, weaponRate: 1 },
    }));
    // in close, tipped so the eyes can see the job without losing the room
    const REACH = Math.min(0.85, Math.max(0.64, (d.chestHD + 0.24) / arm));
    const close = place([-0.03 * d.H, -0.07 * d.H, REACH * arm], [0.22, 0.42, 0.9], [-0.45, 0.85, -0.2]);
    const toMag = (t: number, dy: number): Stop => ({ t, at: onGun(1, add(magAt, [0.005, dy, 0]), [-0.5, 0.35, 0.75], [-0.75, 0.1, -0.5]), elbow: [0.5, -1, -0.1] });
    if (byMag) {
      // ───────────────────────────────────────────────────────── PistolReload
      const S = 1.55;
      const at = 0.18;
      const e = (n: string, or: number) => at + S * (ev[n] ?? or);
      const [mo, mi, ch] = [e('magOut', 0.45), e('magIn', 1.3), ev.chambered !== undefined ? e('chambered', 1.67) : e('magIn', 1.3) + 0.35];
      const T = ch + 0.62;
      list.push(make({
        name: 'PistolReload', T,
        body: {
          spine: [[0, 0], [0.4, 4], [mi, 5], [mi + 0.05, 2], [ch, 3], [T, 0]],
          head: [[0, 0], [0.35, 10], [mo + 0.15, 2], [mi - 0.25, 13], [mi, 12], [ch, 5], [T, 0]],
          headTurn: [[0, 0], [mo, 0], [mo + 0.25, 6], [mi - 0.1, 2], [T, 0]],
          y: [[0, 0], [0.45, -0.02], [ch, -0.02], [T, 0]],
        },
        gun: [{ t: at + 0.12, at: close }, { t: mi - 0.04, at: close }, { t: mi + 0.04, at: place([-0.03 * d.H, -0.055 * d.H, (REACH - 0.01) * arm], [0.22, 0.46, 0.88], [-0.45, 0.85, -0.2]) }, { t: ch - 0.3, at: place([-0.03 * d.H, -0.05 * d.H, (REACH + 0.02) * arm], [0.16, 0.12, 1], [-0.25, 0.95, 0]) }, { t: ch, at: place([-0.03 * d.H, -0.04 * d.H, (REACH + 0.06) * arm], [0.12, 0.05, 1], [-0.2, 0.97, 0]) }],
        left: [
          // strips the old one out, finds the new one, drives it home
          toMag(e('', 0.1) + 0.02, -0.01), toMag(mo, -0.11),
          ...pocket((mo + mi) / 2 - 0.04, (mo + mi) / 2 + 0.08),
          toMag(mi - 0.2, -0.12), toMag(mi, -0.012), toMag(mi + 0.06, -0.015),
          ...(ev.chambered !== undefined ? rack(ch - 0.32, ch - 0.1, ch, slideAt, 0.045, true) : []),
        ],
        info: { magOut: mo, magIn: mi, ready: ch, weaponClip: 'Reload', weaponStart: at, weaponRate: 1 / S },
      }));
    } else {
      const port: V3 = add(parts.Cylinder ?? parts.Barrel ?? [0, 0.05, 0.03], [0.035, 0.01, -0.03]);
      list.push(loose({
        name: 'PistolReload', rounds: 3, port, fingers: [-0.3, -0.25, 0.9], thumb: [-0.85, 0.5, 0],
        gun: (t) => ({ t, at: place([-0.02 * d.H, -0.08 * d.H, (REACH - 0.02) * arm], [0.25, 0.15, 0.95], [-0.75, 0.65, 0]) }),
        finish: (t) => ({ gun: [], left: [onSupport(t + 0.25)], end: t + 0.75 }),
      }));
    }
    {
      // ───────────────────────────────────────────────────────── PistolJam: click. Slap, rack, rack, back on target
      const T = 2.5;
      list.push(make({
        name: 'PistolJam', T,
        body: { spine: [[0, 0], [0.14, 2], [0.3, -1], [0.6, 5], [1.5, 5], [T, 0]], head: [[0, 0], [0.3, -2], [0.55, 14], [1.6, 12], [2.1, 2], [T, 0]], headTip: [[0, 0], [0.55, -8], [1.5, -5], [T, 0]], y: [[0, 0], [0.5, -0.03], [1.7, -0.03], [T, 0]] },
        gun: [{ t: 0.16, at: (c) => out({ pos: [0, -0.004, 0], rot: qx(2.5 * DEG) }, c.gun) }, { t: 0.28, at: (c) => c.gun }, { t: 0.6, at: close }, { t: 0.86, at: close }, { t: 0.92, at: place([-0.03 * d.H, -0.05 * d.H, (REACH - 0.01) * arm], [0.22, 0.47, 0.88], [-0.45, 0.85, -0.2]) }, { t: 1.15, at: place([-0.03 * d.H, -0.05 * d.H, (REACH + 0.02) * arm], [0.2, 0.1, 1], [-0.7, 0.7, 0]) }, { t: 1.75, at: place([-0.03 * d.H, -0.04 * d.H, (REACH + 0.04) * arm], [0.14, 0.05, 1], [-0.5, 0.85, 0]) }],
        left: [onSupport(0.36), toMag(0.74, -0.13), toMag(0.88, -0.012), toMag(0.94, -0.02), ...(own('Slide') ? [...rack(1.12, 1.26, 1.34, slideAt, 0.045, true), ...rack(1.48, 1.62, 1.7, slideAt, 0.045, true)] : []), onSupport(own('Slide') ? 2.12 : 1.4)],
        info: { clickTime: 0.14, slapTime: 0.88, ...(own('Slide') ? { racks: [1.26, 1.62], weaponClip: 'Cycle', weaponStart: 1.06, weaponRate: 1 } : {}) },
      }));
    }
    return list;
  }

  // ───────────────────────────────────────────────────────── long guns
  const pump = hold.reload?.parts?.includes('Handguard') || hold.cycle?.parts.includes('Handguard');
  const bolt = !!parts.BoltHandle && (hold.cycle?.parts.includes('BoltHandle') ?? false);
  const lever = hold.cycle?.parts.includes('Lever') ?? false;
  const boltAt: V3 = add(parts.BoltHandle ?? [0, 0.06, 0], [-0.04, 0, 0]);
  /** the left hand over the top and on the bolt: up, back, forward, down */
  const onBolt = (t: number, dy: number, dz: number): Stop => ({ t, at: onGun(1, add(boltAt, [0.012, dy + 0.012, dz]), [-0.85, -0.2, 0.25], [0.1, 0.25, -0.95]), elbow: [1, 0.05, 0.3] });
  const work = (t0: number, s: number): Stop[] => [onBolt(t0 + s * 0.05, -0.01, 0), onBolt(t0 + s * 0.17, 0.035, 0), onBolt(t0 + s * 0.31, 0.035, -0.08), onBolt(t0 + s * 0.45, 0.035, 0), onBolt(t0 + s * 0.57, -0.01, 0)];
  {
    // ───────────────────────────────────────────────────────── RifleFire
    const heavy = pump || bolt || hold.name === 'shotgun' || hold.name === 'sniper';
    const manual = pump || bolt || lever;
    const T = bolt ? 1.75 : manual ? 1.5 : 0.55;
    const S = bolt ? 1.3 : 1.15;
    const c0 = bolt ? 0.52 : 0.42;
    const kick = recoil([SHOT], heavy ? 0.038 : 0.02, heavy ? 8 : 3.2, heavy ? 0.16 : 0.09);
    const k = heavy ? 2 : 1;
    const pumpAt = (t: number, z: number): Stop => ({ t, at: (c) => out({ pos: add(held.L.pos, [0, 0, z]), rot: held.L.rot }, c.gun) });
    list.push(make({
      name: 'RifleFire', T,
      body: {
        spine: [[0, 0], [SHOT, 0], [0.12, -2.6 * k], [0.34, 0.7 * k], ...((manual ? [[0.8, 2]] : []) as Keys), [T, 0]],
        turn: [[0, 0], [SHOT, 0], [0.13, -2.5 * k], [0.36, 0], [T, 0]],
        head: [[0, 0], [SHOT, 0], [0.12, 1.8 * k], [0.32, -0.4], ...((manual ? [[0.7, 1]] : []) as Keys), [T, 0]],
        z: [[0, 0], [SHOT, 0], [0.14, -0.009 * k], [0.4, 0], [T, 0]],
      },
      kick: (t) => { const r = kick(t); const e = Math.min(1, Math.max(0, (T - t) / 0.12)); return { back: r.back * e, up: r.up * e, roll: r.roll * e }; },
      ...(pump ? { left: [pumpAt(c0 + S * 0.05, 0), pumpAt(c0 + S * 0.2, -0.075), pumpAt(c0 + S * 0.36, 0)] } : {}),
      ...(bolt ? { left: [onSupport(c0 - 0.24), ...work(c0, S), onSupport(c0 + S * 0.57 + 0.3)] } : {}),
      // (a lever is worked by the hand on the grip: the gun rocks with it)
      ...(lever ? { gun: [{ t: c0, at: (c: Scene) => c.gun }, { t: c0 + S * 0.25, at: (c: Scene) => out({ pos: [0, -0.012, -0.01], rot: qx(-9 * DEG) }, c.gun) }, { t: c0 + S * 0.45, at: (c: Scene) => c.gun }] } : {}),
      info: { shotTime: SHOT, weaponClip: 'Fire', weaponStart: 0, weaponRate: 1, ...(manual ? { cycleClip: 'Cycle', cycleStart: c0, cycleRate: 1 / S } : {}) },
    }));
    // ───────────────────────────────────────────────────────── RifleFireAuto: leaning into it, and it still climbs
    if (!manual && hold.name !== 'sniper' && hold.name !== 'crossbow' && !ev.open) {
      const every = 0.1;
      const n = 5;
      const TA = every * n;
      // (enough shots before and after that the loop has settled into itself)
      const shots = Array.from({ length: n * 3 }, (_, i) => (i - n * 2) * every + 0.02);
      const drum = recoil(shots, 0.014, 1.7, 0.06);
      const wave = (t: number, a: number, p: number) => Math.sin(2 * Math.PI * (t / TA + p)) * a;
      const c = make({
        name: 'RifleFireAuto', T: TA, loop: true,
        body: { spine: [[0, 5]], turn: [[0, 2]], z: [[0, 0.035]], y: [[0, -0.035]], head: [[0, -3]] },
        kick: (t) => { const r = drum(t); return { back: r.back, up: r.up + 0.7 + wave(t, 0.5, 0), roll: wave(t, 0.8, 0.3) }; },
        shake: (t) => -90 * drum(t).back + wave(t, 0.5, 0.15),
        info: { shots: Array.from({ length: n }, (_, i) => +(i * every + 0.02).toFixed(3)), shotsPerMinute: 600, weaponClip: 'Fire' },
      });
      list.push(c);
    }
  }
  const magNode: V3 = parts.Magazine ?? [0, 0.02, 0.12];
  /** how far out the grip is held (× arm): the hand under the magazine, and the arm behind it, clear the chest */
  const NEAR = Math.min(0.72, Math.max(0.4, (d.chestHD + 0.21 - Math.min(0.16, magNode[2])) / arm));
  // muzzle up, rolled so the magazine well faces the left hand, the stock still under the arm
  const tilt = (up: number, roll: number, dy = 0, out_ = 0) => place([-0.06 * d.H, -0.11 * d.H + dy, (NEAR + out_) * arm], [0.32, up, 0.9], [-roll, 1, -0.3]);
  /** pushed out in front to work the action: the handle sits behind the grip, and the arm needs room before the chest */
  const OUT = Math.max(0, Math.min(0.82, Math.max(0.7, (d.chestHD + 0.3) / arm)) - NEAR);
  // a drum or a top-mounted magazine is taken from its own side
  const above = magNode[1] > 0.09;
  const magAt: V3 = add(magNode, [0.01, above ? 0.05 : -0.1, 0.01]);
  const toMag = (t: number, off: number): Stop => ({ t, at: onGun(1, add(magAt, [off * 0.25, above ? off : -off, 0]), [-0.85, above ? -0.3 : 0.25, 0.3], [-0.1, above ? 0.2 : 0.3, 0.95]), elbow: [0.7, -0.9, -0.1] });
  {
    // ───────────────────────────────────────────────────────── RifleReload
    // (one hand does the bolt and the magazine both: give it time)
    const S = ev.boltOpen !== undefined ? 2 : 1.5;
    const at = 0.25;
    const e = (n: string, or: number) => at + S * (ev[n] ?? or);
    if (ev.open !== undefined) {
      // breaks open: shells out of a pocket, two at a time
      const [op, sh, cl] = [e('open', 0.4), e('shellsIn', 0.9), e('close', 1.4)];
      const T = cl + 0.6;
      const breech: V3 = add(parts.Barrel ?? [0, 0.06, 0.12], [0.01, 0.05, 0]);
      const feed = (t: number, dz: number): Stop => ({ t, at: onGun(1, add(breech, [0, 0.02 - dz * 0.3, -0.05 - dz]), [-0.2, -0.35, 0.9], [-0.9, 0.3, 0.1]), elbow: [1, -0.3, -0.3] });
      list.push(make({
        name: 'RifleReload', T,
        body: { spine: [[0, 0], [op, 8], [sh, 9], [cl, 4], [T, 0]], head: [[0, 0], [op, 14], [sh, 16], [cl, 6], [T, 0]], y: [[0, 0], [op, -0.03], [cl, -0.02], [T, 0]] },
        gun: [{ t: op - 0.1, at: tilt(-0.25, 0.1) }, { t: sh, at: tilt(-0.28, 0.1) }, { t: cl - 0.12, at: tilt(-0.2, 0.1) }, { t: cl, at: tilt(0.02, 0.1) }],
        left: [onSupport(op - 0.1), ...pocket((op + sh) / 2 - 0.08, (op + sh) / 2), feed(sh - 0.1, 0.05), feed(sh, 0), feed(sh + 0.12, 0.02), onSupport(cl - 0.14), onSupport(cl + 0.1)],
        info: { open: op, shellsIn: sh, close: cl, weaponClip: 'Reload', weaponStart: at, weaponRate: 1 / S },
      }));
    } else if (ev.windStart !== undefined || ev.cocked !== undefined) {
      // a crossbow: the string back by hand, a bolt laid in
      const [ws, co, bi] = [e('windStart', 0.2), e('cocked', 1.6), e('boltIn', 1.95)];
      const T = bi + 0.6;
      const str = (t: number, z: number): Stop => ({ t, at: onGun(1, [0.01, 0.09, z], [-0.8, -0.35, 0.1], [0, 0.2, -1]), elbow: [1, 0, -0.2] });
      const lay = (t: number, z: number): Stop => ({ t, at: onGun(1, [0.01, 0.1, z], [-0.4, -0.4, 0.8], [-0.8, 0.4, 0.1]), elbow: [1, -0.2, -0.2] });
      list.push(make({
        name: 'RifleReload', T,
        body: { spine: [[0, 0], [ws, 10], [co, 2], [bi, 7], [T, 0]], head: [[0, 0], [ws, 14], [bi, 14], [T, 0]], y: [[0, 0], [ws, -0.05], [co, -0.02], [T, 0]], turn: [[0, 0], [ws, -4], [co, 8], [bi, 0], [T, 0]] },
        gun: [{ t: ws - 0.04, at: tilt(-0.45, 0.05) }, { t: co, at: tilt(-0.4, 0.05) }, { t: bi, at: tilt(0.02, 0.05) }],
        left: [str(ws, 0.2), str(co, 0.03), str(co + 0.06, 0.05), { t: (co + bi) / 2 + 0.06, at: onBelt(1), elbow: [0.9, -0.2, -0.8] }, lay(bi - 0.1, 0.06), lay(bi, 0.14)],
        info: { windStart: ws, cocked: co, boltIn: bi, weaponClip: 'Reload', weaponStart: at, weaponRate: 1 / S },
      }));
    } else if (!byMag) {
      // a tube: shells up into the port under the receiver, then work the action once
      const port: V3 = [0, 0.005, Math.max(0.07, Math.min(0.14, magNode[2]))];
      const slide = (t: number, z: number): Stop => ({ t, at: (c) => out({ pos: add(held.L.pos, [0, 0, z]), rot: held.L.rot }, c.gun) });
      const S2 = 1.15;
      list.push(loose({
        name: 'RifleReload', rounds: 4, port, fingers: [-0.1, 0.75, 0.65], thumb: [-0.95, 0.1, -0.2],
        gun: (t) => ({ t, at: tilt(0.22, 0.5) }),
        finish: (t) => {
          const c0 = t + 0.3;
          const info = { cycleClip: 'Cycle', cycleStart: c0, cycleRate: 1 / S2 };
          const gun: Stop[] = [{ t: c0, at: tilt(0.12, 0.05) }];
          if (pump) return { gun, left: [slide(c0 + S2 * 0.05, 0), slide(c0 + S2 * 0.2, -0.075), slide(c0 + S2 * 0.36, 0)], end: c0 + S2 * 0.36 + 0.6, info };
          return { gun: [...gun, { t: c0 + S2 * 0.25, at: tilt(0.3, 0.05) }, { t: c0 + S2 * 0.45, at: tilt(0.08, 0.05) }], left: [onSupport(c0)], end: c0 + S2 * 0.45 + 0.6, info };
        },
      }));
    } else {
      const [mo, mi] = [e('magOut', 0.45), e('magIn', 1.3)];
      const charged = ev.chambered !== undefined;
      const done = ev.boltClosed !== undefined ? e('boltClosed', 1.9) : charged ? e('chambered', 1.67) : mi + 0.4;
      const T = done + 0.65;
      const mid = (mo + mi) / 2;
      const start = mo - S * 0.35;
      const byPump = pump && ev.chambered !== undefined;
      const pumpAt = (t: number, z: number): Stop => ({ t, at: (c) => out({ pos: add(held.L.pos, [0, 0, z]), rot: held.L.rot }, c.gun) });
      // a bolt is opened before the magazine comes out, and closed after the new one is in
      const boltOpen: Stop[] = [];
      const boltShut: Stop[] = [];
      if (ev.boltOpen !== undefined) {
        const bo = e('boltOpen', 0.36);
        boltOpen.push(onBolt(bo - S * 0.26, -0.01, 0), onBolt(bo - S * 0.14, 0.035, 0), onBolt(bo, 0.035, -0.08));
        boltShut.push(onBolt(done - S * 0.26, 0.035, -0.08), onBolt(done - S * 0.12, 0.035, 0), onBolt(done, -0.01, 0));
      }
      list.push(make({
        name: 'RifleReload', T,
        body: {
          spine: [[0, 0], [start, 6], [mid, 8], [mi, 6], [mi + 0.05, 3], [done, 4], [T, 0]],
          turn: [[0, 0], [start, 5], [mid, 9], [mi, 5], [done, 2], [T, 0]],
          head: [[0, 0], [start, 12], [mo + 0.12, 4], [mid, 2], [mi - 0.2, 14], [mi + 0.1, 12], [done, 5], [T, 0]],
          headTurn: [[0, 0], [start, 8], [mid, -8], [mi - 0.2, 8], [done, 3], [T, 0]],
          y: [[0, 0], [start, -0.03], [done, -0.025], [T, 0]],
        },
        gun: [...(boltOpen.length ? [{ t: start - 0.08, at: tilt(0.14, 0.15, 0, OUT) }] : []), { t: start + (boltOpen.length ? 0.14 : 0), at: tilt(0.3, 0.55) }, { t: mo, at: tilt(0.34, 0.6, -0.006 * d.H) }, { t: mi - 0.06, at: tilt(0.32, 0.6) }, { t: mi + 0.03, at: tilt(0.38, 0.6, 0.014 * d.H) }, { t: mi + 0.2, at: tilt(0.14, 0.1, 0, charged || bolt ? OUT : 0) }, { t: done, at: tilt(0.1, 0.05, 0, charged || bolt ? OUT : 0) }],
        left: [
          ...boltOpen, toMag(start + (boltOpen.length ? 0.12 : 0), boltOpen.length ? 0.02 : 0), toMag(mo, 0.14),
          ...pocket(mid - 0.05, mid + 0.08),
          toMag(mi - 0.24, 0.16), toMag(mi, 0), toMag(mi + 0.07, 0.005),
          ...(boltShut.length ? boltShut : byPump ? [pumpAt(done - S * 0.3, 0), pumpAt(done - S * 0.15, -0.075), pumpAt(done, 0)] : lever || !charged ? [onSupport(done)] : [...rack(done - S * 0.22, done - S * 0.08, done, handleAt, 0.06, true)]),
        ],
        info: { magOut: mo, magIn: mi, ready: done, weaponClip: 'Reload', weaponStart: at, weaponRate: 1 / S },
      }));
    }
  }
  if (hold.name !== 'crossbow') {
    // ───────────────────────────────────────────────────────── RifleJam: nothing. Look, tug, work it, again, back up
    const T = 3.1;
    const [r1, r2] = [1.62, 2.06];
    const pumpAt = (t: number, z: number): Stop => ({ t, at: (c) => out({ pos: add(held.L.pos, [0, 0, z]), rot: held.L.rot }, c.gun) });
    const tug: Stop[] = !byMag ? [] : [toMag(0.9, 0.02), toMag(1.0, 0), toMag(1.12, 0.02), toMag(1.2, 0)];
    list.push(make({
      name: 'RifleJam', T,
      body: {
        spine: [[0, 0], [0.14, 2], [0.32, -1], [0.75, 7], [2.1, 6], [T, 0]],
        head: [[0, 0], [0.3, -3], [0.7, 14], [1.3, 12], [2.1, 12], [2.6, 2], [T, 0]],
        headTurn: [[0, 0], [0.3, 0], [0.45, 20], [0.7, -4], [2.2, -2], [T, 0]],
        headTip: [[0, 0], [0.7, 10], [2, 6], [T, 0]],
        y: [[0, 0], [0.7, -0.03], [2.2, -0.03], [T, 0]],
      },
      gun: [
        { t: 0.16, at: (c) => out({ pos: [0, -0.004, 0], rot: qx(1.6 * DEG) }, c.gun) }, { t: 0.36, at: (c) => c.gun },
        { t: 0.78, at: tilt(0.2, -0.45) }, { t: 1.0, at: tilt(0.22, -0.4, 0.01 * d.H) }, { t: 1.2, at: tilt(0.2, -0.4) }, { t: r1 - 0.14, at: tilt(0.12, -0.1, 0, OUT) }, { t: r1, at: tilt(0.15, -0.12, -0.006 * d.H, OUT) }, { t: r2, at: tilt(0.15, -0.12, -0.006 * d.H, OUT) }, { t: r2 + 0.14, at: tilt(0.1, 0, 0, OUT) },
      ],
      left: [onSupport(0.55), ...tug, ...(pump ? [pumpAt(r1 - 0.15, 0), pumpAt(r1, -0.075), pumpAt(r1 + 0.14, 0), pumpAt(r2 - 0.15, 0), pumpAt(r2, -0.075), pumpAt(r2 + 0.14, 0)] : bolt ? [...work(r1 - 0.31, 1).slice(0, 4), ...work(r2 - 0.31, 1).slice(2)] : !own('ChargingHandle') ? [onSupport(1.45)] : [...rack(r1 - 0.14, r1, r1 + 0.08, handleAt, 0.06, true), ...rack(r2 - 0.14, r2, r2 + 0.08, handleAt, 0.06, true)]), onSupport(2.6)],
      info: { clickTime: 0.14, ...(hold.cycle ? { racks: [r1, r2], weaponClip: 'Cycle', weaponStart: r1 - 0.2, weaponRate: 1 } : {}) },
    }));
  }
  {
    // ───────────────────────────────────────────────────────── RifleButt
    // the muzzle goes back over the left shoulder and the stock comes round in front: the right hand
    // punches, the left hand pulls
    const T = 1.35;
    const hit = 0.46;
    // a big head needs the gun further out in front, and passing wider of it
    const front = Math.min(0.9 * arm, Math.max(0.5 * arm, d.headHD + 0.07));
    const far = Math.max(0.74 * arm, front);
    const wide = Math.max(1, (1.25 * d.headHW + 0.05) / (0.6 * far));
    list.push(make({
      name: 'RifleButt', T,
      body: {
        spine: [[0, 0], [0.22, -3], [hit, 10], [0.56, 12], [0.9, 4], [T, 0]],
        turn: [[0, 0], [0.24, -20], [hit, 34], [0.58, 42], [0.9, 12], [T, 0]],
        tip: [[0, 0], [0.24, 4], [hit, -4], [0.9, 0], [T, 0]],
        head: [[0, 0], [hit, -4], [T, 0]],
        headTurn: [[0, 0], [0.24, 14], [hit, -22], [0.58, -28], [0.9, -8], [T, 0]],
        y: [[0, 0], [0.22, -0.05], [hit, -0.07], [0.8, -0.04], [T, 0]],
        z: [[0, 0], [0.22, -0.05], [hit, 0.11], [0.58, 0.13], [0.9, 0.04], [T, 0]],
      },
      gun: [
        { t: 0.24, at: place([-0.13 * d.H, -0.15 * d.H, 0.3 * arm], [0.5, 0.8, 0.35], [-0.3, 0.1, 1]) },
        { t: 0.36, at: place([-0.08 * d.H, -0.06 * d.H, front], [0.55 * wide, 0.8, 0], [-0.2, 0.2, 1]) },
        { t: hit, at: place([0.0, 0.015 * d.H, far], [0.6 * wide, 0.4, -0.7], [-0.1, 0.9, 0.5]) },
        { t: 0.56, at: place([0.04 * d.H, 0.015 * d.H, far], [0.6 * wide, 0.3, -0.74], [-0.1, 0.95, 0.4]) },
        { t: 0.82, at: place([-0.05 * d.H, -0.1 * d.H, front], [0.55 * wide, 0.72, 0.3], [-0.25, 0.2, 1]) },
      ],
      shake: (t) => -3 * settle(t, hit, 5, 0.09),
      info: { melee: 'the stock of a long gun', hitTime: hit, targetZ: 0.11 * L + 0.74 * arm + 0.2, target: 'a standing head' },
    }));
  }
  return list;
}
