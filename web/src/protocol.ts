/**
 * The bridge between the WPF Studio (C#) and this page.
 *
 * The Studio treats a recipe as opaque JSON: it edits values by path and asks this page for
 * anything that needs the core's knowledge (presets, rerolls, style/race/theme changes), so the
 * rules live in exactly one place: the BadCharacters core.
 *
 * Every message is a JSON object with a `type`. Host → page messages may carry an `id`; the
 * page answers those with `{ type: 'reply', id, ... }`.
 */

/** Studio → page */
export type HostMessage =
  /** show this recipe (coalesced: only the latest one is built) */
  | { type: 'recipe'; recipe: unknown; frame?: boolean }
  /** play this clip in the viewport */
  | { type: 'play'; clip: string }
  | { type: 'playback'; playing?: boolean; speed?: number; time?: number }
  | { type: 'view'; shading?: 'lit' | 'unlit' | 'wire'; bones?: boolean; sockets?: boolean; grid?: boolean }
  /** the free camera, or flat front / side views */
  | { type: 'camera'; mode: '3d' | 'front' | 'side' | 'split' }
  | { type: 'frame' }
  /** recipe operations that need the core: answered with { recipe } */
  | { type: 'op'; id: number; op: RecipeOp }
  /** full export from the real recipe: answered with { glb: base64, bytes } */
  | { type: 'export'; id: number; recipe: unknown }
  // ── your own models (the Rigging page) ──
  /** what the viewport shows: the generated character, or the imported model */
  | { type: 'subject'; subject: Subject }
  /**
   * load a model (again: a new height or facing, or the file changed). Without markers the rigger
   * guesses them; `markersHeight` is the model height they were placed at. Answered with RigInfo.
   */
  | { type: 'rigLoad'; id: number; url: string; name: string; height?: number; yaw?: number; markers?: unknown; markersHeight?: number; options: RigOptions; placing: boolean }
  /** markers, options, mirroring, or switching between placing markers and playing clips */
  | { type: 'rigSet'; markers?: unknown; options?: RigOptions; placing?: boolean; mirror?: boolean; selected?: string }
  /** move one marker (mirroring is the page's job); answered by a rigMarkers message */
  | { type: 'rigMove'; marker: string; x: number; y: number; z: number }
  /** guess all markers again: answered with { markers } */
  | { type: 'rigAuto'; id: number }
  /** the rigged model with these clips (unset = all): answered like export */
  | { type: 'rigExport'; id: number; clips?: string[] };

export type Subject = 'character' | 'model';

export interface RigOptions {
  stance?: number;
  palms?: boolean;
  plantFeet?: boolean;
  /** fingers besides the thumb (0 = none); their tips become markers */
  fingers?: number;
}

/** what came out of a model file */
export interface RigInfo {
  markers: unknown;
  height: number;
  /** the height in the file's own units */
  sourceHeight: number;
  triangles: number;
  parts: number;
  warnings: string[];
}

export type RecipeOp =
  | { kind: 'preset'; preset: string }
  | { kind: 'random'; seed: number; style?: string; theme?: string; race?: string }
  | { kind: 'surprise'; seed: number }
  | { kind: 'style'; recipe: unknown; style: string }
  | { kind: 'race'; recipe: unknown; race: string }
  | { kind: 'theme'; recipe: unknown; theme: string }
  | { kind: 'reroll'; recipe: unknown; part: 'body' | 'face' | 'outfit'; seed: number }
  | { kind: 'headPreset'; recipe: unknown; preset: string }
  | { kind: 'autoSpread'; recipe: unknown };

/** page → Studio */
export type PageMessage =
  | { type: 'ready'; catalog: unknown }
  | { type: 'building' }
  | { type: 'built'; subject: Subject; stats: BuildStats; clips: string[]; clip: string }
  | { type: 'error'; message: string }
  | { type: 'time'; time: number; duration: number; playing: boolean }
  /** markers were dragged or nudged; `done` = let go */
  | { type: 'rigMarkers'; markers: unknown; done: boolean }
  | { type: 'rigSelected'; marker: string }
  /** keys the host handles, pressed while the viewport had the focus */
  | { type: 'key'; key: string; ctrl: boolean; shift: boolean }
  /** a file was dropped on the viewport (the file itself travels as an additional object) */
  | { type: 'drop' }
  | { type: 'reply'; id: number; [k: string]: unknown };

export interface BuildStats {
  name: string;
  triangles: number;
  unoptimized: number;
  vertices: number;
  bones: number;
  clips: number;
  morphs: number;
  height: number;
  /** milliseconds spent generating (worker) */
  genMs: number;
}
