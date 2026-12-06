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
