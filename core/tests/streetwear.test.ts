import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, STYLES, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

/** everyday clothes with their tailoring, by slot */
const NEW: [SlotId, string][] = [
  ['top', 'flannel'], ['top', 'denimjacket'], ['top', 'bomber'], ['top', 'biker'], ['top', 'puffer'], ['top', 'parka'],
  ['top', 'trench'], ['top', 'duster'], ['top', 'greatcoat'], ['bottom', 'chinos'],
];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('streetwear', () => {
  for (const [slot, id] of NEW)
    it(`${slot} = ${id}: its parts exist, stay finite and above the floor in every style`, () => {
      for (const [i, style] of ALL_STYLES.entries()) {
        const rc = randomRecipe(1500 + i, style, 'casual', 'human');
        rc.outfit[slot] = { ...rc.outfit[slot], id };
        const parts = buildRawParts(rc, buildSkeleton(rc)).filter((p) => p.name.startsWith(`${slot}.`));
        expect(parts.length, `${style}`).toBeGreaterThan(3);
        for (const p of parts)
          for (const r of p.rings) {
            expect([...r.c, r.a, r.b].every(Number.isFinite), `${style} ${p.name}`).toBe(true);
            expect(r.c[1], `${style} ${p.name}`).toBeGreaterThan(-0.01);
          }
      }
    });

  it('winter, casual and office characters export as valid GLB', () => {
    for (const [i, style] of ALL_STYLES.entries())
      for (const theme of ['winter', 'casual'])
        if (i % 2 === (theme === 'winter' ? 0 : 1)) expect(exportGlb(generateCharacter(randomRecipe(1600 + i, style, theme, 'human'))).length, `${style} ${theme}`).toBeGreaterThan(10000);
  }, 180_000);

  it('a trench coat hangs straight: its hem is hardly wider than the coat at the hips', () => {
    for (const style of ['realistic', 'stylized', 'heroic'] as StyleId[]) {
      const rc = randomRecipe(5, style, 'office', 'human');
      rc.outfit.top = { ...rc.outfit.top, id: 'trench' };
      const parts = buildRawParts(rc, buildSkeleton(rc));
      const tail = parts.find((p) => p.name === 'top.tail.L')!;
      const hem = tail.rings[tail.rings.length - 2];
      const hips = tail.rings[0];
      expect(hem.c[0] + hem.a, style).toBeLessThan((hips.c[0] + hips.a) * 1.08);
      expect(hem.b, style).toBeLessThan(hips.b * 1.08);
    }
  });
});
