# PhotoStudio Roadmap

A phase is marked **Done** only after its acceptance tests pass.

| # | Phase | Key deliverables | Acceptance tests | Status |
|---|---|---|---|---|
| 1 | Desktop foundation, complete interface & A4 print layout | A4 two-image arrangement (exact halves, zero gap, margins, fit/fill/crop, mm sizing, align, PDF/PNG export, print preview), Electron shell, secure preload, menus, options bar, full toolbar, docking panels, themes, workspaces, shortcut editor, multi-document tabs, rulers/guides/grid/snapping, zoom/pan/rotate, eyedropper | `npm test` (incl. print geometry/PDF/PNG), `tests/e2e/print-layout.spec.ts`, `npm run typecheck`, `npm run build`, `npm run test:e2e` | **Done** |
| 2 | Document engine & multi-layer canvas | Tiled layer storage, WebGL2 compositor, groups, merge/flatten, image/canvas size, linked layers, copy-on-write history | Render parity with the CPU compositor (pixel diff), 100 MP doc stays interactive, undo memory bounded | Planned |
| 3 | Selection, transformation & navigation | Selection mask engine (marquee, lasso, polygonal, magic wand), move tool, crop/straighten, free transform, copy/paste, colour sampler, ruler | Selection boolean ops, transform round-trip error < 0.5 px, marching ants (`src/engine/document/phase3.test.ts`, `tests/e2e/phase3.spec.ts`) | **Done** |
| 4 | Brush, eraser & painting engine | Dab engine with spacing/hardness/flow/smoothing, pressure and tilt (Pointer Events), eraser, pencil, gradient, paint bucket, fill/stroke, history brush, brush import/export | Stroke determinism tests, 120 Hz input with no dropped dabs | Planned |
| 5 | Text, shapes & vector tools | Bézier path engine, pen tools, shape layers, editable type layers, character/paragraph styling, text on path, warp | Path hit-testing, text re-layout after edits | Planned |
| 6 | Masks, blend modes & layer effects | All 16 blend modes (GPU + CPU reference), layer/vector/clipping masks, layer styles (shadow, glow, bevel, stroke, overlays), fill opacity | Blend parity vs reference images | Planned |
| 7 | Adjustments, filters & retouching | Adjustment layers (levels, curves, HSL…), filter plugin API in workers, blur/sharpen/noise/distort families, liquify, healing, clone, dodge/burn | Golden-image tests per filter | Planned |
| 8 | Advanced selections & compositing | Quick selection, magnetic lasso, colour range, select & mask workspace, alpha channels, smart-object-like embeds, blend-if, content-aware scale | Edge-refinement accuracy on test set | Planned |
| 9 | PSD & file formats | ag-psd import/export (groups, masks, text, adjustments, effects where supported), PNG/JPEG/WebP/TIFF/BMP/GIF/SVG/PDF, native `.pstudio` versioned format, unsupported-feature report | Round-trip corpus; never silently flatten | Planned |
| 10 | Camera Raw & colour management | ICC profiles (LittleCMS/wasm), soft-proofing, 16/32-bit pipelines, RAW decode (LibRaw), Camera Raw panel | ΔE tests vs reference transforms | Planned |
| 11 | Advanced print production | Builds on the Phase 1 print layout: more than two frames, automatic grids, bleed and safe-area marks, multi-page, CMYK/PDF-X export, vector content in PDF | Physical dimension checks in exported PDF | Planned |
| 12 | AI editing | Provider interface (local ONNX + remote), background removal, select subject, generative fill/expand, upscaling, denoise. Unavailable features are labelled, never faked | Integration tests against provider mocks plus real-provider smoke tests | Planned |
| 13 | Automation, plugins & scripting | Action recording/playback over the command registry, batch, scripting API, plugin sandbox, preset management | Record → replay equality | Planned |
| 14 | Optimisation, testing & packaging | Profiling, memory caps, crash recovery (autosave journal), signed installers (NSIS/DMG), auto-update | Perf budgets, packaging CI | Planned |
