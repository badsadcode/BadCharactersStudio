/**
 * An elbow's side over a whole clip, without flips.
 *
 * Given a hand's place, an elbow can go anywhere round the shoulder-to-hand line. Followed as a direction it
 * has moments when no side is clear and it jumps over in one frame. So it is followed as an angle round that
 * line, in a frame carried along with the arm (which never degenerates), trusting the moments when its side
 * is clear and gliding between them.
 */
import { worldPose, type Clip, type Pose } from './anim';
import { solveArm } from './hold';
import { add, cross, dot, len, lerp3, norm, qAxis, qFromTo, qRotate, scale, sub, type V3 } from './math';
import type { Skeleton } from './skeleton';

/** one frame: where the arm points (shoulder to hand), and where its elbow goes, if that's clear */
export interface ArmFrame {
  axis: V3;
  side?: V3;
}

/** the elbow's direction for every frame, smoothed over about `blur` frames either way */
export function followElbow(frames: ArmFrame[], blur: number): V3[] {
  const ref: V3[] = [];
  const marks: [number, number][] = [];
  frames.forEach(({ axis: a, side }, i) => {
    const start = i ? qRotate(qFromTo(frames[i - 1].axis, a), ref[i - 1]) : cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    ref.push(norm(sub(start, scale(a, dot(start, a)))));
    if (!side) return;
    let angle = Math.atan2(dot(cross(a, ref[i]), side), dot(ref[i], side));
    const last = marks.length ? marks[marks.length - 1][1] : angle;
    angle += 2 * Math.PI * Math.round((last - angle) / (2 * Math.PI));
    marks.push([i, angle]);
  });
  const N = frames.length - 1;
  const line = (x: number) => {
    if (!marks.length) return 0;
    let k = 0;
    while (k < marks.length - 2 && x > marks[k + 1][0]) k++;
    const [p, q] = [marks[k], marks[Math.min(k + 1, marks.length - 1)]];
    return q[0] === p[0] ? p[1] : p[1] + (q[1] - p[1]) * Math.max(0, Math.min(1, (x - p[0]) / (q[0] - p[0])));
  };
  return frames.map(({ axis: a }, i) => {
    let sum = 0;
    let total = 0;
    for (let j = -2 * blur; j <= 2 * blur; j++) {
      const g = Math.exp(-(j * j) / (2 * blur * blur));
      sum += g * line(Math.max(0, Math.min(N, i + j)));
      total += g;
    }
    return add(scale(ref[i], Math.cos(sum / total)), scale(cross(a, ref[i]), Math.sin(sum / total)));
  });
}

/** a wrist this close to its own shoulder joint is going through it (× arm length)… */
const THROUGH = 0.13;
/** …and that arm's hand then keeps about this far off (a hand on a neck, or a drawn bow, is left alone) */
const CLOSE = 0.34;
/** how far an elbow may jump out of line between two frames before it counts as a flicker (× hip height) */
const JUMP = 0.03;

/**
 * Steady elbows, for every clip: an arm that touches the body, or a hand that crosses near its own shoulder,
 * leaves each frame to pick the elbow's side by itself, and neighbouring frames can pick differently. Here the
 * elbows of such an arm are followed through the whole clip instead. Hands stay exactly where they were, except
 * one that would pass straight through its own shoulder, which goes round the front of it. Clips whose elbows
 * are steady already are left exactly as they are.
 *
 * Worked out when a clip is first played, at the rate it is exported (so exporting costs no extra sampling).
 */
