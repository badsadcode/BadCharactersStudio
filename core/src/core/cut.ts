/**
 * Garment cut: per outfit slot, re-cut what the generator made: sleeve length, hem / leg / shaft
 * length, and how loose it sits. All values are percent of the garment as designed (100 = as made),
 * unbounded on purpose (happy accidents), with only the impossible guarded.
 *
 * It needs no knowledge of individual garments. Every shell remembers how it was cut from the body
 * (its ShellSpec: source part, ring range, inflate), so a cut simply re-slices those numbers:
 *
 *  - Sleeves (top): every top shell on an arm is scaled toward the shoulder (k → k·s). Cuffs and
 *    trims ride along proportionally; 0 = sleeveless.
 *  - Length, top: skirts, robes and coat tails (the parts with their own leg-following weights)
 *    stretch downward from their top; a top without those moves its hem toward or away from the neck.
 *  - Length, bottom: trouser legs scale from the hip (shorts ↔ trousers). Skirts stretch.
 *  - Length, feet: boot shafts scale up from the foot. Length, hands: glove cuffs up from the wrist.
 *  - Loose (every slot): each shell's layer thickness (inflate + flare) is multiplied; skirts and
 *    coat tails grow by the same amount around.
 *
 * Runs inside buildClothing after every garment builder and before torn hems, so torn hems, culling
 * of hidden skin and fit all work on the re-cut garment. Default cut = the garment exactly as made.
 */
import { anchor, Part, Ring, sampleRing } from './loft';
import { shell } from './shell';
import type { CharacterRecipe, SlotId } from './recipe';
import type { Skeleton } from './skeleton';

export interface GarmentCut {
  /** sleeve length, % of as made (top) */
  sleeve?: number;
  /** hem / leg / shaft / cuff length, % of as made */
  length?: number;
  /** layer thickness, % of as made */
  loose?: number;
}

export const CUT_KEYS: { key: keyof GarmentCut; label: string; min: number; max: number; step: number; def: number; unit: string; slots: SlotId[]; tip: string }[] = [
  { key: 'sleeve', label: 'Sleeves', min: 0, max: 150, step: 1, def: 100, unit: '%', slots: ['top'], tip: 'Sleeve length. 0 = sleeveless; cuffs and trims move along.' },
  { key: 'length', label: 'Length', min: 0, max: 200, step: 1, def: 100, unit: '%', slots: ['top', 'bottom', 'feet', 'hands'], tip: 'Top: hem or skirt/coat length. Bottom: leg length (shorts ↔ trousers). Feet: boot shaft. Hands: glove cuff.' },
  { key: 'loose', label: 'Loose', min: 20, max: 300, step: 1, def: 100, unit: '%', slots: ['hair', 'head', 'mask', 'top', 'bottom', 'legs', 'feet', 'hands', 'armor', 'belt', 'neck'], tip: 'How far the garment stands off the body (layer thickness).' },
];

/** true when a cut changes nothing */
export function isDefaultCut(c?: GarmentCut): boolean {
  return !c || CUT_KEYS.every((k) => (c[k.key] ?? k.def) === k.def);
}

const BODY_MATERIALS = new Set(['skin', 'face', 'joint']);
const slotOf = (p: Part) => p.name.split('.')[0] as SlotId;
/** a percent as a factor, never inside-out */
const factor = (v: number | undefined) => Math.max(0, Number.isFinite(v) ? (v as number) / 100 : 1);

