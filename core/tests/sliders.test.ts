import { describe, expect, it } from 'vitest';
import { buildBody } from '../src/core/body';
import type { ShapeKey } from '../src/core/races';
import { randomRecipe, STYLES, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';

/** stretches of the body, by part and ring tags */
const PLACES = {
  thigh: ['leg.L', ['thighTop', 'midThigh']],
  calf: ['leg.L', ['calf']],
  ankle: ['leg.L', ['ankle']],
  // (on segmented bodies the joints are the hinges between the blocks)
  joint: ['leg.L', ['knee', 'ankle']],
  upper: ['arm.L', ['deltoid', 'bicep']],
  fore: ['arm.L', ['forearm']],
  hip: ['torso', ['hip']],
  waist: ['torso', ['waist']],
  chest: ['torso', ['chest']],
} as const;
type Place = keyof typeof PLACES;
/** each slider: the place it must change, and the places it must leave alone */
const RULES: [ShapeKey, Place, Place[]][] = [
  ['thighs', 'thigh', ['calf', 'ankle', 'upper', 'fore', 'waist', 'chest']],
  ['calves', 'calf', ['thigh', 'upper', 'fore', 'hip', 'waist', 'chest']],
  ['upperArms', 'upper', ['fore', 'thigh', 'calf', 'chest']],
  ['forearms', 'fore', ['upper', 'thigh', 'calf', 'chest']],
  ['joints', 'joint', ['upper', 'thigh', 'hip', 'waist', 'chest']],
  ['shoulders', 'chest', ['hip', 'waist', 'thigh', 'calf']],
  ['chest', 'chest', ['hip', 'waist', 'thigh', 'calf']],
  ['bust', 'chest', ['hip', 'waist', 'thigh', 'calf']],
  ['waist', 'waist', ['hip', 'chest', 'thigh', 'calf']],
  ['belly', 'waist', ['hip', 'chest', 'thigh', 'calf']],
  ['hips', 'hip', ['waist', 'chest', 'thigh', 'calf']],
  ['glutes', 'hip', ['waist', 'chest', 'thigh', 'calf']],
  ['hipJoints', 'hip', ['waist', 'chest', 'thigh', 'calf']],
  ['legThickness', 'thigh', ['waist', 'chest', 'upper', 'fore']],
  ['armThickness', 'upper', ['waist', 'chest', 'thigh', 'calf']],
];

describe('body sliders', () => {
  for (const style of Object.keys(STYLES) as StyleId[])
    it(`${style}: every slider changes its own part and leaves the others alone`, () => {
      const box = STYLES[style].section === 'box';
      const size = (key?: ShapeKey, v = 0) => {
        const rc = randomRecipe(5, style, 'casual', 'human');
        Object.assign(rc.body, { muscle: 0.3, fat: 0.2, gender: 0.3, shape: key ? { [key]: v } : {} });
        const parts = buildBody(rc, buildSkeleton(rc));
        const at = (p: Place) =>
          parts[PLACES[p][0]].rings
            .filter((r) => (PLACES[p][1] as readonly string[]).includes(r.tag!))
            // what the mesh shows: half width, front and back faces (boxes don't draw bulges)
            .flatMap((r) => [r.a, r.b + r.c[2] + (box ? 0 : (r.fb ?? 0)), r.b - r.c[2] + (box ? 0 : (r.bb ?? 0))]);
        return Object.fromEntries((Object.keys(PLACES) as Place[]).map((p) => [p, at(p)])) as Record<Place, number[]>;
      };
      const rest = size();
      const moved = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]) / Math.abs(b[i])));
      const wrong: string[] = [];
      // past ±1 too: the sliders are unbounded
      for (const [key, own, others] of RULES)
        for (const v of [-1.3, 1, 1.3]) {
          const s = size(key, v);
          if (!(v < 0 && key === 'belly') && moved(s[own], rest[own]) < 0.005) wrong.push(`${key} ${v} does nothing to the ${own}`);
          for (const o of others) if (moved(s[o], rest[o]) > 0.001) wrong.push(`${key} ${v} moves the ${o} by ${(moved(s[o], rest[o]) * 100).toFixed(1)}%`);
        }
      expect(wrong).toEqual([]);
    });
});
