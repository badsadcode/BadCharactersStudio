# This is the Studio's own copy of the BadCharacters core

`core/` started as a copy of [badsadcode/BadCharacters](https://github.com/badsadcode/BadCharacters)
at commit `820d7d9` (2026-12-06), with [badsadcode/BadGun](https://github.com/badsadcode/BadGun)
at `b8b0408` copied into `vendor/BadGun/`.

It is **not** a submodule and does not track those repos. BadCharacters is used by many projects,
so the Studio evolves its own copy freely instead of risking theirs. If something here is worth
having upstream, port it over deliberately, as a separate change in that repo.

## Changes since the copy

- **Unclamped shape sliders** (`src/core/races.ts` `sv()`): values past ±1 go straight through
  (happy accidents). Inside ±1 every character is generated exactly as before.
- **Guards for the impossible** (`src/core/skeleton.ts`): size multipliers floor at 0.05 (never
  inside-out), head + neck take at most 92% of the height (otherwise the body ends below the floor),
  posture keeps its old -0.3…1 range inside ±1 and extends linearly past it.
- **`appendMesh` without `push(...array)`** (`src/core/loft.ts`): very large meshes (a giant voxel
  head) overflowed the engine's argument limit.
- **Torso lookup ignores non-finite points** (`src/core/torso.ts`).
- **Batch CLI test runs on Windows** (`tests/batch.test.ts`): `npx` needs a shell there.
- **Garment cut** (`src/core/cut.ts`, called from `buildClothing`; `Garment.cut` in `recipe.ts`):
  Sleeves / Length / Loose as % of the garment as made, unbounded. Re-slices each shell from its
  own ShellSpec, so it works on every garment (including military, pirate, extras) with no
  per-garment code. Tests: `tests/cut.test.ts`.
- **Medieval wardrobe** (`src/core/medieval.ts`, plus gambeson / hauberk / surcoat / turnshoes in
  `clothing.ts`): kettle hat, nasal helm, bascinet + aventail, mail coif, gambeson, mail hauberk,
  mail + surcoat, brigandine, leather armour, mail chausses, leather bracers, turnshoes, sword belt
  + scabbard, round and heater shields. New patterns `mail` and `quilted`; a garment can now carry
  a default pattern (`GARMENTS[slot][id].pattern`, used when the recipe sets none). New theme
  **Men-at-arms**; Knight and Villager themes draw from the new pieces too (so their random
  characters differ from upstream for the same seed). Tests: `tests/medieval.test.ts`.
- **Everyday wardrobe** (`src/core/civilian.ts`, plus dress / long skirt / dress shoes in
  `clothing.ts`): collared shirt, polo, sweater, blazer, dress, jeans (denim pattern, own blue
  colours), long skirt, dress shoes, fedora, top hat, cowboy hat, necktie, bow tie. New `denim`
  pattern; a garment can now carry its own random colours (`GARMENTS[slot][id].colors`). New
  themes **Office & formal** and **Western**; Casual draws from the new pieces too.
  Tests: `tests/civilian.test.ts`.
- **Accessories & bits** (`src/core/accessories.ts`, runs after every other wardrobe module): a new
  slot **`gear`** (hip: belt pouches, thigh holster, dagger across the back, coin purse; each brings
  its own strap when no belt is worn), satchel and bedroll (back), poncho (armor), amulet, bead
  necklace and dog tags (neck), glasses, sunglasses and monocle (mask). Pendants and straps sit on
  top of whatever is worn, poncho included. Recipes saved before `gear` existed still build, and a
  slot that arrives without colours gets defaults (`character.ts`). Several themes draw from the
  new pieces (their random characters differ from upstream for the same seed; adding the slot
  itself doesn't change any other slot's dice). Tests: `tests/accessories.test.ts`.
- **`tube()` pointing along z** (`src/core/clothing.ts`): its frame collapsed to a line, so gas
  mask lenses and goggles were invisible. Now it picks another up hint there; every other direction
  is unchanged. (Upstream has the same bug.)
- **Rigging imported models** (`src/rigger/*`, `src/core/ik.ts`, `src/app/rigmode.ts`, `index.html`):
  - new markers: pelvis (`hips`), `chest`, `head` pivot and left / right hip joints (`hip.L`,
    `hip.R`). Marker sets saved before them still rig: `completeMarkers` fills in the old guesses.
  - **Stance** (rig option, default 1): legs keep their modelled sideways angle in every clip
    instead of being swung straight down from the hip joints (a wide-legged model no longer gets
    its feet pinched together). 0 = the old behaviour.
  - **Plant feet** now applies to imported models too (it only did for generated ones).
    `solveLeg` handles legs that don't point straight down at rest; for generated characters
    it gives exactly the old result.
  - **Palms**: each hand's palm direction is measured from the mesh and the forearm turned so it
    faces the way the clips expect (generated hands are built palm-down).
- **Level pelvis & flat feet** (`src/core/level.ts`, run on generated and imported characters;
  plus a spine counter-lean in the walk / run gait in `anim.ts`): hips that sway, turn and dip
  no longer drag the legs along as one stiff piece. The legs swing as if from a level pelvis
  (pitch still passes through), and a foot on the floor never stands on its edge. Clips that
  move the whole body on purpose (deaths, falls, prone, climbing, sitting, riding, kicks, hit
  reactions) are left as they were. Every character's animations change a
  little. Tests: `tests/level.test.ts`.
- **Climbing contact** (`climbContact` in `src/core/level.ts`): ladders, climbing walls and rock
  faces put each hand on the wall where the toes reach (arm IK every frame), one hand per side on
  ladders. Hands used to float in front of the wall or sink into it depending on proportions.
- **Imported models build their clips on a straightened skeleton** (`canonicalSkeleton` in
  `src/rigger/retarget.ts`): grips, wall hugs, tools and climbing solve their IK on the model's
  bones straightened into the clips' rest pose, then play retargeted on the real, bent skeleton
  (matching to 0.00 cm). Before, that IK ran on the bent skeleton and missed (Wall Hug arms).
- **Rigging split for the Studio** (`prepareRig` + `writeRig` in `src/rigger/rig.ts`): rigging once
  and writing one clip at a time makes previews fast. `rigModel` still does both and gives the same
  file. `MARKER_LINKS` (the lines between markers) moved to `src/rigger/markers.ts`.
- **Fingers** (`src/core/fingers.ts`, `rig.fingers` in the recipe): an opt-in hand type. 0 (the
  default) is the mitten and the 25-bone rig, unchanged. 1 to 4 fingers besides the thumb add
  finger bones named like Unity's HumanBodyBones, after the first 25: the thumb's two missing
  joints plus three per finger (35 / 41 / 47 / 53 bones). Generated hands get a palm and finger
  shapes. Gloves and claws follow the fingers. Every clip shapes the hands by name: relaxed,
  open, grip, fist, point. The clip passes run on the skeleton without its fingers
  (`withoutFingers`: they're leaves), so fingers cost no generation time. Tests: `tests/fingers.test.ts`.
- **Fingers on imported models**: a rig option (`fingers`) plus fingertip markers (`thumb.L`…`little.R`),
  guessed from the mesh (`guessFingertips`: the thumb is the hand's front-most point, the fingers are
  the farthest points in lanes across the way the hand fans out). Knuckles sit about halfway from the
  wrist to each tip; finger bones are skinned, turn with the hand in retargeting, and the clips shape
  them as on generated characters.

## Brought over from upstream

- **2026-12-11: upstream `ca3dcb0`…`ad67bde`** (Natural set, Fighting-game set, Soccer set, RPG set,
  plus `docs/RIG.md`), applied as a patch from `820d7d9..ad67bde`. It merged without conflicts with
  the Studio changes above. The new fighting, sword, dodge, spell, soccer-kick and goalkeeper clips
  are on the `levelPelvis` "whole body on purpose" list (`src/core/level.ts`). Their hip turn aims
  the strike or the dive, so it is left alone.
- **Hands** (2026-12-17):
  - `solveArm` (`src/core/hold.ts`) splits a grip's turn the way an arm does: the forearm takes the
    roll about its length (up to 120°), and the wrist takes the rest. Before, the whole turn went
    into the wrist.
  - `fistAlong`: a fist around a shaft turns about the shaft so it continues the forearm. That
    turn is free, since neither the tool nor the grip point moves. It eases in past a 40° wrist
    bend and is complete by 90°. Before, tool grips bent wrists up to 175° (hands flipped round
    backwards). Everyday grips (cups, phones, palms on thighs) are marked `keep` and stay as made.
  - `headRoom` (`src/core/level.ts`): a hand never goes inside the head. If one would, it moves
    out to just in front of the head and the arm is solved again, keeping its elbow where it
    pointed. Two hands close together (a staff, a guard) move together. This covers eating, drinking,
    yawning, fist guards, and chibis who can't reach their own mouths. Clips with a hand in the
    head went from 7–47 per style to none.
  - Imported models: their head size is measured from the mesh (`dims.headCZ` is new: the head's
    centre depth), and their torso is measured too, so arm room works on them.

## Zone wardrobe, streetwear with tailoring, hairstyles (2026-12-17)
- `src/core/zone.ts` (new): hooded anorak, track jacket and trousers, full rubber gas mask,
  balaclava, hazard suit, Geiger counter, big framed pack, fingerless gloves; the "Zone stalker"
  theme. `COVERS_HEAD` (recipe.ts) hides hair and beard under the gas mask and balaclava.
- `src/core/detail.ts` (new): garment details that follow a body part (ribbon strips, cords,
  patch pockets) and `tailor()`: zips, knit ribs, yokes, sleeve stripes, buttons, lapels,
  collars, cuff bands, epaulettes. A third material per slot, `slot.3`, the garment's own colour
  darker, for seams and flaps (character.ts).
- `src/core/streetwear.ts` (new): flannel, denim jacket, bomber, biker jacket, puffer, parka,
  chinos; crew neck and sleeve hems on the tee, pockets and yoke on the shirt; lapels, buttons,
  belt, cape, epaulettes, cuff straps and pocket flaps on the trench, duster and greatcoat.
- clothing.ts: long coats use `coatTails` (panels that hang straight from the hips and only
  grow where a leg needs room) instead of `tails` (which flared like a bell). "Winter city" theme.
- Hair: buzz, undercut, side parting, slicked back, bob, curly, afro, two braids, dreadlocks.
  Beards: long, chinstrap, Van Dyke, mutton chops. Added to the everyday themes.

## Pixel Painted style (2026-12-17)
- New style `pixel` (`paintSkin: true`): tall box-section bodies with the anatomy painted on.
- `src/core/skinpaint.ts` (new): a 256×256 skin atlas, one tile per body part; pecs, abs,
  obliques, collarbones, shoulder blades, elbows, kneecaps, calves, knuckles, toes, shading round
  each limb, all scaled by muscle and fat.
- loft.ts: UV mode `atlas` (a quarter tile per box face, v along the part) and `Ring.v`, each
  ring's place along its part, kept by `lerpRing` so simplification and culling never move the
  painted knee.
- face.ts: `paintFace(..., { pixel })` shades the head in pixels and paints every beard (dithered,
  two tones); clothing.ts builds no beard geometry in painted styles except the long beard's
  hanging part. Full-head masks hide the painted beard too.
- gltf.ts: the painted skin uses the crisp no-mipmap sampler, so atlas tiles never bleed.

## Independent body sliders (2026-12-20)
- body.ts `partScales`: sizes a style derives from several others (one thickness per limb, a pillar
  torso, a shin no thinner than x% of the thigh) come from the neutral body; each slider then scales
  only its own stretch. Thighs / Calves, Upper arms / Forearms, Joints, Shoulders, Waist and Hips
  are independent in every style. Bodies with no shape sliders set are unchanged.
- Box and block torsos: Belly, Bust / pecs, Glutes and Chest depth move the block's face (boxes
  can't draw the soft bulges those sliders used).
- The pelvis still widens with the thighs and Legs attach: it has to hold the legs.
- tests/sliders.test.ts: every slider × every style changes its own part and no other.

## Zombie fight set (2026-12-20)
- `src/core/alive.ts` (new), the shared layer for captured-looking clips: `footfalls` (a walk as a list
  of uneven steps that never skates), `drift` / `quiver` (seeded noise that loops / dies out at the
  ends), `twitch`, `settle`, and `loose` (bones on springs: follow-through for arms and heads).
- `src/core/zombies.ts` (new): ZombieIdle, ZombieShambleDrag, ZombieShambleHunched, ZombieLunge,
  ZombieGrabBite, ZombieStagger. One-shots start and end in ZombieIdle's first frame. `info` carries
  hit / grab / bite times, the victim's distance and the shambles' speed.
- `src/core/melee.ts` (new): BatReady, BatSwing, Shove, Stomp, with hit times and target spots.
- natural.ts: `autoHips.ease`: a landing foot takes up the weight over a moment instead of in one frame
  (opt-in; existing clips unchanged).
- tests/setup.ts: a breath after every test, so long computations no longer trip the runner's own timeout.
- "Baseball bat" in the prop slot; a "Zombies" clip category (ZombieWalk moved there); a `claw` hand shape.

## The horde (2026-12-20)
- `src/core/horde.ts` (new): ZombieSprint, ZombieSprintLeap, ZombieCrawl, ZombieCrawlOnto, ZombieFeedDown,
  ZombieFeed, ZombieFeedUp, ZombieFeedOver, DeathDevoured, CorpseDevoured.
- They chain: Idle → FeedDown → Feed → FeedUp → Idle; Sprint → SprintLeap → FeedOver;
  Crawl → CrawlOnto → FeedOver; DeathDevoured → CorpseDevoured.
- Placing them: `foodZ` / `foodY` is where the body should be in front of a kneeling zombie. For the ones on
  top, the victim's origin goes at `victimZ` in the zombie's frame, turned 180° (`victimStartZ` before the
  leap or climb). `hipsZ` is where the victim's hips lie in their own frame.
- `floorClip` inside it: poses on the floor with each ankle, knee and palm on its own track; kneeling knees
  rest on the floor and set the hips' height, and knees and toes are kept out of the floor.
- tests/horde.test.ts: pops, seams, floor, hand-overs, skating, and teeth meeting the body, in four styles.

## The siege (2026-12-20)
- `src/core/siege.ts` (new). Zombies: ZombieBang, ZombieBangLow (walls, doors, fences; `wallZ`, `hits`),
  ZombieAnkleGrab, ZombieTurnLeft / TurnRight / TurnAround (`turnDeg`, like the other turns), ZombieDormant,
  ZombieRise, ZombieTrip. Survivors: BangDoor, HoldDoor (`jolts`), AnkleGrabbed, TurnStartled, ScootBack, SprintTrip.
- Chains: ZombieSprint → ZombieTrip → ZombieDormant → ZombieRise → ZombieIdle; Sprint → SprintTrip →
  GetUpFromFront. ZombieAnkleGrab and AnkleGrabbed run on one clock: start both at once, the victim at
  `victimZ` in front of the zombie, facing the same way.
- horde.ts exports its floor kit (`floorKit`, `bridge`, `measurer`, `dedupe`).
- deaths.ts: GetUpFromFront started with its forearms under the floor; they now lie on it.
- tests/siege.test.ts: pops, seams, floor, walls, turns, hand-overs and the ankle grip, in four styles.

## The survivor (2026-12-20)
- `src/core/survivor.ts` (new). Fighting: OneHandSwing, OneHandOverhead, OneHandTired, KnifeStab, GroundFinish.
  In pairs on one clock: BreakFree + ZombieGrabFail, Bitten + ZombieGrabBite, StealthKill + ZombieStealthKilled
  (→ ZombieDormant). Each `info` says where the other body goes (`victimZ` / `zombieZ` / `killerZ`, `…Turn`).
- WindowSashOpen / Close (slides up), WindowHingeOpen / Close, SlideDoorOpen / Close: `windowZ` / `doorZ`, what
  moves how far, and when (`moveStart`, `moveEnd`). Hinged doors are the existing OpenDoor / CloseDoor.
- FenceVault (standing), FenceVaultRun (Sprint → Sprint): `fenceZ`, `fenceHeight`, `travel`.
- RestSitDown → RestIdle → RestStandUp.
- Props: hatchet, crowbar, hunting knife (right hand, along the tool socket).
- Floor kit (horde.ts), all opt-in: `ball` (feet turn and roll on the ball), `plant` (feet hold the hips down),
  `own` (a hand that moves with the shoulders), `tool` (a fist round a shaft), and `easeElbows`: elbows followed as
  an angle round the arm so they never flip, hands blended as rotations, hands kept out of their own shoulder.
- tests/survivor.test.ts.

## Guns (2026-12-20)
- `src/core/guns.ts` (new), for characters holding a BadGun weapon: PistolFire, PistolReload, PistolJam;
  RifleFire, RifleFireAuto (loop), RifleReload, RifleJam, RifleButt for any long gun. They start and end exactly
  in that weapon's own PistolAim / RifleAim. Fire, auto, reload and jam are also upper-body layers (`Upper_…`).
- Each fits the weapon: magazines swapped, bolts and pumps worked after the shot, tubes and cylinders loaded round
  by round, shotguns broken open, crossbows drawn. Full auto only for guns that cycle themselves.
- In step with the weapon's own clip: play `Weapon_<weaponClip>` from `weaponStart` at speed `weaponRate`
  (and `cycleClip` / `cycleStart` / `cycleRate` after a shot). `info` also has shotTime, magOut, magIn, rounds, racks.
- badgun.ts / hold.ts: a hold now knows the weapon's part positions (`parts`) and its Reload and Cycle clips.
- tests/guns.test.ts: every archetype, ends in the aim, pops, hand on the magazine, gun clear of the head.
- The Studio has a Gun card on the Clothing page; its viewport plays the gun's own parts in step with the body.

## Faster poses (2026-12-20)
- math.ts / anim.ts: `worldPose`, `qRotate`, `qMul`, `qNorm` and `len` written out flat, without scratch arrays or
  Math.hypot. Same results; a full export of ~360 clips went from 4.3 s to 2.9 s, generating from 0.73 s to 0.40 s.
- `src/core/elbow.ts` (new): `followElbow`, an elbow's side over a whole clip without flips (floor kit, guns).

## Steady elbows (2026-12-20)
- `elbow.ts` `steadyElbows`, the last pass over every clip (generated characters and rigged models): an arm
  touching the body, or a hand crossing its own shoulder, used to let each frame pick the elbow's side by itself,
  so elbows flickered in about 90 clips on every body. Such arms are now followed through the whole clip. Hands
  stay put (one that would go through its own shoulder goes round it); steady clips are unchanged, bit for bit.
- Works on the exported frames (30 a second) and reuses their poses: exports take about 3% longer.
- tests/elbows.test.ts; armroom.test.ts compares an elbow's speed with its own hand's.

## Breaking in and barricading (2026-12-21)
- `src/core/barricade.ts` (new): WindowSmash, WindowClimbThrough, DoorPry (crowbar), BarricadeNail (hammer),
  FurniturePush, PeekCornerRight / Left, ListenDoor. Idle to Idle; `info` says where the glass, sill, door, plank,
  nails or wardrobe are and when things happen. Category `barricade` ("Break in & barricade").
- The scenery goes where the clip meant it, or further out when a big head or chest would get there first
  (chibi hands then fall a little short of it). The glass is where the elbow lands; the door where the ear does.
- survivor.ts: its helpers moved into an exported `survivorKit`; `act` takes `guard: 0` for hands on scenery
  right in front of the chest. horde.ts: a key's own `guard` is kept (default 1, so nothing else changed).
- New prop `hammer` (claw hammer, one hand), also for the one-handed fighting clips.
- tests/barricade.test.ts.
