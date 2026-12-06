/**
 * The medieval wardrobe: helmets (kettle hat, nasal helm, bascinet, mail coif), brigandine and
 * leather armour, mail chausses, leather bracers, a sword belt with a scabbard on the left hip,
 * and round / heater shields slung on the back.
 *
 * Garments that need the skirt builder live in clothing.ts instead (gambeson, mail hauberk, mail +
 * surcoat, turnshoes). Everything is built like the rest of the wardrobe: shells of the body (so it
 * bends where the body bends and Cut / Fit work on it), lofted rings and boxes skinned to the bones
 * underneath.
 */
import { box, encloseScale, tube } from './clothing';
import { limbFrame } from './body';
import { Part, ring, Ring, Weights } from './loft';
import { add, cross, lerp, norm, scale, V3 } from './math';
import { KTag } from './clothing';
import { wardrobeKit, WardrobeCtx } from './military';

const X: V3 = [1, 0, 0];
const Z: V3 = [0, 0, 1];

/** a thick disc / plate: cross-section a × b (exponent n) in the plane across `dir`, `thick` along it */
function plate(name: string, material: string, c: V3, dir: V3, up: V3, a: number, b: number, thick: number, n: number, w: Weights, bevel = 0.92): Part {
  const { p, q } = limbFrame(dir, up);
  const R = (t: number, s: number) => ring(add(c, scale(dir, t)), p, q, a * s, b * s, n, w);
  return { name, material, capStart: true, capEnd: true, lod: 'small', rings: [R(-thick / 2, bevel), R(-thick * 0.3, 1), R(thick * 0.3, 1), R(thick / 2, bevel)] };
}

