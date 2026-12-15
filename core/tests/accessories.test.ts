import { describe, expect, it } from 'vitest';
import { weightsOf } from '../src/core/body';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, STYLES, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';

/** accessories & bits: every new piece, by slot */
const NEW: [SlotId, string][] = [
  ['gear', 'pouches'], ['gear', 'holster'], ['gear', 'dagger'], ['gear', 'purse'],
  ['back', 'satchel'], ['back', 'bedroll'], ['armor', 'poncho'],
  ['neck', 'amulet'], ['neck', 'beads'], ['neck', 'dogtags'],
  ['mask', 'glasses'], ['mask', 'sunglasses'], ['mask', 'monocle'],
];
const ALL_STYLES = Object.keys(STYLES) as StyleId[];

describe('accessories', () => {
  for (const [slot, id] of NEW)
    it(`${slot} = ${id}: its parts exist, stay finite and above the floor in every style`, () => {
      for (const [i, style] of ALL_STYLES.entries()) {
        const rc = randomRecipe(800 + i, style, 'western', 'human');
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

  it('every piece exports as valid GLB, with and without a belt', () => {
    for (const [i, [slot, id]] of NEW.entries()) {
      const rc = randomRecipe(900 + i, ALL_STYLES[i % ALL_STYLES.length], 'survivor', 'human');
      rc.outfit[slot] = { ...rc.outfit[slot], id };
      if (i % 2) rc.outfit.belt = { ...rc.outfit.belt, id: 'none' };
      expect(exportGlb(generateCharacter(rc)).length, `${slot}=${id}`).toBeGreaterThan(10000);
    }
  }, 120_000);

  it('hip gear brings its own strap only when there is no belt', () => {
    const rc = randomRecipe(41, 'realistic', 'western', 'human');
    rc.outfit.gear = { ...rc.outfit.gear, id: 'pouches' };
    rc.outfit.belt = { ...rc.outfit.belt, id: 'belt' };
    expect(buildRawParts(rc, buildSkeleton(rc)).some((p) => p.name === 'gear.strap')).toBe(false);
    rc.outfit.belt = { ...rc.outfit.belt, id: 'none' };
    expect(buildRawParts(rc, buildSkeleton(rc)).some((p) => p.name === 'gear.strap')).toBe(true);
  });

  it('the holster swings with the right thigh', () => {
    const rc = randomRecipe(42, 'realistic', 'western', 'human');
    rc.outfit.gear = { ...rc.outfit.gear, id: 'holster' };
    const sk = buildSkeleton(rc);
    const thigh = weightsOf(sk, ['RightUpperLeg', 1])[0][0];
    const holster = buildRawParts(rc, sk).find((p) => p.name === 'gear.holster')!;
    expect(holster.rings.every((r) => r.w.some(([j]) => j === thigh))).toBe(true);
  });

  it('an amulet hangs outside a poncho', () => {
    const rc = randomRecipe(43, 'realistic', 'western', 'human');
    rc.outfit.armor = { ...rc.outfit.armor, id: 'poncho' };
    rc.outfit.neck = { ...rc.outfit.neck, id: 'amulet' };
    const parts = buildRawParts(rc, buildSkeleton(rc));
    const amulet = parts.find((p) => p.name === 'neck.amulet')!;
    const poncho = parts.find((p) => p.name === 'armor.poncho')!;
    const ay = amulet.rings[0].c[1];
    const near = poncho.rings.reduce((best, r) => (Math.abs(r.c[1] - ay) < Math.abs(best.c[1] - ay) ? r : best));
    expect(Math.min(...amulet.rings.map((r) => r.c[2]))).toBeGreaterThan(near.c[2] + near.b - 0.005);
  });

  it('a recipe saved before the gear slot existed still builds', () => {
    const rc = randomRecipe(44, 'realistic', 'casual', 'human');
    delete (rc.outfit as Partial<typeof rc.outfit>).gear;
    expect(exportGlb(generateCharacter(rc)).length).toBeGreaterThan(10000);
    // and a gear piece picked later, without colours, gets defaults
    (rc.outfit as Record<string, unknown>).gear = { id: 'purse' };
    expect(generateCharacter(rc).materials.gear.color).toMatch(/^#/);
  });
});
