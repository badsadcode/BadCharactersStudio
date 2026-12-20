/**
 * The horde: sprinters, crawlers, and what happens to a player they catch.
 *
 * - ZombieSprint, ZombieSprintLeap: runs flat out, throws itself at you, lands on top of you.
 * - ZombieCrawl, ZombieCrawlOnto: hauls itself along on its arms, then up over the body.
 * - ZombieFeedDown → ZombieFeed (loop) → ZombieFeedUp: on its knees beside the body.
 * - ZombieFeedOver (loop): astride the body, at the throat.
 * - DeathDevoured → CorpseDevoured (loop): the player, dragged down, fighting, then not.
 *
 * Clips that follow each other share a frame. `info` says where the body lies in the zombie's frame.
 *
 * Most of these happen on the floor, where footClip (a body carried by its feet) doesn't fit, so they
 * use `floorClip`: every number of the pose (hips, trunk, ankles, knees, palms) is its own track, and
 * arms and legs are solved to meet them. A kneeling leg's knee rests exactly on the floor.
 */
import { worldPose, type Clip, type Pose } from './anim';
import { drift, footfalls, loose, quiver, settle, track, twitch, type Spring } from './alive';
import { frameMap } from './hold';
import { solveLeg } from './ik';
import { add, cross, DEG, dot, len, norm, qAxis, qChain, qFromTo, qMul, qNorm, qRotate, qx, qy, qz, scale, sub, type Quat, type V3 } from './math';
import { footClip, periodic, spline, type BodyKeys, type Keys } from './natural';
import { hangArm, neck, reachFor, type SurvivalCtx } from './zombies';

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const QI: Quat = [0, 0, 0, 1];
const nlerp = (a: Quat, b: Quat, w: number): Quat => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return qNorm([0, 1, 2, 3].map((i) => a[i] + (s * b[i] - a[i]) * w) as Quat);
};
const mix = (a: number, b: number, w: number) => a + (b - a) * w;

// ───────────────────────────────────────────────────────── poses on the floor

/** a palm in the world (x is always outward, for either side), where its fingers and thumb point, where the elbow goes */
export interface Palm {
  at: V3;
  fingers?: V3;
  thumb?: V3;
  elbow?: V3;
  /** 0…1: goes to the mouth instead, wherever that is */
  mouth?: number;
  /** 1: `at` is measured from the standing shoulders and moves with them; 0: it stays where it is in the world */
  own?: number;
  /** 1: a fist round a tool that runs along the thumb; the wrist finds its own turn about it */
  tool?: number;
}
/** an ankle in the world (x outward), the foot's pitch (+ heel up; 165 = lying on its top) and turn, and 0…1 kneeling on this knee */
export interface Ankle {
  at: V3;
  pitch?: number;
  yaw?: number;
  kneel?: number;
  /** 1: `at` is where the ankle would be with the foot flat and straight, and the foot turns and rolls on its ball */
  ball?: number;
  /** how far the knee has fallen outward (a limp leg on the floor), deg */
  splay?: number;
}
/** one moment. Anything left out just keeps moving between the keys that do mention it */
export interface FloorKey {
  t: number;
  /** hips: sideways, height above the floor, forward (m) */
  hips?: V3;
  pitch?: number;
  yaw?: number;
  roll?: number;
  spine?: number;
  chest?: number;
  spineYaw?: number;
  spineRoll?: number;
  neck?: number;
  head?: number;
  headYaw?: number;
  headRoll?: number;
  /** 1: feet on the floor hold the hips down to where the legs can reach them */
  plant?: number;
  /** 1: hands keep clear of their own shoulders */
  guard?: number;
  hL?: Palm;
  hR?: Palm;
  fL?: Ankle;
  fR?: Ankle;
}
export type Flat = Record<string, number>;

const flatten = (k: FloorKey): Flat => {
  const out: Flat = {};
  const walk = (o: object, path: string) => {
    for (const [n, v] of Object.entries(o)) {
      if (n === 't' || v === undefined) continue;
      if (typeof v === 'number') out[path + n] = v;
      else walk(v as object, `${path}${n}.`);
    }
  };
  walk(k, '');
  return out;
};

interface Floor {
  /** build the pose for one set of numbers */
  pose: (f: Flat) => Pose;
  clip: (name: string, T: number, keys: FloorKey[], extra?: Partial<Clip>, tweak?: (f: Flat, t: number) => void, easeElbows?: boolean) => Clip;
  mouth: (p: Pose) => V3;
  knee: number;
  thigh: number;
  shin: number;
}

