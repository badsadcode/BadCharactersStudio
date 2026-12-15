import { describe, expect, it } from 'vitest';
import { worldPose } from '../src/core/anim';
import { generateCharacter } from '../src/core/character';
import { qRotate } from '../src/core/math';
import { randomRecipe, type StyleId } from '../src/core/recipe';

/** side tilt (degrees) of each foot that stands on the floor, worst over the clip */
function groundedTilt(style: StyleId, clip: string) {
  const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
  const sk = ch.skeleton;
  const c = ch.clips.find((x) => x.name === clip)!;
  const restY = sk.bones[sk.index.LeftFoot].world[1];
  let worst = 0;
  for (let i = 0; i <= 40; i++) {
    const w = worldPose(sk, c.sample((i / 40) * c.duration));
    for (const n of ['LeftFoot', 'RightFoot']) {
      if (w.pos[sk.index[n]][1] > restY + 0.005 * sk.dims.H) continue;
      const u = qRotate(w.rot[sk.index[n]], [0, 1, 0]);
      worst = Math.max(worst, (Math.atan2(Math.abs(u[0]), u[1]) * 180) / Math.PI);
    }
  }
  return { worst, sk, c };
}

describe('level pelvis and flat feet', () => {
  for (const style of ['realistic', 'chibi', 'boxy'] as StyleId[])
    for (const clip of ['Idle', 'Walk', 'Run', 'StrafeLeft', 'CrouchWalk', 'Wave', 'LeanWall', 'StirPot'])
      it(`${style} ${clip}: feet on the floor stand flat (not on their edges)`, () => {
        // (a foot just lifting or setting down fades in and out of flat: a degree or so)
        expect(groundedTilt(style, clip).worst).toBeLessThan(1.5);
      });

  it('walking: the chest and head stay upright while the pelvis dips', () => {
    const { sk, c } = groundedTilt('chibi', 'Walk');
    let hips = 0;
    let chest = 0;
    for (let i = 0; i <= 40; i++) {
      const w = worldPose(sk, c.sample((i / 40) * c.duration));
      const tilt = (b: string) => {
        const u = qRotate(w.rot[sk.index[b]], [0, 1, 0]);
        return (Math.atan2(Math.abs(u[0]), u[1]) * 180) / Math.PI;
      };
      hips = Math.max(hips, tilt('Hips'));
      chest = Math.max(chest, tilt('UpperChest'));
    }
    expect(hips).toBeGreaterThan(1.5); // the pelvis still dips
    expect(chest).toBeLessThan(0.8);
  });

  for (const style of ['realistic', 'chibi'] as StyleId[])
    for (const clip of ['LadderUp', 'ClimbUp', 'RockClimbUp'])
      it(`${style} ${clip}: hands on the same wall as the feet, one per side`, () => {
        const ch = generateCharacter(randomRecipe(5, style, 'casual', 'human'));
        const sk = ch.skeleton;
        const c = ch.clips.find((x) => x.name === clip)!;
        let toe = -Infinity;
        const wrists: number[] = [];
        let gap = Infinity;
        for (let i = 0; i <= 20; i++) {
          const w = worldPose(sk, c.sample((i / 20) * c.duration));
          for (const n of ['LeftToes', 'RightToes']) toe = Math.max(toe, w.pos[sk.index[n]][2]);
          const L = w.pos[sk.index.LeftHand];
          const R = w.pos[sk.index.RightHand];
          wrists.push(L[2], R[2]);
          gap = Math.min(gap, L[0] - R[0]);
        }
        // every wrist within a hand's length of the wall the toes reach, none past it
        for (const z of wrists) {
          expect(z).toBeLessThan(toe + 0.15 * sk.dims.footLen);
          expect(z).toBeGreaterThan(toe - 0.7 * sk.dims.handLen);
        }
        expect(gap).toBeGreaterThan(0); // never crossed
      });
});
