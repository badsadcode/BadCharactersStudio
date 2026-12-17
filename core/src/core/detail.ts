/**
 * Small garment details shared by the wardrobes: stripes and seams that run along a sleeve or a
 * trouser leg, zips, cords, patch pockets with flaps. They are what turns "a tube in a colour"
 * into a jacket.
 *
 * Everything follows the body part it sits on, ring by ring, with that ring's skin weights, so a
 * stripe bends at the elbow with the sleeve under it.
 */
import { box } from './clothing';
import { limbFrame } from './body';
import { inflateRing, Part, ring, ringPoint, sampleRing, type Ring, type Weights } from './loft';
import { add, norm, scale, sub, V3 } from './math';
import type { wardrobeKit } from './military';
import { KTag } from './clothing';

/** a point on a part's surface at fractional ring k, angle `th` (radians, in the ring's own frame), `lift` out from it */
export function surfaceAt(part: Part, k: number, th: number, lift: number): { p: V3; out: V3; along: V3; r: Ring } {
  const r = inflateRing(sampleRing(part.rings, k), lift);
  const [x, y] = ringPoint(r, th);
  const p = add(add(r.c, scale(r.p, x)), scale(r.q, y));
  // outward: the ellipse's normal at that point
  const out = norm(add(scale(r.p, x / (r.a * r.a || 1)), scale(r.q, y / (r.b * r.b || 1))));
  const next = sampleRing(part.rings, Math.min(part.rings.length - 1, k + 0.05));
  const prev = sampleRing(part.rings, Math.max(0, k - 0.05));
  return { p, out, along: norm(sub(next.c, prev.c)), r };
}

/**
 * A flat strip on a part's surface from ring k0 to k1 at angle `th`: tracksuit stripes, seams,
 * zips, piping. `width` across the surface, `thick` standing off it.
 */
export function ribbon(name: string, material: string, part: Part, k0: number, k1: number, thAt: number | ((t: number) => number), lift: number, widthAt: number | ((t: number) => number), thick: number, steps = 8): Part {
  const rings: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const k = k0 + (k1 - k0) * t;
    const th = typeof thAt === 'number' ? thAt : thAt(t);
    const width = typeof widthAt === 'number' ? widthAt : widthAt(t);
    // a lofted garment is a polygon: between its corners the flat faces sit inside the true curve by
    // up to ~4% of the radius. Stand that much further off, or the strip sinks into the cloth.
    const base = sampleRing(part.rings, k);
    const s = surfaceAt(part, k, th, lift + thick / 2 + 0.04 * Math.max(base.a, base.b) + lift * 0.04);
    // across the strip: along the surface, square to the length
    const across = norm(sub(s.out, scale(s.along, 0)));
    const side = norm([s.along[1] * across[2] - s.along[2] * across[1], s.along[2] * across[0] - s.along[0] * across[2], s.along[0] * across[1] - s.along[1] * across[0]]);
    rings.push(ring(s.p, side, across, width / 2, thick / 2, 6, s.r.w));
  }
  return { name, material, rings, capStart: true, capEnd: true, lod: 'small' };
}

/** a round cord through points (drawstrings, cables, straps), each point with its own weights */
export function cord(name: string, material: string, pts: V3[], r: number, ws: Weights[], flat = 1, up: V3 = [0, 0, 1]): Part {
  return {
    name,
    material,
    lod: 'small',
    capStart: true,
    capEnd: true,
    rings: pts.map((P, i) => {
      const tan = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
      const f = limbFrame(tan, up);
      return ring(P, f.p, f.q, r, r * flat, 2.4, ws[i]);
    }),
  };
}

/**
 * A patch pocket on a surface point facing `out`: the bag, a flap over its top (accent) and a
 * button or a snap. `w`, `h` are half sizes.
 */
