import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { worldPose } from '../src/core/anim';
import { generateCharacter } from '../src/core/character';
import { fingerBoneNames } from '../src/core/fingers';
import { randomRecipe, type StyleId } from '../src/core/recipe';
import { exportGlb } from '../src/export/gltf';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const validator = require('gltf-validator');

const make = (fingers: number, style: StyleId = 'realistic', theme = 'casual') => {
  const rc = randomRecipe(5, style, theme, 'human');
  rc.rig = { ...rc.rig, fingers };
  return generateCharacter(rc);
};

describe('fingers', () => {
  it('a mitten (no fingers) is the 25-bone rig exactly as before', () => {
    const ch = make(0);
    expect(ch.skeleton.bones.length).toBe(25);
    expect(ch.skeleton.bones.some((b) => /Index|Middle|Ring|Little|ThumbIntermediate/.test(b.name))).toBe(false);
  });

  for (const n of [1, 2, 3, 4])
    it(`${n} finger${n > 1 ? 's' : ''}: bones named like Unity's, after the first 25, valid GLB`, async () => {
      const ch = make(n);
      const names = ch.skeleton.bones.map((b) => b.name);
      expect(names.slice(0, 25)).toEqual(make(0).skeleton.bones.map((b) => b.name));
      for (const side of ['Left', 'Right'] as const) for (const b of fingerBoneNames(side, n)) expect(names, b).toContain(b);
      expect(names.length).toBe(25 + 2 * (2 + 3 * n));
      const report = await validator.validateBytes(exportGlb(ch));
      expect(report.issues.numErrors).toBe(0);
    }, 60_000);

  it('hands make the shape the clip needs: a fist punches, a hand points, a hand grips a ladder', () => {
    const ch = make(4);
    const sk = ch.skeleton;
    /** how far the index fingertip is from the wrist, as a share of the hand's length (curled = short) */
    const reach = (clip: string, side: 'Left' | 'Right', t = 0.5) => {
      const c = ch.clips.find((x) => x.name === clip)!;
      const w = worldPose(sk, c.sample(t * c.duration));
      const wrist = w.pos[sk.index[`${side}Hand`]];
      const tip = w.pos[sk.index[`${side}IndexDistal`]];
      return Math.hypot(tip[0] - wrist[0], tip[1] - wrist[1], tip[2] - wrist[2]) / sk.dims.handLen;
    };
    const point = reach('Point', 'Right');
    const fist = reach('PunchRightHigh', 'Right', 0.05);
    const relaxed = reach('Idle', 'Left');
    expect(point).toBeGreaterThan(relaxed);
    expect(relaxed).toBeGreaterThan(fist);
    expect(reach('LadderUp', 'Left')).toBeLessThan(relaxed);
  });

  for (const style of ['chibi', 'blocky', 'voxel', 'sculpted'] as StyleId[])
    it(`${style}: fingers, gloves and claws build and export`, () => {
      const ch = make(3, style, 'soldier');
      expect(exportGlb(ch).length).toBeGreaterThan(10000);
      const rc = randomRecipe(9, style, 'casual', 'werewolf');
      rc.rig = { ...rc.rig, fingers: 4 };
      rc.outfit.hands = { ...rc.outfit.hands, id: 'gloves' };
      expect(exportGlb(generateCharacter(rc)).length).toBeGreaterThan(10000);
    }, 60_000);
});
