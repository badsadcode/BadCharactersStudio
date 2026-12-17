import { describe, expect, it } from 'vitest';
import { buildRawParts, generateCharacter } from '../src/core/character';
import { randomRecipe, THEMES } from '../src/core/recipe';
import { buildSkeleton } from '../src/core/skeleton';
import { SKIN_ATLAS } from '../src/core/skinpaint';
import { exportGlb } from '../src/export/gltf';

describe('Pixel Painted style', () => {
  const rc = randomRecipe(5, 'pixel', 'casual', 'human');
  rc.outfit.top = { ...rc.outfit.top, id: 'none' };
  rc.outfit.beard = { ...rc.outfit.beard, id: 'full' };
  rc.outfit.mask = { ...rc.outfit.mask, id: 'none' };

  it('paints the skin into an atlas, and every skin part maps inside its own tile', () => {
    const ch = generateCharacter(rc);
    const skin = ch.materials.skin;
    expect(skin.texture?.width).toBe(SKIN_ATLAS);
    const prim = ch.primitives.find((p) => p.material === 'skin')!;
    const uv = prim.mesh.uvs;
    for (let i = 0; i < uv.length; i++) expect(uv[i], `uv ${i}`).toBeGreaterThanOrEqual(0), expect(uv[i]).toBeLessThanOrEqual(1);
    // the texture is not flat: anatomy is painted on
    const px = skin.texture!.rgba;
    const vals = new Set<number>();
    for (let i = 0; i < 128 * 96 * 4; i += 4) vals.add(px[i]);
    expect(vals.size).toBeGreaterThan(20);
  });

  it('rings keep their place along the part (painted knees stay on the knees after simplification)', () => {
    const parts = buildRawParts(rc, buildSkeleton(rc));
    const leg = parts.find((p) => p.id === 'leg.L')!;
    expect(leg.uv?.mode).toBe('atlas');
    const vs = leg.rings.map((r) => r.v!);
    expect(vs[0]).toBe(0);
    expect(vs[vs.length - 1]).toBeCloseTo(1, 6);
    for (let i = 1; i < vs.length; i++) expect(vs[i]).toBeGreaterThan(vs[i - 1]);
  });

  it('paints beards instead of building them (except the long one)', () => {
    const names = buildRawParts(rc, buildSkeleton(rc)).map((p) => p.name);
    expect(names.some((n) => n.startsWith('beard.'))).toBe(false);
    const long = { ...rc, outfit: { ...rc.outfit, beard: { ...rc.outfit.beard, id: 'long' } } };
    expect(buildRawParts(long, buildSkeleton(long)).some((p) => p.name.startsWith('beard.'))).toBe(true);
  });

  it('exports crisp: the skin texture uses a nearest, no-mipmap sampler', () => {
    const glb = exportGlb(generateCharacter(rc));
    const jl = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
    const mat = json.materials.find((m: any) => /skin/i.test(m.name) && m.pbrMetallicRoughness.baseColorTexture);
    expect(mat).toBeDefined();
    const sampler = json.samplers[json.textures[mat.pbrMetallicRoughness.baseColorTexture.index].sampler];
    expect(sampler.magFilter).toBe(9728);
    expect(sampler.minFilter).toBe(9728);
  });

  it('every theme builds and exports in this style', () => {
    for (const [i, theme] of Object.keys(THEMES).entries()) expect(exportGlb(generateCharacter(randomRecipe(2000 + i, 'pixel', theme, 'human'))).length, theme).toBeGreaterThan(10000);
  }, 300_000);
});