export function buildMedieval(c: WardrobeCtx) {
  const k = wardrobeKit(c);
  const { out, d, hh, hw, mat, id, e, W, at, sides, body, head, tk, frontZ, backZ, shellOf, torsoShell, legsTo, legBand, pocket, chestW, hairPad } = k;
  const u = d.u;

  // ───────────────────────────────────────────────────────── helmets
  const hd = id('head');

  /**
   * A helmet bowl from head height `base` upward that encloses everything above it (boxy heads
   * have corners), rising to a point `apex` head-heights above the crown (0 = a round dome).
   * `lean` pushes the point backward. Returns the bowl's rim size.
   */
  const bowl = (name: string, material: string, base: number, pad: number, apex: number, lean = 0) => {
    const nOut = 2.4;
    const y0 = d.chinY + base * hh;
    const yTop = d.chinY + hh + pad * 0.8;
    const yApex = yTop + apex * hh;
    // what the bowl must enclose at height y: every head ring at or above it
    const enc = (y: number): [number, number] => {
      let A = 0;
      let B = 0;
      for (const r of head.rings)
        if (r.c[1] >= y - 0.02 * hh) {
          A = Math.max(A, r.a * encloseScale(r.n, nOut));
          B = Math.max(B, r.b * encloseScale(r.n, nOut));
        }
      return [A + pad, B + pad];
    };
    const [A, B] = enc(y0);
    const rings: Ring[] = [];
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = lerp(y0, yApex, t);
      const [ea, eb] = y <= yTop ? enc(y) : [0, 0];
      // a straight-sided cone from the rim to the point, rounded out wherever the head needs room
      const cone = apex > 0 ? 1 - t : Math.cos(t * Math.PI * 0.5) ** 0.45;
      const a = Math.max(A * cone, ea * (y <= yTop ? 1 : 0), 0.008 * hh);
      const b = Math.max(B * cone, eb * (y <= yTop ? 1 : 0), 0.008 * hh);
      rings.push(ring([0, y, -lean * hh * t * t], X, Z, a, b, nOut, hw));
    }
    out.push({ name, material, rings, capStart: true, capEnd: true });
    return { A, B, y0 };
  };
  /** mail over the neck and shoulders (coif, bascinet aventail) */
  const camail = (material: string) => {
    shellOf('head.camail.neck', body.neck, 0, body.neck.rings.length - 1, { material, inflate: d.neckR * 0.25 + 4 * e, cuffStart: true, cuffEnd: true });
    torsoShell('head.camail', material, 'shoulder', -0.15, 'neckBase', 0, 5 * e + 0.022 * u);
  };

  if (hd === 'kettle') {
    const h = bowl('head.kettle', mat('head'), 0.6, 0.05 * hh + hairPad + e, 0);
    // the wide brim that makes it a kettle hat, angled down a touch
    const brim: Ring[] = [
      ring([0, h.y0 - 0.06 * hh, 0], X, Z, h.A * 1.62, h.B * 1.58, 2.4, hw),
      ring([0, h.y0 - 0.035 * hh, 0], X, Z, h.A * 1.6, h.B * 1.56, 2.4, hw),
      ring([0, h.y0 + 0.01 * hh, 0], X, Z, h.A * 1.02, h.B * 1.02, 2.4, hw),
    ];
    out.push({ name: 'head.kettle.brim', material: mat('head'), rings: brim, capStart: true, capEnd: true });
    out.push(box('head.kettle.rivet', mat('head', true), [0, h.y0 + 0.05 * hh, h.B + 0.004 * hh], [0.025 * hh, 0.025 * hh, 0.01 * hh], hw, 2.4));
  } else if (hd === 'nasal' || hd === 'bascinet') {
    const bas = hd === 'bascinet';
    const h = bowl(`head.${hd}`, mat('head'), bas ? 0.46 : 0.56, 0.045 * hh + hairPad + e, bas ? 0.32 : 0.24, bas ? 0.22 : 0.04);
    // a reinforcing band round the rim
    const rim: Ring[] = [0, 1].map((i) => ring([0, h.y0 + i * 0.07 * hh, 0], X, Z, h.A + 0.012 * hh, h.B + 0.012 * hh, 2.4, hw));
    out.push({ name: `head.${hd}.rim`, material: mat('head', true), rings: rim, capStart: true, capEnd: true });
    if (!bas) {
      // the nasal: a bar from the rim down over the nose
      let noseZ = 0;
      for (const r of body.nose?.rings ?? []) noseZ = Math.max(noseZ, r.c[2] + Math.max(r.a, r.b));
      const z = Math.max(h.B + 0.012 * hh, noseZ + 0.015 * hh);
      const yb = d.chinY + Math.max(0.2, d.eyeLine - 0.2) * hh;
      out.push(box('head.nasal.bar', mat('head'), [0, (yb + h.y0 + 0.07 * hh) / 2, z], [0.045 * hh, (h.y0 + 0.07 * hh - yb) / 2, 0.014 * hh], hw));
    } else {
      camail(mat('head', true));
    }
  } else if (hd === 'coif') {
    // a mail hood: a tube round the head offset backward, so the face shows through the opening
    const pad = 0.025 * hh + hairPad * 0.5 + 1.5 * e;
    const rs: Ring[] = [];
    for (const [t, s] of [[0.22, 1.0], [0.45, 1.03], [0.7, 1.02], [0.9, 0.88], [1.0, 0.6], [1.05, 0.08]] as [number, number][]) {
      const r = at(Math.min(1, t));
      rs.push(ring([0, d.chinY + t * hh, -(r.b * 0.12 + pad)], X, Z, (r.a + pad) * s, (r.b + pad) * s, Math.min(r.n, 3), hw));
    }
    out.push({ name: 'head.coif', material: mat('head'), rings: rs, capStart: false, capEnd: true });
    camail(mat('head'));
  }

  // ───────────────────────────────────────────────────────── armour
  const ar = id('armor');
  if (ar === 'brigandine') {
    // a canvas-covered coat of plates: boxy, with rows of rivet heads down the front
    torsoShell('armor.body', mat('armor'), 'lowWaist', -0.4, 'shoulder', 0.45, 6 * e, { nBoost: 1.5 });
    for (let i = 0; i < 4; i++) {
      const kk = lerp(tk('lowWaist', 0), tk('chest', 0), i / 3);
      for (const xf of [-0.62, -0.22, 0.22, 0.62]) pocket(`armor.rivet.${i}.${xf}`, mat('armor', true), kk, xf, 6 * e, 0.007 * u, i < 2 ? W(['Spine', 0.6], ['Hips', 0.4]) : chestW);
    }
  } else if (ar === 'leather') {
    // boiled-leather cuirass, shoulder guards and a strap round the waist
    torsoShell('armor.body', mat('armor'), 'lowWaist', -0.2, 'shoulderTop', 0.3, 6 * e, { nBoost: 1 });
    for (const s of sides) {
      const arm = body[`arm.${s}`];
      shellOf(`armor.pauldron.${s}`, arm, 0.4, KTag(arm, 'deltoid', 0.4), { material: mat('armor'), inflate: 6 * e, flare: 3 * e, cuffEnd: true, nBoost: 1 });
    }
    torsoShell('armor.strap', mat('armor', true), 'waist', -0.07, 'waist', 0.07, 7 * e);
    torsoShell('armor.strap.chest', mat('armor', true), 'chest', -0.06, 'chest', 0.06, 7 * e);
  }

  // ───────────────────────────────────────────────────────── legs, hands
  if (id('legs') === 'chausses') {
    legsTo('legs', 'ankle', 0.15, 3 * e);
    legBand('legs.garter', mat('legs', true), 'belowKnee', 0, 'belowKnee', 0.18, 3.8 * e);
  }
  if (id('hands') === 'bracers') {
    for (const s of sides) {
      const arm = body[`arm.${s}`];
      shellOf(`hands.bracer.${s}`, arm, KTag(arm, 'forearm', -0.3), KTag(arm, 'wristUp', 0.2), { material: mat('hands'), inflate: 4.5 * e, flare: -e, cuffStart: true, cuffEnd: true, nBoost: 1 });
      for (const off of [0.15, 0.55])
        shellOf(`hands.lace.${s}.${off}`, arm, KTag(arm, 'forearm', off - 0.05), KTag(arm, 'forearm', off + 0.05), { material: mat('hands', true), inflate: 5.2 * e, cuffStart: true, cuffEnd: true });
    }
  }

  // ───────────────────────────────────────────────────────── sword belt
  if (id('belt') === 'swordbelt') {
    const kb = tk('lowWaist', 0.05);
    torsoShell('belt.band', mat('belt'), 'lowWaist', -0.04, 'lowWaist', 0.14, 4.5 * e);
    const f = frontZ(kb, 0, 4.5 * e);
    const bs = Math.max(0.016 * u, f.r.b * 0.2);
    const hipW = W(['Hips', 1]);
    out.push(box('belt.buckle', mat('belt', true), [0, f.y, f.z + bs * 0.25], [bs * 1.2, bs, bs * 0.4], hipW));
    // the scabbard hangs from the left hip, slanting back so the thigh swings past it
    const r = f.r;
    const top: V3 = [r.c[0] + r.a + 4.5 * e + 0.02 * u, f.y - 0.02 * u, r.c[2] + r.b * 0.15];
    const dir = norm([0.12, -1, -0.62]);
    // a long sword, but never so long that its tip reaches the floor (chibis have short legs)
    const len = Math.min(0.4 * d.H, (0.85 * (top[1] - 0.05 * u)) / -dir[1]);
    const sr = 0.02 * u;
    out.push(tube('belt.scabbard', mat('belt'), add(top, scale(dir, len / 2)), dir, sr, len, hipW));
    out.push(tube('belt.chape', mat('belt', true), add(top, scale(dir, len - 0.02 * u)), dir, sr * 1.15, 0.05 * u, hipW));
    // hilt: grip, crossguard (fore and aft, across the blade), pommel
    const up = scale(dir, -1);
    const grip = 0.1 * u;
    out.push(tube('belt.grip', mat('prop', true), add(top, scale(up, grip / 2 + 0.012 * u)), up, sr * 0.55, grip, hipW));
    const guardAxis = norm(cross(dir, X));
    out.push(tube('belt.guard', 'prop.metal', add(top, scale(up, 0.008 * u)), guardAxis, sr * 0.45, 0.16 * u, hipW));
    out.push(tube('belt.pommel', 'prop.metal', add(top, scale(up, grip + 0.025 * u)), up, sr * 0.95, 0.025 * u, hipW));
  }

  // ───────────────────────────────────────────────────────── shields on the back
  const bk = id('back');
  if (bk === 'roundshield' || bk === 'heater') {
    const bw = W(['UpperChest', 0.6], ['Chest', 0.4]);
    const tl = d.neckBaseY - d.hipY;
    const bz = Math.min(backZ(tk('chest', 0), 7 * e), backZ(tk('waist', 0), 7 * e));
    const thick = 0.022 * u;
    const yc = d.hipY + tl * 0.55;
    const back: V3 = [0, 0, -1];
    if (bk === 'roundshield') {
      const R = Math.max(d.chestHW * 1.15, tl * 0.48);
      const c: V3 = [0, yc, bz - thick / 2 - 0.006 * u];
      out.push(plate('back.shield', mat('back'), c, back, [0, 1, 0], R, R, thick, 2, bw));
      out.push(plate('back.rim', mat('back', true), add(c, [0, 0, 0.002 * u]), back, [0, 1, 0], R * 1.03, R * 1.03, thick * 0.7, 2, bw, 0.97));
      out.push(plate('back.boss', mat('back', true), add(c, [0, 0, -thick * 0.9]), back, [0, 1, 0], R * 0.2, R * 0.2, thick * 1.6, 2, bw, 0.6));
    } else {
      // heater: flat top, curved sides meeting in a point, worn point-down
      const Wd = Math.max(d.chestHW * 1.05, tl * 0.42);
      const Ht = tl * 1.15;
      const zc = bz - thick / 2 - 0.006 * u;
      const rings: Ring[] = [];
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps; // 0 = point (bottom) … 1 = top
        const w = Wd * Math.max(0.03, Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5) ** 0.8);
        rings.push(ring([0, yc - Ht * 0.55 + Ht * t, zc], X, Z, w, thick / 2, 6, bw));
      }
      out.push({ name: 'back.shield', material: mat('back'), rings, capStart: true, capEnd: true });
      // a bold stripe down the face (heraldry, cheaply)
      out.push(box('back.stripe', mat('back', true), [0, yc + Ht * 0.05, zc - thick / 2 - 0.002 * u], [Wd * 0.18, Ht * 0.38, 0.003 * u], bw));
    }
  }
}
