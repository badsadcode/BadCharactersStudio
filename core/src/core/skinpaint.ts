/**
 * Painted skin: the Pixel Painted style's body is plain boxes, and everything that makes it a
 * body (pecs, abs, collarbones, kneecaps, elbows, knuckles, toes, shading round each limb) is
 * pixel art in one small texture.
 *
 * Each body part gets its own tile of a 256×256 atlas (assignSkinAtlas). Round the part, u goes a
 * quarter tile per box face, starting at the +p face; along it, v goes from the first ring (0) to
 * the last (1), stored on each ring so it survives ring simplification and the slicing that hides
 * skin under clothes. Features are placed from the part's own ring tags (`chest`, `knee`, …), so
 * the abs land on the belly and the kneecaps on the knees on every body.
 */
import type { Part, Ring } from './loft';
import { len, sub, V3 } from './math';
import type { CharacterRecipe } from './recipe';
import type { Texture } from './face';
import { hexRgb } from './face';

export const SKIN_ATLAS = 256;
type Tile = [number, number, number, number];
/** tiles in texels: x, y, width (round the part), height (along it). The chest's front face gets 32 texels across. */
const TILES: Record<string, Tile> = {
  torso: [0, 0, 128, 96],
  'leg.L': [128, 0, 64, 128],
  'leg.R': [192, 0, 64, 128],
  'arm.L': [0, 96, 48, 96],
  'arm.R': [48, 96, 48, 96],
  neck: [96, 96, 32, 32],
  'foot.L': [128, 128, 32, 48],
  'foot.R': [160, 128, 32, 48],
  'hand.L': [192, 128, 32, 32],
  'hand.R': [224, 128, 32, 32],
  plain: [96, 160, 32, 32],
};

/** set every skin part's atlas tile (and its rings' v); anything else skin-coloured gets the plain tile */
export function assignSkinAtlas(parts: Part[]) {
  const N = SKIN_ATLAS;
  for (const p of parts) {
    if (p.material !== 'skin') continue;
    const t = (p.id && TILES[p.id]) || TILES.plain;
    p.uv = { mode: 'atlas', x: t[0] / N, y: t[1] / N, w: t[2] / N, h: t[3] / N };
    if (t === TILES.plain || p.rings[0].v !== undefined) continue;
    const cum = [0];
    for (let i = 1; i < p.rings.length; i++) cum.push(cum[i - 1] + len(sub(p.rings[i].c, p.rings[i - 1].c)));
    const total = cum[cum.length - 1] || 1;
    p.rings.forEach((r, i) => (r.v = cum[i] / total));
  }
}

