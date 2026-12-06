import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, STYLES, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

/** the everyday wardrobe: every new piece, by slot */
const NEW: [SlotId, string][] = [
  ['top', 'shirt'], ['top', 'polo'], ['top', 'sweater'], ['top', 'blazer'], ['top', 'dress'],
  ['bottom', 'jeans'], ['bottom', 'longskirt'], ['feet', 'dressshoes'],
  ['head', 'fedora'], ['head', 'tophat'], ['head', 'cowboy'],
  ['neck', 'tie'], ['neck', 'bowtie'],
];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('everyday wardrobe', () => {
  for (const [slot, id] of NEW)
    it(`${slot} = ${id}: its parts exist, stay finite and above the floor in every style`, () => {
      for (const [i, style] of ALL_STYLES.entries()) {
        const rc = randomRecipe(600 + i, style, 'office', 'human');
        rc.outfit[slot] = { ...rc.outfit[slot], id };
        const parts = buildRawParts(rc, buildSkeleton(rc)).filter((p) => p.name.startsWith(`${slot}.`));
        expect(parts.length, `${style}`).toBeGreaterThan(0);
        for (const p of parts)
          for (const r of p.rings) {
            expect([...r.c, r.a, r.b].every(Number.isFinite), `${style} ${p.name}`).toBe(true);
            expect(r.c[1], `${style} ${p.name}`).toBeGreaterThan(-0.01);
          }
      }
    });

  it('every piece exports as valid GLB, also re-cut', () => {
    for (const [i, [slot, id]] of NEW.entries()) {
      const rc = randomRecipe(700 + i, ALL_STYLES[i % ALL_STYLES.length], 'office', 'human');
      rc.outfit[slot] = { ...rc.outfit[slot], id, cut: { sleeve: 60, length: 140, loose: 180 } };
      expect(exportGlb(generateCharacter(rc)).length, `${slot}=${id}`).toBeGreaterThan(10000);
    }
  }, 120_000);

  it('jeans are denim (blue, twill) in any theme', () => {
    for (const theme of ['casual', 'office', 'western', 'zombie']) {
      const rc = randomRecipe(31, 'realistic', theme, 'human');
      rc.outfit.bottom = { id: 'jeans', color: '#2f4a6e', color2: '#d8d0c0' };
      expect(generateCharacter(rc).materials.bottom.pattern).toBe('denim');
    }
  });

  it('a tie sits outside a blazer (never buried under the lapels)', () => {
    const rc = randomRecipe(32, 'realistic', 'office', 'human');
    rc.outfit.top = { ...rc.outfit.top, id: 'blazer' };
    rc.outfit.neck = { ...rc.outfit.neck, id: 'tie' };
    const parts = buildRawParts(rc, buildSkeleton(rc));
    const knot = parts.find((p) => p.name === 'neck.knot')!;
    const lapel = parts.find((p) => p.name === 'top.lapel')!;
    // compare at the knot's own height: the lapel ring nearest it
    const ky = knot.rings[0].c[1];
    const near = lapel.rings.reduce((best, r) => (Math.abs(r.c[1] - ky) < Math.abs(best.c[1] - ky) ? r : best));
    expect(knot.rings[0].c[2] + knot.rings[0].b).toBeGreaterThan(near.c[2] + near.b);
  });
});
