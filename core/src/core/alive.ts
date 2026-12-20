/**
 * What makes a clip feel captured instead of keyed, shared by the survival-game sets
 * (zombies.ts, melee.ts). Built on the natural toolkit (feet on timelines, legs solved with IK).
 *
 * - `footfalls`: a walk written as a list of uneven steps (each its own time, length, lift and turn)
 *   that still never skates: every planted foot slides back at exactly the ground speed.
 * - `drift` / `quiver`: smooth, seeded noise. `drift` loops seamlessly; `quiver` dies out at both
 *   ends, so one-shot clips still chain.
 * - `twitch`, `settle`: a sudden jerk, and the wobble after something stops hard.
 * - `loose`: real follow-through. Chosen bones hang on springs and chase the keyed motion, so a dead
 *   arm lags, overshoots and swings on when the body stops.
 */
import type { Clip, Pose } from './anim';
import { qMul, qNorm, type Quat, type V3 } from './math';
import { periodic, spline, type FootKeys, type Keys } from './natural';
import type { Skeleton } from './skeleton';

const TAU = Math.PI * 2;
const minJerk = (s: number) => (s <= 0 ? 0 : s >= 1 ? 1 : s * s * s * (10 - 15 * s + 6 * s * s));

/** one step of one foot. Distances in metres from the foot's rest spot, angles in degrees */
export interface Step {
  /** when it lands and when it leaves the floor again (s; `off` may run past the loop's end) */
  at: number;
  off: number;
  /** where it lands, ahead of its rest spot, and how far out to its side */
  z: number;
  x?: number;
  /** turn of the foot (+ toes toward the character's left) */
  yaw?: number;
  /** how high it's carried on the way to this step (0 = dragged along the floor) */
  lift?: number;
  /** pitch as it lands (− heel first), as it leaves (+ heel up), and while it's carried */
  strike?: number;
  push?: number;
  carry?: number;
}

/** a foot walking in place at `speed` (m/s, the game moves the character) through uneven steps */
export function footfalls(T: number, speed: number, steps: Step[]): FootKeys {
  const n = steps.length;
  // step i of any cycle, in unwrapped time
  const S = (i: number) => {
    const c = Math.floor(i / n);
    const s = steps[i - c * n];
    return { ...s, at: s.at + c * T, off: s.off + c * T };
  };
  const where = (t0: number) => {
    const t = ((t0 % T) + T) % T;
    let i = n - 1;
    while (S(i).at > t) i--;
    const a = S(i);
    const b = S(i + 1);
    const swing = t > a.off;
    return { t, a, b, swing, s: swing ? (t - a.off) / (b.at - a.off) : (t - a.at) / (a.off - a.at) };
  };
  const mix = (f: (s: Step) => number) => (t0: number) => {
    const { a, b, swing, s } = where(t0);
    return swing ? f(a) + (f(b) - f(a)) * minJerk(s) : f(a);
  };
  return {
    x: mix((s) => s.x ?? 0),
    yaw: mix((s) => s.yaw ?? 0),
    z: (t0) => {
      const { t, a, b, swing, s } = where(t0);
      // on the moving ground a planted foot stands still; a swinging one travels to its next spot
      const ga = a.z + speed * a.at;
      const gb = b.z + speed * b.at;
      return (swing ? ga + (gb - ga) * minJerk(s) : ga) - speed * t;
    },
    pitch: (t0) => {
      const { a, b, swing, s } = where(t0);
      const push = a.push ?? 30;
      if (swing) return spline([[0, push], [0.3, b.carry ?? push * 0.6], [0.8, b.carry ?? (b.strike ?? -8) * 0.8], [1, b.strike ?? -8]], s);
      return spline([[0, a.strike ?? -8], [0.14, 0], [0.7, 0], [1, push]], s);
    },
    tuck: () => 0,
    lift: (t0) => {
      const { b, swing, s } = where(t0);
      if (!swing) return 0;
      const k = s < 0.4 ? Math.sin((Math.PI / 2) * (s / 0.4)) : Math.cos((Math.PI / 2) * ((s - 0.4) / 0.6));
      return (b.lift ?? 0) * k * k;
    },
    plant: (t0) => (where(t0).swing ? 0 : 1),
  };
}

/** keys as a function of time; `loop` (a period) wraps them */
export const track = (k: Keys, loop?: number): ((t: number) => number) => (loop ? periodic(k, loop) : (t) => spline(k, t));

