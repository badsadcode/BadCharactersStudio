/**
 * An elbow's side over a whole clip, without flips.
 *
 * Given a hand's place, an elbow can go anywhere round the shoulder-to-hand line. Followed as a direction it
 * has moments when no side is clear and it jumps over in one frame. So it is followed as an angle round that
 * line, in a frame carried along with the arm (which never degenerates), trusting the moments when its side
 * is clear and gliding between them.
 */
import { add, cross, dot, norm, qFromTo, qRotate, scale, sub, type V3 } from './math';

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
