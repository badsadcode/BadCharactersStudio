import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { GARMENTS, randomRecipe, type CharacterRecipe, type SlotId, type StyleId } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { exportGlb } from '../src/export/gltf';
import type { GarmentCut } from '../src/core/cut';
import type { Part } from '../src/core/loft';

const STYLES: StyleId[] = ['realistic', 'blocky', 'chibi', 'voxel'];

const dressed = (style: StyleId, seed: number, outfit: Partial<Record<SlotId, string>>, cut: Partial<Record<SlotId, GarmentCut>> = {}): CharacterRecipe => {
  const r = randomRecipe(seed, style, 'casual', 'human');
  for (const [slot, id] of Object.entries(outfit) as [SlotId, string][]) r.outfit[slot] = { ...r.outfit[slot], id };
  for (const [slot, c] of Object.entries(cut) as [SlotId, GarmentCut][]) r.outfit[slot] = { ...r.outfit[slot], cut: c };
  return r;
};
const named = (parts: Part[], re: RegExp) => parts.filter((p) => re.test(p.name));
const lowest = (ps: Part[]) => Math.min(...ps.flatMap((p) => p.rings.map((r) => r.c[1])));
const finite = (ps: Part[]) => ps.every((p) => p.rings.every((r) => [...r.c, r.a, r.b].every(Number.isFinite)));

describe('garment cut', () => {
  it('a default cut changes nothing', () => {
    const plain = dressed('realistic', 5, { top: 'tee', bottom: 'pants' });
    const cut = dressed('realistic', 5, { top: 'tee', bottom: 'pants' }, { top: { sleeve: 100, length: 100, loose: 100 } });
    const a = buildRawParts(plain, buildSkeleton(plain));
    const b = buildRawParts(cut, buildSkeleton(cut));
    expect(JSON.stringify(b.map((p) => p.rings))).toBe(JSON.stringify(a.map((p) => p.rings)));
  });

  it('sleeves: 0 removes them, shorter sleeves end higher up the arm', () => {
    const at = (sleeve: number) => {
      const rc = dressed('realistic', 6, { top: 'longsleeve' }, { top: { sleeve } });
      return named(buildRawParts(rc, buildSkeleton(rc)), /^top\.sleeve\.L/);
    };
    expect(at(0)).toHaveLength(0);
    const full = at(100)[0];
    const half = at(50)[0];
    const len = (p: Part) => Math.hypot(...([0, 1, 2] as const).map((i) => p.rings[p.rings.length - 1].c[i] - p.rings[0].c[i]));
    expect(len(half)).toBeLessThan(len(full) * 0.7);
  });

  it('length: trousers become shorts, a robe gets longer but never goes through the floor', () => {
    const legs = (length: number) => {
      const rc = dressed('realistic', 7, { bottom: 'pants' }, { bottom: { length } });
      return lowest(named(buildRawParts(rc, buildSkeleton(rc)), /^bottom\.leg\./));
    };
    expect(legs(40)).toBeGreaterThan(legs(100) + 0.2);
    const rc = dressed('realistic', 8, { top: 'robe' }, { top: { length: 400 } });
    const sk = buildSkeleton(rc);
    expect(lowest(named(buildRawParts(rc, sk), /^top\.skirt/))).toBeGreaterThan(0);
  });

  it('loose makes the layer thicker', () => {
    const r = (loose: number) => {
      const rc = dressed('realistic', 9, { top: 'tee' }, { top: { loose } });
      return named(buildRawParts(rc, buildSkeleton(rc)), /^top\.body$/)[0].rings[2].a;
    };
    expect(r(300)).toBeGreaterThan(r(100));
    expect(r(20)).toBeLessThan(r(100));
  });

  it('extreme cuts on every top / bottom / feet / hands garment build, stay finite and export', () => {
    const extremes: GarmentCut[] = [
      { sleeve: 0, length: 0, loose: 0 },
      { sleeve: 1000, length: 1000, loose: 1000 },
      { sleeve: -50, length: -50, loose: -50 },
      { sleeve: 33, length: 150, loose: 250 },
    ];
    let n = 0;
    for (const slot of ['top', 'bottom', 'feet', 'hands'] as SlotId[])
      for (const id of Object.keys(GARMENTS[slot]))
        for (const [i, c] of extremes.entries()) {
          const style = STYLES[(n + i) % STYLES.length];
          const rc = dressed(style, 100 + n, { [slot]: id }, { [slot]: c });
          const sk = buildSkeleton(rc);
          expect(finite(buildRawParts(rc, sk)), `${slot}=${id} ${JSON.stringify(c)} ${style}`).toBe(true);
          if (i === 3) expect(exportGlb(generateCharacter(rc)).length).toBeGreaterThan(10000);
          n++;
        }
  }, 120_000);
});
