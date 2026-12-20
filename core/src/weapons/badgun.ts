/**
 * BadGun (https://github.com/badsadcode/BadGun, vendored as a git submodule) as the studio's
 * weapon source: archetype + style + seed → a procedural, painted weapon GLB whose SOCKET_* nodes
 * tell our characters where their hands, shoulder and eye go.
 */
import { buildManifest, generate, STYLES, toGLB } from '../../vendor/BadGun/src/index';
import { holdFromSockets, WeaponHold } from '../core/hold';
import type { V3 } from '../core/math';

export const WEAPON_ARCHETYPES = ['rifle', 'smg', 'shotgun', 'sniper', 'lmg', 'pistol', 'crossbow'] as const;
export type WeaponArchetype = (typeof WEAPON_ARCHETYPES)[number];
export const WEAPON_STYLES = Object.keys(STYLES);

export interface WeaponRecipe {
  archetype: WeaponArchetype;
  style: string;
  seed: number;
  /** embed the weapon in the exported character GLB (parented to the hand) */
  embed?: boolean;
}

export interface BuiltWeapon {
  recipe: WeaponRecipe;
  glb: Uint8Array;
  hold: WeaponHold;
  name: string;
  /** link back to the BadGun playground for this exact weapon */
  url: string;
}

/** where every part and socket of the weapon is, in the weapon's frame (its nodes are only moved, not turned) */
function partPositions(glb: Uint8Array): Record<string, V3> {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + view.getUint32(12, true)))) as { nodes: { name?: string; translation?: number[]; children?: number[] }[]; scenes: { nodes: number[] }[] };
  const out: Record<string, V3> = {};
  const walk = (i: number, at: V3) => {
    const n = json.nodes[i];
    const p = [0, 1, 2].map((a) => at[a] + (n.translation?.[a] ?? 0)) as V3;
    if (n.name) out[n.name] = p;
    n.children?.forEach((c) => walk(c, p));
  };
  json.scenes[0].nodes.forEach((i) => walk(i, [0, 0, 0]));
  return out;
}

const cache = new Map<string, BuiltWeapon>();

export function buildWeapon(r: WeaponRecipe): BuiltWeapon {
  const key = `${r.archetype}/${r.style}/${r.seed}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, recipe: r };
  const w = generate({ archetype: r.archetype, style: r.style as Parameters<typeof generate>[0]['style'], seed: r.seed });
  const m = buildManifest(w);
  const glb = toGLB(w);
  const action = (n: string) => {
    const a = m.animations.find((x) => x.name === n);
    return a && { duration: a.duration, events: a.events, parts: a.parts };
  };
  const built: BuiltWeapon = {
    recipe: r,
    glb,
    hold: { ...holdFromSockets(m.sockets.map((s) => ({ name: s.name, position: s.position as V3 })), r.archetype), parts: partPositions(glb), reload: action('Reload'), cycle: action('Cycle') },
    name: m.name,
    url: `https://badsadcode.github.io/BadGun/#${encodeURIComponent(JSON.stringify({ archetype: r.archetype, style: r.style, seed: r.seed }))}`,
  };
  if (cache.size > 24) cache.clear();
  cache.set(key, built);
  return built;
}