export function floorKit(ctx: SurvivalCtx): Floor {
  const { sk } = ctx;
  const d = sk.dims;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  const restHipY = W('Hips')[1];
  const thigh = len(sub(W('LeftLowerLeg'), W('LeftUpperLeg')));
  const shin = len(sub(W('LeftFoot'), W('LeftLowerLeg')));
  const knee = Math.max(d.kneeR, 0.02 * d.H);
  const headY = W('Head')[1];
  const mouthAt: V3 = [0, d.chinY + 0.2 * d.headH - headY, (d.headCZ ?? 0) - W('Head')[2] + d.headHD];
  const mouth = (p: Pose): V3 => {
    const w = worldPose(sk, p);
    return add(w.pos[sk.index.Head], qRotate(w.rot[sk.index.Head], mouthAt));
  };
  const toe = sub(W('LeftToes'), W('LeftFoot'));
  /** an ankle comes up if its toes would go through the floor */
  const clear = (A: V3, foot: Quat): V3 => [A[0], Math.max(A[1], W('LeftToes')[1] - qRotate(foot, toe)[1]), A[2]];
  const pose = (f: Flat): Pose => {
    const g = (n: string, or = 0) => f[n] ?? or;
    const rot: Record<string, Quat> = {
      Hips: qChain(qy(g('yaw') * DEG), qx(g('pitch') * DEG), qz(g('roll') * DEG)),
      Spine: qChain(qy(0.6 * g('spineYaw') * DEG), qx(g('spine') * DEG), qz(0.6 * g('spineRoll') * DEG)),
      Chest: qChain(qy(0.4 * g('spineYaw') * DEG), qx(g('chest') * DEG), qz(0.4 * g('spineRoll') * DEG)),
      Neck: qx(g('neck') * DEG),
      Head: qChain(qy(g('headYaw') * DEG), qx(g('head') * DEG), qz(g('headRoll') * DEG)),
    };
    const p: Pose = { rot, hips: [g('hips.0'), g('hips.1') - restHipY, g('hips.2')] };
    const legs = ([1, -1] as const).map((s) => {
      const F = s > 0 ? 'fL.' : 'fR.';
      const yaw = g(`${F}yaw`);
      const pitch = g(`${F}pitch`);
      const turn = qMul(qy(yaw * DEG), qx(pitch * DEG));
      const sole: V3 = [s * toe[0], toe[1], toe[2]];
      const onBall = scale(sub(sole, qRotate(turn, sole)), g(`${F}ball`));
      const A = clear(add([s * g(`${F}at.0`), g(`${F}at.1`), g(`${F}at.2`)], onBall), turn);
      // where this knee rests: a shin's length ahead of the ankle, the way the foot is turned
      const run = Math.sqrt(Math.max(0, shin * shin - (knee - A[1]) ** 2));
      const spot: V3 = [A[0] + Math.sin(yaw * DEG) * run, knee, A[2] + Math.cos(yaw * DEG) * run];
      return { s, S: s > 0 ? 'Left' : 'Right', A, spot, yaw, kneel: Math.max(0, Math.min(1, g(`${F}kneel`))), splay: g(`${F}splay`), pitch };
    });
    // a kneeling thigh stands on its knee: that sets how high the hips are
    let wp = worldPose(sk, p);
    const k = Math.max(legs[0].kneel, legs[1].kneel);
    if (k > 0) {
      // (the knee that holds them highest wins, smoothly: hips too low would push the other one out sideways)
      let need = 0;
      let total = 0;
      for (const l of legs) {
        if (l.kneel <= 0) continue;
        const H = wp.pos[sk.index[`${l.S}UpperLeg`]];
        const off = Math.min(0.95 * thigh, Math.hypot(H[0] - l.spot[0], H[2] - l.spot[2]));
        const high = knee + Math.sqrt(thigh * thigh - off * off) - H[1];
        const say = l.kneel ** 4 * Math.exp(high / (0.015 * ctx.legLen));
        need += say * high;
        total += say;
      }
      p.hips = [p.hips[0], p.hips[1] + (k * need) / total, p.hips[2]];
      wp = worldPose(sk, p);
    }
    const kneelOn = (l: (typeof legs)[number], H: V3, foot: Quat) => {
      // the kneeling leg: thigh to its knee spot, shin back to the ankle
      const drop = Math.max(-thigh, Math.min(thigh, H[1] - knee));
      const out: V3 = [l.spot[0] - H[0], 0, l.spot[2] - H[2]];
      const far = Math.sqrt(thigh * thigh - drop * drop);
      const ol = Math.max(1e-6, Math.hypot(out[0], out[2]));
      const u = norm([(out[0] / ol) * far, -drop, (out[2] / ol) * far]);
      const K = add(H, scale(u, thigh));
      const v = norm(sub(l.A, K));
      // only as far as the shin really fits between that knee and the ankle (on the way down it doesn't yet)
      const fit = l.kneel * Math.max(0, 1 - Math.abs(len(sub(l.A, K)) / shin - 1) / 0.15) ** 2;
      const c = cross(u, v);
      const hw = len(c) > 1e-5 ? norm(c) : ([1, 0, 0] as V3);
      const ru = norm(sub(W(`${l.S}LowerLeg`), W(`${l.S}UpperLeg`)));
      const rl = norm(sub(W(`${l.S}Foot`), W(`${l.S}LowerLeg`)));
      const hinge = (a: V3): V3 => norm(sub([1, 0, 0], scale(a, a[0])));
      const up = frameMap(ru, hinge(ru), u, hw);
      const lo = frameMap(rl, hinge(rl), v, hw);
      const own: [string, Quat][] = [
        ['UpperLeg', qMul(inv(wp.rot[sk.index.Hips]), up)],
        ['LowerLeg', qMul(inv(up), lo)],
        ['Foot', qMul(inv(lo), foot)],
      ];
      for (const [b, q] of own) rot[`${l.S}${b}`] = nlerp(rot[`${l.S}${b}`], q, fit);
    };
    const plant = g('plant');
    if (plant > 0) {
      // (a foot that is lifting lets go of them gradually)
      let over = 0;
      for (const l of legs) {
        if (l.kneel > 0) continue;
        const H = wp.pos[sk.index[`${l.S}UpperLeg`]];
        const reach = 0.998 * (thigh + shin);
        const flat = Math.min(0.9 * reach, Math.hypot(l.A[0] - H[0], l.A[2] - H[2]));
        const off = Math.max(0, l.A[1] - clear([0, 0, 0], qMul(qy(l.yaw * DEG), qx(l.pitch * DEG)))[1] - 0.001);
        const low = Math.max(0, l.A[1] - Math.max(W('LeftFoot')[1], l.A[1] - off));
        over = Math.max(over, H[1] - (l.A[1] + Math.sqrt(reach * reach - flat * flat)) - 5 * low);
      }
      if (over > 0) {
        p.hips = [p.hips[0], p.hips[1] - plant * over, p.hips[2]];
        wp = worldPose(sk, p);
      }
    }
    for (const l of legs) {
      const foot = qMul(qy(l.yaw * DEG), qx(l.pitch * DEG));
      // a limp leg rolls outward about the line from hip to ankle, foot and all
      const H = wp.pos[sk.index[`${l.S}UpperLeg`]];
      const roll = qAxis(norm(sub(l.A, H)), -l.s * l.splay * (1 - l.kneel) * DEG);
      if (l.splay) l.A = clear(l.A, qMul(roll, foot));
      solveLeg(sk, p, l.s, l.A, foot, rot);
      if (l.splay && l.kneel < 1) {
        const P = wp.rot[sk.index.Hips];
        rot[`${l.S}UpperLeg`] = qMul(inv(P), qMul(roll, qMul(P, rot[`${l.S}UpperLeg`])));
      }
      if (l.kneel > 0) kneelOn(l, H, foot);
      // a knee that would go through the floor slides outward along it instead
      const P = wp.rot[sk.index.Hips];
      const up0 = rot[`${l.S}UpperLeg`];
      const low = qRotate(qMul(P, up0), sub(W(`${l.S}LowerLeg`), W(`${l.S}UpperLeg`)));
      const floor = 0.3 * knee;
      if (H[1] + low[1] < floor) {
        const axis = norm(add(low, qRotate(qMul(qMul(P, up0), rot[`${l.S}LowerLeg`]), sub(W(`${l.S}Foot`), W(`${l.S}LowerLeg`)))));
        const turned = (a: number) => qAxis(axis, -l.s * a);
        let [a0, a1] = [0, Math.PI / 2];
        for (let i = 0; i < 16; i++) {
          const a = (a0 + a1) / 2;
          if (H[1] + qRotate(turned(a), low)[1] < floor) a0 = a;
          else a1 = a;
        }
        // (the foot stays as it was)
        const shinWas = qMul(qMul(P, up0), rot[`${l.S}LowerLeg`]);
        const footWas = qMul(shinWas, rot[`${l.S}Foot`]);
        rot[`${l.S}UpperLeg`] = qMul(inv(P), qMul(turned(a1), qMul(P, up0)));
        rot[`${l.S}Foot`] = qMul(inv(qMul(turned(a1), shinWas)), footWas);
      }
    }
    const m = mouth(p);
    const now = worldPose(sk, p);
    const [sL, sR] = [now.pos[sk.index.LeftUpperArm], now.pos[sk.index.RightUpperArm]];
    const moved = sub(scale(add(sL, sR), 0.5), [0, W('LeftUpperArm')[1], W('LeftUpperArm')[2]]);
    reachFor(
      ctx,
      p,
      ([1, -1] as const).map((s) => {
        const H = s > 0 ? 'hL.' : 'hR.';
        const v = (n: string, or: V3): V3 => [s * g(`${H}${n}.0`, or[0]), g(`${H}${n}.1`, or[1]), g(`${H}${n}.2`, or[2])];
        const w = g(`${H}mouth`);
        let at = add(v('at', [0.2, 0.5, 0.2]), scale(moved, g(`${H}own`)));
        if (f.guard) {
          // a hand can't go through its own shoulder: it goes round the front of it
          const from = s > 0 ? sL : sR;
          const o = scale(sub(at, from), 1 / (0.5 * ctx.reach));
          const near = 1 - dot(o, o);
          if (near > 0) at = add(at, scale(qRotate(now.rot[sk.index.UpperChest], norm([0.3 * s, -0.15, 1])), 0.5 * ctx.reach * 1.1 * near));
        }
        const toMouth: V3 = [m[0] + s * 0.55 * d.handLen, m[1] - 0.5 * d.handLen, m[2] + 0.1 * d.handLen];
        const e = v('elbow', [0.6, -0.6, -0.3]);
        return {
          w: 1,
          grip: {
            side: s,
            world: true,
            keep: g(`${H}tool`) < 0.5,
            at: [0, 1, 2].map((i) => mix(at[i], toMouth[i], w)) as V3,
            axis: norm(v('thumb', [-1, 0.2, 0])),
            fingers: norm(v('fingers', [0, -0.4, 1])),
            // solveArm mirrors the elbow itself
            elbow: [s * e[0], e[1], e[2]] as V3,
          },
        };
      }),
    );
    return p;
  };
  const clip: Floor['clip'] = (name, T, keys, extra = {}, tweak, easeElbows) => {
    const tracks: Record<string, Keys> = {};
    if (easeElbows)
      keys = keys.map((k) => {
        const own = (h?: Palm) => (h?.at && h.own === undefined ? { ...h, own: 0 } : h);
        return { ...k, ...(k.hL ? { hL: own(k.hL) } : {}), ...(k.hR ? { hR: own(k.hR) } : {}), guard: 1 };
      });
    for (const k of keys) for (const [n, v] of Object.entries(flatten(k))) (tracks[n] ??= []).push([k.t, v]);
    const fns = Object.entries(tracks).map(([n, k]) => [n, k.length < 2 ? () => k[0][1] : extra.loop ? periodic([...k, [T, k[0][1]]], T) : (t: number) => spline(k, t)] as const);
    // how each hand is turned, as a rotation: blending its fingers and thumb separately can carry one
    // straight through the other, and the hand flips over
    const turns = easeElbows
      ? (['hL', 'hR'] as const).map((h) => {
          const q: [number, Quat][] = [];
          let fingers: V3 = [0, -0.4, 1];
          let thumb: V3 = [-1, 0.2, 0];
          for (const k of keys) {
            const p = k[h];
            if (!p?.fingers && !p?.thumb) continue;
            fingers = p.fingers ?? fingers;
            thumb = p.thumb ?? thumb;
            let x = frameMap([0, 0, 1], [0, 1, 0], norm(thumb), fingers);
            const last = q[q.length - 1]?.[1];
            if (last && last[0] * x[0] + last[1] * x[1] + last[2] * x[2] + last[3] * x[3] < 0) x = [-x[0], -x[1], -x[2], -x[3]];
            q.push([k.t, x]);
          }
          return q.length > 1 ? { h, of: [0, 1, 2, 3].map((c) => q.map(([t, x]) => [t, x[c]]) as Keys) } : undefined;
        })
      : [];
    const at = (t: number): Flat => {
      const f: Flat = {};
      for (const [n, fn] of fns) f[n] = fn(t);
      for (const k of turns) {
        if (!k) continue;
        const q = qNorm(k.of.map((c) => spline(c, t)) as Quat);
        qRotate(q, [0, 0, 1]).forEach((v, a) => (f[`${k.h}.thumb.${a}`] = v));
        qRotate(q, [0, 1, 0]).forEach((v, a) => (f[`${k.h}.fingers.${a}`] = v));
      }
      tweak?.(f, t);
      return f;
    };
    // A hand that sweeps past its own shoulder has no clear side for the elbow, which then flips over in
    // one frame. So the elbow is followed as an angle round the arm, in a frame carried along with the arm
    // (it never degenerates), trusting the moments when its side is clear and gliding between them.
    const N = Math.max(8, Math.round(T * 60));
    let table: V3[][] | undefined;
    const elbows = () => {
      const seen = Array.from({ length: N + 1 }, (_, i) => {
        const f = at((i / N) * T);
        return { f, w: worldPose(sk, pose(f)) };
      });
      return ([1, -1] as const).map((s) => {
        const S = s > 0 ? 'Left' : 'Right';
        const H = s > 0 ? 'hL' : 'hR';
        const ax: V3[] = [];
        const ref: V3[] = [];
        const marks: Keys = [];
        seen.forEach(({ f, w }, i) => {
          const arm = sub(w.pos[sk.index[`${S}Hand`]], w.pos[sk.index[`${S}UpperArm`]]);
          const a = norm(arm);
          const start = i ? qRotate(qFromTo(ax[i - 1], a), ref[i - 1]) : cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
          ax.push(a);
          ref.push(norm(sub(start, scale(a, dot(start, a)))));
          const want = norm([0, 1, 2].map((k) => f[`${H}.elbow.${k}`] ?? [0.6, -0.6, -0.3][k]) as V3);
          const hint: V3 = [s * want[0], want[1], want[2]];
          const side = sub(hint, scale(a, dot(hint, a)));
          if (i && i < N && (len(side) < 0.45 || len(arm) < 0.35 * ctx.reach)) return;
          let angle = Math.atan2(dot(cross(a, ref[i]), side), dot(ref[i], side));
          const last = marks.length ? marks[marks.length - 1][1] : angle;
          angle += 2 * Math.PI * Math.round((last - angle) / (2 * Math.PI));
          marks.push([i, angle]);
        });
        const line = (x: number) => {
          let k = 0;
          while (k < marks.length - 2 && x > marks[k + 1][0]) k++;
          const [p, q] = [marks[k], marks[Math.min(k + 1, marks.length - 1)]];
          return q[0] === p[0] ? p[1] : mix(p[1], q[1], Math.max(0, Math.min(1, (x - p[0]) / (q[0] - p[0]))));
        };
        const R = 4;
        return ax.map((a, i) => {
          let sum = 0;
          let total = 0;
          for (let j = -2 * R; j <= 2 * R; j++) {
            const g = Math.exp(-(j * j) / (2 * R * R));
            sum += g * line(Math.max(0, Math.min(N, i + j)));
            total += g;
          }
          const v = add(scale(ref[i], Math.cos(sum / total)), scale(cross(a, ref[i]), Math.sin(sum / total)));
          return [s * v[0], v[1], v[2]] as V3;
        });
      });
    };
    return {
      name,
      duration: T,
      loop: false,
      ...extra,
      sample: (t) => {
        const f = at(t);
        if (easeElbows) {
          table ??= elbows();
          const x = Math.max(0, Math.min(1, t / T)) * N;
          const i = Math.min(N - 1, Math.floor(x));
          (['hL', 'hR'] as const).forEach((h, k) => [0, 1, 2].forEach((a) => (f[`${h}.elbow.${a}`] = mix(table![k][i][a], table![k][i + 1][a], x - i))));
        }
        return pose(f);
      },
    };
  };
  return { pose, clip, mouth, knee, thigh, shin };
}

