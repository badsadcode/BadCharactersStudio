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
  | { type: 'frame' }
  /** recipe operations that need the core: answered with { recipe } */
  | { type: 'op'; id: number; op: RecipeOp }
  /** full export from the real recipe: answered with { glb: base64, bytes } */
  | { type: 'export'; id: number; recipe: unknown };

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
  | { type: 'built'; stats: BuildStats; clips: string[]; clip: string }
  | { type: 'error'; message: string }
  | { type: 'time'; time: number; duration: number; playing: boolean }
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
