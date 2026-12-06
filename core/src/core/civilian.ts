/**
 * Everyday civilian clothes: collared shirt, polo, sweater, blazer, jeans with turn-ups, fedora,
 * top hat, cowboy hat, necktie and bow tie.
 *
 * The dress, long skirt and dress shoes live in clothing.ts (they need its skirt and shoe
 * builders). Like the rest of the wardrobe these are shells of the body (Cut / Fit work on them),
 * lofted rings and boxes skinned to the bones underneath.
 */
import { box, encloseScale, slab } from './clothing';
import { Part, ring, Ring } from './loft';
import { add, lerp, norm, scale, V3 } from './math';
import { KTag } from './clothing';
import { wardrobeKit, WardrobeCtx } from './military';

const X: V3 = [1, 0, 0];
const Z: V3 = [0, 0, 1];

export function buildCivilian(c: WardrobeCtx) {
  const k = wardrobeKit(c);
  const { out, d, hh, hw, mat, id, e, W, sides, body, head, tk, frontZ, shellOf, torsoShell, sleeves, legBand, chestW, waistW, hairPad } = k;
  const u = d.u;
  const torso = body.torso;

  // ───────────────────────────────────────────────────────── tops
  const top = id('top');
  /** a turned-down shirt collar standing off the neck base */
  const collar = (inflate: number) =>
    shellOf('top.collar', torso, tk('neckBase', -0.45), tk('neckBase', -0.05), { material: mat('top'), inflate: inflate + 0.008 * u, flare: 0.006 * u, cuffStart: true, cuffEnd: true });
  /** a button placket down the front from `fromTag` to just under the collar, with `n` buttons */
  const placket = (inflate: number, fromTag: string, n: number, wide = false) => {
    const k0 = tk(fromTag, 0);
    const k1 = tk('neckBase', -0.5);
    const f0 = frontZ(k0, 0, inflate);
    const f1 = frontZ(k1, 0, inflate);
    const zc = Math.max(f0.z, f1.z);
    out.push(box('top.placket', mat('top', true), [0, (f0.y + f1.y) / 2, zc], [(wide ? 0.012 : 0.007) * u + 0.001, (f1.y - f0.y) / 2, 0.002 * u], chestW));
    for (let i = 0; i < n; i++) {
      const f = frontZ(lerp(k0, k1, (i + 0.5) / n), 0, inflate);
      out.push(box(`top.button.${i}`, mat('top', true), [0, f.y, Math.max(f.z, zc) + 0.002 * u], [0.006 * u, 0.006 * u, 0.003 * u], i < n / 2 ? waistW : chestW, 2.4));
    }
  };
  if (top === 'shirt') {
    torsoShell('top.body', mat('top'), 'hip', -0.3, 'neckBase', -0.15, 3 * e);
    sleeves('top', 'wrist', -0.1, 3 * e, 0.4 * e);
    collar(3 * e);
    placket(3 * e, 'hip', 6);
    for (const s of sides) {
      const arm = body[`arm.${s}`];
      shellOf(`top.cuff.${s}`, arm, KTag(arm, 'wrist', -0.35), KTag(arm, 'wrist', -0.1), { material: mat('top'), inflate: 3.6 * e, cuffStart: true, cuffEnd: true });
    }
  } else if (top === 'polo') {
    torsoShell('top.body', mat('top'), 'hip', -0.25, 'neckBase', -0.2, 3 * e);
    sleeves('top', 'bicep', 0.45, 3 * e, e * 1.2);
    collar(3 * e);
    placket(3 * e, 'chest', 2);
  } else if (top === 'sweater') {
    // chunky knit, ribbed bands (accent) at the hem, cuffs and neck
    torsoShell('top.body', mat('top'), 'hip', -0.45, 'neckBase', -0.2, 4.5 * e);
    sleeves('top', 'wrist', 0, 4.5 * e, 0.6 * e);
    torsoShell('top.rib.hem', mat('top', true), 'hip', -0.45, 'hip', -0.25, 5.2 * e);
    torsoShell('top.rib.neck', mat('top', true), 'neckBase', -0.4, 'neckBase', -0.15, 5.5 * e);
    for (const s of sides) {
      const arm = body[`arm.${s}`];
      shellOf(`top.rib.cuff.${s}`, arm, KTag(arm, 'wrist', -0.3), KTag(arm, 'wrist', 0), { material: mat('top', true), inflate: 5.2 * e, cuffStart: true, cuffEnd: true });
    }
  } else if (top === 'blazer') {
    // tailored jacket: hip length, notched collar standing proud, two buttons, flap pockets
    torsoShell('top.body', mat('top'), 'hip', -0.6, 'neckBase', -0.1, 4.5 * e, { nBoost: 0.5 });
    sleeves('top', 'wrist', -0.15, 4.5 * e);
    shellOf('top.lapel', torso, tk('chest', 0.1), tk('neckBase', -0.05), { material: mat('top'), inflate: 4.5 * e + 0.01 * u, flare: 0.008 * u, cuffStart: true, cuffEnd: true });
    for (const [i, tag] of (['waist', 'lowWaist'] as const).entries()) {
      const f = frontZ(tk(tag, 0.2), 0, 4.5 * e);
      out.push(box(`top.button.${i}`, mat('top', true), [0, f.y, f.z + 0.002 * u], [0.008 * u, 0.008 * u, 0.003 * u], waistW, 2.4));
    }
    for (const s of [1, -1]) {
      const f = frontZ(tk('lowWaist', -0.2), s * 0.55, 4.5 * e);
      out.push(box(`top.pocket.${s}`, mat('top'), [f.x, f.y, f.z + 0.003 * u], [f.r.a * 0.22, 0.012 * u, 0.004 * u], W(['Hips', 0.6], ['Spine', 0.4])));
    }
  }

  // ───────────────────────────────────────────────────────── jeans
  if (id('bottom') === 'jeans') {
    shellOf('bottom.pelvis', torso, 0, tk('lowWaist', 0.3), { material: mat('bottom'), inflate: 2.2 * e, capStart: true, cuffEnd: true });
    k.legsTo('bottom', 'ankle', 0.1, 2.2 * e, 0.6 * e);
    // turn-ups at the ankle (accent colour: the lighter inside of the denim), and a waistband
    legBand('bottom.turnup', mat('bottom', true), 'ankle', -0.25, 'ankle', 0.1, 3.4 * e);
    torsoShell('bottom.waistband', mat('bottom'), 'lowWaist', 0.15, 'lowWaist', 0.32, 2.9 * e);
  }

  // ───────────────────────────────────────────────────────── hats
  const hd = id('head');
  /** the size of an ellipse (exponent n) that encloses the head from height t0 upward */
  const enclose = (t0: number, pad: number, n: number) => {
    const upper = head.rings.filter((r) => r.c[1] >= d.chinY + (t0 - 0.06) * hh);
    return {
      A: Math.max(...upper.map((r) => r.a * encloseScale(r.n, n))) + pad,
      B: Math.max(...upper.map((r) => r.b * encloseScale(r.n, n))) + pad,
      y0: d.chinY + t0 * hh,
    };
  };
  /** a brim lofted round the crown: width w(θ), tipped up by tilt(θ) radians; θ = π/2 is the front */
  const brim = (name: string, y0: number, A: number, B: number, wf: (th: number) => number, tf: (th: number) => number): Part => {
    const rings: Ring[] = [];
    const M = 36;
    for (let i = 0; i <= M; i++) {
      const th = (i / M) * Math.PI * 2;
      const base: V3 = [A * Math.cos(th), y0, B * Math.sin(th)];
      const outward: V3 = norm([B * Math.cos(th), 0, A * Math.sin(th)]);
      const t = tf(th);
      const w = wf(th);
      const dir: V3 = norm(add(scale(outward, Math.cos(t)), [0, Math.sin(t), 0]));
      const q: V3 = norm([-outward[0] * Math.sin(t), Math.cos(t), -outward[2] * Math.sin(t)]);
      rings.push(ring(add(base, scale(dir, w / 2)), dir, q, w / 2, 0.012 * hh, 3, hw));
    }
    return { name, material: mat('head'), capStart: true, capEnd: true, rings };
  };
  const pad = 0.05 * hh + hairPad + e;
  if (hd === 'fedora') {
    const h = k.dome('head.fedora', mat('head'), 0.6, pad, 3, -0.3);
    out.push(slab('head.fedora.band', mat('head', true), [0, h.y0 + 0.045 * hh, 0], h.A * 1.005, h.B * 1.005, 0.07 * hh, hw, 3));
    // snap brim: down at the front, up at the back
    out.push(brim('head.fedora.brim', h.y0 - 0.005 * hh, h.A, h.B, () => 0.3 * hh, (th) => 0.35 * Math.sin(th - Math.PI) - 0.05));
  } else if (hd === 'tophat') {
    const h = enclose(0.6, pad, 3);
    const tall = 0.8 * hh;
    const rings: Ring[] = [];
    for (const [t, s] of [[0, 1], [0.15, 0.98], [0.6, 1.02], [1, 1.07]] as [number, number][]) rings.push(ring([0, h.y0 + t * tall, 0], X, Z, h.A * s, h.B * s, 3.2, hw));
    out.push({ name: 'head.tophat', material: mat('head'), rings, capStart: true, capEnd: true });
    out.push(slab('head.tophat.band', mat('head', true), [0, h.y0 + 0.07 * hh, 0], h.A * 1.005, h.B * 1.005, 0.1 * hh, hw, 3.2));
    // a narrow brim curled up at the sides
    out.push(brim('head.tophat.brim', h.y0 - 0.01 * hh, h.A, h.B, () => 0.16 * hh, (th) => 0.55 * Math.abs(Math.cos(th)) ** 2));
  } else if (hd === 'cowboy') {
    const h = k.dome('head.cowboy', mat('head'), 0.6, pad + 0.02 * hh, 2.6, -0.45);
    out.push(slab('head.cowboy.band', mat('head', true), [0, h.y0 + 0.04 * hh, 0], h.A * 1.005, h.B * 1.005, 0.05 * hh, hw, 2.6));
    // the pinched crown: a dent along the top, front to back
    const top = d.chinY + hh + (pad + 0.02 * hh) * 0.8;
    out.push(box('head.cowboy.dent', mat('head'), [0, top + 0.01 * hh, 0], [h.A * 0.12, 0.035 * hh, h.B * 0.7], hw, 2.6));
    // wide brim rolled up at the sides, flatter front and back
    out.push(brim('head.cowboy.brim', h.y0 - 0.005 * hh, h.A, h.B, (th) => (0.34 + 0.06 * Math.abs(Math.sin(th))) * hh, (th) => 0.85 * Math.abs(Math.cos(th)) ** 3 - 0.08 * Math.abs(Math.sin(th))));
  }

  // ───────────────────────────────────────────────────────── ties
  const nk = id('neck');
  if (nk === 'tie' || nk === 'bowtie') {
    // sit on whatever the top is, or on the skin when there's no top
    const kn = tk('neckBase', -0.45);
    // the outermost top layer around the knot (body, collar, lapels), so the tie is never buried
    let worn = 0;
    for (const p of out) {
      const s = p.spec;
      if (!s || s.src !== 'torso' || !/^(top|armor)\./.test(p.name) || s.k0 > kn || s.k1 < kn - 0.6) continue;
      worn = Math.max(worn, s.o.inflate + Math.max(0, s.o.flare ?? 0));
    }
    const lift = worn + 1.2 * e;
    const fk = frontZ(kn, 0, lift);
    if (nk === 'bowtie') {
      out.push(box('neck.knot', mat('neck'), [0, fk.y, fk.z + 0.006 * u], [0.012 * u, 0.012 * u, 0.008 * u], chestW, 2.4));
      for (const s of [1, -1]) out.push(box(`neck.wing.${s}`, mat('neck'), [s * 0.03 * u, fk.y, fk.z + 0.004 * u], [0.024 * u, 0.02 * u, 0.006 * u], chestW, 2.6));
    } else {
      out.push(box('neck.knot', mat('neck'), [0, fk.y, fk.z + 0.006 * u], [0.012 * u, 0.014 * u, 0.008 * u], chestW, 2.4));
      // the blade follows the chest down to the belly, widening toward the tip
      const rings: Ring[] = [];
      const k1 = tk('waist', 0.2);
      const steps = 6;
      for (let i = steps; i >= 0; i--) {
        const t = i / steps;
        const kk = lerp(kn - 0.12, k1, t);
        const f = frontZ(kk, 0, lift);
        const wdt = lerp(0.012, 0.034, t) * u;
        rings.push(ring([0, f.y, f.z + 0.004 * u], X, Z, i === steps ? wdt * 0.15 : wdt, 0.003 * u, 3, t > 0.5 ? waistW : chestW));
      }
      out.push({ name: 'neck.tie', material: mat('neck'), rings, capStart: true, capEnd: true, lod: 'small' });
    }
  }
}
