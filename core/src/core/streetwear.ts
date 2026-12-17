/**
 * Everyday clothes with their tailoring: what makes a jacket read as a jacket. Trench coat
 * lapels, belts and straps; denim jacket yokes and flap pockets; bomber ribs; the biker jacket's
 * offset zip; puffer quilting; a parka with a fur-trimmed hood; and the small things a plain tee
 * and shirt were missing (a knit neckline, hems, a chest pocket).
 *
 * The coats' long tails are built in clothing.ts (coatTails); everything here sits on top of the
 * garment built there or built here. Details use the tailoring kit in detail.ts.
 */
import { box, KTag } from './clothing';
import { cord, patchPocket, ribbon, surfaceAt, tailor } from './detail';
import { mergeWeights, sampleRing } from './loft';
import { clamp, V3 } from './math';
import { wardrobeKit, WardrobeCtx } from './military';

const Z: V3 = [0, 0, 1];
const UP: V3 = [0, 1, 0];

export function buildStreet(c: WardrobeCtx) {
  const k = wardrobeKit(c);
  const { out, d, mat, id, e, W, sides, body, tk, frontZ, backZ, shellOf, torsoShell, sleeves, chestW, waistW } = k;
  const T = tailor(k);
  const { seam, FRONT } = T;
  const u = d.u;
  const torso = body.torso;
  const arm = (s: string) => body[`arm.${s}`];
  const hipW = W(['Hips', 0.6], ['Spine', 0.4]);
  const top = id('top');

  // ───────────────────────────────────────────────────────── long coats (tails: clothing.ts)
  if (top === 'trench' || top === 'duster' || top === 'greatcoat') {
    const heavy = top === 'greatcoat';
    const inf = (heavy ? 5 : 4) * e;
    // a cape over the shoulders (the trench's storm flaps; the duster's long shoulder cape)
    torsoShell('top.cape', mat('top'), 'chest', top === 'duster' ? -0.1 : 0.35, 'shoulderTop', -0.2, inf + 0.008 * u, { nBoost: 0.3 });
    T.collar('top', mat('top'), inf + 0.008 * u, 0.5, 0.014);
    T.lapels('top', mat('top'), inf + 0.008 * u, tk('chest', -0.5), tk('neckBase', -0.45), 0.02, heavy ? 0.075 : 0.065);
    // double-breasted: two rows of buttons (the greatcoat's are brass)
    T.buttons('top', heavy ? 'prop.metal' : seam('top'), inf, tk('waist', 0), tk('chest', -0.4), heavy ? 4 : 3, [0.3, -0.3], heavy ? 0.009 : 0.008);
    // the front edge where it closes, running down from the lapel
    out.push(ribbon('top.frontedge', seam('top'), torso, tk('hip', -0.2), tk('chest', -0.5), FRONT - 0.42, inf, 0.004 * u, 0.0025 * u, 8));
    T.epaulettes('top', mat('top'), inf + 0.004 * u);
    // cuff straps with buckles
    T.cuffBands('top', mat('top'), inf + 0.004 * u, -0.55, -0.35);
    for (const s of sides) {
      const a = arm(s);
      const p = surfaceAt(a, KTag(a, 'wrist', -0.45), FRONT + 0.6, inf + 0.012 * u);
      out.push(box(`top.cuff.buckle.${s}`, 'prop.metal', p.p, [0.006 * u, 0.008 * u, 0.006 * u], p.r.w, 6));
    }
    if (top !== 'duster') {
      // the belt, the same cloth, with a buckle off to one side and the tail of the strap hanging
      torsoShell('top.belt', mat('top'), 'waist', -0.12, 'waist', 0.12, inf + 0.009 * u, { nBoost: 0.3 });
      const f = frontZ(tk('waist', 0), 0.32, inf + 0.009 * u);
      out.push(box('top.belt.buckle', heavy ? 'prop.metal' : seam('top'), [f.x, f.y, f.z + 0.004 * u], [0.018 * u, 0.02 * u, 0.004 * u], waistW, 6));
      out.push(box('top.belt.end', mat('top'), [f.x - 0.02 * u, f.y - 0.05 * u, f.z + 0.002 * u], [0.016 * u, 0.045 * u, 0.003 * u], waistW, 4));
    }
    // flap pockets on the tails, at the hips
    for (const s of sides) {
      const tail = out.find((p) => p.name === `top.tail.${s}`);
      if (!tail) continue;
      const sx = s === 'L' ? 1 : -1;
      const p = surfaceAt(tail, 1.1, FRONT - sx * 0.55, 0.003 * u);
      const UL = s === 'L' ? 'LeftUpperLeg' : 'RightUpperLeg';
      const kk = clamp((d.hipY + 0.06 * u - p.p[1]) / (0.7 * (d.hipY - d.kneeY))) * 0.85;
      out.push(box(`top.pocketflap.${s}`, seam('top'), p.p, [0.05 * u, 0.018 * u, 0.006 * u], mergeWeights(W(['Hips', 1]), W([UL, 1]), kk), 4));
    }
    // the back: a seam down the middle of the upper back, and a half belt for the greatcoat
    const bk = backZ(tk('waist', 0), inf + 0.006 * u);
    if (heavy) out.push(box('top.halfbelt', mat('top'), [0, sampleRing(torso.rings, tk('waist', 0)).c[1], bk], [d.waistHW * 0.55, 0.022 * u, 0.006 * u], waistW, 4));
  }

  // ───────────────────────────────────────────────────────── tee and shirt details
  if (top === 'tee') {
    // a knit crew neck and hemmed sleeves
    torsoShell('top.rib.neck', seam('top'), 'neckBase', -0.42, 'neckBase', -0.28, 3 * e + 0.6 * e);
    for (const s of sides) {
      const a = arm(s);
      shellOf(`top.hem.${s}`, a, KTag(a, 'bicep', 0.25), KTag(a, 'bicep', 0.45), { material: seam('top'), inflate: 4.5 * e + 0.3 * e, cuffStart: true, cuffEnd: true });
    }
  } else if (top === 'shirt' || top === 'flannel') {
    // a chest pocket over the left breast (two with flaps on a flannel), the yoke seam
    T.yoke('top', 3 * e, false);
    const pockets: number[] = top === 'flannel' ? [0.48, -0.48] : [0.48];
    for (const xf of pockets) {
      const f = frontZ(tk('chest', -0.15), xf, 3 * e);
      out.push(...patchPocket(`top.pocket.${xf > 0 ? 'L' : 'R'}`, mat('top'), seam('top'), [f.x, f.y, f.z], Z, UP, 0.032 * u, 0.036 * u, chestW, top === 'flannel'));
    }
  }
  if (top === 'flannel') {
    // a plaid work shirt with its sleeves rolled up past the elbow
    torsoShell('top.body', mat('top'), 'hip', -0.35, 'neckBase', -0.15, 3 * e);
    sleeves('top', 'elbow', 0.35, 3 * e, 0.4 * e);
    for (const s of sides) {
      const a = arm(s);
      shellOf(`top.roll.${s}`, a, KTag(a, 'elbow', 0.05), KTag(a, 'elbow', 0.4), { material: mat('top'), inflate: 5.5 * e, cuffStart: true, cuffEnd: true });
    }
    T.collar('top', mat('top'), 3 * e);
    out.push(ribbon('top.placket', seam('top'), torso, tk('hip', -0.3), tk('neckBase', -0.5), FRONT, 3 * e, 0.018 * u, 0.002 * u, 8));
    T.buttons('top', seam('top'), 3.5 * e, tk('hip', 0), tk('neckBase', -0.7), 6, [0], 0.006);
  }

  // ───────────────────────────────────────────────────────── jackets
  if (top === 'denimjacket') {
    // waist length, pointed collar, yoke seams, two chest pockets with flaps, buttons, waistband
    const inf = 4 * e;
    torsoShell('top.body', mat('top'), 'lowWaist', -0.1, 'neckBase', -0.15, inf, { nBoost: 0.3 });
    sleeves('top', 'wrist', -0.15, inf);
    T.collar('top', mat('top'), inf, 0.45, 0.012);
    T.yoke('top', inf);
    torsoShell('top.waistband', mat('top'), 'lowWaist', -0.12, 'lowWaist', 0.12, inf + 1.2 * e);
    T.cuffBands('top', mat('top'), inf, -0.35, -0.1);
    out.push(ribbon('top.placket', seam('top'), torso, tk('lowWaist', -0.1), tk('neckBase', -0.5), FRONT, inf, 0.022 * u, 0.003 * u, 8));
    T.buttons('top', 'prop.metal', inf + 0.003 * u, tk('lowWaist', 0), tk('neckBase', -0.75), 6, [0], 0.006);
    for (const xf of [0.5, -0.5]) {
      const f = frontZ(tk('chest', -0.1), xf, inf);
      out.push(...patchPocket(`top.pocket.${xf > 0 ? 'L' : 'R'}`, mat('top'), mat('top'), [f.x, f.y, f.z], Z, UP, 0.035 * u, 0.035 * u, chestW));
      // the stitched panel lines running down from the pockets
      out.push(ribbon(`top.panel.${xf > 0 ? 'L' : 'R'}`, seam('top'), torso, tk('lowWaist', 0.15), tk('chest', -0.45), FRONT - Math.sign(xf) * 0.55, inf, 0.004 * u, 0.0025 * u, 6));
    }
  } else if (top === 'bomber') {
    // puffy, waist length, knit collar, cuffs and waistband in the accent, a zip, a sleeve pocket
    const inf = 5.5 * e;
    torsoShell('top.body', mat('top'), 'lowWaist', 0.05, 'neckBase', -0.25, inf, { nBoost: -0.25 });
    sleeves('top', 'wrist', -0.2, inf, 1.5 * e);
    T.ribs('top', mat('top', true), inf, ['lowWaist', -0.1, 0.12], 'wrist');
    torsoShell('top.rib.neck', mat('top', true), 'neckBase', -0.45, 'neckBase', -0.05, inf + 0.004 * u);
    T.zip('top', tk('lowWaist', 0), tk('neckBase', -0.3), inf + 0.006 * u);
    const sp = surfaceAt(arm('L'), KTag(arm('L'), 'deltoid', 0.3), FRONT + 0.9, inf);
    out.push(...patchPocket('top.sleevepocket', mat('top'), seam('top'), sp.p, sp.out, UP, 0.022 * u, 0.03 * u, sp.r.w, false));
    out.push(box('top.sleevepocket.zip', 'prop.metal', [sp.p[0], sp.p[1] + 0.02 * u, sp.p[2] + 0.006 * u], [0.003 * u, 0.006 * u, 0.002 * u], sp.r.w, 6));
    // slanted welt pockets
    for (const xf of [0.62, -0.62]) out.push(ribbon(`top.welt.${xf > 0 ? 'L' : 'R'}`, seam('top'), torso, tk('lowWaist', 0.4), tk('waist', 0.3), FRONT - Math.sign(xf) * 0.85, inf, 0.008 * u, 0.003 * u, 4));
  } else if (top === 'biker') {
    // leather: the zip runs from the hem off to one side up to the opposite collar, wide lapels
    // with snaps, a belt at the hem, slanted zip pockets, shoulder straps
    const inf = 4 * e;
    torsoShell('top.body', mat('top'), 'lowWaist', -0.05, 'neckBase', -0.15, inf, { nBoost: 0.3 });
    sleeves('top', 'wrist', -0.2, inf);
    T.zip('top', tk('lowWaist', 0.05), tk('chest', 0.2), inf + 0.004 * u, (t) => FRONT - 0.35 + 0.25 * t);
    T.lapels('top', mat('top'), inf + 0.004 * u, tk('chest', -0.2), tk('neckBase', -0.4), 0.03, 0.08, 0.85);
    T.collar('top', mat('top'), inf, 0.35, 0.012);
    torsoShell('top.belt', mat('top'), 'lowWaist', -0.02, 'lowWaist', 0.14, inf + 1.4 * e);
    const bf = frontZ(tk('lowWaist', 0.06), -0.42, inf + 1.4 * e);
    out.push(box('top.belt.buckle', 'prop.metal', [bf.x, bf.y, bf.z + 0.003 * u], [0.014 * u, 0.012 * u, 0.003 * u], hipW, 6));
    for (const [i, xf] of [0.5, -0.65].entries()) out.push(ribbon(`top.pocketzip.${i}`, 'prop.metal', torso, tk('waist', -0.15), tk('waist', 0.5), (t) => FRONT - Math.sign(xf) * (0.95 - 0.3 * t), inf, 0.006 * u, 0.003 * u, 4));
    T.epaulettes('top', mat('top'), inf + 0.003 * u);
    for (const s of sides) {
      // zipped cuffs
      const a = arm(s);
      out.push(ribbon(`top.cuffzip.${s}`, 'prop.metal', a, KTag(a, 'wrist', -0.9), KTag(a, 'wrist', -0.2), -FRONT, inf, 0.005 * u, 0.003 * u, 4));
    }
  } else if (top === 'puffer') {
    // quilted down: the body and the sleeves in fat rolls, pinched at every seam
    const inf = 8 * e;
    const rows: [string, number][] = [['hip', -0.4], ['lowWaist', 0], ['waist', 0.1], ['ribs', 0.2], ['chest', 0.3], ['neckBase', -0.25]];
    for (let i = 0; i + 1 < rows.length; i++)
      shellOf(`top.quilt.${i}`, torso, tk(...rows[i]), tk(...rows[i + 1]), { material: mat('top'), inflate: inf, cuffStart: true, cuffEnd: true, nBoost: -0.15 });
    for (const s of sides) {
      const a = arm(s);
      const marks = [0, KTag(a, 'deltoid', 0.5), KTag(a, 'elbow', -0.3), KTag(a, 'elbow', 0.5), KTag(a, 'wrist', -0.2)];
      for (let i = 0; i + 1 < marks.length; i++)
        shellOf(`top.sleeve.${s}.${i}`, a, marks[i], marks[i + 1], { material: mat('top'), inflate: inf * 0.85, cuffStart: i > 0, cuffEnd: true, nBoost: -0.1 });
    }
    torsoShell('top.collar', mat('top'), 'neckBase', -0.3, 'neckBase', 0.25, inf * 0.9);
    T.zip('top', tk('hip', -0.4), tk('neckBase', 0.1), inf + 0.004 * u);
    T.ribs('top', seam('top'), inf * 0.8, null, 'wrist');
  } else if (top === 'parka') {
    // a long winter parka: to mid-thigh, a fur-trimmed hood down on the back, big flap pockets,
    // a storm flap over the zip, a drawcord at the waist
    const inf = 6 * e;
    torsoShell('top.body', mat('top'), 'hip', -0.25, 'neckBase', -0.15, inf, { nBoost: 0.15 });
    sleeves('top', 'wrist', -0.05, inf, 1.5 * e);
    T.ribs('top', seam('top'), inf, null, 'wrist');
    // the hood down: a fat roll round the neck, the fur ruff (accent) round its edge
    shellOf('top.hood', torso, tk('chest', 0.55), torso.rings.length - 1, { material: mat('top'), inflate: inf + 0.03 * u, cuffStart: true, cuffEnd: true });
    // the fur ruff: the hood's trim, standing up round the neck above the roll
    shellOf('top.fur', body.neck, 0, Math.min(2, body.neck.rings.length - 1), { material: mat('top', true), inflate: 0.06 * u, cuffStart: true, cuffEnd: true, nBoost: -0.3 });
    out.push(ribbon('top.stormflap', mat('top'), torso, tk('hip', -0.25), tk('neckBase', -0.4), FRONT - 0.08, inf + 0.002 * u, 0.04 * u, 0.005 * u, 10));
    T.buttons('top', seam('top'), inf + 0.008 * u, tk('lowWaist', 0), tk('chest', 0.2), 4, [-0.1], 0.007);
    for (const xf of [0.5, -0.5]) {
      const f = frontZ(tk('lowWaist', -0.2), xf, inf);
      out.push(...patchPocket(`top.pocket.${xf > 0 ? 'L' : 'R'}`, mat('top'), mat('top'), [f.x, f.y, f.z], Z, UP, 0.05 * u, 0.055 * u, hipW));
    }
    const cp = frontZ(tk('chest', -0.1), 0.5, inf);
    out.push(...patchPocket('top.chestpocket', mat('top'), mat('top'), [cp.x, cp.y, cp.z], Z, UP, 0.035 * u, 0.035 * u, chestW));
    torsoShell('top.drawcord', seam('top'), 'waist', -0.05, 'waist', 0.05, inf + 0.6 * e);
    for (const s of [1, -1]) {
      const a = frontZ(tk('waist', 0), s * 0.25, inf + 0.003 * u);
      out.push(cord(`top.drawcord.end.${s}`, mat('top', true), [[a.x, a.y, a.z], [a.x + s * 0.008 * u, a.y - 0.06 * u, a.z + 0.006 * u]], 0.0035 * u, [waistW, waistW]));
    }
  }

  // ───────────────────────────────────────────────────────── chinos
  if (id('bottom') === 'chinos') {
    const inf = 2.4 * e;
    shellOf('bottom.pelvis', torso, 0, tk('lowWaist', 0.3), { material: mat('bottom'), inflate: inf, capStart: true, cuffEnd: true });
    k.legsTo('bottom', 'ankle', -0.05, inf, 0.3 * e);
    torsoShell('bottom.waistband', mat('bottom'), 'lowWaist', 0.12, 'lowWaist', 0.32, inf + e);
    k.legBand('bottom.turnup', mat('bottom'), 'ankle', -0.4, 'ankle', -0.1, inf + 1.4 * e);
    // the side seams and the slanted front pockets
    for (const s of sides) {
      const L = body[`leg.${s}`];
      out.push(ribbon(`bottom.seam.${s}`, seam('bottom'), L, KTag(L, 'thighTop', -0.2), KTag(L, 'ankle', -0.45), s === 'L' ? 0 : Math.PI, inf, 0.004 * u, 0.0025 * u, 10));
    }
    for (const xf of [0.62, -0.62])
      out.push(ribbon(`bottom.pocket.${xf > 0 ? 'L' : 'R'}`, seam('bottom'), torso, tk('hip', 0.1), tk('lowWaist', 0.12), (t) => FRONT - Math.sign(xf) * (0.75 + 0.3 * t), inf, 0.004 * u, 0.0025 * u, 4));
  }
}