/** paint the atlas for these (atlas-assigned) body parts */
export function paintSkinAtlas(rc: CharacterRecipe, parts: Part[], dims: { breast: number; u: number }): Texture {
  const N = SKIN_ATLAS;
  const rgba = new Uint8Array(N * N * 4);
  const skin = hexRgb(rc.body.skin);
  // how much the muscles show: muscle brings them out, fat softens them
  const def = Math.max(0.3, Math.min(1, 0.45 + 0.6 * rc.body.muscle - 0.45 * rc.body.fat));
  const hash = (x: number, y: number) => {
    const h = Math.sin(x * 127.1 + y * 311.7 + 17.3) * 43758.5453;
    return h - Math.floor(h);
  };
  const put = (x: number, y: number, k: number) => {
    const i = (y * N + x) * 4;
    // a little pixel noise, like a hand-painted texture
    const n = 1 + (hash(x, y) - 0.5) * 0.06;
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.max(0, Math.min(255, Math.round(skin[c] * k * n)));
    rgba[i + 3] = 255;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) put(x, y, 1);

  const byId = new Map(parts.filter((p) => p.id).map((p) => [p.id!, p]));
  /** a part's tag position along it (0…1), or a fallback */
  const tagV = (p: Part, tag: string, fb: number) => p.rings.find((r) => r.tag === tag)?.v ?? fb;
  /** which box face (0 = +p, 1 = +q, 2 = -p, 3 = -q) points most along `dir`, from the middle ring */
  const faceToward = (p: Part, dir: V3) => {
    const r: Ring = p.rings[Math.floor(p.rings.length / 2)];
    const axes: V3[] = [r.p, r.q, [-r.p[0], -r.p[1], -r.p[2]], [-r.q[0], -r.q[1], -r.q[2]]];
    let best = 0;
    let bd = -Infinity;
    axes.forEach((a, i) => {
      const d = a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2];
      if (d > bd) [bd, best] = [d, i];
    });
    return best;
  };
  /**
   * paint one tile: f(face, x, v) → brightness, where x is -0.5…0.5 across the face (mirrored so
   * +x is toward `side` when given) and v is 0…1 along the part
   */
  const tile = (id: string, f: (face: number, x: number, v: number, px: number, py: number) => number) => {
    const [x0, y0, w, h] = TILES[id];
    const fw = w / 4;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const u = (i + 0.5) / w;
        const face = Math.min(3, Math.floor(u * 4));
        const x = (u * 4 - face) - 0.5;
        const v = (j + 0.5) / h;
        // px: texels from the face's middle (±fw/2, sign = side), py: texel row along the part
        put(x0 + i, y0 + j, f(face, x, v, Math.floor((i - face * fw) - fw / 2), j));
      }
  };
  /** darker by `amt` scaled by how defined the body is */
  const D = (amt: number) => 1 - Math.min(0.6, amt * def * 1.3);
  const near = (a: number, b: number, w: number) => Math.abs(a - b) < w;

  // ── torso: hips (v = 0) to the neck base (v = 1). Face 1 = front, 3 = back, 0/2 = sides.
  const torso = byId.get('torso');
  if (torso) {
    const vChest = tagV(torso, 'chest', 0.75);
    const vRibs = tagV(torso, 'ribs', 0.58);
    const vWaist = tagV(torso, 'waist', 0.42);
    const vLow = tagV(torso, 'lowWaist', 0.25);
    const bust = dims.breast / dims.u > 0.02;
    const front = faceToward(torso, [0, 0, 1]);
    const back = (front + 2) % 4;
    const [, , , TH] = TILES.torso;
    const row = (v: number) => Math.round(v * TH);
    const yChest = row(vChest);
    const yRibs = row(vRibs);
    const yWaist = row(vWaist);
    const yLow = row(vLow);
    const yPecLow = yChest - (bust ? 9 : 6);
    const yPecTop = row(0.86);
    const yCollar = row(0.91);
    tile('torso', (face, x, v, px, py) => {
      // px: texels from the middle of the face (front: −16…15), py: rows up from the hips
      const ax = px < 0 ? -px - 1 : px; // 0 at the two middle columns
      let k = face === front ? 1 : face === back ? 0.95 : 0.88;
      if (py < 3) k *= 0.9; // under the belt line
      if (face === front) {
        // collarbones: a lit ridge rising toward the shoulders, a shadow under it
        const cy = yCollar + Math.floor(ax / 5);
        if (ax >= 2 && ax <= 13 && py === cy) k *= 1 + 0.12 * def;
        if (ax >= 2 && ax <= 13 && py === cy - 1) k *= D(0.16);
        // pecs: plates lit at the top, a 2-texel fold underneath, a darker outer edge
        if (ax >= 1 && ax <= 13 && py > yPecLow && py < yPecTop) {
          k *= 1 + 0.06 * def;
          if (py === yPecTop - 1) k *= 1 + 0.06 * def;
          if (ax === 13) k *= D(0.12);
        }
        if (ax >= 1 && ax <= 13 - Math.max(0, yPecLow - py) && (py === yPecLow || py === yPecLow - 1)) k *= D(py === yPecLow ? 0.3 : 0.18);
        // the line down the middle
        if (ax === 0 && py > yLow && py < yPecTop) k *= D(0.2);
        // abs: two columns of three blocks, each lit along the top, shadowed along the bottom
        if (py >= yLow + 2 && py < yPecLow - 1 && ax >= 1 && ax <= 7) {
          const span = yPecLow - 1 - (yLow + 2);
          const bh = Math.max(3, Math.floor(span / 3));
          const inB = (py - yLow - 2) % bh;
          if (ax === 7) k *= D(0.2);
          else if (inB === 0) k *= D(0.26);
          else if (inB === bh - 1) k *= 1 + 0.1 * def;
          else k *= 1 + 0.03 * def;
        }
        // the obliques: a V down to the hips
        const ox = 8 + Math.floor((py - yLow + 4) / 4);
        if (py > yLow - 6 && py < yRibs && (ax === ox || ax === ox + 1)) k *= D(ax === ox ? 0.2 : 0.08);
        // the belly button
        if (ax === 0 && (py === yWaist - 3 || py === yWaist - 4)) k *= D(0.5);
      } else if (face === back) {
        // the spine in a groove, shoulder blades as plates with a shadow below, the lats
        if (ax === 0 && py > 4) k *= D(0.18);
        if (ax >= 4 && ax <= 12 && py > yChest - 4 && py < yPecTop) k *= 1 + 0.05 * def;
        if (ax >= 4 && ax <= 12 && (py === yChest - 4 || py === yChest - 5)) k *= D(0.22);
        if (py > yLow && py < yRibs && ax === 13) k *= D(0.14);
      } else {
        // the sides: a shadow under the arms, the ribs showing a little
        if (py > yChest - 2) k *= D(0.12);
        if (py > yRibs - 6 && py < yChest - 4 && py % 3 === 0 && Math.abs(px) < 6) k *= D(0.08);
      }
      return k;
    });
  }

  // ── arms: shoulder (0) to wrist (1)
  for (const s of ['L', 'R']) {
    const arm = byId.get(`arm.${s}`);
    if (!arm) continue;
    const top = faceToward(arm, [0, 1, 0]);
    const front = faceToward(arm, [0, 0, 1]);
    const under = (top + 2) % 4;
    const backF = (front + 2) % 4;
    const vDelt = tagV(arm, 'deltoid', 0.15);
    const vBi = tagV(arm, 'bicep', 0.3);
    const vElbow = tagV(arm, 'elbow', 0.5);
    tile(`arm.${s}`, (face, x, v) => {
      const ax = Math.abs(x);
      let k = face === top ? 1.04 : face === under ? 0.86 : 0.96;
      // the line under the deltoid, round the outside
      if (near(v, vDelt + 0.07, 0.025) && face !== under) k *= D(0.14);
      // the bicep (front) and the elbow crease
      if (face === front && v > vDelt + 0.08 && v < vElbow - 0.06 && ax < 0.35) k *= 1 + 0.05 * def;
      if (face === front && near(v, vElbow, 0.025) && ax < 0.3) k *= D(0.22);
      if (face === front && near(v, vBi + 0.12, 0.02) && ax < 0.3) k *= D(0.08);
      // the point of the elbow, behind
      if (face === backF && near(v, vElbow, 0.04) && ax < 0.25) k *= 1.07;
      if (face === backF && near(v, vElbow + 0.06, 0.018) && ax < 0.25) k *= D(0.14);
      // the forearm muscle along the top, the wrist bones
      if (face === top && v > vElbow + 0.05 && v < 0.8 && ax < 0.2) k *= 1.04;
      if (v > 0.94) k *= 0.94;
      return k;
    });
  }

  // ── legs: hip (0) to ankle (1)
  for (const s of ['L', 'R']) {
    const leg = byId.get(`leg.${s}`);
    if (!leg) continue;
    const front = faceToward(leg, [0, 0, 1]);
    const back = (front + 2) % 4;
    const inner = faceToward(leg, [s === 'L' ? -1 : 1, 0, 0]);
    const vKnee = tagV(leg, 'knee', 0.5);
    const vCalf = tagV(leg, 'calf', vKnee + 0.18);
    tile(`leg.${s}`, (face, x, v) => {
      const ax = Math.abs(x);
      let k = face === front ? 1 : face === back ? 0.92 : face === inner ? 0.9 : 0.96;
      if (v < 0.06) k *= 0.9; // the crease at the hip
      if (face === front) {
        // the quad's teardrop above the knee, the kneecap, the shin
        if (v > vKnee - 0.2 && v < vKnee - 0.06 && near(x, s === 'L' ? -0.18 : 0.18, 0.14)) k *= 1 + 0.04 * def;
        if (near(v, vKnee - 0.055, 0.018) && ax < 0.28) k *= D(0.14);
        if (v > vKnee - 0.04 && v < vKnee + 0.03 && ax < 0.26) k *= 1.07;
        if (near(v, vKnee + 0.045, 0.018) && ax < 0.28) k *= D(0.2);
        if (v > vKnee + 0.08 && v < 0.92 && ax < 0.08) k *= 1.05;
      } else if (face === back) {
        // behind the knee, the calf
        if (near(v, vKnee, 0.02) && ax < 0.3) k *= D(0.2);
        if (v > vKnee + 0.04 && v < vCalf + 0.12) k *= 1 + 0.03 * def;
        if (near(v, vCalf + 0.14, 0.02) && ax < 0.35) k *= D(0.12);
      }
      if (v > 0.95) k *= 0.93; // the ankle
      return k;
    });
  }

  // ── feet: heel to toes; toes and nails on top at the end, a darker sole
  for (const s of ['L', 'R']) {
    const foot = byId.get(`foot.${s}`);
    if (!foot) continue;
    const top = faceToward(foot, [0, 1, 0]);
    const sole = (top + 2) % 4;
    tile(`foot.${s}`, (face, x, v) => {
      let k = face === top ? 1.02 : face === sole ? 0.8 : 0.94;
      if (face === top && v > 0.7) {
        // four lines between five toes, a pale nail at each tip
        const toe = (x + 0.5) * 5;
        if (toe - Math.floor(toe) < 0.18 && toe > 0.5) k *= 0.82;
        if (v > 0.9 && toe - Math.floor(toe) > 0.35 && toe - Math.floor(toe) < 0.75) k *= 1.12;
      }
      if (face === top && near(v, 0.7, 0.03)) k *= 0.92;
      return k;
    });
  }

  // ── hands: knuckles across the back of the hand
  for (const s of ['L', 'R']) {
    const hand = byId.get(`hand.${s}`);
    if (!hand) continue;
    const top = faceToward(hand, [0, 1, 0]);
    const vKn = tagV(hand, 'knuckles', 0.75);
    tile(`hand.${s}`, (face, x, v) => {
      let k = face === top ? 1.02 : face === (top + 2) % 4 ? 0.9 : 0.96;
      if (face === top && near(v, vKn, 0.06)) k *= (x + 0.5) * 4 - Math.floor((x + 0.5) * 4) < 0.25 ? 0.86 : 1.06;
      return k;
    });
  }

  // ── neck: shadowed under the jaw, the line of the throat
  const neck = byId.get('neck');
  if (neck) {
    const front = faceToward(neck, [0, 0, 1]);
    tile('neck', (face, x, v) => {
      let k = face === front ? 0.98 : 0.94;
      // rings run from the shoulders up: the top is under the jaw
      if (v > 0.7) k *= 0.86;
      if (face === front && Math.abs(x) < 0.06 && v > 0.3 && v < 0.7) k *= 1.05;
      return k;
    });
  }
  return { width: N, height: N, rgba };
}