/** make a one-shot start exactly in clip `a`'s first frame and end in `b`'s (moved by its travel) */
export function bridge(c: Clip, a?: Clip, b?: Clip, E = 0.22): Clip {
  let ends: { w: (t: number) => number; to: Pose; mine: Pose; move: V3 }[] | undefined;
  return {
    ...c,
    sample: (t) => {
      const p = c.sample(t);
      if (t > E && t < c.duration - E) return p;
      ends ??= [
        ...(a ? [{ w: (x: number) => 1 - x / E, to: a.sample(0), mine: c.sample(0), move: [0, 0, 0] as V3 }] : []),
        ...(b ? [{ w: (x: number) => 1 - (c.duration - x) / E, to: b.sample(0), mine: c.sample(c.duration), move: (c.travel ?? [0, 0, 0]) as V3 }] : []),
      ];
      const rot = { ...p.rot };
      let hips = p.hips;
      for (const e of ends) {
        const w = Math.max(0, Math.min(1, e.w(t)));
        if (w <= 0) continue;
        const k = w * w * (3 - 2 * w);
        for (const n of new Set([...Object.keys(rot), ...Object.keys(e.to.rot)]))
          rot[n] = qNorm(qMul(nlerp(QI, qMul(e.to.rot[n] ?? QI, inv(e.mine.rot[n] ?? QI)), k), rot[n] ?? QI));
        hips = [0, 1, 2].map((i) => hips[i] + (e.to.hips[i] + e.move[i] - e.mine.hips[i]) * k) as V3;
      }
      return { ...p, rot, hips };
    },
  };
}

/** reads the hands and feet of a pose back as keys */
export function measurer(ctx: SurvivalCtx) {
  const { sk } = ctx;
  const d = sk.dims;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  return (p: Pose): Pick<FloorKey, 'hips' | 'hL' | 'hR' | 'fL' | 'fR'> => {
    const w = worldPose(sk, p);
    const hand = (s: 1 | -1): Palm => {
      const S = s > 0 ? 'Left' : 'Right';
      const q = w.rot[sk.index[`${S}Hand`]];
      const f = qRotate(q, norm([d.armDir[0] * s, d.armDir[1], 0]));
      const th = qRotate(q, [0, 0, 1]);
      const at = add(w.pos[sk.index[`${S}Hand`]], scale(f, 0.4 * d.handLen));
      const A = w.pos[sk.index[`${S}UpperArm`]];
      const ax = norm(sub(w.pos[sk.index[`${S}Hand`]], A));
      const e0 = sub(w.pos[sk.index[`${S}LowerArm`]], A);
      const e = norm(sub(e0, scale(ax, dot(e0, ax))));
      const m = (v: V3): V3 => [s * v[0], v[1], v[2]];
      return { at: m(at), fingers: m(f), thumb: m(th), elbow: m(e), mouth: 0 };
    };
    const foot = (s: 1 | -1): Ankle => {
      const i = sk.index[s > 0 ? 'LeftFoot' : 'RightFoot'];
      const z = qRotate(w.rot[i], [0, 0, 1]);
      // a foot on its top is pitched past 90°
      const over = qRotate(w.rot[i], [0, 1, 0])[1] < 0;
      const p0 = Math.asin(Math.max(-1, Math.min(1, -z[1]))) / DEG;
      return { at: [s * w.pos[i][0], w.pos[i][1], w.pos[i][2]], pitch: over ? 180 - p0 : p0, yaw: (over ? Math.atan2(-z[0], -z[2]) : Math.atan2(z[0], z[2])) / DEG, kneel: 0 };
    };
    return { hips: [p.hips[0], p.hips[1] + W('Hips')[1], p.hips[2]], hL: hand(1), hR: hand(-1), fL: foot(1), fR: foot(-1) };
  };
}

