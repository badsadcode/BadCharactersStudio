/**
 * The generator worker: runs the BadCharacters core off the UI thread.
 *
 * Why a worker, and why one clip: generating a character takes ~200 ms, and a GLB with all
 * ~230 clips takes another ~2 s to write. The viewport only ever plays one clip, so previews
 * are exported with just that clip (~5 ms). The full export happens only when you export.
 */
import { generateCharacter, type Character } from '../../core/src/core/character';
import { exportGlb } from '../../core/src/export/gltf';
import {
  BROW_STYLES, EYE_STYLES, GARMENTS, HAIR_COLORS, MOUTH_STYLES, randomBody, randomFace, randomOutfit, randomRecipe,
  SKIN_TONES, SLOTS, STYLES, THEMES, type CharacterRecipe, type StyleId,
} from '../../core/src/core/recipe';
import { HEAD_KEYS, HEAD_PRESETS, RACES, SHAPE_SLIDERS, SPREAD, type RaceId } from '../../core/src/core/races';
import { PRESETS } from '../../core/src/core/presets';
import { CLIP_CATEGORIES } from '../../core/src/core/categories';
import { PATTERNS } from '../../core/src/core/patterns';
import { FIT_KEYS } from '../../core/src/core/fit';
import { CUT_KEYS } from '../../core/src/core/cut';
import { WEAPON_ARCHETYPES, WEAPON_STYLES } from '../../core/src/weapons/badgun';
import { autoSpread } from '../../core/src/core/spread';
import { autoMarkers, completeMarkers, MARKER_IDS, MARKER_LABELS, type Markers } from '../../core/src/rigger/markers';
import { loadModel, type Model } from '../../core/src/rigger/model';
import { prepareRig, writeRig, type RiggedModel } from '../../core/src/rigger/rig';
import type { RecipeOp, RigOptions, Subject } from './protocol';

export type WorkerIn =
  | { op: 'catalog' }
  | { op: 'build'; seq: number; recipe: CharacterRecipe; clip: string }
  | { op: 'clip'; seq: number; clip: string; subject: Subject }
  | { op: 'call'; id: number; call: RecipeOp }
  | { op: 'export'; id: number; recipe: CharacterRecipe }
  | { op: 'rigLoad'; id: number; bytes: Uint8Array; name: string; height?: number; yaw?: number; markers?: Markers; markersHeight?: number }
  | { op: 'rigBuild'; seq: number; markers: Markers; options: RigOptions; clip: string }
  | { op: 'rigAuto'; id: number }
  | { op: 'rigExport'; id: number; markers: Markers; options: RigOptions; clips?: string[] };

/** The viewer's version of a recipe: every clip available, props visible, no LODs. */
const preview = (rc: CharacterRecipe): CharacterRecipe => ({
  ...rc,
  mesh: { ...rc.mesh, exportProps: true, clips: undefined, upperLayers: true, lods: false },
  ...(rc.weapon ? { weapon: { ...rc.weapon, embed: true } } : {}),
});

let cached: { character: Character; recipeJson: string } | null = null;

/** a GLB of the cached character holding only `clip` (or Idle, or the first clip) */
function previewGlb(clip: string): { glb: Uint8Array; clip: string } {
  const ch = cached!.character;
  const pick = ch.clips.find((c) => c.name === clip) ?? ch.clips.find((c) => c.name === 'Idle') ?? ch.clips[0];
  const glb = exportGlb({ ...ch, clips: pick ? [pick] : [] });
  return { glb, clip: pick?.name ?? '' };
}

// ───────────────────────────────────────────────────────── your own model ──
let imported: { model: Model; name: string } | null = null;
let rigged: { rig: RiggedModel; key: string } | null = null;

/** rig the model, unless nothing that matters changed since last time */
function rigFor(markers: Markers, options: RigOptions): RiggedModel {
  if (!imported) throw new Error('No model is loaded');
  const key = JSON.stringify([markers, options]);
  if (rigged?.key !== key) rigged = { rig: prepareRig(imported.model, markers, imported.name, options), key };
  return rigged.rig;
}

function rigPreview(rig: RiggedModel, clip: string): { glb: Uint8Array; clip: string } {
  const pick = rig.clips.find((c) => c.name === clip) ?? rig.clips.find((c) => c.name === 'Idle') ?? rig.clips[0];
  return { glb: writeRig(rig, [pick]), clip: pick.name };
}

const WEAPON_LABELS: Record<string, string> = { rifle: 'Rifle', smg: 'Submachine gun', shotgun: 'Shotgun', sniper: 'Sniper rifle', lmg: 'Machine gun', pistol: 'Pistol', crossbow: 'Crossbow', scifi: 'Sci-fi', ww1: 'WW1', ww2: 'WW2' };