export function patchPocket(name: string, material: string, accent: string, at: V3, out: V3, up: V3, w: number, h: number, wt: Weights, flap = true): Part[] {
  const o = norm(out);
  const u = norm(sub(up, scale(o, up[0] * o[0] + up[1] * o[1] + up[2] * o[2])));
  const depth = Math.max(w, h) * 0.18;
  const parts: Part[] = [];
  // boxes are axis-aligned: good enough on the front or back of a body (out ≈ ±Z) and on its sides (±X)
  const half: V3 = Math.abs(o[2]) > Math.abs(o[0]) ? [w, h, depth] : [depth, h, w];
  const c = add(at, scale(o, depth));
  parts.push(box(`${name}.bag`, material, c, half, wt, 6));
  if (flap) {
    const fh = h * 0.42;
    const fc = add(add(c, scale(u, h - fh * 0.6)), scale(o, depth * 0.55));
    const fhalf: V3 = Math.abs(o[2]) > Math.abs(o[0]) ? [w * 1.06, fh, depth * 0.6] : [depth * 0.6, fh, w * 1.06];
    parts.push(box(`${name}.flap`, accent, fc, fhalf, wt, 6));
    const b = Math.min(w, h) * 0.14;
    parts.push(box(`${name}.snap`, accent, add(add(fc, scale(u, -fh * 0.55)), scale(o, depth * 0.7)), [b, b, b * 0.6], wt, 2.4));
  }
  return parts;
}

/**
 * The tailoring kit: the details most garments share, built on a wardrobe kit. Seams and flaps
 * use the garment's seam colour (`slot.3`, its own colour darker), so they show without a second
 * colour; ribs and stripes can take the accent.
 */
