import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, STYLES, THEMES, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

/** the zone wardrobe, by slot */
const NEW: [SlotId, string][] = [
  ['top', 'anorak'], ['top', 'tracktop'], ['bottom', 'trackpants'],
  ['mask', 'gp5'], ['mask', 'balaclava'], ['armor', 'hazmat'],
  ['gear', 'geiger'], ['back', 'zonepack'], ['hands', 'fingerless'],
];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('zone wardrobe', () => {
  for (const [slot, id] of NEW)
    it(`${slot} = ${id}: its parts exist, stay finite and above the floor in every style`, () => {
      for (const [i, style] of ALL_STYLES.entries()) {
        const rc = randomRecipe(1300 + i, style, 'stalker', 'human');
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

  it('the stalker theme exports as valid GLB across styles', () => {
    expect(THEMES.stalker).toBeDefined();
    for (const [i, style] of ALL_STYLES.entries())
      expect(exportGlb(generateCharacter(randomRecipe(1400 + i, style, 'stalker', 'human'))).length, style).toBeGreaterThan(10000);
  }, 120_000);

  it('track stripes and a zip are their own strips, on the sleeve and the front', () => {
    const rc = randomRecipe(77, 'realistic', 'stalker', 'human');
    rc.outfit.top = { ...rc.outfit.top, id: 'tracktop' };
    const names = buildRawParts(rc, buildSkeleton(rc)).map((p) => p.name);
    expect(names.filter((n) => n.startsWith('top.stripe.')).length).toBe(4);
    expect(names).toContain('top.zip');
  });
});