function catalog() {
  return {
    styles: Object.entries(STYLES).map(([id, s]) => ({ id, label: s.label, blurb: s.blurb })),
    races: Object.entries(RACES).map(([id, r]) => ({ id, label: r.label, blurb: r.blurb })),
    themes: Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label, genre: t.genre })),
    presets: PRESETS.map((p) => ({ id: p.id, label: p.label, blurb: p.blurb })),
    slots: SLOTS.map((slot) => ({ id: slot, garments: Object.entries(GARMENTS[slot]).map(([id, g]) => ({ id, label: g.label, kind: g.kind })) })),
    patterns: Object.entries(PATTERNS).map(([id, label]) => ({ id, label })),
    shapeSliders: SHAPE_SLIDERS.map(([key, label, group]) => ({ key, label, group })),
    headPresets: Object.entries(HEAD_PRESETS).map(([id, p]) => ({ id, label: p.label })),
    clipCategories: CLIP_CATEGORIES.map((c) => ({ id: c.id, label: c.label, icon: c.icon, pattern: c.match.source })),
    fitKeys: FIT_KEYS,
    cutKeys: CUT_KEYS,
    skinTones: [...SKIN_TONES, ...(THEMES.zombie.skins ?? []).slice(0, 2), '#7ab0d6', '#c98fd6'],
    hairColors: HAIR_COLORS,
    rigMarkers: MARKER_IDS.map((id) => ({ id, label: MARKER_LABELS[id] })),
    eyes: EYE_STYLES,
    mouths: MOUTH_STYLES,
    brows: BROW_STYLES,
    weapons: WEAPON_ARCHETYPES.map((id) => ({ id, label: WEAPON_LABELS[id] ?? id })),
    weaponStyles: WEAPON_STYLES.map((id) => ({ id, label: WEAPON_LABELS[id] ?? id[0].toUpperCase() + id.slice(1) })),
  };
}

