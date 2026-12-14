# PhotoStudio Architecture

## Guiding rules

1. **The engine has no UI framework.** Everything under `src/engine/` is plain TypeScript. It never imports React or Zustand, and it never touches the DOM except for rendering through a canvas you pass in. You could drive it from a worker, a CLI or a test.
2. **Pixels never live in React state.** Layer buffers are typed arrays owned by `PSDocument`. The UI stores keep only ids and small metadata. Components read engine snapshots when the `rev` counter changes.
3. **Every mutation is a Command.** Document changes go through `History.push(command)`. That gives undo/redo, the History panel and, from Phase 13, action recording.
4. **Every command is in one registry.** `src/app/commands.ts` drives the menus, keyboard shortcuts and the shortcut editor. A feature that hasn't landed stays in the UI, disabled, with a "Phase N" label. Nothing is mocked.
5. **The renderer can be swapped.** `CanvasRenderer.render(ctx, doc, viewport, options)` is the contract. Phase 2 replaces the Canvas 2D implementation with a tiled WebGL/WebGPU one behind the same call. The CPU compositor stays as the correctness reference for tests.

## Process model

```
┌────────────────────── Electron main (electron/main.ts) ──────────────────────┐
│ windows · native dialogs · filesystem (dialog-granted paths only) · app info │
└───────────────▲──────────────────────────────────────────────────────────────┘
                │ IPC (invoke/handle, argument-validated)
┌───────────────┴──────── Secure preload (electron/preload.cts) ───────────────┐
│ contextIsolation + sandbox; exposes window.photostudio (6 functions)         │
└───────────────▲──────────────────────────────────────────────────────────────┘
                │
┌───────────────┴──────────────────── Renderer ────────────────────────────────┐
│  React UI (src/ui)  ◄─ Zustand stores (src/store)  ◄─ app layer (src/app)    │
│         │                                              commands · keyboard    │
│         ▼                                              platform bridge        │
│  Engine (src/engine) — document · history · view · render · tools · keymap   │
└──────────────────────────────────────────────────────────────────────────────┘
```

`src/app/platform.ts` falls back to browser APIs when `window.photostudio` is missing. That lets the same renderer run in a normal browser for development and Playwright tests.

## Module map

| Area (spec §17) | Location | Phase 1 state |
|---|---|---|
| Electron main | `electron/main.ts` | Done: window, dialogs, guarded file I/O, navigation lock |
| Secure preload | `electron/preload.cts` | Done: CommonJS, sandboxed, minimal API |
| React UI | `src/ui/**` | Done: full workspace |
| Document model | `src/engine/document/Document.ts` | Raster layers, guides, CPU compositor, point sampling, thumbnails |
| Document registry | `src/engine/document/registry.ts` | Docs and viewports held outside React |
| History engine | `src/engine/history/History.ts` | Undo/redo, jump-to-state, state and memory limits |
| Layer engine | `src/engine/document/commands.ts` | Add, duplicate, delete, reorder, props, guides, place image |
| Rendering engine | `src/engine/render/CanvasRenderer.ts` | Canvas 2D, per-layer upload cache, grid/pixel grid/guides |
| View / navigation | `src/engine/view/*` | Zoom, pan, rotation, units, rulers, snapping |
| Tool engine | `src/engine/tools/registry.ts` | All 57 tools registered; navigation and eyedropper working |
| Shortcuts | `src/engine/shortcuts/keymap.ts` | Platform-neutral accelerators, conflict detection |
| Colour maths | `src/engine/color/color.ts` | RGB/HSV/hex (ICC colour management in Phase 10) |
| GPU processing | — | Phase 2 (WebGL2 tiles), WebGPU compute in Phase 7 |
| Selection / mask engine | — | Phases 3, 6, 8 |
| Filter engine | — | Phase 7 (worker-based plugin pipeline) |
| Colour management | — | Phase 10 |
| File format adapters / PSD | — | Phase 9 (ag-psd, sharp in main process) |
| Print engine | — | Phase 11 |
| AI integrations | — | Phase 12 (provider interface; unavailable features clearly labelled) |
| Plugin system | — | Phase 13 |

## Data flow for an edit

```
UI event → docCommands.x(doc, …) → History.push({do, undo})
         → doc.touch()/invalidate() → 'changed' event
         → documentStore.rev++ → panels re-read snapshots
         → CanvasView redraws (rAF-coalesced); renderer re-uploads only layers whose revision changed
```

## Planned engine evolution (Phase 2+)

- **Tiles.** Layers become sparse 256×256 tile grids with copy-on-write. History stores only the tiles that changed, which keeps undo cheap on 100-MP documents.
- **GPU compositor.** WebGL2 (WebGPU where available) composites the visible tiles at the current mip level. Blend modes are shaders. The CPU compositor is kept for tests and export.
- **Workers.** Filters, PSD encode/decode and thumbnails run in Web Workers on transferable buffers.
- **Bit depth.** Tile storage gets typed by depth (Uint8 / Uint16 / Float32) for 16- and 32-bit documents (Phase 10).