const rnd = (seed: number, i: number) => {
  const h = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
  return h - Math.floor(h);
};
/** smooth noise about zero, roughly ±amp, that repeats every T seconds */
export function drift(T: number, seed: number, amp: number, waves = 4): (t: number) => number {
  const h = Array.from({ length: waves }, (_, i) => ({ k: i + 1, a: 1 / (1 + 0.6 * i), p: TAU * rnd(seed, i) }));
  const total = Math.sqrt(h.reduce((s, w) => s + w.a * w.a, 0) / 2) * 1.6;
  return (t) => (amp / total) * h.reduce((s, w) => s + w.a * Math.cos((TAU * w.k * t) / T + w.p), 0);
}
/** noise for a one-shot clip: nothing at both ends, so it still starts and ends in its pose */
export function quiver(T: number, seed: number, amp: number, waves = 6): (t: number) => number {
  const d = drift(T, seed, amp, waves);
  return (t) => d(t) * Math.sin(Math.PI * Math.max(0, Math.min(1, t / T))) ** 0.7;
}
/** a sudden jerk at t0 that snaps out and eases back (1 at its peak) */
export const twitch = (t: number, t0: number, len = 0.35) => {
  const s = (t - t0) / len;
  return s <= 0 || s >= 1 ? 0 : s < 0.2 ? minJerk(s / 0.2) : 1 - minJerk((s - 0.2) / 0.8);
};
/** the wobble after a hard stop at t0: starts at 0, rings at `hz`, dies out over ~`fade` seconds */
export const settle = (t: number, t0: number, hz = 3, fade = 0.16) => (t <= t0 ? 0 : Math.sin(TAU * hz * (t - t0)) * Math.exp(-(t - t0) / fade));

/** one bone's world rotation: just its own chain, not the whole skeleton */
export function worldRot(sk: Skeleton, rot: Pose['rot'], bone: number): Quat {
  let q: Quat = [0, 0, 0, 1];
  for (let b = bone; b >= 0; b = sk.bones[b].parent) {
    const r = rot[sk.bones[b].name];
    if (r) q = qMul(r, q);
  }
  return q;
}

const inv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
/** rotation vector (radians) of a quaternion, the short way round */
const log = (q0: Quat): V3 => {
  const q = q0[3] < 0 ? ([-q0[0], -q0[1], -q0[2], -q0[3]] as Quat) : q0;
  const s = Math.hypot(q[0], q[1], q[2]);
  if (s < 1e-9) return [0, 0, 0];
  const k = (2 * Math.atan2(s, q[3])) / s;
  return [q[0] * k, q[1] * k, q[2] * k];
};
const exp = (v: V3): Quat => {
  const a = Math.hypot(v[0], v[1], v[2]);
  if (a < 1e-9) return [0, 0, 0, 1];
  const k = Math.sin(a / 2) / a;
  return [v[0] * k, v[1] * k, v[2] * k, Math.cos(a / 2)];
};

/** a bone on a spring: how fast it swings (Hz), how quickly that dies (0…1), how much shows (0…1, over time) */
export interface Spring {
  bone: string;
  hz: number;
  damp: number;
  amount?: number | ((t: number) => number);
}

/**
 * Let bones chase their keyed motion on springs (in world space, so whatever moves the body moves
 * them). List parents before children. Loops settle into their own cycle; one-shots start at rest and
 * are back on their keys at the end.
 */
export function loose(sk: Skeleton, clip: Clip, springs: Spring[]): Clip {
  const FPS = 40;
  const T = clip.duration;
  const N = Math.max(8, Math.round(T * FPS));
  const idx = springs.map((s) => sk.index[s.bone]);
  // per spring, per frame: how far (world rotation vector) it is from where it was keyed
  let table: V3[][] | undefined;
  const solve = () => {
    const target = Array.from({ length: N + 1 }, (_, i) => {
      const { rot } = clip.sample((i / N) * T);
      return idx.map((b) => worldRot(sk, rot, b));
    });
    const SUB = 6;
    const h = T / N / SUB;
    return springs.map((sp, k) => {
      const w0 = TAU * sp.hz;
      let q = target[0][k];
      let w: V3 = [0, 0, 0];
      const out: V3[] = [];
      for (let cycle = clip.loop ? 0 : 3; cycle < 4; cycle++) {
        for (let i = 0; i <= N; i++) {
          out[i] = log(qMul(q, inv(target[i][k])));
          if (i === N) break;
          for (let s = 0; s < SUB; s++) {
            const a = target[i][k];
            const b = target[i + 1][k];
            const f = (s + 1) / SUB;
            const goal = qMul(exp(log(qMul(b, inv(a))).map((x) => x * f) as V3), a);
            const e = log(qMul(goal, inv(q)));
            w = [0, 1, 2].map((c) => (w[c] + h * w0 * w0 * e[c]) / (1 + 2 * sp.damp * w0 * h)) as V3;
            q = qNorm(qMul(exp([w[0] * h, w[1] * h, w[2] * h]), q));
          }
        }
      }
      return out;
    });
  };
  return {
    ...clip,
    sample: (t): Pose => {
      table ??= solve();
      const pose = clip.sample(t);
      const rot = { ...pose.rot };
      const x = Math.max(0, Math.min(1, t / T)) * N;
      const i = Math.min(N - 1, Math.floor(x));
      const fade = clip.loop ? 1 : minJerk((T - t) / Math.min(0.35, T * 0.3));
      springs.forEach((sp, k) => {
        const a = (typeof sp.amount === 'function' ? sp.amount(t) : (sp.amount ?? 1)) * fade;
        const p = table![k][i];
        const n = table![k][i + 1];
        const off = exp([0, 1, 2].map((c) => (p[c] + (n[c] - p[c]) * (x - i)) * a) as V3);
        rot[sp.bone] = qNorm(qMul(inv(worldRot(sk, rot, sk.bones[idx[k]].parent)), qMul(off, worldRot(sk, pose.rot, idx[k]))));
      });
      return { ...pose, rot };
    },
  };
}