export function tailor(k: ReturnType<typeof wardrobeKit>) {
  const { out, d, e, sides, body, tk, torsoShell, shellOf, chestW } = k;
  const u = d.u;
  const torso = body.torso;
  const arm = (s: string) => body[`arm.${s}`];
  const leg = (s: string) => body[`leg.${s}`];
  const seam = (slot: string) => `${slot}.3`;
  const FRONT = Math.PI / 2;

  /** a zip up the front of the torso from ring k0 to k1 (th: its angle, π/2 = the middle), with its pull at the top */
  const zip = (slot: string, k0: number, k1: number, inflate: number, th: number | ((t: number) => number) = FRONT) => {
    out.push(ribbon(`${slot}.zip`, 'prop.dark', torso, k0, k1, th, inflate, 0.016 * u, 0.004 * u, 10));
    const top = surfaceAt(torso, k1, typeof th === 'number' ? th : th(1), inflate + 0.008 * u);
    out.push(box(`${slot}.zippull`, 'prop.metal', add(top.p, [0, -0.02 * u, 0.002 * u]), [0.005 * u, 0.012 * u, 0.002 * u], chestW, 6));
  };
  /** knit bands: hem (torso tags), cuffs at the wrists or ankles */
  const ribs = (slot: string, material: string, inflate: number, hem: [string, number, number] | null, cuffs: 'wrist' | 'ankle' | null) => {
    if (hem) torsoShell(`${slot}.rib.hem`, material, hem[0], hem[1], hem[0], hem[2], inflate + e);
    if (cuffs === 'wrist') for (const s of sides) shellOf(`${slot}.rib.cuff.${s}`, arm(s), KTag(arm(s), 'wrist', -0.3), KTag(arm(s), 'wrist', 0), { material, inflate: inflate + e, cuffStart: true, cuffEnd: true });
    if (cuffs === 'ankle') for (const s of sides) shellOf(`${slot}.rib.cuff.${s}`, leg(s), KTag(leg(s), 'ankle', -0.3), KTag(leg(s), 'ankle', 0.1), { material, inflate: inflate + e, cuffStart: true, cuffEnd: true });
  };
  /** the yoke seam round the chest under the shoulders, and the seams down the top of the sleeves */
  const yoke = (slot: string, inflate: number, sleeveSeams = true) => {
    torsoShell(`${slot}.yoke`, seam(slot), 'chest', 0.72, 'chest', 0.8, inflate + 0.6 * e);
    if (sleeveSeams)
      for (const s of sides) out.push(ribbon(`${slot}.seam.${s}`, seam(slot), arm(s), KTag(arm(s), 'shoulder', 0), KTag(arm(s), 'wrist', -0.4), FRONT, inflate, 0.004 * u, 0.0025 * u, 10));
  };
  /** stripes down the top of both sleeves */
  const sleeveStripes = (slot: string, material: string, inflate: number, n: number, width: number) => {
    for (const s of sides) {
      const a = arm(s);
      for (let i = 0; i < n; i++) {
        const th = FRONT + (i - (n - 1) / 2) * (width * 1.6) / Math.max(0.01, d.upperArmR + inflate);
        out.push(ribbon(`${slot}.stripe.${s}.${i}`, material, a, KTag(a, 'shoulder', 0.3), KTag(a, 'wrist', -0.35), th, inflate, width, 0.002 * u, 10));
      }
    }
  };
  /** buttons on the front of the torso: columns at fractions `xs` of the half width, rows from k0 to k1 */
  const buttons = (slot: string, material: string, inflate: number, k0: number, k1: number, rows: number, xs: number[], size = 0.007) => {
    let i = 0;
    for (let r = 0; r < rows; r++)
      for (const xf of xs) {
        const f = k.frontZ(rows > 1 ? k0 + ((k1 - k0) * r) / (rows - 1) : k0, xf, inflate);
        out.push(box(`${slot}.button.${i++}`, material, [f.x, f.y, f.z + 0.002 * u], [size * u, size * u, 0.003 * u], chestW, 2.4));
      }
  };
  /** lapels: two wedges from the button line up to the collar, widening and spreading outward */
  const lapels = (slot: string, material: string, inflate: number, fromK: number, toK: number, w0: number, w1: number, spread = 0.75) => {
    for (const s of [1, -1])
      out.push(ribbon(`${slot}.lapel.${s > 0 ? 'L' : 'R'}`, material, torso, fromK, toK, (t) => FRONT - s * (0.05 + spread * t), inflate + 0.002 * u, (t) => (w0 + (w1 - w0) * t) * u, 0.005 * u, 8));
  };
  /** a turned-down collar standing off the neck base */
  const collar = (slot: string, material: string, inflate: number, height = 0.4, flare = 0.008) =>
    shellOf(`${slot}.collar`, torso, tk('neckBase', -height - 0.05), tk('neckBase', -0.05), { material, inflate: inflate + 0.008 * u, flare: flare * u, cuffStart: true, cuffEnd: true });
  /** a band of the same garment round each arm near the wrist (cuffs, cuff straps) */
  const cuffBands = (slot: string, material: string, inflate: number, from = -0.4, to = -0.15) => {
    for (const s of sides) shellOf(`${slot}.cuff.${s}`, arm(s), KTag(arm(s), 'wrist', from), KTag(arm(s), 'wrist', to), { material, inflate: inflate + e, cuffStart: true, cuffEnd: true });
  };
  /** shoulder straps (epaulettes) along the top of each shoulder, with a button */
  const epaulettes = (slot: string, material: string, inflate: number) => {
    for (const s of sides) {
      const a = arm(s);
      const p = surfaceAt(a, KTag(a, 'shoulder', 0.1), FRONT, inflate + 0.003 * u);
      const sx = s === 'L' ? 1 : -1;
      out.push(box(`${slot}.epaulette.${s}`, material, add(p.p, [-sx * 0.03 * u, 0, 0]), [0.05 * u, 0.004 * u, 0.016 * u], p.r.w, 4));
      out.push(box(`${slot}.epaulette.button.${s}`, material, add(p.p, [-sx * 0.07 * u, 0.005 * u, 0]), [0.006 * u, 0.003 * u, 0.006 * u], p.r.w, 2.4));
    }
  };
  return { seam, zip, ribs, yoke, sleeveStripes, buttons, lapels, collar, cuffBands, epaulettes, FRONT };
}
