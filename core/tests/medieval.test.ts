import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, STYLES, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

/** the medieval wardrobe: every new piece, by slot */
const NEW: [SlotId, string][] = [
  ['head', 'kettle'], ['head', 'nasal'], ['head', 'bascinet'], ['head', 'coif'],
  ['top', 'gambeson'],
  ['armor', 'hauberk'], ['armor', 'surcoat'], ['armor', 'brigandine'], ['armor', 'leather'],
  ['legs', 'chausses'], ['hands', 'bracers'], ['feet', 'turnshoes'],
  ['belt', 'swordbelt'], ['back', 'roundshield'], ['back', 'heater'],
];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('medieval wardrobe', () => {
  for (const [slot, id] of NEW)
    it(`${slot} = ${id}: its parts exist, stay finite and above the floor in every style`, () => {
      for (const [i, style] of ALL_STYLES.entries()) {
        const rc = randomRecipe(300 + i, style, 'menatarms', 'human');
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
      const rc = randomRecipe(400 + i, ALL_STYLES[i % ALL_STYLES.length], 'menatarms', 'human');
      rc.outfit[slot] = { ...rc.outfit[slot], id, cut: { sleeve: 60, length: 140, loose: 180 } };
      expect(exportGlb(generateCharacter(rc)).length, `${slot}=${id}`).toBeGreaterThan(10000);
    }
  }, 120_000);

  it('mail and quilting come as the garment default, and "solid" turns them off', () => {
    const rc = randomRecipe(7, 'realistic', 'menatarms', 'human');
    rc.outfit.armor = { id: 'hauberk', color: '#b8bcc2', color2: '#9a9fa6' };
    rc.outfit.top = { id: 'gambeson', color: '#8d2b2b', color2: '#5a3a22' };
    const ch = generateCharacter(rc);
    expect(ch.materials.armor.pattern).toBe('mail');
    expect(ch.materials.top.pattern).toBe('quilted');
    rc.outfit.armor = { ...rc.outfit.armor, pattern: 'solid' };
    expect(generateCharacter(rc).materials.armor.pattern).toBeUndefined();
  });
});