/** re-cut the garments of every slot that has a cut; parts of other slots pass through */
export function applyCuts(rc: CharacterRecipe, sk: Skeleton, parts: Part[], e: number): Part[] {
  const cuts = new Map<SlotId, GarmentCut>();
  for (const s of Object.keys(rc.outfit) as SlotId[]) {
    const c = rc.outfit[s]?.cut;
    if (s !== 'prop' && !isDefaultCut(c)) cuts.set(s, c!);
  }
  if (!cuts.size) return parts;
  const floorY = 0.01 * sk.dims.u;
  const out: Part[] = [];
  // a top that has skirts / tails takes its Length there, not at the body hem
  const hasDrape = new Set<SlotId>();
  for (const p of parts) if (p.vertexWeights && !BODY_MATERIALS.has(p.material)) hasDrape.add(slotOf(p));
  /** where a re-cut top now ends (pockets below it go) */
  let topHemY = -Infinity;

  for (const p of parts) {
    const slot = slotOf(p);
    const c = cuts.get(slot);
    if (!c || BODY_MATERIALS.has(p.material)) {
      out.push(p);
      continue;
    }
    const sleeve = factor(c.sleeve);
    const length = factor(c.length);
    const loose = Math.max(0.05, factor(c.loose));
    const sp = p.spec;

    if (sp && !sp.body) {
      const last = sp.rings.length - 1;
      const limb = sp.src.split('.')[0]; // arm, leg, torso, head, neck, foot, hand…
      let k0 = sp.k0;
      let k1 = sp.k1;
      // scale ring positions toward `a` by f (a = the anchor the garment hangs from)
      const toward = (a: number, f: number) => {
        k0 = a + (k0 - a) * f;
        k1 = a + (k1 - a) * f;
      };
      if (slot === 'top' && limb === 'arm') toward(0, sleeve);
      else if (slot === 'bottom' && limb === 'leg') toward(0, length);
      else if (slot === 'feet' && limb === 'leg') toward(last, length);
      else if (slot === 'hands' && limb === 'arm') toward(last, length);
      else if (slot === 'top' && limb === 'torso' && !hasDrape.has('top')) {
        // the hem moves; everything hangs from the base of the neck
        let neck = last;
        try {
          neck = anchor(sp.rings, 'neckBase');
        } catch {
          /* torso without a neck tag: hang from the top ring */
        }
        if (k0 < neck) toward(neck, length);
      }
      k0 = Math.max(0, Math.min(last, k0));
      k1 = Math.max(0, Math.min(last, k1));
      if (k1 - k0 < 0.05) continue; // cut away entirely (sleeve 0, Length 0)
      if (k0 === sp.k0 && k1 === sp.k1 && loose === 1) {
        out.push(p);
        continue;
      }
      // flare progress at the new ends, so a trimmed bell sleeve keeps its share of the bell
      const span = Math.max(1e-9, sp.k1 - sp.k0);
      const f0g = sp.f0 ?? 0;
      const f1g = sp.f1 ?? 1;
      const fAt = (k: number) => f0g + ((f1g - f0g) * (k - sp.k0)) / span;
      if (slot === 'top' && limb === 'torso' && k0 !== sp.k0) topHemY = Math.max(topHemY, sampleRing(sp.rings, k0).c[1]);
      const o = { ...sp.o, inflate: sp.o.inflate * loose, flare: sp.o.flare !== undefined ? sp.o.flare * loose : undefined };
      out.push({ ...shell(p.name, { id: sp.src, rings: sp.rings, lod: p.lod }, k0, k1, o, fAt(k0), fAt(k1)), vertexWeights: p.vertexWeights });
      continue;
    }

    if (p.vertexWeights) {
      // skirts, robes, coat tails: stretch down from the top, grow around by the extra looseness
      const L = slot === 'top' || slot === 'bottom' ? length : 1;
      const top = p.rings[0].c[1];
      const grow = (loose - 1) * 3 * e;
      const rings: Ring[] = p.rings.map((r) => ({
        ...r,
        c: [r.c[0], Math.max(floorY, top + (r.c[1] - top) * L), r.c[2]],
        a: Math.max(r.a * 0.2, r.a + grow),
        b: Math.max(r.b * 0.2, r.b + grow),
      }));
      // a zero-length drape is gone
      if (Math.abs(rings[rings.length - 1].c[1] - top) < 0.01 * sk.dims.u) continue;
      out.push({ ...p, rings });
      continue;
    }

    // rigid bits (pockets, buckles, pouches): drop the ones the cut took away
    if (slot === 'top' && sleeve < 0.5 && /arm|sleeve|elbow/.test(p.name)) continue;
    out.push(p);
  }
  if (topHemY === -Infinity) return out;
  const centreY = (p: Part) => p.rings.reduce((s, r) => s + r.c[1], 0) / p.rings.length;
  return out.filter((p) => !(slotOf(p) === 'top' && !p.spec && !p.vertexWeights && centreY(p) < topHemY));
}
