# BadCharacters Studio

A Windows character workstation: procedural low-poly characters, rigged, animated, exported as
GLB. It grew out of [BadCharacters](https://github.com/badsadcode/BadCharacters) and is now its own
project: the generator lives here as the Studio's own copy (see `core/STUDIO_FORK.md`), so the
Studio can change it freely without touching the many projects that use BadCharacters.

*Bad Ideas Works: where bad ideas receive suspiciously serious engineering.*

## How it's put together

```
core/   the generator: the Studio's own copy of BadCharacters (+ BadGun in core/vendor)
web/    the viewport: three.js + a Web Worker that runs the core (Vite, TypeScript)
src/BadCharacters.Studio/   the WPF app (.NET 10): window, pages, files, undo/redo
```

The WPF app hosts `web/` in WebView2 and talks to it with JSON messages (`web/src/protocol.ts`,
`src/BadCharacters.Studio/Core/CoreBridge.cs`). The Studio treats a recipe as plain JSON edited by
path, and asks the core for anything that needs its rules (presets, rerolls, style/race/theme
changes), so the core's schema and logic live in one place only: `core/`. The page lists (styles, races,
garments, sliders, clip categories) come from the core's catalog at start-up.

**Why it's fast:** the worker generates off the UI thread, builds only the latest recipe while you
drag (stale ones are dropped), and the viewport GLB carries just the clip being played
(~5 ms instead of ~2 s for all 228). The full export happens only when you export.

**Value fields** replace sliders: drag to scrub (Shift fine, Ctrl coarse), click to type (comma or
dot), wheel/arrows to step, double-click the label to reset. Ranges are suggestions: go past them
on purpose; the field turns orange. The core accepts any value (shape sliders included) and only
guards the physically impossible: negative sizes, a head taller than the whole character.

## Rigging your own model

The **Rigging** page gives a `.glb` of yours the Studio's skeleton, skin weights and animations.
Drag the markers onto the joints (front and side views next to each other), press *Rig & preview*,
and browse the clips on the Animations page. The mesh and the rigging stay in the worker
(`web/src/worker.ts`); the marker balls are `web/src/markers.ts`, the flat views `web/src/views.ts`,
and `Core/RigSession.cs` holds the decisions: markers, height, facing, options, undo.

*Save* writes a `.badrig.json`: markers and settings plus where the model is, never the model
itself. Export a new version from Blender over the old file and *Reload file* keeps the markers.

Animations and Export act on whichever you worked on last: the generated character or your model.

## Build & run

Needs the .NET 10 SDK, Node 20+, and the WebView2 runtime (built into Windows 11).

```
cd core && npm install && cd ..
dotnet run --project src/BadCharacters.Studio
```

**A ready-to-run EXE:** double-click `Make EXE.cmd` (or run `make-exe.ps1`). It builds
`release/BadCharactersStudio.exe`: one file with .NET and the viewport packed inside, so it runs on
any 64-bit Windows with the WebView2 runtime. The window title shows the build time. The app can stay
open while you rebuild; reopen it to get the new version. `release/` is not committed.

Core tests: `cd core && npx vitest run` (thorough: about 20 minutes).

The web half is built automatically by the .csproj when its sources (or the core's) change.
Ctrl+Shift+I opens the viewport's dev tools in Debug builds. Your last character is autosaved to
`%AppData%\BadCharactersStudio\last.badchar.json` and restored on start.
