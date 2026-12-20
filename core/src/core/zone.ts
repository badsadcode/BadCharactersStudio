/**
 * The zone wardrobe: what people wear walking into a contaminated wilderness. Hooded anoraks with
 * big pockets, tracksuits, full rubber gas masks with round eyepieces, balaclavas, hazard suits
 * with plates, Geiger counters, big framed packs. The look of the genre, nobody's suits.
 *
 * Built like everything else (shells of the body, lofted strips and boxes on its bones), with the
 * shared details in detail.ts: stripes, zips, cords, patch pockets.
 */
import { box, KTag, tube } from './clothing';
import { cord, patchPocket, ribbon, surfaceAt, tailor } from './detail';
import { ring, sampleRing } from './loft';
import { handToolFrame } from './hold';
import { add, norm, qRotate, scale, V3 } from './math';
import { wardrobeKit, WardrobeCtx } from './military';

const Z: V3 = [0, 0, 1];

export function buildZone(c: WardrobeCtx) {
  const k = wardrobeKit(c);
  const { out, d, hh, hw, mat, id, e, W, sides, body, tk, frontZ, backZ, shellOf, headShell, torsoShell, sleeves, chestW, waistW, hairPad, at } = k;
  const u = d.u;
  const torso = body.torso;
  const arm = (s: string) => body[`arm.${s}`];
  const leg = (s: string) => body[`leg.${s}`];

  const T = tailor(k);
  const { seam } = T;
  const zip = (slot: 'top' | 'armor', k0: number, k1: number, inflate: number) => T.zip(slot, k0, k1, inflate);
  /** track wear has accent-colour ribs; everything else its own colour, darker */
  const ribs = (slot: 'top' | 'bottom', inflate: number, hem: [string, number, number] | null, cuffs: 'wrist' | 'ankle' | null) =>
    T.ribs(slot, id(slot).startsWith('track') ? mat(slot, true) : seam(slot), inflate, hem, cuffs);
  const yoke = (inflate: number) => T.yoke('top', inflate);
  const sleeveStripes = (material: string, inflate: number, n: number, width: number) => T.sleeveStripes('top', material, inflate, n, width);

  // ───────────────────────────────────────────────────────── tops
  const top = id('top');
  if (top === 'anorak') {
    // a hooded smock: roomy, hip length, half zip, a big chest pocket, the hood down on the back
    const inf = 5 * e;
    torsoShell('top.body', mat('top'), 'hip', -0.55, 'neckBase', -0.2, inf, { nBoost: -0.3 });
    sleeves('top', 'wrist', -0.05, inf, 1.2 * e);
    ribs('top', inf, ['hip', -0.6, -0.42], 'wrist');
    yoke(inf);
    // the hood, down: a fat roll round the neck that lies on the upper back
    shellOf('top.hood', torso, tk('shoulderTop', -0.35), tk('neckBase', 0.05), { material: mat('top'), inflate: inf + 0.03 * u, cuffStart: true, cuffEnd: true, flare: 0.01 * u });
    const bk = backZ(tk('shoulderTop', -0.8), inf);
    out.push(box('top.hood.back', mat('top'), [0, sampleRing(torso.rings, tk('shoulderTop', -0.8)).c[1], bk - 0.025 * u], [d.chestHW * 0.55, 0.07 * u, 0.03 * u], W(['UpperChest', 1]), 3));
    // half zip from the collar, and the drawstrings
    zip('top', tk('ribs', 0.3), tk('neckBase', -0.3), inf + 0.012 * u);
    for (const s of [1, -1]) {
      const a = frontZ(tk('neckBase', -0.35), s * 0.18, inf + 0.03 * u);
      const b = frontZ(tk('chest', 0.3), s * 0.2, inf + 0.006 * u);
      out.push(cord(`top.drawstring.${s}`, mat('top', true), [[a.x, a.y, a.z], [b.x, b.y, b.z]], 0.003 * u, [chestW, chestW]));
    }
    // the kangaroo pocket across the belly, with its own flap
    const f = frontZ(tk('waist', -0.1), 0, inf);
    out.push(...patchPocket('top.pocket', mat('top'), seam('top'), [0, f.y, f.z], Z, [0, 1, 0], f.r.a * 0.55, 0.06 * u, waistW));
    // sleeve pockets (one, on the left upper arm)
    const sp = surfaceAt(arm('L'), KTag(arm('L'), 'bicep', 0), Math.PI * 0.75, inf);
    out.push(...patchPocket('top.armpocket', mat('top'), seam('top'), sp.p, sp.out, [0, 1, 0], 0.025 * u, 0.03 * u, sp.r.w));
  } else if (top === 'tracktop') {
    // a fitted track jacket: full zip, stand collar, two stripes down each sleeve, rib cuffs and hem
    const inf = 3 * e;
    torsoShell('top.body', mat('top'), 'hip', -0.3, 'neckBase', -0.2, inf);
    sleeves('top', 'wrist', -0.15, inf);
    ribs('top', inf, ['hip', -0.35, -0.2], 'wrist');
    shellOf('top.collar', torso, tk('neckBase', -0.45), tk('neckBase', 0.05), { material: mat('top'), inflate: inf + 0.006 * u, cuffStart: true, cuffEnd: true });
    zip('top', tk('hip', -0.3), tk('neckBase', 0), inf + 0.004 * u);
    sleeveStripes(mat('top', true), inf, 2, 0.008 * u);
  }

  // ───────────────────────────────────────────────────────── bottoms
  if (id('bottom') === 'trackpants') {
    const inf = 2.6 * e;
    shellOf('bottom.pelvis', torso, 0, tk('lowWaist', 0.25), { material: mat('bottom'), inflate: inf, capStart: true, cuffEnd: true });
    k.legsTo('bottom', 'ankle', 0, inf, 0.4 * e);
    ribs('bottom', inf, null, 'ankle');
    torsoShell('bottom.waistband', mat('bottom', true), 'lowWaist', 0.05, 'lowWaist', 0.3, inf + e);
    // two stripes down the outside of each leg
    for (const s of sides) {
      const L = leg(s);
      const th0 = s === 'L' ? 0 : Math.PI;
      for (const [i, dth] of [-0.12, 0.12].entries()) out.push(ribbon(`bottom.stripe.${s}.${i}`, mat('bottom', true), L, KTag(L, 'thighTop', -0.1), KTag(L, 'ankle', -0.35), th0 + dth, inf, 0.008 * u, 0.002 * u, 10));
    }
    // the drawcord's two ends
    for (const s of [1, -1]) {
      const a = frontZ(tk('lowWaist', 0.18), s * 0.08, inf + 2 * e);
      out.push(cord(`bottom.drawcord.${s}`, mat('bottom', true), [[a.x, a.y, a.z], [a.x + s * 0.01 * u, a.y - 0.07 * u, a.z + 0.004 * u]], 0.003 * u, [waistW, waistW]));
    }
  }

  // ───────────────────────────────────────────────────────── masks
  const mk = id('mask');
  if (mk === 'gp5') {
    // a full rubber hood over the whole head, round eyepieces, a filter can on the chin
    const pad = 0.025 * hh + hairPad + e;
    headShell('mask.hood', mat('mask'), 0, 1, pad, { capStart: false, capEnd: true, cuffStart: true });
    const r = at(d.eyeLine);
    const fz = r.c[2] + r.b + pad;
    for (const s of [1, -1]) {
      const ex = s * d.headHW * 0.42;
      const c: V3 = [ex, d.chinY + d.eyeLine * hh, fz];
      out.push({ ...tube(`mask.eyerim.${s}`, mat('mask', true), c, Z, 0.14 * hh, 0.035 * hh, hw), lod: undefined });
      out.push({ ...tube(`mask.eye.${s}`, 'glass', [c[0], c[1], c[2] + 0.012 * hh], Z, 0.115 * hh, 0.012 * hh, hw), lod: undefined });
    }
    // the valve box under the nose and the filter can screwed to it, hanging down and forward
    const vz = at(0.22).c[2] + at(0.22).b + pad;
    out.push(box('mask.valve', 'prop.dark', [0, d.chinY + 0.22 * hh, vz + 0.02 * hh], [0.07 * hh, 0.06 * hh, 0.04 * hh], hw, 3));
    const dir = norm([0, -0.7, 0.7]);
    out.push({ ...tube('mask.filter', 'prop.dark', add([0, d.chinY + 0.1 * hh, vz + 0.06 * hh], scale(dir, 0.1 * hh)), dir, 0.1 * hh, 0.22 * hh, hw), lod: undefined });
  } else if (mk === 'balaclava') {
    // knitted, everything but a slot for the eyes
    const pad = 0.012 * hh + hairPad * 0.6 + e;
    const lo = d.eyeLine - 0.07;
    const hi = d.eyeLine + 0.08;
    headShell('mask.lower', mat('mask'), 0, lo, pad, { capStart: false, cuffStart: true, cuffEnd: true });
    headShell('mask.upper', mat('mask'), hi, 1, pad, { capEnd: true, cuffStart: true });
    // the back and sides at eye level: only the front is open
    const r = at(d.eyeLine);
    out.push(box('mask.band', mat('mask'), [0, d.chinY + d.eyeLine * hh, r.c[2] - r.b * 0.25], [r.a + pad, (hi - lo) * 0.5 * hh + 0.01 * hh, r.b * 0.78 + pad], hw, 2.4));
    shellOf('mask.neck', body.neck, 0.6, 2.2, { material: mat('mask'), inflate: d.neckR * 0.2 + 2 * e, cuffStart: true, cuffEnd: true });
  }

  // ───────────────────────────────────────────────────────── hazard suit (armour)
  if (id('armor') === 'hazmat') {
    // rubberised over-smock with a high collar ring, a chest plate, shoulder pads and a belt
    const inf = 7 * e;
    torsoShell('armor.body', mat('armor'), 'hip', -0.7, 'neckBase', -0.1, inf, { nBoost: -0.2 });
    sleeves('armor', 'wrist', 0, inf, 1.5 * e);
    shellOf('armor.collar', torso, tk('neckBase', -0.5), tk('neckBase', 0.2), { material: mat('armor', true), inflate: inf + 0.02 * u, cuffStart: true, cuffEnd: true });
    const f = frontZ(tk('chest', 0.2), 0, inf);
    out.push(box('armor.plate', mat('armor', true), [0, f.y, f.z + 0.012 * u], [f.r.a * 0.6, 0.09 * u, 0.012 * u], chestW, 4));
    for (const s of sides) {
      const a = arm(s);
      shellOf(`armor.pad.${s}`, a, KTag(a, 'shoulder', -0.2), KTag(a, 'deltoid', 0.4), { material: mat('armor', true), inflate: inf + 0.012 * u, cuffStart: true, cuffEnd: true, nBoost: 0.8 });
      shellOf(`armor.cuff.${s}`, a, KTag(a, 'wrist', -0.45), KTag(a, 'wrist', -0.1), { material: mat('armor', true), inflate: inf + 2 * e, cuffStart: true, cuffEnd: true });
    }
    torsoShell('armor.belt', mat('armor', true), 'lowWaist', -0.05, 'lowWaist', 0.15, inf + 2 * e);
    zip('armor', tk('hip', -0.6), tk('neckBase', -0.4), inf + 0.003 * u);
    // a dosimeter badge on the chest
    const dz = frontZ(tk('chest', 0.5), -0.45, inf + 0.012 * u);
    out.push(box('armor.dosimeter', 'lamp', [dz.x, dz.y, dz.z + 0.004 * u], [0.012 * u, 0.018 * u, 0.004 * u], chestW, 6));
  }

  // ───────────────────────────────────────────────────────── gear: Geiger counter
  if (id('gear') === 'geiger') {
    // the counter on the left hip, its probe in a holder beside it, the cable between
    const kb = tk('lowWaist', 0.05);
    const r = sampleRing(torso.rings, kb);
    const hipW = W(['Hips', 1]);
    const lift = 6 * e;
    const side = r.c[0] + r.a * 0.72 + lift;
    const f = frontZ(kb, 0.7, lift);
    const body0: V3 = [side, f.y - 0.04 * u, f.z - 0.01 * u];
    out.push(box('gear.counter', mat('gear'), body0, [0.02 * u, 0.045 * u, 0.035 * u], hipW, 5));
    out.push(box('gear.dial', 'glass', add(body0, [0.021 * u, 0.01 * u, 0]), [0.002 * u, 0.018 * u, 0.022 * u], hipW, 3));
    out.push(tube('gear.handle', mat('gear', true), add(body0, [0, 0.055 * u, 0]), Z, 0.006 * u, 0.06 * u, hipW));
    const probe: V3 = [side, f.y - 0.05 * u, f.z - 0.08 * u];
    out.push(tube('gear.probe', mat('gear', true), probe, [0, 1, 0], 0.011 * u, 0.12 * u, hipW));
    out.push(cord('gear.cable', 'prop.dark', [add(body0, [0, -0.045 * u, -0.02 * u]), add(probe, [0.01 * u, -0.1 * u, 0.02 * u]), add(probe, [0, -0.06 * u, 0])], 0.0035 * u, [hipW, hipW, hipW]));
    if (id('belt') === 'none') torsoShell('gear.strap', mat('gear', true), 'lowWaist', -0.02, 'lowWaist', 0.1, lift - e);
  }

  // ───────────────────────────────────────────────────────── back: the big zone pack
  if (id('back') === 'zonepack') {
    // a tall framed rucksack: main bag, a lid, two side pockets, a bedroll strapped under the lid
    // and a canteen on its side; shoulder straps over the front
    const bw = W(['UpperChest', 0.5], ['Chest', 0.5]);
    const tl = d.neckBaseY - d.hipY;
    const bz = Math.min(backZ(tk('chest', 0), 6 * e), backZ(tk('waist', 0), 6 * e));
    const dep = Math.max(0.09 * u, d.chestHD * 0.9);
    const hgt = tl * 0.42;
    const yc = d.hipY + tl * 0.5;
    const wid = d.chestHW * 0.85;
    const c: V3 = [0, yc, bz - dep];
    out.push(box('back.bag', mat('back'), c, [wid, hgt, dep], bw, 5));
    out.push(box('back.lid', mat('back', true), [0, yc + hgt * 0.92, bz - dep * 1.05], [wid * 1.04, hgt * 0.16, dep * 1.08], bw, 5));
    for (const s of [1, -1]) out.push(box(`back.sidepocket.${s}`, mat('back'), [s * wid * 1.08, yc - hgt * 0.35, bz - dep], [wid * 0.18, hgt * 0.4, dep * 0.6], bw, 5));
    out.push({ ...tube('back.roll', mat('back', true), [0, yc + hgt * 1.2, bz - dep], [1, 0, 0], dep * 0.55, wid * 2.3, bw), lod: undefined });
    out.push({ ...tube('back.canteen', 'prop.metal', [wid * 1.32, yc - hgt * 0.1, bz - dep], [0, 1, 0], dep * 0.32, hgt * 0.55, bw), lod: undefined });
    for (const s of [1, -1]) {
      const top = frontZ(tk('shoulderTop', 0), s * 0.5, 4 * e);
      const low = frontZ(tk('ribs', 0), s * 0.62, 4 * e);
      out.push(cord(`back.strap.${s}`, mat('back', true), [[s * wid * 0.6, yc + hgt * 0.8, bz - 0.01 * u], [top.x, top.y + 0.015 * u, top.z * 0.2], [top.x, top.y, top.z], [low.x, low.y, low.z]], 0.016 * u, [bw, chestW, chestW, chestW], 0.3));
    }
  }

  // ───────────────────────────────────────────────────────── baseball bat (right hand, along the tool socket)
  if (id('prop') === 'bat' && c.rc.mesh.exportProps) {
    const f = handToolFrame(k.sk, -1);
    const o = add(k.sk.bones[k.sk.index.RightHand].world, f.offset);
    const ax = qRotate(f.rot, [0, 0, 1]);
    const p = qRotate(f.rot, [0, 1, 0]);
    const q = qRotate(f.rot, [1, 0, 0]);
    const w = W(['RightHand', 1]);
    // the left hand goes below the right one: the handle runs on past the fist
    const R = (t: number, r: number) => ring(add(o, scale(ax, t * u)), p, q, r * u, r * u, 2, w);
    out.push({ name: 'prop.bat', material: 'prop', capStart: true, capEnd: true, rings: [R(-0.15, 0.014), R(0.1, 0.0135), R(0.28, 0.02), R(0.42, 0.029), R(0.6, 0.032), R(0.65, 0.03), R(0.665, 0.016)] });
    out.push({ name: 'prop.bat.knob', material: 'prop', capStart: true, capEnd: true, lod: 'small', rings: [R(-0.175, 0.016), R(-0.168, 0.023), R(-0.155, 0.023), R(-0.148, 0.014)] });
    out.push({ name: 'prop.bat.tape', material: 'prop.2', capStart: true, capEnd: true, lod: 'small', rings: [R(-0.146, 0.0155), R(0.085, 0.0155)] });
  }

  // ───────────────────────────────────────────────────────── one-handed weapons (right hand, along the tool socket)
  const tool = id('prop');
  if ((tool === 'hatchet' || tool === 'crowbar' || tool === 'knife' || tool === 'hammer') && c.rc.mesh.exportProps) {
    const f = handToolFrame(k.sk, -1);
    const o = add(k.sk.bones[k.sk.index.RightHand].world, f.offset);
    const ax = qRotate(f.rot, [0, 0, 1]);
    const p = qRotate(f.rot, [0, 1, 0]);
    const q = qRotate(f.rot, [1, 0, 0]);
    const w = W(['RightHand', 1]);
    /** a section across the shaft: `t` along it, `s` toward the fingers (the edge), half sizes a × b */
    const R = (t: number, a: number, b = a, s = 0, n = 2) => ring(add(add(o, scale(ax, t * u)), scale(p, s * u)), p, q, a * u, b * u, n, w);
    if (tool === 'hatchet') {
      out.push({ name: 'prop.hatchet', material: 'prop', capStart: true, capEnd: true, rings: [R(-0.1, 0.017, 0.012), R(-0.07, 0.014, 0.011), R(0.1, 0.013, 0.01), R(0.31, 0.014, 0.011)] });
      // the head: a block behind the shaft, thinning to a wide edge in front
      const H = (s: number, a: number, b: number, mid = 0.265) => ring(add(add(o, scale(ax, mid * u)), scale(p, s * u)), ax, q, a * u, b * u, 6, w);
      out.push({ name: 'prop.hatchet.head', material: 'prop.metal', capStart: true, capEnd: true, lod: 'small', rings: [H(-0.035, 0.024, 0.015), H(0.018, 0.026, 0.016), H(0.06, 0.034, 0.008, 0.26), H(0.1, 0.052, 0.0015, 0.252)] });
    } else if (tool === 'hammer') {
      out.push({ name: 'prop.hammer', material: 'prop', capStart: true, capEnd: true, rings: [R(-0.08, 0.016, 0.012), R(-0.04, 0.014, 0.011), R(0.12, 0.012, 0.009), R(0.27, 0.011, 0.008)] });
      // the head across the top: the face toward the fingers, the claw curling back behind
      const H = (s: number, a: number, b: number, mid = 0.28) => ring(add(add(o, scale(ax, mid * u)), scale(p, s * u)), ax, q, a * u, b * u, 6, w);
      out.push({ name: 'prop.hammer.head', material: 'prop.metal', capStart: true, capEnd: true, lod: 'small', rings: [H(-0.075, 0.004, 0.006, 0.31), H(-0.05, 0.011, 0.008, 0.295), H(-0.015, 0.016, 0.012), H(0.02, 0.016, 0.014), H(0.035, 0.015, 0.015), H(0.05, 0.016, 0.016)] });
    } else if (tool === 'crowbar') {
      out.push({ name: 'prop.crowbar', material: 'prop', capStart: true, capEnd: true, rings: [R(-0.14, 0.003, 0.014, 0.012, 4), R(-0.1, 0.01, 0.01, 0, 4), R(0.36, 0.01, 0.01, 0, 4), R(0.4, 0.011, 0.01, 0.01, 4), R(0.42, 0.013, 0.011, 0.04, 4), R(0.405, 0.008, 0.013, 0.075, 4), R(0.385, 0.003, 0.015, 0.09, 4)] });
    } else {
      out.push({ name: 'prop.knife', material: 'prop', capStart: true, capEnd: true, rings: [R(-0.06, 0.015, 0.011), R(-0.02, 0.012, 0.01), R(0.03, 0.013, 0.01), R(0.052, 0.012, 0.009)] });
      out.push({ name: 'prop.knife.guard', material: 'prop.metal', capStart: true, capEnd: true, lod: 'small', rings: [R(0.052, 0.024, 0.009, 0, 4), R(0.06, 0.024, 0.009, 0, 4)] });
      out.push({ name: 'prop.knife.blade', material: 'prop.metal', capStart: true, capEnd: true, rings: [R(0.06, 0.016, 0.0025, 0, 4), R(0.15, 0.017, 0.0025, 0.001, 4), R(0.185, 0.011, 0.002, 0.004, 4), R(0.212, 0.002, 0.001, 0.009, 4)] });
    }
  }

  // ───────────────────────────────────────────────────────── fingerless gloves
  if (id('hands') === 'fingerless') {
    for (const s of sides) {
      const h = body[`hand.${s}`];
      // the palm up to the knuckles; the fingers (and a thumb's tip) stay bare
      const kn = h.rings.findIndex((r) => r.tag === 'knuckles');
      shellOf(`hands.glove.${s}`, h, 0, Math.max(1, kn) + 0.15, { material: mat('hands'), inflate: 1.8 * e, capStart: true, cuffEnd: true });
      const a = arm(s);
      shellOf(`hands.cuff.${s}`, a, KTag(a, 'wristUp', -0.2), a.rings.length - 1, { material: mat('hands', true), inflate: 3 * e, cuffStart: true, capEnd: true });
    }
  }
}
