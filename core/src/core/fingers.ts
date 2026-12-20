/**
 * Fingers: optional finger bones, finger shapes on generated hands, and what every hand is doing
 * in every clip (relaxed, gripping, a fist, pointing, open).
 *
 * `rig.fingers` is how many fingers besides the thumb: 0 = the classic stiff mitten (the 25-bone
 * skeleton of the rig contract, unchanged), 1 = a mitten that curls, 2–3 = cartoon hands,
 * 4 = a full hand. With fingers, the thumb gets its other two joints too. Bones are named like
 * Unity's HumanBodyBones, so engines map them without help, and they are appended after the 25,
 * so the indices of those never move.
 */
import type { Clip, Pose } from './anim';
import { add, cross, norm, qAxis, Quat, scale, V3 } from './math';
import type { Bone, Skeleton } from './skeleton';
import { ring, type Part, type Ring, type Weights } from './loft';

export type FingerName = 'Index' | 'Middle' | 'Ring' | 'Little';
/** shares of a finger's length per segment, from the knuckle */
export const FINGER_SEGMENTS = [0.45, 0.3, 0.25];
const SEGMENTS = ['Proximal', 'Intermediate', 'Distal'] as const;

/** which fingers a hand with `n` of them has (the thumb comes on top) */
export function fingersOf(n: number): FingerName[] {
  return (([[], ['Middle'], ['Index', 'Ring'], ['Index', 'Middle', 'Ring'], ['Index', 'Middle', 'Ring', 'Little']] as FingerName[][])[Math.max(0, Math.min(4, Math.round(n)))]);
}

/** the finger bones' names for one side: thumb joints 2–3, then each finger's three */
export function fingerBoneNames(side: 'Left' | 'Right', n: number): string[] {
  if (n <= 0) return [];
  return [`${side}ThumbIntermediate`, `${side}ThumbDistal`, ...fingersOf(n).flatMap((f) => SEGMENTS.map((g) => `${side}${f}${g}`))];
}

/**
 * Where a finger sits on the hand: across the knuckles (-1 = thumb side, +1 = little-finger side),
 * how long it is (of the hand length), and how wide (of the share of the palm each finger gets).
 */
function layout(n: number): { name: FingerName; across: number; length: number }[] {
  const names = fingersOf(n);
  const len: Record<FingerName, number> = { Index: 0.95, Middle: 1, Ring: 0.94, Little: 0.78 };
  return names.map((name, i) => ({ name, across: names.length === 1 ? 0 : -1 + (2 * i) / (names.length - 1), length: n === 1 ? 1.05 : len[name] }));
}

/** the hand's own frame at rest: along the fingers, toward the thumb side, out of the back of the hand */
export function handFrame(sk: Skeleton, s: number) {
  const d = sk.dims;
  const along = norm([d.armDir[0] * s, d.armDir[1], 0]);
  // generated hands are built palm-down: their thickness is vertical, their width horizontal
  const back = norm(add([0, 1, 0], scale(along, -along[1])));
  const thumbSide = norm(cross(back, along)); // +Z (forward) for both sides
  return { along, back, thumbSide: thumbSide[2] < 0 ? scale(thumbSide, -1) : thumbSide };
}

/** add the finger bones (after every other bone) */
export function addFingerBones(sk: Skeleton, n: number) {
  if (n <= 0) return;
  const d = sk.dims;
  for (const s of [1, -1] as const) {
    const side = s > 0 ? 'Left' : 'Right';
    const f = handFrame(sk, s);
    const push = (name: string, parent: string, world: V3) => {
      sk.index[name] = sk.bones.length;
      sk.bones.push({ name, parent: sk.index[parent], world } as Bone);
    };
    // thumb: the existing proximal joint, then two more along the thumb's direction
    const t0 = sk.bones[sk.index[`${side}ThumbProximal`]].world;
    const tdir = thumbDir(sk, s);
    const tl = d.handLen * 0.45;
    push(`${side}ThumbIntermediate`, `${side}ThumbProximal`, add(t0, scale(tdir, tl * 0.45)));
    push(`${side}ThumbDistal`, `${side}ThumbIntermediate`, add(t0, scale(tdir, tl * 0.75)));
    // fingers: from the knuckle line, three joints each
    for (const fg of layout(n)) {
      const k = knuckle(sk, s, fg.across);
      const L = fingerLen(sk, fg.length);
      let parent = `${side}Hand`;
      let at = k;
      for (const [gi, g] of SEGMENTS.entries()) {
        const name = `${side}${fg.name}${g}`;
        push(name, parent, at);
        parent = name;
        at = add(at, scale(f.along, L * SEG[gi]));
      }
    }
  }
}

/** shares of a finger's length per segment */
const SEG = [0.45, 0.3, 0.25];
/** where the fingers start, along the hand (the mitten's "knuckles" ring) */
const KNUCKLES = 0.46;

const fingerLen = (sk: Skeleton, k: number) => sk.dims.handLen * (1 - KNUCKLES) * 1.08 * k;