export function hordeClips(ctx: SurvivalCtx, idle: Clip): Clip[] {
  const { sk, reach } = ctx;
  const d = sk.dims;
  const L = ctx.legLen;
  const W = (n: string) => sk.bones[sk.index[n]].world;
  const kit = floorKit(ctx);
  const { knee, thigh, shin, mouth } = kit;
  const thick = Math.max(d.hipHD, d.chestHD) * 0.95;
  const handH = d.handHT * 0.6;
  const ankleX = W('LeftFoot')[0];
  const lowAnkle = 0.8 * knee;
  const out: Clip[] = [];

  const measure = measurer(ctx);
  const shift = (k: ReturnType<typeof measure>, z: number): ReturnType<typeof measure> => {
    const m = <T extends { at: V3 }>(h: T): T => ({ ...h, at: [h.at[0], h.at[1], h.at[2] + z] as V3 });
    return { hips: [k.hips![0], k.hips![1], k.hips![2] + z], hL: m(k.hL!), hR: m(k.hR!), fL: m(k.fL!), fR: m(k.fR!) };
  };
  /** the trunk of ZombieIdle's first frame, near enough (bridge does the rest) */
  const slouch = { pitch: 5, yaw: 4, roll: 4, spine: 13, chest: 9, spineYaw: 5, spineRoll: -6, neck: 9, head: -4, headYaw: -6, headRoll: 13 };
  const headSpring = (amount: Spring['amount']): Spring[] => [{ bone: 'Head', hz: 1.9, damp: 0.36, amount }];
  const armSprings = (amount: Spring['amount']): Spring[] => [
    { bone: 'LeftUpperArm', hz: 1.9, damp: 0.24, amount },
    { bone: 'LeftLowerArm', hz: 2.4, damp: 0.22, amount },
    { bone: 'LeftHand', hz: 3, damp: 0.25, amount },
    { bone: 'RightUpperArm', hz: 1.7, damp: 0.22, amount },
    { bone: 'RightLowerArm', hz: 2.2, damp: 0.2, amount },
    { bone: 'RightHand', hz: 2.8, damp: 0.25, amount },
  ];

  // ───────────────────────────────────────────────────────── ZombieSprint
  // flat out, with nothing held back and nothing looked after: the chest is thrown ahead of the feet,
  // the face never leaves you, one arm claws forward, the other just gets dragged along
  const V = 4.1 * L;
  {
    const T = 1.24;
    const stance = 0.185;
    const feet = {
      L: footfalls(T, V, [
        { at: 0, off: stance, z: 0.31 * L, yaw: 6, lift: 0.27 * L, strike: -4, push: 52, carry: 62, x: -0.01 },
        { at: 0.63, off: 0.63 + stance, z: 0.27 * L, yaw: 11, lift: 0.22 * L, strike: 3, push: 56, carry: 68, x: 0.012 },
      ]),
      // the bad leg: shorter, flatter, kicked out to the side
      R: footfalls(T, V, [
        { at: 0.3, off: 0.3 + stance - 0.02, z: 0.23 * L, yaw: -20, lift: 0.19 * L, strike: 8, push: 48, carry: 54, x: 0.03 },
        { at: 0.94, off: 0.94 + stance - 0.01, z: 0.27 * L, yaw: -13, lift: 0.23 * L, strike: 4, push: 52, carry: 60, x: 0.015 },
      ]),
    };
    // +1 over the left foot, −1 over the right
    const w = track([[0, 0.3], [0.1, 1], [0.24, 0.2], [0.4, -1.2], [0.56, -0.2], [0.73, 0.9], [0.87, 0.1], [1.04, -1], [1.18, -0.1], [T, 0.3]], T);
    // the body drops onto each foot and is thrown up off it
    const bob = track([[0, 0.45], [0.09, 0], [0.245, 1], [0.39, -0.35], [0.56, 0.95], [0.72, 0.05], [0.88, 1.05], [1.03, -0.1], [1.18, 0.9], [T, 0.45]], T);
    const n = drift(T, 17, 1, 2);
    const body: BodyKeys = {
      hx: (t) => 0.018 * L * w(t),
      hy: (t) => -0.115 * L + 0.07 * L * bob(t),
      hz: (t) => 0.015 * L * n(t + 0.3),
      hPitch: (t) => 15 + 3 * bob(t - 0.05),
      hYaw: (t) => 13 * w(t + 0.14),
      hRoll: (t) => 5 * w(t),
      spine: (t) => 15 - 5 * bob(t - 0.06),
      chest: () => 8,
      spineYaw: (t) => -5 - 21 * w(t + 0.1),
      spineRoll: (t) => -4 - 8 * w(t - 0.05),
      head: (t) => -20 + 5 * bob(t - 0.09),
      headYaw: (t) => 5 + 9 * w(t + 0.08),
      headRoll: (t) => 9 + 6 * w(t - 0.1),
      autoHips: { bend: () => 0.012 * L, ease: 0.07 },
    };
    const raw = footClip(ctx, 'ZombieSprint', T, body, feet, { loop: true, info: { zombie: 'yes', inPlace: 'like Run: the game moves the character', speed: V } }, (pose, t) => {
      neck(pose, -13, 0, 3);
      const s = w(t + 0.12);
      // the left reaches for you, clawing; the right is thrown about behind
      hangArm(ctx, pose, 1, { x: 0.42, y: -0.28 + 0.2 * s, z: 0.95, e: 16 + 18 * s });
      hangArm(ctx, pose, -1, { x: 0.42, y: -0.8, z: -0.62 + 0.6 * s, e: 30 + 22 * s });
    });
    out.push(loose(sk, raw, [...headSpring(0.45), ...armSprings(0.75)]));
  }
  const sprint = out[0];

  // ───────────────────────────────────────────────────────── the shape of a meal
  /** mostly upright (0) to face down in it (1) */
  const bow = (l: number, over: boolean) => ({
    pitch: over ? mix(38, 78, l) : mix(12, 58, l),
    spine: over ? mix(0, 26, l) : mix(14, 40, l),
    chest: over ? mix(0, 20, l) : mix(8, 26, l),
    neck: over ? mix(-18, 12, l) : mix(0, 14, l),
    head: over ? mix(-22, 8, l) : mix(-4, 8, l),
  });
  /** how far it has to bow for its teeth to get down to `y`, whatever its proportions */
  const bowTo = (y: number, base: FloorKey, over: boolean) => {
    let lo = 0;
    let hi = 1.15;
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      if (mouth(kit.pose(flatten({ ...base, ...bow(m, over) })))[1] > y) lo = m;
      else hi = m;
    }
    return lo;
  };
  const idleAt = measure(idle.sample(0));

  // on its knees, sitting back toward its heels, the body across in front
  const kneelFeet = {
    fL: { at: [idleAt.fL!.at[0] + 0.02 * L, lowAnkle, idleAt.fL!.at[2] - 0.12 * L] as V3, pitch: 164, yaw: 10, kneel: 1 },
    fR: { at: [idleAt.fR!.at[0] + 0.02 * L, lowAnkle, idleAt.fR!.at[2] - 0.04 * L] as V3, pitch: 164, yaw: -16, kneel: 1 },
  };
  const kneeZ = Math.max(kneelFeet.fL.at[2], kneelFeet.fR.at[2]) + shin;
  const kneelHips: V3 = [0.01 * L, 0.6 * L, kneeZ - 0.74 * thigh];
  const FOOD = 1.45 * thick;
  const feedBase: FloorKey = { t: 0, hips: kneelHips, yaw: 0, roll: 0, spineYaw: 0, spineRoll: 0, headYaw: 0, headRoll: 0, ...kneelFeet, hL: { at: [0.2, 0.4, 0.4] }, hR: { at: [0.2, 0.4, 0.4] } };
  const down = bowTo(FOOD + 0.02 * L, feedBase, false);
  const foodZ = mouth(kit.pose(flatten({ ...feedBase, ...bow(down, false) })))[2];
  /** hands in it, either side of the face */
  const dig = (x: number, y = 0, z = 0): Palm => ({ at: [0.5 * d.headHW + x * L, FOOD + y * L, foodZ + z * L], fingers: [-0.35, -0.75, 0.6], thumb: [-0.9, 0.3, 0], elbow: [1, 0.1, -0.3], mouth: 0 });
  const feedStart = { hips: kneelHips, yaw: 3, roll: 2, spineYaw: -4, spineRoll: 3, ...bow(down, false), headYaw: -8, headRoll: 12, ...kneelFeet, hL: dig(0.07, 0.01, -0.02), hR: dig(0.09, 0, 0.05) };

  // ───────────────────────────────────────────────────────── ZombieFeed
  // worries at it, tears a piece away, chews with both hands at its mouth, digs about for more
  {
    const T = 7.2;
    const n = drift(T, 61, 1, 5);
    const m = drift(T, 67, 1, 6);
    const phase = track([[0, 0], [0.5, 3], [0.8, 7.2], [1.25, 11], [1.6, 16.6], [T, 16.6]]);
    const force = track([[0, 0], [0.35, 0.7], [0.9, 0.5], [1.4, 1], [1.62, 0], [5.9, 0], [6.4, 0.5], [7, 0.2], [T, 0]]);
    const shake = (t: number) => Math.sin(phase(t)) * force(t);
    const up = 0.3 * down;
    const c = kit.clip(
      'ZombieFeed',
      T,
      [
        { t: 0, ...feedStart },
        { t: 1.1, ...bow(down * 0.97, false), headRoll: 18, headYaw: 6, spineYaw: 5, hL: dig(0.05, -0.01, 0.01), hR: dig(0.07, 0.01, 0.02) },
        // braces, pulls…
        { t: 1.62, ...bow(down * 0.9, false), headRoll: 8, headYaw: 10, spineYaw: 8, yaw: 4, hL: dig(0.07, -0.02, 0.02), hR: dig(0.08, 0.01, 0) },
        // …and it gives
        { t: 1.92, ...bow(up * 0.75, false), head: -24, headYaw: -14, headRoll: -8, spineYaw: -10, spineRoll: -4, yaw: -2, hips: [kneelHips[0] + 0.02 * L, kneelHips[1], kneelHips[2] - 0.05 * L], hL: { mouth: 0.75 }, hR: { mouth: 0.9 } } as FloorKey,
        { t: 2.35, ...bow(up * 1.35, false), head: 6, headYaw: -6, headRoll: 4, spineYaw: -5, spineRoll: 0, hL: { mouth: 1 }, hR: { mouth: 1 } } as FloorKey,
        { t: 3.5, ...bow(up * 1.1, false), head: -2, headYaw: 8, headRoll: 10, spineYaw: 3, hL: { mouth: 1 }, hR: { mouth: 0.95 } } as FloorKey,
        // the left goes back in while it's still chewing
        { t: 4.2, ...bow(mix(up, down, 0.35), false), headYaw: 14, headRoll: 5, spineYaw: 10, spineRoll: 5, hL: dig(0.1, 0.02, 0.06), hR: { mouth: 0.85 } } as FloorKey,
        { t: 4.75, ...bow(mix(up, down, 0.55), false), headYaw: 4, spineYaw: 14, spineRoll: 8, hips: [kneelHips[0] - 0.015 * L, kneelHips[1], kneelHips[2] + 0.02 * L], hL: dig(0.02, -0.03, 0.12), hR: dig(0.16, 0.06, 0) },
        { t: 5.2, ...bow(mix(up, down, 0.5), false), headYaw: -6, headRoll: 2, spineYaw: -6, spineRoll: -2, hL: dig(0.08, 0.09, -0.06), hR: dig(0.1, 0.02, 0.06) },
        { t: 6.1, ...bow(down * 0.95, false), headYaw: -12, headRoll: 16, spineYaw: -8, hL: dig(0.06, 0, 0), hR: dig(0.08, 0, 0.03) },
      ],
      { loop: true, info: { zombie: 'yes', foodZ, foodY: FOOD, place: 'the body lies across in front, at foodZ' } },
      (f, t) => {
        f.headYaw += 15 * shake(t) + 2 * m(t);
        f.headRoll += -7 * shake(t - 0.03) + 2 * n(t + 2);
        f.spineYaw += -5 * shake(t - 0.05);
        f['hips.0'] += 0.008 * L * n(t);
        f.roll += 1.5 * n(t);
        f.spine += 1.5 * m(t + 1);
        // chewing: quick, uneven, stops to swallow
        const chew = track([[0, 0], [2.1, 0], [2.4, 1], [3.1, 0.8], [3.3, 0.2], [3.55, 0.9], [4.3, 0.7], [4.7, 0], [T, 0]])(t);
        f.head += 4.5 * chew * Math.sin(12.5 * t + 1.2 * n(t));
        // the pull comes up through the arms
        const tug = twitch(t, 1.28, 0.3) + 0.8 * twitch(t, 4.95, 0.35);
        f.spine -= 5 * tug;
        f['hR.at.1'] += 0.02 * L * tug;
      },
    );
    out.push(loose(sk, c, headSpring(0.35)));
  }
  const feed = out[1];

  // ───────────────────────────────────────────────────────── ZombieFeedDown
  // the legs just stop holding it: one knee, then the other, then it falls forward onto its hands
  {
    const T = 2.1;
    const drop = (f: Ankle, i: Ankle, t: number, side: number): FloorKey[] => {
      const n = side > 0 ? 'fL' : 'fR';
      const key = (tt: number, a: Partial<Ankle>) => ({ t: tt, [n]: a }) as unknown as FloorKey;
      const ball = 0.75 * (W('LeftToes')[2] - W('LeftFoot')[2]);
      return [key(0.12, { pitch: i.pitch, at: i.at }), key(t - 0.34, { kneel: 0 }), key(t - 0.04, { pitch: 72, at: [i.at[0], W('LeftToes')[1] + ball, i.at[2] + 0.3 * ball] }), key(t, { kneel: 1 }), key(t + 0.3, { pitch: f.pitch, yaw: f.yaw, at: f.at })];
    };
    const keys: FloorKey[] = [
      { t: 0, ...slouch, ...idleAt },
      { t: 0.25, hips: [0.05 * L, 0.93 * L, 0.02 * L], pitch: 8, spine: 18, head: 8, headYaw: 0 },
      ...drop(kneelFeet.fR, idleAt.fR!, 0.6, -1),
      ...drop(kneelFeet.fL, idleAt.fL!, 0.76, 1),
      { t: 0.6, pitch: 4, roll: -7, spine: 14, chest: 6, spineRoll: 9, neck: -4, head: -6, headRoll: 2 },
      { t: 0.76, hips: [0, 0.6 * L, kneelHips[2] + 0.1 * L], pitch: 10, roll: 2, spine: 26, spineRoll: 2, neck: 14, head: 10 },
      { t: 0.8, hL: { ...idleAt.hL!, at: [0.2 * L + d.shoulderX * 0.6, 0.62 * L, 0.45 * L] }, hR: { ...idleAt.hR!, at: [0.2 * L + d.shoulderX * 0.6, 0.6 * L, 0.5 * L] } },
      { t: 1.18, ...bow(down * 0.72, false), spineRoll: 4, yaw: 6, headYaw: 4, headRoll: 6, hL: dig(0.16, 0.02, 0), hR: dig(0.14, 0, 0.05) },
      { t: 1.34, hL: dig(0.14, -0.02, 0), hR: dig(0.13, -0.02, 0.05) },
      { t: T, ...feedStart },
    ];
    const c = kit.clip('ZombieFeedDown', T, dedupe(keys), { info: { zombie: 'yes', foodZ, foodY: FOOD, kneesDown: 0.76, biteTime: T } }, (f, t) => {
      f.spine += 5 * settle(t, 0.76, 2.6, 0.18);
      f.head += 9 * settle(t, 0.78, 2.4, 0.2);
    });
    out.push(bridge(loose(sk, c, headSpring(0.5)), idle, feed));
  }

  // ───────────────────────────────────────────────────────── ZombieFeedUp
  // something moved. The head comes up first and stays there; then the rest of it follows
  {
    const T = 3.4;
    const D = 0.34 * L;
    const end = shift(idleAt, D);
    const q = quiver(T, 71, 1);
    const keys: FloorKey[] = [
      { t: 0, ...feedStart },
      { t: 0.28, ...bow(down * 0.72, false), head: -20, headYaw: -4 },
      // stares
      { t: 0.62, ...bow(down * 0.5, false), neck: -16, head: -26, headYaw: 5, headRoll: 2, hL: dig(0.1, 0, -0.04), hR: dig(0.1, 0, 0.02) },
      { t: 1.15, ...bow(down * 0.47, false), neck: -16, head: -27, headYaw: 3, headRoll: 15, spineYaw: 2 },
      // the right foot comes through; it leans on that knee
      { t: 1.2, fR: { ...kneelFeet.fR }, fL: { ...kneelFeet.fL }, hips: kneelHips, hR: dig(0.12, 0, 0) },
      { t: 1.46, fR: { at: [kneelFeet.fR.at[0] + 0.05 * L, 0.2 * L, 0.5 * (kneelFeet.fR.at[2] + end.fR!.at[2])], pitch: 62, yaw: -24, kneel: 0 }, hips: [0.05 * L, 0.6 * L, kneelHips[2] + 0.1 * L], pitch: 26, roll: 7 },
      { t: 1.72, fR: { at: end.fR!.at, pitch: 0, yaw: end.fR!.yaw, kneel: 0 }, hips: [0.03 * L, 0.62 * L, D - 0.14 * L], pitch: 34, spine: 30, chest: 12, roll: 2, hL: dig(0.13, 0.03, -0.1), hR: { ...dig(0, 0, 0), at: [0.16 * L, 0.6 * L, D + 0.22 * L], fingers: [-0.3, -0.5, 0.8], elbow: [0.9, -0.1, -0.6] } },
      // and up, all back and no balance
      { t: 1.86, fL: { ...kneelFeet.fL, pitch: 120, at: [kneelFeet.fL.at[0], 0.09 * L, kneelFeet.fL.at[2] + 0.02 * L] } },
      { t: 2.12, fL: { at: [end.fL!.at[0], 0.16 * L, end.fL!.at[2] - 0.34 * L], pitch: 66, kneel: 0, yaw: 8 }, hips: [-0.06 * L, 0.74 * L, D - 0.02 * L], pitch: 42, spine: 34, chest: 14, neck: -14, head: -24, headRoll: 4, spineRoll: 5, hL: { ...idleAt.hL!, at: [0.3 * L, 0.5 * L, D + 0.2 * L], elbow: [0.7, 0, -0.8] }, hR: { ...idleAt.hR!, at: [0.28 * L, 0.55 * L, D + 0.2 * L], elbow: [0.7, 0, -0.8] } },
      { t: 2.46, fL: { at: end.fL!.at, pitch: 0, yaw: end.fL!.yaw, kneel: 0 }, hips: [-0.02 * L, 0.9 * L, D + 0.03 * L], pitch: 22, spine: 26, chest: 12, neck: -8, head: -16, spineRoll: -8 },
      { t: 2.9, hips: [0.05 * L, 0.955 * L, D - 0.02 * L], pitch: 6, spine: 10, chest: 8, neck: 2, head: -14, headRoll: 6 },
      { t: T, ...slouch, ...end },
    ];
    const c = kit.clip('ZombieFeedUp', T, dedupe(keys), { travel: [0, 0, D], info: { zombie: 'yes', foodZ, foodY: FOOD, noticeTime: 0.6, upTime: 2.5 } }, (f, t) => {
      f.headYaw += 2 * q(t);
      f.spineRoll += 2 * q(t + 0.4);
      f.spine += 4 * settle(t, 2.46, 2, 0.28);
    });
    out.push(bridge(loose(sk, c, headSpring(0.4)), feed, idle));
  }

  // ───────────────────────────────────────────────────────── ZombieFeedOver
  // astride the body on hands and knees, at the throat
  const THROAT = 1.5 * thick;
  const astride = Math.max(d.hipHW * 1.25 + 0.6 * knee, ankleX + 0.04 * L);
  const overFeet = {
    fL: { at: [astride, lowAnkle, -0.6 * shin] as V3, pitch: 166, yaw: 7, kneel: 1 },
    fR: { at: [astride + 0.02 * L, lowAnkle, -0.6 * shin - 0.06 * L] as V3, pitch: 166, yaw: -10, kneel: 1 },
  };
  const overHips: V3 = [0, 0.6 * L, overFeet.fL.at[2] + shin - 0.4 * thigh];
  const overBase: FloorKey = { ...feedBase, hips: overHips, ...overFeet };
  const downO = bowTo(THROAT, overBase, true);
  const throatZ = mouth(kit.pose(flatten({ ...overBase, ...bow(downO, true) })))[2];
  const beside = Math.max(d.shoulderX * 1.1, d.headHW) + 0.5 * d.handLen;
  const prop = (dz: number, dx = 0, dy = 0): Palm => ({ at: [beside + dx * L, handH + dy * L, throatZ - 0.12 * L + dz * L], fingers: [0.25, -0.1, 1], thumb: [-1, 0.05, 0.25], elbow: [1, 0.35, -0.5], mouth: 0 });
  const overStart = { hips: overHips, yaw: -3, roll: -2, spineYaw: 4, spineRoll: -2, ...bow(downO, true), headYaw: 12, headRoll: -18, ...overFeet, hL: prop(0.03), hR: prop(-0.06, 0.02) };
  // the victim lies face up under it, head the way the zombie faces: their throat under its teeth
  const VICTIM_HIP = 0.72 * L;
  const victimThroat = VICTIM_HIP + (W('Neck')[1] - W('Hips')[1]) + 0.3 * (d.chinY - W('Neck')[1]);
  const over = { victimZ: throatZ - victimThroat, victimTurn: 180, throatZ, throatY: THROAT };
  {
    const T = 6.1;
    const n = drift(T, 83, 1, 5);
    const m = drift(T, 89, 1, 6);
    const phase = track([[0, 0], [0.45, 3.4], [0.75, 6.6], [1.2, 10.2], [1.5, 14], [1.95, 18.8], [T, 18.85]]);
    const force = track([[0, 0], [0.3, 0.8], [0.85, 0.6], [1.3, 1.05], [1.9, 0], [4.6, 0], [5.1, 0.7], [5.7, 0.4], [T, 0]]);
    const shake = (t: number) => Math.sin(phase(t) + 6 * Math.max(0, t - 4.6)) * force(t);
    const c = kit.clip(
      'ZombieFeedOver',
      T,
      [
        { t: 0, ...overStart },
        { t: 1.2, ...bow(downO * 0.97, true), headYaw: -4, headRoll: -24, spineYaw: -4, hips: [0.02 * L, overHips[1], overHips[2] + 0.02 * L] },
        { t: 1.85, ...bow(downO * 0.93, true), headYaw: -8, headRoll: -12, spineYaw: -6, hL: prop(0.03), hR: prop(-0.06, 0.02) },
        // tears back
        { t: 2.15, ...bow(downO * 0.5, true), head: -34, headYaw: 18, headRoll: 6, spineYaw: 10, spineRoll: 5, hips: [-0.01 * L, overHips[1], overHips[2] - 0.05 * L] },
        { t: 2.7, ...bow(downO * 0.56, true), head: -12, headYaw: 10, headRoll: -4, spineYaw: 5, spineRoll: 0 },
        // the right hand lets go of the floor and takes hold again, higher
        { t: 3.1, hR: prop(-0.06, 0.02) },
        { t: 3.35, hR: prop(0, -0.01, 0.12), spineRoll: -6 },
        { t: 3.6, hR: prop(0.06, -0.02) },
        { t: 3.5, ...bow(downO * 0.6, true), headYaw: -10, headRoll: 5, spineYaw: -5 },
        { t: 4.35, ...bow(downO * 0.8, true), headYaw: -4, headRoll: -10, spineYaw: 2, spineRoll: -2, hR: prop(0.06, -0.02) },
        { t: 5.0, ...bow(downO, true), headYaw: 6, headRoll: -22 },
        { t: 5.3, hR: prop(0.06, -0.02) },
        { t: 5.5, hR: prop(0, 0.02, 0.06) },
        { t: 5.72, hR: prop(-0.06, 0.02) },
      ].sort((a, b) => a.t - b.t) as FloorKey[],
      { loop: true, info: { zombie: 'yes', ...over } },
      (f, t) => {
        f.headYaw += 16 * shake(t) + 2 * m(t);
        f.headRoll += 6 * shake(t - 0.03);
        f.spineYaw += -5 * shake(t - 0.05);
        f.spineRoll += 2 * n(t);
        f['hips.0'] += 0.01 * L * n(t + 1);
        f.roll += 2 * n(t + 1);
        const chew = track([[0, 0], [2.3, 0], [2.6, 1], [3.5, 0.7], [4.2, 0], [T, 0]])(t);
        f.head += 4.5 * chew * Math.sin(12 * t + n(t));
      },
    );
    out.push(loose(sk, c, headSpring(0.3)));
  }
  const feedOver = out[4];

  // ───────────────────────────────────────────────────────── ZombieSprintLeap
  // out of the sprint with both arms out, the whole weight of it coming down on you
  {
    const T = 1.75;
    const s0 = measure(sprint.sample(0));
    const land = 0.56;
    const D = 2.05 * L;
    const at = (z: number) => D + z;
    const grab = (y: number, z: number, x = 0): Palm => ({ at: [0.75 * d.shoulderX + x * L, y, z], fingers: [0, -0.15, 1], thumb: [-0.9, 0.35, 0], elbow: [1, -0.5, -0.2], mouth: 0 });
    const moved = (f: typeof overFeet.fL, z: number, y: number, pitch: number, kneel: number): Ankle => ({ at: [f.at[0], y, at(f.at[2]) + z], pitch, yaw: f.yaw, kneel });
    const keys: FloorKey[] = [
      { t: 0, ...s0, pitch: 16, yaw: 5, roll: 2, spine: 14, chest: 8, spineYaw: -14, spineRoll: -6, neck: -13, head: -19, headYaw: 8, headRoll: 10 },
      // the left foot drives; hips go up and out over it
      { t: 0.12, hips: [0, 0.84 * L, 0.45 * L], pitch: 20, spine: 10, chest: 4, fL: { at: s0.fL!.at, pitch: 6, yaw: 6, kneel: 0 } },
      { t: 0.2, hL: grab(1.1 * L, 1.15 * L), hR: grab(1.2 * L, 1.0 * L, 0.04) },
      { t: 0.24, hips: [0, 0.95 * L, 0.92 * L], pitch: 34, yaw: 0, spineYaw: 0, fL: { at: [ankleX, 0.17 * L, s0.fL!.at[2] + 0.1 * L], pitch: 68, kneel: 0 }, fR: { at: [ankleX + 0.04 * L, 0.42 * L, 0.35 * L], pitch: 82, kneel: 0 } },
      { t: 0.4, hips: [0, 0.86 * L, 1.5 * L], pitch: 56, spine: -4, chest: -6, neck: -22, head: -26, fL: { at: [ankleX + 0.04 * L, 0.46 * L, 0.78 * L], pitch: 104, kneel: 0 }, fR: { at: [ankleX + 0.08 * L, 0.5 * L, 0.92 * L], pitch: 110, kneel: 0 }, hL: grab(0.82 * L, at(throatZ) - 0.12 * L), hR: grab(0.86 * L, at(throatZ) - 0.2 * L, 0.04) },
      // knees, then hands, then the rest of it
      { t: land, hips: [0, 0.58 * L, at(overHips[2]) - 0.03 * L], pitch: 58, spine: 6, chest: 2, headRoll: 0, headYaw: 0, fL: moved(overFeet.fL, -0.05 * L, lowAnkle, 140, 1), fR: moved(overFeet.fR, -0.05 * L, lowAnkle + 0.02 * L, 140, 0.9) },
      { t: land + 0.1, hL: { ...prop(0.04), at: add(prop(0.04).at, [0, 0, D]) }, hR: { ...prop(-0.02, 0.02), at: add(prop(-0.02, 0.02).at, [0, 0, D]) }, ...bow(downO * 0.82, true), neck: 6, fL: moved(overFeet.fL, 0, lowAnkle, 160, 1), fR: moved(overFeet.fR, 0, lowAnkle, 160, 1) },
      { t: 0.95, ...bow(downO * 0.55, true), head: -32, headYaw: -4, headRoll: 8, spineRoll: 5, hips: [0.015 * L, 0.6 * L, at(overHips[2])] },
      { t: 1.15, ...bow(downO * 0.6, true), head: -30, headYaw: 6, hL: { ...prop(0.03), at: add(prop(0.03).at, [0, 0, D]) }, hR: { ...prop(-0.06, 0.02), at: add(prop(-0.06, 0.02).at, [0, 0, D]) } },
      { t: T, ...overStart, ...shift(overStart as ReturnType<typeof measure>, D) },
    ];
    const c = kit.clip('ZombieSprintLeap', T, dedupe(keys), { travel: [0, 0, D], info: { zombie: 'yes', takeOff: 0.2, hitTime: 0.42, landTime: land, biteTime: T, victimStartZ: D + over.victimZ, ...over } }, (f, t) => {
      f.spine += 6 * settle(t, land + 0.1, 3, 0.15);
      f.headYaw += 5 * settle(t, land + 0.08, 2.4, 0.25);
    });
    out.push(bridge(loose(sk, c, headSpring(0.35)), sprint, feedOver, 0.14));
  }

  // ───────────────────────────────────────────────────────── ZombieCrawl
  // no use of its legs: hauls itself along by its arms, chest off the floor, the rest just follows
  const flatH = d.hipHD * 0.95;
  const crawlFeet = {
    fL: { at: [ankleX + 0.05 * L, lowAnkle, -0.955 * (thigh + shin)] as V3, pitch: 162, yaw: 4, kneel: 0, splay: 82 },
    fR: { at: [ankleX + 0.02 * L, lowAnkle, -0.985 * (thigh + shin)] as V3, pitch: 166, yaw: -8, kneel: 0, splay: 78 },
  };
  const prone = { pitch: 84, spine: -17, chest: -13, neck: -28, head: -24 };
  {
    const T = 3.1;
    // short arms haul it along more slowly
    const v = Math.min(0.3 * L, 0.48 * reach);
    const sh = worldPose(sk, kit.pose(flatten({ t: 0, hips: [0, flatH, 0], ...prone, ...crawlFeet, hL: { at: [0.3, 0.1, 0.8] }, hR: { at: [0.3, 0.1, 0.8] } }))).pos[sk.index.LeftUpperArm];
    const far = sh[2] + 0.68 * reach;
    // the hands walk: each one planted slides back at exactly the ground speed
    const hand = {
      hL: footfalls(T, v, [{ at: 0, off: 2.42, z: far, lift: 0.17 * L }]),
      hR: footfalls(T, v, [{ at: 1.42, off: 1.42 + 2.5, z: far - 0.07 * L, lift: 0.11 * L }]),
    };
    // each haul: the body surges after the hand that has just taken hold
    const pull = track([[0, -0.6], [0.35, 0.2], [0.95, 1], [1.4, -0.5], [1.75, 0.1], [2.35, 0.85], [2.8, -0.2], [T, -0.6]], T);
    const side = track([[0, 0.3], [0.75, 1], [1.45, -0.2], [2.2, -1], [2.8, -0.4], [T, 0.3]], T);
    const n = drift(T, 97, 1, 4);
    const c = kit.clip(
      'ZombieCrawl',
      T,
      [{ t: 0, hips: [0, flatH, 0], yaw: 0, roll: 0, spineYaw: 0, spineRoll: 0, headYaw: 0, headRoll: 0, ...prone, ...crawlFeet, hL: { ...prop(0), at: [1.05 * sh[0], handH, far] }, hR: { ...prop(0), at: [1.1 * sh[0], handH, far] } }],
      { loop: true, info: { zombie: 'yes', inPlace: 'like Crawl: the game moves the character', speed: v } },
      (f, t) => {
        for (const h of ['hL', 'hR'] as const) {
          const k = hand[h];
          const val = (tr: unknown) => (tr as (t: number) => number)(t);
          f[`${h}.at.1`] = handH + val(k.lift);
          f[`${h}.at.2`] = val(k.z);
        }
        f['hips.0'] += 0.035 * L * side(t);
        f['hips.2'] += 0.03 * L * pull(t);
        f.yaw += 7 * side(t);
        f.roll += 7 * side(t - 0.1);
        f.spineRoll += 9 * side(t + 0.15);
        f.spine += -5 * pull(t);
        f.chest += 4 * n(t);
        f.head += 8 * pull(t - 0.15) + 3 * n(t + 1);
        f.headYaw += -8 * side(t + 0.1) + 4 * n(t + 2);
        f.headRoll += 8 + 7 * side(t - 0.3);
        // the legs follow late, like something tied on
        f['fL.at.0'] += 0.05 * L * side(t - 0.5);
        f['fR.at.0'] -= 0.06 * L * side(t - 0.65);
        f['fL.at.2'] += 0.03 * L * pull(t - 0.12);
        f['fR.at.2'] += 0.03 * L * pull(t - 0.18);
        f['fL.yaw'] += 9 * side(t - 0.6);
        f['fR.yaw'] += 9 * side(t - 0.7);
      },
    );
    out.push(loose(sk, c, headSpring(0.5)));
  }
  const crawl = out[6];

  // ───────────────────────────────────────────────────────── ZombieCrawlOnto
  // gets hold of the legs and climbs the rest of you, hand over hand
  {
    const T = 3.6;
    const D = 0.85 * L;
    const m0 = measure(crawl.sample(0));
    // (a foot lying on its top can't be read back from the pose: its turn and pitch are known)
    const c0 = { ...m0, fL: { ...crawlFeet.fL, at: m0.fL!.at }, fR: { ...crawlFeet.fR, at: m0.fR!.at } };
    /** a leg trailing out straight behind hips at this height and place */
    const trail = (z: number, y: number, f: Ankle): Ankle => ({ ...f, at: [f.at[0], lowAnkle, z - Math.sqrt((0.97 * (thigh + shin)) ** 2 - (y - lowAnkle) ** 2)] });
    const onto = (y: number, z: number, x = 0): Palm => ({ at: [0.55 * d.hipHW + 0.03 * L + x * L, y, z], fingers: [-0.1, -0.35, 1], thumb: [-0.95, 0.2, 0], elbow: [1, 0.2, -0.4], mouth: 0 });
    const top = 1.75 * thick;
    const keys: FloorKey[] = [
      { t: 0, ...prone, yaw: 2, roll: 2, spineYaw: 0, spineRoll: 4, headYaw: -2, headRoll: 10, ...c0 },
      // right hand on your shin, left on your hip
      { t: 0.5, hR: onto(top + 0.14 * L, c0.hL!.at[2] - 0.06 * L), hL: c0.hL, spineRoll: -8, spine: -20 },
      { t: 0.72, hR: onto(top, c0.hL!.at[2] + 0.02 * L), hips: [0.02 * L, flatH, 0.03 * L], pitch: 82 },
      { t: 1.0, hL: c0.hL, spineRoll: 2 },
      { t: 1.3, hL: onto(top + 0.16 * L, D * 0.55 + 0.75 * throatZ), hips: [-0.03 * L, flatH * 1.25, 0.22 * L], pitch: 74, spineRoll: 8, spine: -14, head: -28 },
      { t: 1.52, hL: onto(top, D * 0.6 + 0.8 * throatZ) },
      // a knee comes up, then the other
      { t: 0.72, fL: c0.fL, fR: c0.fR },
      { t: 1.3, fL: trail(0.2 * L, flatH, crawlFeet.fL), fR: trail(0.2 * L, flatH, crawlFeet.fR) },
      { t: 1.75, fL: { ...overFeet.fL, at: [astride + 0.05 * L, lowAnkle, D + overFeet.fL.at[2] - 0.16 * L], kneel: 0.75 }, hips: [0.05 * L, 0.42 * L, D + overHips[2] - 0.2 * L], pitch: 70, roll: -8, hR: onto(top, c0.hL!.at[2] + 0.02 * L) },
      { t: 1.75, fR: trail(D + overHips[2] - 0.2 * L, 0.42 * L, crawlFeet.fR) },
      { t: 1.95, fR: trail(D + overHips[2] - 0.15 * L, 0.46 * L, crawlFeet.fR) },
      { t: 2.1, hR: { ...prop(-0.06, 0.02, 0.16), at: [beside, 0.3 * L, D + throatZ - 0.25 * L] }, spineRoll: -8 },
      { t: 2.4, fR: { ...overFeet.fR, at: add(overFeet.fR.at, [0.02 * L, 0, D]), kneel: 1 }, fL: { ...overFeet.fL, at: add(overFeet.fL.at, [0, 0, D]) }, hips: [-0.02 * L, 0.58 * L, D + overHips[2] - 0.04 * L], pitch: 58, roll: 4, hL: onto(top, D * 0.6 + 0.8 * throatZ), hR: { ...prop(-0.06, 0.02), at: add(prop(-0.06, 0.02).at, [0, 0, D]) } },
      { t: 2.62, hL: { ...prop(0), at: [beside, 0.24 * L, D + throatZ - 0.12 * L] } },
      // looks at what it's got
      { t: 2.85, ...bow(downO * 0.45, true), head: -18, headYaw: 4, headRoll: 16, spineRoll: 2, hL: { ...prop(0.03), at: add(prop(0.03).at, [0, 0, D]) } },
      { t: T, ...overStart, ...shift(overStart as ReturnType<typeof measure>, D) },
    ];
    const q = quiver(T, 101, 1);
    const c = kit.clip('ZombieCrawlOnto', T, dedupe(keys), { travel: [0, 0, D], info: { zombie: 'yes', biteTime: T, victimStartZ: D + over.victimZ, ...over } }, (f, t) => {
      f.headYaw += 4 * q(t);
      f.roll += 2 * q(t + 0.3);
    });
    out.push(bridge(loose(sk, c, headSpring(0.4)), crawl, feedOver));
  }

  // ───────────────────────────────────────────────────────── DeathDevoured
  // grabbed and pulled over backward; fights it with everything, then with less, then not at all
  const lie = { pitch: -88, yaw: 0, roll: 0, spine: 0, chest: 2, spineYaw: 0, spineRoll: 0, neck: 8, head: 4, headYaw: 0, headRoll: 0 };
  const heel = W('LeftFoot')[1];
  const lieHips: V3 = [0, thick, -VICTIM_HIP];
  const lieFeet = (zL: number, zR: number) => ({
    fL: { at: [ankleX + 0.06 * L, heel * 0.9, zL] as V3, pitch: -60, yaw: 6, kneel: 0, splay: 34 },
    fR: { at: [ankleX + 0.09 * L, heel * 0.9, zR] as V3, pitch: -62, yaw: -6, kneel: 0, splay: 72 },
  });
  const straight = -VICTIM_HIP + 0.985 * (thigh + shin);
  const limpFeet = lieFeet(straight, straight - 0.14 * L);
  const sh = worldPose(sk, kit.pose(flatten({ t: 0, ...lie, hips: lieHips, ...limpFeet, hL: { at: [0.5, 0.1, -1] }, hR: { at: [0.5, 0.1, -1] } }))).pos[sk.index.LeftUpperArm];
  /** a palm somewhere around its own shoulder: out, up, toward the feet, as parts of an arm's length */
  const about = (x: number, y: number, z: number, o: Partial<Palm> = {}): Palm => ({ at: [sh[0] + x * reach, Math.max(handH, sh[1] + y * reach), sh[2] + z * reach], fingers: [0, 0.9, 0.35], thumb: [-0.8, 0, -0.6], elbow: [1, 0.1, 0.5], ...o });
  const onFloor = { fingers: [1, 0, 0.15] as V3, thumb: [0.1, 0.1, -1] as V3, elbow: [0.3, 0.4, 0.9] as V3 };
  const limp = {
    ...lie,
    spineYaw: 4,
    spineRoll: 5,
    headYaw: 48,
    neck: 4,
    head: 0,
    hips: lieHips,
    ...limpFeet,
    hL: about(0.82, -1, 0.12, onFloor),
    hR: about(0.62, -1, 0.5, { ...onFloor, fingers: [0.75, 0, 0.65], elbow: [0.6, 0.4, 0.3] }),
  };
  {
    const T = 7.0;
    const stand: FloorKey = { t: 0, hips: [0, W('Hips')[1], 0], pitch: 0, yaw: 0, roll: 0, spine: 0, chest: 0, spineYaw: 0, spineRoll: 0, neck: 0, head: 0, headYaw: 0, headRoll: 0 };
    const p0m = measure({ rot: restArms(), hips: [0, 0, 0] });
    const p0 = { ...p0m, fL: { ...p0m.fL!, splay: 0 }, fR: { ...p0m.fR!, splay: 0 } };
    /** arms hanging, as the other deaths start */
    function restArms(): Pose['rot'] {
      const p: Pose = { rot: {}, hips: [0, 0, 0] };
      for (const s of [1, -1] as const) hangArm(ctx, p, s, { x: 0.2, y: -0.97, z: 0.06, e: 14 });
      return p.rot;
    }
    const foot = (z: number, y = 0, pitch = -20, x = 0): Ankle => ({ at: [ankleX + (0.06 + x) * L, heel * 0.95 + y * L, z], pitch, kneel: 0, splay: 8 });
    const f0 = p0.fL!.at[2];
    const near = -VICTIM_HIP + 0.55 * (thigh + shin);
    const mid = -VICTIM_HIP + 0.75 * (thigh + shin);
    const keys: FloorKey[] = [
      { ...stand, ...p0, t: 0 },
      // they have you by the shoulders: hands come up to push them off
      { t: 0.16, hips: [0, 0.95 * L, -0.03 * L], pitch: 4, spine: 10, neck: 4, fL: p0.fL, fR: p0.fR },
      { t: 0.28, fR: p0.fR },
      { t: 0.5, hL: { at: [0.7 * d.shoulderX, 1.35 * L, 0.42 * L], fingers: [0, 0.9, 0.3], thumb: [-0.9, 0, 0.2], elbow: [1, -0.5, -0.5], mouth: 0 }, hR: { at: [0.8 * d.shoulderX, 1.28 * L, 0.46 * L], fingers: [0, 0.9, 0.3], thumb: [-0.9, 0, 0.2], elbow: [1, -0.6, 0], mouth: 0 } },
      { t: 0.46, hips: [0.03 * L, 0.86 * L, -0.2 * L], pitch: -14, yaw: -8, spine: 8, spineYaw: 10, neck: 8, fR: { at: [ankleX + 0.04 * L, heel + 0.08 * L, f0 - 0.2 * L], pitch: 10, yaw: -10, kneel: 0 } },
      { t: 0.6, fR: { at: [ankleX + 0.05 * L, heel, f0 - 0.36 * L], pitch: 0, yaw: -16, kneel: 0 }, fL: { at: p0.fL!.at, pitch: -10, yaw: 4, kneel: 0 } },
      { t: 0.74, hips: [0.02 * L, 0.56 * L, -0.5 * L], pitch: -34, roll: 5, spine: 16, chest: 8, spineYaw: -6, neck: 22, head: 10 },
      // sits down hard, then the back, then the head
      { t: 0.95, hips: [0, 1.12 * thick, -0.68 * L], pitch: -58, spine: 14, chest: 8, neck: 26, head: 12, fR: foot(near - 0.02 * L, 0.02, -8), fL: foot(f0, 0.03, -26), hL: { at: [0.9 * d.shoulderX, 0.82 * L, -0.72 * L] }, hR: { at: [1.1 * d.shoulderX, 0.74 * L, -0.68 * L] } },
      { t: 1.14, hips: lieHips, pitch: -88, roll: 0, spine: 0, chest: 2, neck: 14, head: 6 },
      { t: 1.24, neck: -4, head: -8, spineYaw: 0 },
      // ── everything
      { t: 1.36, spine: -10, spineYaw: 16, headYaw: -34, neck: 12, head: 0, hips: [0.02 * L, thick * 1.25, -0.72 * L], hL: about(0.02, 0.86, 0.3), hR: about(0.3, 0.45, 0.6), fL: foot(near, 0, -6), fR: foot(mid, 0.36, -30) },
      { t: 1.62, spine: 6, spineYaw: -18, headYaw: 30, hips: [-0.03 * L, thick, -0.71 * L], roll: -8, hL: about(0.25, 0.4, 0.55), hR: about(-0.05, 0.88, 0.25), fL: foot(straight - 0.04 * L, 0.04, -50), fR: foot(near, 0.01, -6) },
      { t: 1.9, spine: -14, spineYaw: 10, headYaw: -40, neck: 2, head: -12, hips: [0.02 * L, thick * 1.45, -0.7 * L], roll: 7, hL: about(-0.08, 0.8, 0.1), hR: about(0.35, 0.55, 0.35), fL: foot(near + 0.05 * L, 0.34, -24), fR: foot(near - 0.04 * L, 0, -4) },
      { t: 2.2, spine: 10, spineYaw: -14, headYaw: 18, neck: 18, head: 4, hips: [-0.01 * L, thick, -0.71 * L], roll: -6, hL: about(0.3, 0.62, 0.4), hR: about(0.05, 0.75, 0.5), fL: foot(near, 0, -6), fR: foot(straight - 0.06 * L, 0.02, -52) },
      { t: 2.55, spine: -8, spineYaw: 14, headYaw: -28, neck: 4, head: -10, hips: [0.02 * L, thick * 1.3, -0.72 * L], roll: 6, hL: about(0.05, 0.82, 0.2), hR: about(0.45, 0.3, 0.5), fL: foot(straight - 0.05 * L, 0.03, -52), fR: foot(mid, 0.24, -22) },
      { t: 2.9, spine: 4, spineYaw: -10, headYaw: 20, hips: [0, thick, -0.72 * L], roll: -4, hL: about(0.35, 0.35, 0.5), hR: about(0.1, 0.78, 0.15), fL: foot(mid, 0, -12), fR: foot(near, 0, -6) },
      // ── less
      { t: 3.4, spine: -6, spineYaw: 6, headYaw: -14, neck: 0, head: -12, hips: [0.01 * L, thick * 1.1, -0.72 * L], roll: 3, hL: about(0.15, 0.66, 0.35), hR: about(0.5, 0.2, 0.55), fL: foot(near + 0.04 * L, 0, -8), fR: foot(mid, 0, -14) },
      { t: 3.95, spine: 2, spineYaw: -4, headYaw: 12, neck: 6, head: -2, hips: lieHips, roll: -2, hL: about(0.3, 0.42, 0.4), hR: { ...limp.hR }, fL: foot(mid, 0, -14), fR: foot(near + 0.05 * L, 0, -8) },
      // one hand still reaches for something
      { t: 4.6, headYaw: 26, neck: 4, spineYaw: 5, spineRoll: 4, hL: about(0.12, 0.8, 0.12), fL: foot(near + 0.1 * L, 0, -10), fR: foot(mid + 0.02 * L, 0, -20) },
      { t: 5.05, hL: about(0.14, 0.78, 0.12), headYaw: 30 },
      { t: 5.75, fR: limpFeet.fR },
      { t: 5.5, hL: { ...about(0.55, 0.36, 0.1), fingers: [0.6, 0.6, 0.1] }, fL: foot(mid + 0.02 * L, 0, -22) },
      { t: 5.78, hL: limp.hL, headYaw: 38 },
      { t: 6.4, fL: limpFeet.fL, headYaw: 48, spineYaw: 4, spineRoll: 5, spine: 0, hips: lieHips, roll: 0 },
      { ...limp, t: T },
    ];
    const tremble = drift(T, 107, 1, 40);
    const c = kit.clip('DeathDevoured', T, dedupe(keys), { info: { endsLying: 'back', bodyThickness: thick, grabbedAt: 0, floorTime: 1.14, weakening: 3.4, deadTime: 5.8, hipsZ: -VICTIM_HIP } }, (f, t) => {
      const fight = track([[0, 0], [1.2, 0], [1.5, 1], [2.9, 0.9], [4, 0.45], [5.1, 0.5], [5.5, 0], [T, 0]])(t);
      f['hL.at.0'] += 0.012 * L * fight * tremble(t);
      f['hL.at.2'] += 0.012 * L * fight * tremble(t + 1.3);
      f['hR.at.0'] += 0.012 * L * Math.min(fight, 1) * (t < 3.6 ? tremble(t + 2.1) : 0) * (t < 3.4 ? 1 : Math.max(0, (3.6 - t) / 0.2));
      f.headYaw += 4 * fight * tremble(t + 0.7);
      // pulled about by the ones who aren't fighting back
      f.spineYaw += 5 * (twitch(t, 4.2, 0.4) - twitch(t, 5.2, 0.35));
    });
    out.push(c);
  }
  // ───────────────────────────────────────────────────────── CorpseDevoured
  // nobody home, but it keeps moving: tugs from one side and the other run through it
  {
    const T = 5.6;
    const tugs: [number, number, number][] = [[0.5, 1, 0.55], [0.95, 0.6, 0.5], [2.1, -0.9, 0.6], [3.3, 0.8, 0.5], [3.62, 1.1, 0.6], [4.5, -0.5, 0.5]];
    const pull = (t: number) => tugs.reduce((s, [at, a, l]) => s + a * twitch(t, at, l), 0);
    const jolt = (t: number) => tugs.reduce((s, [at, a, l]) => s + Math.abs(a) * twitch(t, at, l), 0);
    const c = kit.clip('CorpseDevoured', T, [{ ...limp, t: 0 }], { loop: true, info: { lying: 'back', endsLying: 'back', bodyThickness: thick, hipsZ: -VICTIM_HIP } }, (f, t) => {
      const a = pull(t);
      const b = pull(t - 0.07);
      f['hips.0'] += 0.018 * L * a;
      f['hips.1'] += 0.012 * L * jolt(t);
      f.roll += 5 * a;
      f.spineYaw += 7 * b;
      f.spine -= 5 * jolt(t - 0.04);
      f.headYaw += 9 * pull(t - 0.12);
      // arms and legs slide after the body
      for (const [h, s] of [['hL', 1], ['hR', -1]] as const) {
        f[`${h}.at.0`] += s * 0.022 * L * pull(t - 0.1);
        f[`${h}.at.2`] += 0.01 * L * jolt(t - 0.12);
      }
      for (const [h, s] of [['fL', 1], ['fR', -1]] as const) {
        f[`${h}.at.0`] += s * 0.01 * L * pull(t - 0.1);
        f[`${h}.yaw`] += 6 * pull(t - 0.12);
      }
    });
    out.push(c);
    const i = out.findIndex((x) => x.name === 'DeathDevoured');
    out[i] = bridge(out[i], undefined, c);
  }
  return out;
}

/** keys written in story order: sorted by time, and two that fall on the same moment become one */
export function dedupe(keys: FloorKey[]): FloorKey[] {
  const out: FloorKey[] = [];
  for (const k of [...keys].sort((a, b) => a.t - b.t)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.t - k.t) < 1e-6) Object.assign(last, { ...k });
    else out.push({ ...k });
  }
  return out;
}
