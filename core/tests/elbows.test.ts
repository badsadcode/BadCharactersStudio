import { describe, expect, it } from 'vitest';
import { worldPose, type Clip } from '../src/core/anim';
import { generateCharacter } from '../src/core/character';
import { steadyElbows } from '../src/core/elbow';
import { qAxis, qMul, type V3 } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';

const BODIES: [StyleId, 'human' | 'orc' | 'dwarf' | 'goblin', string][] = [['realistic', 'human', 'soldier'], ['chibi', 'orc', 'casual'], ['realistic', 'dwarf', 'fantasy'], ['blocky', 'human', 'casual'], ['pixel', 'goblin', 'casual']];

describe('steady elbows', () => {
  for (const [style, race, theme] of BODIES)
    it(`${style} ${race}: no elbow jumps about while its hand is calm`, () => {
      const ch = generateCharacter(randomRecipe(5, style, theme, race));
      const sk = ch.skeleton;
      const L = sk.dims.hipY;
      let flicker = 0;
      for (const c of ch.clips) {
        // the frames that get exported (and shown)
        const N = Math.round(c.duration * 30);
        const f = Array.from({ length: N + 1 }, (_, i) => worldPose(sk, c.sample((i / N) * c.duration)).pos);
        const acc = (j: number, i: number) => Math.hypot(...[0, 1, 2].map((k) => f[i + 1][j][k] - 2 * f[i][j][k] + f[i - 1][j][k])) / L;
        for (const s of ['Left', 'Right'])
          for (let i = 1; i < N; i++) {
            const e = acc(sk.index[`${s}LowerArm`], i);
            if (e < 0.08 || e < 3 * acc(sk.index[`${s}Hand`], i)) continue;
            flicker++;
            expect.soft(e, `${c.name} ${s} at ${(i / 30).toFixed(2)}`).toBeLessThan(0.45);
          }
      }
      // (before: 116 to 230 frames a body, with jumps of a whole hip height)
      expect(flicker).toBeLessThan(90);
    }, 120_000);

  it('leaves a steady arm exactly alone, and steadies a flickering one without moving its hand', () => {
    const ch = generateCharacter(randomRecipe(5, 'realistic', 'casual', 'human'));
    const sk = ch.skeleton;
    const walk = ch.clips.find((c) => c.name === 'Walk')!;
    const [same] = steadyElbows(sk, [walk]);
    for (const t of [0, 0.2, 0.45]) expect(same.sample(t)).toEqual(walk.sample(t));
    // an aiming arm whose elbow flips sides on every other frame
    const aim = ch.clips.find((c) => c.name === 'RifleAim')!;
    const E = sk.index.LeftLowerArm;
    const H = sk.index.LeftHand;
    const bad: Clip = {
      ...aim,
      name: 'Flicker',
      sample: (t) => {
        const p = aim.sample(0);
        const w = worldPose(sk, p);
        const a = w.pos[sk.index.LeftUpperArm];
        const axis = [0, 1, 2].map((k) => w.pos[H][k] - a[k]) as V3;
        const parent = w.rot[sk.bones[sk.index.LeftUpperArm].parent];
        const inv = [-parent[0], -parent[1], -parent[2], parent[3]] as [number, number, number, number];
        const turn = qAxis(axis, Math.round(t * 30) % 2 ? 1 : 0);
        return { ...p, rot: { ...p.rot, LeftUpperArm: qMul(inv, qMul(turn, qMul(parent, p.rot.LeftUpperArm))) } };
      },
    };
    const [good] = steadyElbows(sk, [bad]);
    const moved = (c: Clip, j: number) => {
      let m = 0;
      for (let i = 1; i <= 60; i++) { const [p, q] = [i - 1, i].map((k) => worldPose(sk, c.sample(k / 30)).pos[j]); m = Math.max(m, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); }
      return m;
    };
    expect(moved(bad, E)).toBeGreaterThan(0.03);
    expect(moved(good, E)).toBeLessThan(0.25 * moved(bad, E));
    expect(moved(good, H)).toBeLessThan(0.002);
  });
});