/** Recipe operations, written to match what the web app's buttons do (src/app/main.ts). */
function call(c: RecipeOp): unknown {
  switch (c.kind) {
    case 'preset': {
      const p = PRESETS.find((x) => x.id === c.preset) ?? PRESETS[0];
      return { recipe: p.recipe() };
    }
    case 'random':
      return { recipe: randomRecipe(c.seed, (c.style ?? 'blocky') as StyleId, c.theme ?? 'casual', (c.race ?? 'human') as RaceId) };
    case 'surprise': {
      const s = c.seed;
      const styles = Object.keys(STYLES) as StyleId[];
      const themes = Object.keys(THEMES);
      const races = Object.keys(RACES) as RaceId[];
      return { recipe: randomRecipe(s, styles[s % styles.length], themes[(s >> 3) % themes.length], (s >> 6) % 3 === 0 ? races[(s >> 8) % races.length] : 'human') };
    }
    case 'style': {
      let rc = c.recipe as CharacterRecipe;
      const id = c.style as StyleId;
      const keep = { ...rc.body };
      rc = { ...rc, style: id, body: { ...randomBody(rc.seed, id, rc.theme, rc.body.race ?? 'human'), shape: rc.body.shape }, face: randomFace(rc.seed, id) };
      if (id === 'faceted') rc.mesh = { ...rc.mesh, detail: 'low', shading: 'flat' };
      rc.body.skin = keep.skin;
      rc.body.gender = keep.gender;
      return { recipe: rc };
    }
    case 'race': {
      let rc = c.recipe as CharacterRecipe;
      const id = c.race as RaceId;
      const keep = { gender: rc.body.gender, shape: rc.body.shape };
      rc = { ...rc, body: { ...randomBody(rc.seed, rc.style, rc.theme, id), ...keep } };
      if (RACES[id].ears !== 'round') rc.face = { ...rc.face, ears: true };
      return { recipe: rc };
    }
    case 'theme': {
      const rc = { ...(c.recipe as CharacterRecipe) };
      rc.theme = c.theme;
      rc.outfit = randomOutfit(rc.seed, rc.theme);
      if (THEMES[rc.theme].skins || rc.theme !== 'zombie') rc.body = { ...rc.body, skin: randomBody(rc.seed, rc.style, rc.theme).skin };
      return { recipe: rc };
    }
    case 'reroll': {
      const rc = { ...(c.recipe as CharacterRecipe) };
      if (c.part === 'body') rc.body = randomBody(c.seed, rc.style, rc.theme, rc.body.race ?? 'human');
      if (c.part === 'face') rc.face = randomFace(c.seed, rc.style);
      if (c.part === 'outfit') rc.outfit = randomOutfit(c.seed, rc.theme);
      return { recipe: rc };
    }
    case 'headPreset': {
      const rc = c.recipe as CharacterRecipe;
      const next: Record<string, number | undefined> = { ...(rc.body.shape ?? {}) };
      for (const k of HEAD_KEYS) delete next[k];
      const pr = HEAD_PRESETS[c.preset] ?? HEAD_PRESETS.neutral;
      return { recipe: { ...rc, body: { ...rc.body, shape: { ...next, ...pr.shape } } } };
    }
    case 'autoSpread': {
      const rc = c.recipe as CharacterRecipe;
      const ch = cached?.character ?? generateCharacter(preview(rc));
      const a = autoSpread(ch.skeleton, ch.clips);
      const shape = { ...(rc.body.shape ?? {}), armSpread: Math.min(1, a.arms / SPREAD.arms), legSpread: Math.min(1, a.legs / SPREAD.legs) };
      return { recipe: { ...rc, body: { ...rc.body, shape } }, arms: a.arms, legs: a.legs };
    }
  }
}

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  try {
    switch (m.op) {
      case 'catalog':
        post({ op: 'catalog', catalog: catalog() });
        break;
      case 'build': {
        const json = JSON.stringify(m.recipe);
        const t0 = performance.now();
        if (!cached || cached.recipeJson !== json) cached = { character: generateCharacter(preview(m.recipe)), recipeJson: json };
        const genMs = performance.now() - t0;
        const { glb, clip } = previewGlb(m.clip);
        const ch = cached.character;
        const s = ch.stats;
        post(
          {
            op: 'built', subject: 'character', seq: m.seq, glb, clip,
            clips: ch.clips.map((c) => c.name),
            stats: { name: m.recipe.name, triangles: s.triangles, unoptimized: s.unoptimized, vertices: s.vertices, bones: s.bones, clips: ch.clips.length, morphs: ch.morphs.length, height: m.recipe.body.height, genMs },
          },
          [glb.buffer],
        );
        break;
      }
      case 'clip': {
        if (m.subject === 'model' ? !rigged : !cached) return;
        const { glb, clip } = m.subject === 'model' ? rigPreview(rigged!.rig, m.clip) : previewGlb(m.clip);
        post({ op: 'clip', subject: m.subject, seq: m.seq, glb, clip }, [glb.buffer]);
        break;
      }
      case 'rigLoad': {
        // the file's own size, unless it's clearly in other units (cm, mm)
        const probe = m.height ? undefined : loadModel(m.bytes, { yaw: m.yaw });
        const own = probe && probe.sourceHeight > 0.3 && probe.sourceHeight < 3.5;
        const model = own ? probe : loadModel(m.bytes, { yaw: m.yaw, height: m.height ?? 1.8 });
        const k = m.markersHeight ? model.height / m.markersHeight : 1;
        const markers = m.markers
          ? completeMarkers(Object.fromEntries(Object.entries(m.markers).map(([id, v]) => [id, v.map((x) => x * k)])) as Markers, model.positions, model.triangles)
          : autoMarkers(model.positions, model.triangles);
        imported = { model, name: m.name };
        rigged = null;
        post({ op: 'reply', id: m.id, markers, height: model.height, sourceHeight: model.sourceHeight, triangles: model.triangles.length / 3, parts: model.prims.length, warnings: [...new Set(model.warnings)] });
        break;
      }
      case 'rigAuto':
        if (!imported) throw new Error('No model is loaded');
        post({ op: 'reply', id: m.id, markers: autoMarkers(imported.model.positions, imported.model.triangles) });
        break;
      case 'rigBuild': {
        const t0 = performance.now();
        const rig = rigFor(m.markers, m.options);
        const genMs = performance.now() - t0;
        const { glb, clip } = rigPreview(rig, m.clip);
        post(
          {
            op: 'built', subject: 'model', seq: m.seq, glb, clip,
            clips: rig.clips.map((c) => c.name),
            stats: {
              name: rig.name, triangles: rig.model.triangles.length / 3, unoptimized: 0, vertices: rig.model.positions.length / 3,
              bones: rig.fitted.skeleton.bones.length, clips: rig.clips.length, morphs: Math.max(0, ...rig.model.prims.map((p) => p.targets.length)), height: rig.model.height, genMs,
            },
          },
          [glb.buffer],
        );
        break;
      }
      case 'rigExport': {
        const rig = rigFor(m.markers, m.options);
        const want = m.clips && new Set(m.clips);
        const glb = writeRig(rig, want ? rig.clips.filter((c) => want.has(c.name)) : rig.clips);
        post({ op: 'reply', id: m.id, glb }, [glb.buffer]);
        break;
      }
      case 'call':
        post({ op: 'reply', id: m.id, ...(call(m.call) as object) });
        break;
      case 'export': {
        // from the real recipe: its clip list, props only if ticked, LODs if asked
        const glb = exportGlb(generateCharacter(m.recipe));
        post({ op: 'reply', id: m.id, glb }, [glb.buffer]);
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    post({ op: 'error', seq: 'seq' in m ? m.seq : undefined, id: 'id' in m ? m.id : undefined, message });
  }
};