function knuckle(sk: Skeleton, s: number, across: number): V3 {
  const d = sk.dims;
  const f = handFrame(sk, s);
  const wrist = sk.bones[sk.index[s > 0 ? 'LeftHand' : 'RightHand']].world;
  // (the mitten sits a little below the wrist line: see body.ts)
  return add(add(add(wrist, scale(f.along, KNUCKLES * d.handLen)), scale(f.thumbSide, -across * d.handHW * 0.72)), scale(f.back, -d.handHT * 0.2));
}

/** the thumb's direction at rest (as body.ts builds it) */
export function thumbDir(sk: Skeleton, s: number): V3 {
  return norm(add(scale(handFrame(sk, s).along, 0.75), [0, -0.15, 0.65]));
}

/**
 * Finger shapes for a generated hand: one tube per finger, ring by ring along its bones, each
 * ring skinned to the bone it belongs to (blended at the joints so a curl bends smoothly).
 * `n` is the body's ring exponent (boxy styles get boxy fingers).
 */
export function fingerParts(sk: Skeleton, s: number, fingers: number, hw: number, ht: number, n: number, w: (pairs: [string, number][]) => Weights): Record<string, Part> {
  const out: Record<string, Part> = {};
  const side = s > 0 ? 'Left' : 'Right';
  const f = handFrame(sk, s);
  const lay = layout(fingers);
  // each finger's share of the palm's width, with a small gap between them
  const width = (hw / Math.max(1, lay.length)) * (lay.length === 1 ? 0.92 : 0.86);
  const thick = ht * 0.85;
  for (const fg of lay) {
    const b = (g: number) => `${side}${fg.name}${SEGMENTS[g]}`;
    const k = knuckle(sk, s, fg.across);
    const L = fingerLen(sk, fg.length);
    const at = (t: number) => add(k, scale(f.along, t * L));
    const R = (t: number, scl: number, wt: Weights): Ring => ring(at(t), f.thumbSide, f.back, width * scl, thick * scl, Math.max(n, 2.6), wt);
    const j1 = SEG[0];
    const j2 = SEG[0] + SEG[1];
    out[`finger.${s > 0 ? 'L' : 'R'}.${fg.name}`] = {
      name: 'finger',
      material: 'skin',
      capStart: true,
      capEnd: true,
      rings: [
        // tucked into the palm, so a curling finger never opens a gap at the knuckle
        R(-0.12, 0.95, w([[`${side}Hand`, 1]])),
        R(0.02, 1, w([[`${side}Hand`, 0.4], [b(0), 0.6]])),
        R(j1 * 0.55, 0.97, w([[b(0), 1]])),
        R(j1, 0.92, w([[b(0), 0.5], [b(1), 0.5]])),
        R(j1 + SEG[1] * 0.5, 0.88, w([[b(1), 1]])),
        R(j2, 0.84, w([[b(1), 0.5], [b(2), 0.5]])),
        R(j2 + SEG[2] * 0.55, 0.8, w([[b(2), 1]])),
        R(0.97, 0.62, w([[b(2), 1]])),
        R(1, 0.3, w([[b(2), 1]])),
      ],
    };
  }
  return out;
}

// ─────────────────────────────────────────────────────────── hand poses ──
/** how far each finger curls (0 = straight, 1 = a full fist), and the thumb */
export interface HandShape {
  fingers: number;
  /** the index finger on its own (pointing) */
  index?: number;
  thumb: number;
}
export const SHAPES: Record<string, HandShape> = {
  relaxed: { fingers: 0.28, thumb: 0.18 },
  open: { fingers: 0.04, thumb: 0.02 },
  claw: { fingers: 0.42, thumb: 0.1 },
  grip: { fingers: 0.78, thumb: 0.62 },
  fist: { fingers: 1, thumb: 0.85 },
  point: { fingers: 1, index: 0.02, thumb: 0.75 },
};

/** which shape a clip's hands make, by name; [left, right] when they differ */
const RULES: [RegExp, string | [string, string]][] = [
  // a tool in the right hand, the left one free
  [/^(Upper_)?(OneHand|KnifeStab|GroundFinish|StealthKill)/, ['relaxed', 'grip']],
  [/^(Upper_)?(WindowHinge|SlideDoor|DoorPry)/, 'grip'],
  // the plank is pressed flat; the hammer is held
  [/^(Upper_)?BarricadeNail/, ['open', 'grip']],
  [/^(Upper_)?(WindowClimb|FurniturePush|PeekCorner|ListenDoor)/, 'open'],
  [/^(Upper_)?(BangDoor|Punch|Fight(?!FrontKick|Roundhouse))/, 'fist'],
  [/^(Upper_)?(Point)/, ['relaxed', 'point']],
  [/^(Upper_)?Stomp/, 'fist'],
  // half-curled claws that can still take hold
  [/^(Upper_)?Zombie(Lunge|GrabBite|Sprint|Crawl|Feed|AnkleGrab|Bang|GrabFail)/, 'claw'],
  [/^(Upper_)?(BreakFree|Bitten|WindowSash|FenceVault|RestSitDown|RestStandUp|HoldDoor|AnkleGrabbed|TurnStartled|ScootBack|SprintTrip|Shove|Wave|Clap|Surrender|Stretch|Shrug|Swim|Float|Dive|WarmHands|Fall|Jump|Vault|Crawl|Prone|GetUp|Death|Corpse|GK(Ready|Dive|Catch)|SoccerCelebrate|RpgCast|RpgChannel|RpgHeal|RpgArgue|RpgTalkAnimated)/, 'open'],
  [/^(Upper_)?(Rifle|Pistol|Weapon_|Bow|Crossbow|Sword|Staff|Axe|Shovel|Saw|Hammer|Weld|Fish|Drive|Ride|PushCart|Carry|Bat(Ready|Swing)|SweepOar|PoleRaft|DropAnchor|RaiseAnchor|Climb|RockClimb|Ladder|Ledge|OpenDoor|CloseDoor|Rpg(Sword|Shield|Greatsword)|SitEat|SitDrink|Eat|Drink|Phone|Read|Craft|PourCan|PullStart|FillBottle|StirPot|SearchTrunk|OpenTrunk|CloseTrunk|EnterCar|ExitCar|GKThrow|GKPunt|SoccerThrowIn)/, 'grip'],
];

