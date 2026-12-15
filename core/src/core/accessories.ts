/**
 * Accessories & bits: the small things that make a character somebody.
 *
 *  - gear (hip):  belt pouches, a gun holster on the right thigh, a dagger across the small of the
 *                 back, a coin purse. Each brings its own strap when no belt is worn.
 *  - back:        cross-body satchel, bedroll.
 *  - armor:       poncho (the outermost layer, so it lives in the armour slot).
 *  - neck:        amulet on a cord, bead necklace, dog tags.
 *  - mask:        glasses, sunglasses, monocle on a chain.
 *
 * Runs after every other wardrobe module, so things worn on top (pendants) can measure how thick
 * the clothes underneath are. Rigid bits are lofted rings and boxes skinned to the bones under
 * them; the holster takes the thigh's own ring weights so it swings with the leg.
 */
import { box, encloseScale, KTag, tube } from './clothing';
import { limbFrame } from './body';
import { Part, ring, Ring, sampleRing, Weights } from './loft';
import { add, lerp, norm, scale, sub, V3 } from './math';
import { wardrobeKit, WardrobeCtx } from './military';

const X: V3 = [1, 0, 0];
const Y: V3 = [0, 1, 0];
const Z: V3 = [0, 0, 1];

/** a round cord / strap through points, with per-point weights; `flat` < 1 squashes it along `up` */
function cord(name: string, material: string, pts: V3[], r: number, ws: Weights[], flat = 1, up: V3 = Z): Part {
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

/** a flat disc facing +z (tube() can't point along z: its frame degenerates there) */
function disc(name: string, material: string, c: V3, r: number, thick: number, w: Weights): Part {
  const R = (dz: number, s: number) => ring(add(c, [0, 0, dz]), X, Y, r * s, r * s, 2, w);
  return { name, material, capStart: true, capEnd: true, rings: [R(-thick / 2, 0.92), R(-thick * 0.25, 1), R(thick * 0.25, 1), R(thick / 2, 0.9)] };
}

export function buildAccessories(c: WardrobeCtx) {
  const k = wardrobeKit(c);
  const { out, d, hh, hw, mat, id, e, W, body, at, tk, frontZ, backZ, torsoShell, chestW, hairPad } = k;
  const u = d.u;
  const torso = body.torso;
  const hipW = W(['Hips', 1]);
  const tl = d.neckBaseY - d.hipY;

  /**
   * How far the clothes stand off the torso between rings k0 and k1: the biggest inflate (+flare)
   * of any top / armour / belt shell covering that stretch. Things worn on top sit just outside it.
   */
  const worn = (k0: number, k1: number, re = /^(top|armor|belt)\./) => {
    let w = 0;
    for (const p of out) {
      const s = p.spec;
      if (!s || s.src !== 'torso' || !re.test(p.name) || s.k0 > k1 || s.k1 < k0) continue;
      w = Math.max(w, s.o.inflate + Math.max(0, s.o.flare ?? 0));
    }
    return w;
  };

  // ═══════════════════════════════════════════════════════════════ poncho (armor slot)
  // Built first: the neck pieces below must sit on top of it. Rings from the neck hole over the
  // shoulders and down to the hips; each one encloses the torso (and its bulges) at that height,
  // and never narrows going down, so it hangs like cloth rather than clinging.
  /** the poncho's outline at height y (undefined above / below it, or with no poncho) */
  let poncho: (y: number) => { front: number; back: number; a: number } | undefined = () => undefined;
  if (id('armor') === 'poncho') {
    const kHem = tk('hip', -0.15);
    const kTop = tk('shoulderTop', 0);
    const pad = Math.max(worn(kHem, kTop, /^(top|belt)\./), 2 * e) + 2.5 * e;
    const n = 2.2;
    const neckR = d.neckR + pad + 0.01 * u;
    const nc = sampleRing(body.neck.rings, 0.2).c;
    const yN = d.neckBaseY + 0.004 * u;
    /** fractional torso ring at height y */
    const kAt = (y: number) => {
      const R = torso.rings;
      for (let i = 0; i < R.length - 1; i++)
        if (y >= R[i].c[1] && y <= R[i + 1].c[1]) return i + (y - R[i].c[1]) / Math.max(1e-9, R[i + 1].c[1] - R[i].c[1]);
      return y < R[0].c[1] ? 0 : R.length - 1;
    };
    /** what must be enclosed at torso ring k: half-width, half-depth and depth centre */
    const env = (kk: number) => {
      const r = sampleRing(torso.rings, kk);
      const fb = r.fb ?? 0;
      const bb = (r.bb ?? 0) * 0.5;
      return { y: r.c[1], a: r.a * encloseScale(r.n, n) + pad, b: (r.b + (fb + bb) / 2) * encloseScale(r.n, n) + pad, z: r.c[2] + (fb - bb) / 2 };
    };
    // the cone over the shoulders: as steep as it must be to clear the deltoids, no steeper
    const delt = d.shoulderY + d.deltR + pad;
    const slope = Math.max(0.35, Math.min(0.75, (yN - delt) / Math.max(0.01 * u, d.shoulderX - neckR)));
    const shA = d.shoulderX + d.deltR * 1.2 + pad;
    const yEdge = yN - slope * (shA - neckR);
    const kHemY = sampleRing(torso.rings, kHem).c[1];
    // the body below the edge: every torso ring down to the hem, never narrowing as it goes down
    const below: ReturnType<typeof env>[] = [];
    for (let kk = kAt(yEdge); kk >= kHem - 1e-6; kk -= 0.5) below.push(env(Math.max(kk, kHem)));
    if (!below.length || below[below.length - 1].y > kHemY + 1e-6) below.push(env(kHem));
    const Bedge = Math.max(...below.slice(0, 3).map((q) => q.b), neckR);
    const rings: Ring[] = [];
    const wTop = W(['UpperChest', 0.7], ['Neck', 0.3]);
    rings.push(ring([0, yN + 0.008 * u, nc[2]], X, Z, neckR * 0.85, neckR * 0.85, 2, wTop));
    rings.push(ring([0, yN, nc[2]], X, Z, neckR, neckR, 2, wTop));
    const z0 = below[0].z;
    for (const t of [0.3, 0.6, 1]) {
      const x = lerp(neckR, shA, t);
      const y = yN - slope * (x - neckR);
      const q = env(kAt(y));
      rings.push(ring([0, y, lerp(nc[2], z0, t)], X, Z, Math.max(x, q.a), Math.max(lerp(neckR, Bedge, t ** 0.7), q.b), n, t < 0.5 ? wTop : chestW));
    }
    let A = shA;
    let B = Bedge;
    let Zc = z0;
    const bodyAt = rings.length;
    for (const q of below) {
      if (q.y > yEdge - 0.01 * u) continue;
      A = Math.max(A, q.a);
      B = Math.max(B, q.b);
      Zc = lerp(Zc, q.z, 0.6);
      const t = (yEdge - q.y) / Math.max(0.01 * u, yEdge - kHemY);
      const w = t < 0.35 ? chestW : t < 0.7 ? W(['Chest', 0.3], ['Spine', 0.7]) : W(['Spine', 0.5], ['Hips', 0.5]);
      rings.push(ring([0, q.y, Zc], X, Z, A * (1 + 0.16 * t), B * (1 + 0.1 * t), n, w));
    }
    // a short hem flick, then close it up underneath
    const last = rings[rings.length - 1];
    rings.push({ ...last, c: add(last.c, [0, -0.015 * u, 0]), a: last.a * 1.03, b: last.b * 1.03 });
    out.push({ name: 'armor.poncho', material: mat('armor'), rings, capStart: true, capEnd: true });
    // two accent stripes across the body: one high, one near the hem
    const nb = rings.length - 1 - bodyAt;
    for (const [i, t] of [0.2, 0.8].entries()) {
      const r = rings[Math.min(rings.length - 2, bodyAt + Math.round(t * nb))];
      const s0 = { ...r, a: r.a * 1.012 + 0.002 * u, b: r.b * 1.012 + 0.002 * u };
      out.push({ name: `armor.poncho.stripe.${i}`, material: mat('armor', true), capStart: true, capEnd: true, rings: [{ ...s0, c: add(r.c, [0, 0.012 * u, 0]) }, { ...s0, c: add(r.c, [0, -0.012 * u, 0]) }] });
    }
    const prof = rings.slice(1);
    poncho = (y: number) => {
      for (let i = 0; i < prof.length - 1; i++) {
        const [r0, r1] = [prof[i], prof[i + 1]];
        if (y <= r0.c[1] && y >= r1.c[1]) {
          const t = (r0.c[1] - y) / Math.max(1e-6, r0.c[1] - r1.c[1]);
          const z = lerp(r0.c[2], r1.c[2], t);
          const b = lerp(r0.b, r1.b, t);
          const m = 0.004 * u; // the stripes stand a little proud
          return { front: z + b + m, back: z - b - m, a: lerp(r0.a, r1.a, t) + m };
        }
      }
      return undefined;
    };
  }
  /** z of the outermost front surface at torso ring k, lateral xf, plus `gap` */
  const onTop = (kk: number, xf: number, gap: number) => {
    const f = frontZ(kk, xf, worn(kk - 0.4, kk + 0.4) + gap);
    const pz = poncho(f.y)?.front ?? -Infinity;
    return { ...f, z: Math.max(f.z, pz + gap) };
  };
  /** z of the outermost back surface at torso ring k, plus `gap` */
  const onBack = (kk: number, gap: number) => {
    const z = backZ(kk, worn(kk - 0.4, kk + 0.4) + gap);
    const pz = poncho(sampleRing(torso.rings, kk).c[1])?.back ?? Infinity;
    return Math.min(z, pz - gap);
  };

  // ═══════════════════════════════════════════════════════════════ gear (hip)
  const gr = id('gear');
  if (gr !== 'none') {
    const kb = tk('lowWaist', 0.05);
    const belted = id('belt') !== 'none';
    const lift = Math.max(worn(kb - 0.3, kb + 0.3), 2.5 * e) + 1.5 * e;
    // no belt: the gear brings its own narrow strap
    if (!belted) torsoShell('gear.strap', mat('gear', true), 'lowWaist', -0.02, 'lowWaist', 0.1, lift - 0.5 * e);
    const hr = sampleRing(torso.rings, kb);

    if (gr === 'pouches') {
      // two flapped pouches on the front of the hips, one at the back
      const s = Math.max(0.026 * u, d.waistHW * 0.22);
      for (const xf of [-0.72, 0.72]) {
        const f = frontZ(kb - 0.15, xf, lift);
        const c: V3 = [f.x, f.y - s * 0.55, f.z + s * 0.35];
        out.push(box(`gear.pouch.${xf}`, mat('gear'), c, [s, s * 1.05, s * 0.45], hipW, 6));
        out.push(box(`gear.flap.${xf}`, mat('gear', true), add(c, [0, s * 0.6, s * 0.12]), [s * 1.04, s * 0.48, s * 0.4], hipW, 6));
      }
      const bz = backZ(kb - 0.15, lift);
      const c: V3 = [0, hr.c[1] - s * 0.6, bz - s * 0.4];
      out.push(box('gear.pouch.back', mat('gear'), c, [s * 1.25, s * 0.95, s * 0.45], hipW, 6));
      out.push(box('gear.flap.back', mat('gear', true), add(c, [0, s * 0.55, -s * 0.12]), [s * 1.3, s * 0.45, s * 0.4], hipW, 6));
    } else if (gr === 'holster') {
      // a gun holster on the outside of the right thigh, hung from the belt by a drop strap and
      // tied round the thigh; it takes the thigh's own skin weights, so it swings with the leg
      const leg = body['leg.R'];
      const k0 = KTag(leg, 'thighTop', 0);
      const k1 = Math.min(KTag(leg, 'midThigh', 0.4), KTag(leg, 'knee', -0.3));
      const legPad = Math.max(3 * e, 0.006 * u);
      const thick = 0.011 * u;
      const rings: Ring[] = [];
      const steps = 4;
      let topP: V3 = [0, 0, 0];
      let topW: Weights = hipW;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const r = sampleRing(leg.rings, lerp(k0, k1, t));
        const P: V3 = [r.c[0] - r.a - legPad - thick, r.c[1], r.c[2] + 0.1 * r.b];
        const wdt = lerp(0.034, 0.022, t) * u;
        if (i === 0) [topP, topW] = [P, r.w];
        rings.push(ring(P, Z, X, wdt, thick, 3, r.w));
      }
      out.push({ name: 'gear.holster', material: mat('gear'), rings, capStart: true, capEnd: true, lod: 'small' });
      // the gun's grip and hammer sticking out of the top, raked back
      const gd = norm([0, 1, -0.55]);
      const gc = add(topP, scale(gd, 0.035 * u));
      out.push(tube('gear.grip', mat('gear', true), add(gc, [0, 0, 0.004 * u]), gd, 0.015 * u, 0.075 * u, topW));
      out.push(box('gear.hammer', 'prop.metal', add(topP, [0, 0.008 * u, 0.012 * u]), [0.006 * u, 0.01 * u, 0.018 * u], topW, 6));
      // drop strap from the belt line to the holster's top
      const bp: V3 = [-(hr.a + lift), hr.c[1], hr.c[2] + 0.1 * hr.b];
      out.push({ name: 'gear.drop', material: mat('gear'), capStart: true, capEnd: true, lod: 'small', rings: [ring(bp, Y, Z, 0.004 * u, 0.012 * u, 3, hipW), ring(add(topP, [0, 0.01 * u, 0]), Y, Z, 0.004 * u, 0.012 * u, 3, topW)] });
      // the tie-down round the thigh
      const kt = lerp(k0, k1, 0.75);
      k.shellOf('gear.tie', leg, kt - 0.08, kt + 0.08, { material: mat('gear', true), inflate: legPad + 0.002 * u, cuffStart: true, cuffEnd: true });
    } else if (gr === 'dagger') {
      // worn across the small of the back, hilt to the right hand (the scramasax way)
      const bz = backZ(kb - 0.2, lift) - 0.012 * u;
      const y = hr.c[1] - 0.025 * u;
      const len = Math.min(0.24 * u, hr.a * 1.7);
      const dir: V3 = norm([1, -0.12, 0]);
      const c0: V3 = [0.15 * len, y, bz];
      out.push(tube('gear.sheath', mat('gear'), c0, dir, 0.014 * u, len, hipW));
      out.push(tube('gear.chape', mat('gear', true), add(c0, scale(dir, len * 0.47)), dir, 0.016 * u, 0.03 * u, hipW));
      const hilt = add(c0, scale(dir, -len / 2));
      out.push(tube('gear.guard', 'prop.metal', hilt, [0, 1, 0], 0.006 * u, 0.055 * u, hipW));
      out.push(tube('gear.handle', mat('gear', true), add(hilt, scale(dir, -0.045 * u)), dir, 0.009 * u, 0.08 * u, hipW));
      out.push(box('gear.pommel', 'prop.metal', add(hilt, scale(dir, -0.09 * u)), [0.011 * u, 0.011 * u, 0.011 * u], hipW, 2.2));
    } else if (gr === 'purse') {
      // a drawstring coin purse hanging off the left front of the belt
      const f = frontZ(kb, 0.62, lift);
      const s = Math.max(0.024 * u, d.waistHW * 0.15);
      const top: V3 = [f.x, f.y - 0.01 * u, f.z + s * 0.7];
      const prof: [number, number][] = [[0, 0.35], [0.12, 0.22], [0.3, 0.75], [0.65, 1], [0.92, 0.8], [1, 0.3]];
      const rings = prof.map(([t, r]) => ring(add(top, [0, -t * s * 2.4, 0]), X, Z, s * r, s * r * 0.7, 2, hipW));
      out.push({ name: 'gear.purse', material: mat('gear'), rings, capStart: true, capEnd: true, lod: 'small' });
      out.push(tube('gear.draw', mat('gear', true), add(top, [0, -0.12 * s * 2.4, 0]), Y, s * 0.3, 0.008 * u, hipW));
    }
  }

  // ═══════════════════════════════════════════════════════════════ back
  const bk = id('back');
  if (bk === 'satchel') {
    // strap from the right shoulder, across the chest, to a bag on the left hip (behind the arm)
    const kS = tk('shoulderTop', 0);
    const kH = tk('lowWaist', 0);
    const g = 1.5 * e + 0.003 * u;
    const rS = sampleRing(torso.rings, kS);
    const rH = sampleRing(torso.rings, kH);
    const bagZ = onBack(kH, g);
    const sx = -0.45 * rS.a;
    const s = Math.max(0.05 * u, d.waistHW);
    const bagC: V3 = [rH.a * 0.72, rH.c[1] - s * 0.3, bagZ - s * 0.24];
    const pts: V3[] = [];
    const ws: Weights[] = [];
    // down the back, from the bag up to the shoulder
    for (let i = 0; i <= 3; i++) {
      const t = i / 3;
      const kk = lerp(kH + 0.4, kS, t);
      const r = sampleRing(torso.rings, kk);
      pts.push([lerp(bagC[0], sx, t), r.c[1], onBack(kk, g)]);
      ws.push(t < 0.5 ? W(['Spine', 0.5], ['Chest', 0.5]) : chestW);
    }
    // over the top of the shoulder
    pts.push([sx, rS.c[1] + 0.012 * u, rS.c[2]]);
    ws.push(chestW);
    // down the front to the left hip
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const kk = lerp(kS, kH, t);
      const f = onTop(kk, lerp(sx / rS.a, 0.9, t), g);
      pts.push([f.x, f.y, f.z]);
      ws.push(t < 0.5 ? chestW : W(['Spine', 0.5], ['Hips', 0.5]));
    }
    pts.push([Math.max(rH.a, poncho(rH.c[1])?.a ?? 0) + g + 0.01 * u, rH.c[1], rH.c[2]]);
    ws.push(hipW);
    out.push(cord('back.strap', mat('back', true), pts, 0.014 * u, ws, 0.3));
    out.push(box('back.satchel', mat('back'), bagC, [s * 0.8, s * 0.62, s * 0.22], hipW, 5));
    out.push(box('back.satchel.flap', mat('back', true), add(bagC, [0, s * 0.3, -s * 0.05]), [s * 0.82, s * 0.36, s * 0.2], hipW, 5));
    out.push(box('back.satchel.buckle', 'prop.metal', add(bagC, [0, s * 0.02, -s * 0.27]), [s * 0.08, s * 0.06, s * 0.02], hipW, 6));
  } else if (bk === 'bedroll') {
    // a rolled blanket strapped across the shoulder blades, with straps over both shoulders
    const kc = tk('chest', 0.3);
    const bz = Math.min(backZ(kc, worn(kc - 0.6, kc + 0.6) + 2 * e), backZ(tk('waist', 0), worn(kc - 2, kc) + 2 * e));
    const R = Math.max(0.05 * u, tl * 0.13);
    const len = d.shoulderHW * 2.3;
    const yc = sampleRing(torso.rings, kc).c[1];
    const bw = W(['UpperChest', 0.6], ['Chest', 0.4]);
    const C: V3 = [0, yc, bz - R];
    out.push({ ...tube('back.roll', mat('back'), C, X, R, len, bw), lod: undefined });
    for (const s of [1, -1]) {
      out.push({ ...tube(`back.rollband.${s}`, mat('back', true), add(C, [s * len * 0.32, 0, 0]), X, R * 1.07, 0.025 * u, bw), lod: undefined });
      // shoulder strap: from the roll, over the shoulder, to the chest
      const kS = tk('shoulderTop', 0);
      const rS = sampleRing(torso.rings, kS);
      const f = onTop(tk('chest', 0.4), s * 0.55, 1.5 * e);
      const g = onTop(tk('armpit', -0.2), s * 0.85, 1.5 * e);
      const pts: V3[] = [add(C, [s * len * 0.32, R * 0.6, R * 0.2]), [s * 0.5 * rS.a, rS.c[1] - 0.01 * u, onBack(kS, 1.5 * e)], [s * 0.5 * rS.a, rS.c[1] + 0.012 * u, rS.c[2]], [f.x, f.y, f.z], [g.x, g.y, g.z]];
      out.push(cord(`back.rollstrap.${s}`, mat('back', true), pts, 0.012 * u, [bw, chestW, chestW, chestW, chestW], 0.3));
    }
  }

  // ═══════════════════════════════════════════════════════════════ neck
  const nk = id('neck');
  if (nk === 'amulet' || nk === 'beads' || nk === 'dogtags') {
    // a cord round the back of the neck, down both sides of the collarbone to a low point on the chest
    const nc = sampleRing(body.neck.rings, 0.4);
    const g = 1.5 * e;
    const nR = Math.max(nc.a, nc.b) + Math.max(worn(tk('neckBase', -0.6), tk('neckBase', 0), /^(top|armor)\./) * 0.5, e) + 0.004 * u;
    const kDrop = nk === 'dogtags' ? tk('chest', 0.15) : nk === 'beads' ? tk('chest', 0.45) : tk('chest', 0.1);
    const low = onTop(kDrop, 0, g);
    /** z for something hanging at height y: in front of the poncho there, if one is worn */
    const hang = (y: number, z: number) => Math.max(z, (poncho(y)?.front ?? -Infinity) + g);
    const ny = d.neckBaseY + 0.008 * u;
    const nw = W(['Neck', 0.4], ['UpperChest', 0.6]);
    const half = (s: number) => {
      const pts: V3[] = [[0, ny + 0.006 * u, nc.c[2] - nR], [s * nR * 0.75, ny + 0.004 * u, nc.c[2] - nR * 0.7], [s * nR * 1.02, ny, nc.c[2]]];
      const ws: Weights[] = [nw, nw, nw];
      const k0 = tk('neckBase', -0.35);
      for (let i = 1; i <= 4; i++) {
        const t = i / 4;
        const kk = lerp(k0, kDrop + 0.08, t);
        const f = onTop(kk, s * lerp(nR / sampleRing(torso.rings, k0).a, 0.04, t ** 0.8), g);
        pts.push([f.x, f.y, f.z]);
        ws.push(chestW);
      }
      return { pts, ws };
    };
    const thin = nk === 'dogtags' ? 0.0025 * u : 0.0035 * u;
    const cordMat = nk === 'dogtags' ? 'prop.metal' : mat('neck', true);
    const sidesPts = [1, -1].map(half);
    for (const [i, s] of [1, -1].entries()) out.push(cord(`neck.cord.${s}`, cordMat, sidesPts[i].pts, thin, sidesPts[i].ws));
    if (nk === 'amulet') {
      const p: V3 = [0, low.y - 0.022 * u, hang(low.y - 0.044 * u, low.z) + 0.004 * u];
      out.push(disc('neck.amulet', mat('neck'), p, 0.022 * u, 0.007 * u, chestW));
      out.push(disc('neck.gem', mat('neck', true), add(p, [0, 0, 0.005 * u]), 0.009 * u, 0.006 * u, chestW));
      out.push(tube('neck.bail', mat('neck'), [0, low.y + 0.002 * u, low.z + 0.003 * u], X, 0.004 * u, 0.012 * u, chestW));
    } else if (nk === 'dogtags') {
      for (const [i, dx] of [-0.006, 0.008].entries())
        out.push(box(`neck.tag.${i}`, mat('neck'), [dx * u, low.y - (0.022 + i * 0.008) * u, hang(low.y - 0.05 * u, low.z) + (0.003 + i * 0.002) * u], [0.012 * u, 0.019 * u, 0.0015 * u], chestW, 5));
    } else {
      // beads threaded along the cord, alternating colours, getting bigger toward the front
      for (const [si, s] of [1, -1].entries()) {
        const { pts, ws } = sidesPts[si];
        for (let i = 1; i < pts.length; i++) {
          const n = 3;
          for (let j = 0; j < n; j++) {
            const P = lerp3(pts[i - 1], pts[i], (j + 0.5) / n);
            const rb = (0.006 + 0.003 * (i / pts.length)) * u;
            out.push(box(`neck.bead.${s}.${i}.${j}`, mat('neck', (i + j) % 2 === 1), P, [rb, rb, rb], ws[i], 2));
          }
        }
      }
      out.push(box('neck.bead.front', mat('neck'), [0, low.y - 0.01 * u, hang(low.y - 0.024 * u, low.z) + 0.004 * u], [0.012 * u, 0.014 * u, 0.008 * u], chestW, 2));
    }
  }

  // ═══════════════════════════════════════════════════════════════ glasses (mask slot)
  const mk = id('mask');
  if (mk === 'glasses' || mk === 'sunglasses' || mk === 'monocle') {
    const ey = d.chinY + d.eyeLine * hh;
    const r = at(d.eyeLine);
    const ex = 0.42 * d.headHW * d.eyeSpacing;
    const R = Math.min(ex * 0.72, 0.1 * hh * Math.max(0.7, Math.min(1.5, d.eyeSize)));
    const faceZ = (x: number) => {
      const xn = Math.min(0.97, Math.abs(x) / r.a);
      return r.c[2] + r.b * (1 - xn ** r.n) ** (1 / r.n);
    };
    const nose = body.nose ? Math.max(...body.nose.rings.filter((q) => q.c[1] > ey - 0.2 * hh).map((q) => q.c[2] + q.b * 0.5), -Infinity) : -Infinity;
    const fz = Math.max(faceZ(0), faceZ(ex - R), faceZ(ex), nose) + 0.025 * hh + e;
    const th = 0.012 * hh;
    const rim = (name: string, cx: number, material: string) => {
      const pts: V3[] = [];
      const M = 16;
      for (let i = 0; i <= M; i++) {
        const a = (i / M) * Math.PI * 2;
        pts.push([cx + R * Math.cos(a), ey + R * 0.82 * Math.sin(a), fz]);
      }
      out.push(cord(name, material, pts, th, pts.map(() => hw), 0.8, Z));
    };
    const lensMat = mk === 'sunglasses' ? 'prop.dark' : 'glass';
    const eyes = mk === 'monocle' ? [-1] : [1, -1];
    for (const s of eyes) {
      rim(`mask.rim.${s}`, s * ex, mat('mask'));
      out.push({ name: `mask.lens.${s}`, material: lensMat, capStart: true, capEnd: true, lod: 'small', rings: [0, 1].map((t) => ring([s * ex, ey, fz - th * 0.4 + t * th * 0.5], X, Y, R * 0.98, R * 0.8, 2, hw)) });
    }
    const side = r.a + hairPad * 0.3 + e + th;
    if (mk !== 'monocle') {
      // bridge over the nose
      out.push(cord('mask.bridge', mat('mask'), [[-(ex - R), ey + R * 0.25, fz], [0, ey + R * 0.4, fz + 0.004 * hh], [ex - R, ey + R * 0.25, fz]], th * 0.8, [hw, hw, hw]));
      // temples back to the ears
      for (const s of [1, -1]) {
        const pts: V3[] = [[s * (ex + R), ey + R * 0.2, fz], [s * side, ey + R * 0.15, Math.min(fz, faceZ(side * 0.9) + e) - 0.02 * hh], [s * side, ey, r.c[2] - r.b * 0.3]];
        out.push(cord(`mask.temple.${s}`, mat('mask'), pts, th * 0.8, [hw, hw, hw], 0.7, Y));
      }
    } else {
      // the chain: from the rim down past the jaw to the lapel
      const f = onTop(tk('chest', 0.6), -0.35, 1.5 * e);
      const jaw = sampleRing(body.neck.rings, 1.5);
      const pts: V3[] = [[-ex, ey - R * 0.82, fz], [-ex * 1.1, d.chinY - 0.02 * hh, Math.max(fz - 0.1 * hh, jaw.c[2] + jaw.b + 0.05 * hh)], [f.x, f.y, f.z]];
      out.push(cord('mask.chain', mat('mask'), pts, 0.003 * u, [hw, W(['Neck', 0.5], ['UpperChest', 0.5]), chestW]));
    }
  }
}

function lerp3(a: V3, b: V3, t: number): V3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