export function steadyElbows(sk: Skeleton, clips: Clip[], fps = 30): Clip[] {
  const L = sk.dims.hipY;
  const arm = sk.dims.upperArmLen + sk.dims.foreArmLen;
  const reach = CLOSE * arm;
  const chest = sk.index.UpperChest;
  /** ways round a shoulder, in the chest's frame (x outward): in front, under, outside, over */
  const ROUND: V3[] = [[0.3, -0.15, 1], [0.2, -1, 0.5], [1, -0.3, 0.3], [0.3, 1, 0.5]];
  /** where this wrist should be: where it is, or round (that way) a shoulder it would go through */
  const wrist = (w: ReturnType<typeof worldPose>, a: { s: 1 | -1; A: number; H: number }, way: V3): { at: V3; moved: boolean } => {
    const at = w.pos[a.H];
    const o = sub(at, w.pos[a.A]);
    const near = 1 - dot(o, o) / (reach * reach);
    if (near <= 0) return { at, moved: false };
    return { at: add(at, scale(qRotate(w.rot[chest], norm([way[0] * a.s, way[1], way[2]])), 1.1 * reach * near)), moved: true };
  };
  const arms = ([1, -1] as const).map((s) => {
    const S = s > 0 ? 'Left' : 'Right';
    return { s, A: sk.index[`${S}UpperArm`], E: sk.index[`${S}LowerArm`], H: sk.index[`${S}Hand`] };
  });
  return clips.map((c) => {
    if (c.name === 'RestPose' || c.mask) return c;
    const T = c.duration;
    const N = Math.max(4, Math.round(T * fps));
    const R = 2;
    let poses: Pose[] | undefined;
    let fixed: (V3[] | undefined)[] | undefined;
    /** for an arm whose hand goes through its shoulder: the way round that keeps it furthest off */
    let through: (V3 | undefined)[] = [];
    const work = () => {
      poses = Array.from({ length: N + 1 }, (_, i) => c.sample((i / N) * T));
      const worlds = poses.map((p) => worldPose(sk, p));
      through = arms.map((a) => {
        if (!worlds.some((w) => len(sub(w.pos[a.H], w.pos[a.A])) < THROUGH * arm)) return undefined;
        const off = ROUND.map((way) => Math.min(...worlds.map((w) => len(sub(wrist(w, a, way).at, w.pos[a.A])))));
        return ROUND[off.indexOf(Math.max(...off))];
      });
      fixed = arms.map((a, k) => {
        // a loop runs on into itself at both ends
        const pad = c.loop ? Math.min(N, 4 * R) : 0;
        const at = (i: number) => worlds[c.loop ? ((i % N) + N) % N : i];
        const out: number[] = [];
        const frames: ArmFrame[] = [];
        for (let i = -pad; i <= N + pad; i++) {
          const w = at(i);
          const h = through[k] ? wrist(w, a, through[k]) : { at: w.pos[a.H], moved: false };
          const axis = norm(sub(h.at, w.pos[a.A]));
          const e = sub(w.pos[a.E], w.pos[a.A]);
          const side = sub(e, scale(axis, dot(e, axis)));
          const r = len(side);
          out.push(r);
          // (no telling where an elbow belongs while its hand is at the shoulder: glide across)
          frames.push({ axis, side: h.moved || r < 0.02 * L ? undefined : side });
        }
        const dirs = followElbow(frames, R);
        // does it jump? (its own frames against the line through their neighbours, the arm's own motion taken out)
        const off = frames.map((f, i) => (f.side ? sub(scale(f.side, 1 / out[i]), dirs[i]) : undefined));
        let worst = 0;
        for (let i = 1; i < frames.length; i++) {
          const [p, q] = [off[i - 1], off[i]];
          if (p && q) worst = Math.max(worst, len(sub(q, p)) * Math.min(out[i - 1], out[i]));
        }
        if (!through[k] && worst <= JUMP * L) return undefined;
        const mine = dirs.slice(pad, pad + N + 1);
        if (c.loop) return mine;
        // one-shots keep their own first and last frame, so they still follow on from other clips: the elbow
        // starts turned round to where it was, and the turn fades away (not the flicker coming back)
        const turn = (i: number) => {
          const { axis, side } = frames[i];
          if (!side) return 0;
          return Math.atan2(dot(cross(mine[i], side), axis), dot(mine[i], side));
        };
        const [first, last] = [turn(0), turn(N)];
        const fade = (x: number) => (x >= 1 ? 0 : 1 - x * x * (3 - 2 * x));
        return mine.map((v, i) => {
          const t = (i / N) * T;
          const a = first * fade(t / 0.2) + last * fade((T - t) / 0.2);
          return a ? qRotate(qAxis(frames[i].axis, a), v) : v;
        });
      });
    };
    return {
      ...c,
      sample: (t) => {
        if (!fixed) work();
        const x = Math.max(0, Math.min(1, t / T)) * N;
        const near = Math.round(x);
        const p = Math.abs(x - near) < 1e-6 ? poses![near] : c.sample(t);
        if (!fixed![0] && !fixed![1]) return p;
        const i = Math.min(N - 1, Math.floor(x));
        const pose: Pose = { ...p, rot: { ...p.rot } };
        const w = worldPose(sk, p);
        arms.forEach((a, k) => {
          const d = fixed![k];
          if (!d) return;
          const v = lerp3(d[i], d[i + 1], x - i);
          solveArm(sk, pose, a.s, through[k] ? wrist(w, a, through[k]).at : w.pos[a.H], w.rot[a.H], pose.rot, [v[0] * a.s, v[1], v[2]]);
        });
        return pose;
      },
    };
  });
}