export function shapeFor(clip: string): [HandShape, HandShape] {
  for (const [re, s] of RULES) {
    if (!re.test(clip)) continue;
    const [l, r] = Array.isArray(s) ? s : [s, s];
    return [SHAPES[l], SHAPES[r]];
  }
  return [SHAPES.relaxed, SHAPES.relaxed];
}

/** the largest bend of each joint at a full curl (degrees): proximal, intermediate, distal */
const CURL = [82, 96, 62];
const THUMB = [28, 44, 50];

/**
 * Curl the fingers of every clip into the shape its hands make. Only on skeletons with finger
 * bones; a clip that already sets a finger (none do yet) keeps what it set.
 */
export function shapeHands(sk: Skeleton, clips: Clip[]): Clip[] {
  if (!sk.index.LeftIndexProximal && !sk.index.LeftMiddleProximal) return clips;
  const build = (s: number, shape: HandShape): [string, Quat][] => {
    const side = s > 0 ? 'Left' : 'Right';
    const f = handFrame(sk, s);
    // curling turns a finger from `along` toward the palm (away from the back of the hand)
    const axis = norm(cross(f.along, scale(f.back, -1)));
    const out: [string, Quat][] = [];
    for (const name of ['Index', 'Middle', 'Ring', 'Little'] as FingerName[]) {
      if (sk.index[`${side}${name}Proximal`] === undefined) continue;
      const c = name === 'Index' && shape.index !== undefined ? shape.index : shape.fingers;
      // the little finger curls a touch more, the index a touch less: hands are never all equal
      const k = c * (name === 'Little' ? 1.06 : name === 'Index' ? 0.94 : 1);
      SEGMENTS.forEach((g, i) => out.push([`${side}${name}${g}`, qAxis(axis, CURL[i] * k * (Math.PI / 180))]));
    }
    const td = thumbDir(sk, s);
    // the thumb folds across the palm
    const taxis = norm(cross(td, add(scale(f.back, -1), scale(f.thumbSide, -0.6))));
    const tb = ['ThumbProximal', 'ThumbIntermediate', 'ThumbDistal'];
    tb.forEach((b, i) => out.push([`${side}${b}`, qAxis(taxis, THUMB[i] * shape.thumb * (Math.PI / 180))]));
    return out;
  };
  const cache = new Map<string, [string, Quat][]>();
  const forShape = (s: number, shape: HandShape) => {
    const key = `${s}${JSON.stringify(shape)}`;
    if (!cache.has(key)) cache.set(key, build(s, shape));
    return cache.get(key)!;
  };
  return clips.map((c) => {
    if (c.name === 'RestPose') return c;
    const [l, r] = shapeFor(c.name);
    const set = [...forShape(1, l), ...forShape(-1, r)];
    return {
      ...c,
      sample: (t: number): Pose => {
        const p = c.sample(t);
        const rot = { ...p.rot };
        for (const [b, q] of set) rot[b] ??= q;
        return { ...p, rot };
      },
    };
  });
}

export const FINGER_BONE = /(Index|Middle|Ring|Little)(Proximal|Intermediate|Distal)$|Thumb(Intermediate|Distal)$/;

/**
 * The same skeleton without its finger bones. Nothing hangs off a finger, so every other bone sits
 * exactly where it did; the clip passes (planting, arm room, head room…) sample poses frame by
 * frame, and on this they cost what they did before fingers. The hands are shaped afterwards.
 */
export function withoutFingers(sk: Skeleton): Skeleton {
  if (!sk.bones.some((b) => FINGER_BONE.test(b.name))) return sk;
  const keep = sk.bones.map((b, i) => [b, i] as const).filter(([b]) => !FINGER_BONE.test(b.name));
  const to = new Map(keep.map(([, i], j) => [i, j]));
  const bones = keep.map(([b]) => ({ ...b, parent: b.parent < 0 ? -1 : to.get(b.parent)! }));
  const index: Record<string, number> = {};
  bones.forEach((b, i) => (index[b.name] = i));
  return { ...sk, bones, index };
}
