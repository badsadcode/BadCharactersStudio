import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { GARMENTS, randomRecipe, STYLES, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

const HAIR = ['buzz', 'undercut', 'sidepart', 'slick', 'bob', 'curly', 'afro', 'braids', 'dreads'];
const BEARD = ['long', 'chinstrap', 'vandyke', 'mutton'];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('hairstyles and beards', () => {
  it('are in the catalogue', () => {
    for (const h of HAIR) expect(GARMENTS.hair[h], h).toBeDefined();
    for (const b of BEARD) expect(GARMENTS.beard[b], b).toBeDefined();
  });
  for (const [slot, ids] of [['hair', HAIR], ['beard', BEARD]] as const)
    for (const id of ids)
      it(`${slot} = ${id}: parts exist and stay finite in every style, with and without a hat`, () => {
        for (const [i, style] of ALL_STYLES.entries()) {
          const rc = randomRecipe(1700 + i, style, 'casual', 'human');
          rc.outfit[slot] = { ...rc.outfit[slot], id };
          rc.outfit.mask = { ...rc.outfit.mask, id: 'none' };
          rc.outfit.head = { ...rc.outfit.head, id: i % 3 === 0 ? 'beanie' : 'none' };
          const parts = buildRawParts(rc, buildSkeleton(rc)).filter((p) => p.name.startsWith(`${slot}.`));
          const hatted = i % 3 === 0;
          // (painted styles paint beards into the face instead of building them)
          const painted = slot === 'beard' && STYLES[style].paintSkin && id !== 'long';
          if (!(hatted && (id === 'buzz' || id === 'undercut')) && !painted) expect(parts.length, style).toBeGreaterThan(0);
          for (const p of parts) for (const r of p.rings) expect([...r.c, r.a, r.b].every(Number.isFinite), `${style} ${p.name}`).toBe(true);
        }
      });
  it('a full gas mask hides hair and beard', () => {
    const rc = randomRecipe(3, 'realistic', 'casual', 'human');
    rc.outfit.hair = { ...rc.outfit.hair, id: 'afro' };
    rc.outfit.beard = { ...rc.outfit.beard, id: 'long' };
    rc.outfit.mask = { ...rc.outfit.mask, id: 'gp5' };
    const names = buildRawParts(rc, buildSkeleton(rc)).map((p) => p.name);
    expect(names.some((n) => n.startsWith('hair.') || n.startsWith('beard.'))).toBe(false);
  });
  it('braids and dreads export as valid GLB', () => {
    for (const [i, id] of ['braids', 'dreads'].entries()) {
      const rc = randomRecipe(1800 + i, 'stylized', 'casual', 'human');
      rc.outfit.hair = { ...rc.outfit.hair, id };
      expect(exportGlb(generateCharacter(rc)).length).toBeGreaterThan(10000);
    }
  }, 60_000);
});
