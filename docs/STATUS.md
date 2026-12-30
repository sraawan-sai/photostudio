# Phase 1 Status

## Working now
- **Desktop shell.** Electron window with context isolation, sandboxed preload and no Node in the renderer. Navigation and new windows are blocked. File writes are limited to paths the user picked in a native dialog.
- **Menu bar.** File, Edit, Image, Layer, Type, Select, Filter, View, Window and Help, with submenus, check marks and shortcut hints. Items that haven't landed yet are disabled and show a "Phase N" badge.
- **Options bar.** Changes with the active tool: Hand, Zoom, Rotate View, Eyedropper, Marquee/Lasso, painting tools, Type, Shape/Pen, Gradient, Bucket/Wand.
- **Toolbar.** All 57 tools across 21 slots. Flyouts open on right-click or long-press. Shift+key cycles through tools that share a key. Foreground/background swatches support swap (X) and default (D).
- **Multi-document tabs.** New Document dialog with presets (A4/A3/A5/Letter at 300 ppi, screen sizes), mm/in/cm/pt/px units, 72/150/300/600 ppi and background choices. Open images as documents, Place Embedded as a layer, Quick Export as PNG, Close and Close All.
- **Canvas.** Zoom (tool, scrubby, Ctrl/⌘ ±/0/1, Ctrl+wheel, pinch), pan (Hand, Space, wheel, middle mouse), view rotation (R, Shift snaps 15°, Esc resets), checkerboard and pixel grid at ≥ 800%.
- **Rulers, guides and grid.** Rulers in px/in/cm/mm/pt. Drag guides out of the rulers, move them with Ctrl/⌘-drag, and drag them off the canvas to delete. New Guide dialog and Clear Guides. Grid with subdivisions. Snapping to guides, grid and document bounds. All guide edits can be undone.
- **Layers panel.** Select, show/hide, rename (double-click), drag to reorder, opacity (one undo step per drag), lock, blend-mode setting, filter by name, new, duplicate and delete, with thumbnails.
- **History panel.** Click any state to jump to it. Shows future states. State limit and memory budget are enforced.
- **Colour panels.** Color (SV square, hue, RGB, hex), Swatches (built-in plus custom, saved between sessions) and Gradients (presets).
- **Brush panels.** Brushes (presets with live stroke previews) and Brush Settings (tip shape, shape dynamics, scattering, texture, transfer, smoothing, with a live preview).
- **Type panels.** Character and Paragraph, with live type preview. Settings are stored for the Phase 5 type engine.
- **Other panels.** Navigator (thumbnail, view rectangle, drag to pan, zoom slider), Info (RGB/HSB, position in the current units), Channels (RGB and per-channel thumbnails), Properties (document and layer), Libraries (saved colours).
- **Docking.** Drag panel tabs between groups or into a new group in either dock. Collapse groups, collapse docks to icons, resize docks, close/show panels from the Window menu.
- **Workspaces.** Essentials, Photography, Painting, Typography, and Graphic and Print. You can save, switch, delete and reset custom workspaces. Layout is saved between sessions.
- **Themes.** Darkest, Dark, Medium and Light, plus UI scale.
- **Keyboard shortcuts.** Editor with search, key capture, conflict highlighting, per-command reset and reset all. Saved between sessions.
- **Preferences.** Theme, UI scale, units, grid size/subdivisions/colour, guide colour, history states.

## Move and Free Transform (Phase 3)
- **Move tool (V).** Drag the active layer by whole pixels; Shift keeps it on one axis. Its edges and centre snap to guides, the canvas edges and centre, and the grid. Arrows nudge 1 px, Shift+Arrows 10 px. **Auto-Select Layer** (or Ctrl-click) picks the topmost layer with pixels under the pointer. Locked and hidden layers are refused with a message. Each drag or nudge is one undo step. Pixels moved past the canvas edge are kept.
- **Free Transform (Ctrl+T, Edit › Free Transform).** Box with 8 handles on the layer's content. Corners scale in proportion (Shift: free, Alt: from the centre), edges scale one axis, dragging past the opposite side flips, inside moves, outside rotates (Shift: 15° steps). The options bar shows X/Y, W/H %, the result size in px and the angle, all editable, plus Flip H/V and Reset. Enter or ✓ applies, Esc, Ctrl+Z or ✕ cancels. Applying resamples once (bilinear, premultiplied, so no dark fringes); a whole-pixel move is copied exactly.
- Layers have their own bounds (no longer full-document buffers), so placed images, PSD layers and transformed layers take only the memory their size needs.

## Lasso, Crop, Color Sampler and Ruler (Phase 3, complete)
- **Lasso (L).** Drag around an area; release closes the outline. **Polygonal Lasso (Shift+L).** Click corners; click the first corner, double-click or press Enter to close; Shift keeps 45° steps; Backspace removes the last corner; Esc cancels. Both use New/Add/Subtract/Intersect (or Shift/Alt at the start), Feather and Anti-alias from the options bar. Outlines are filled with non-zero winding and exact row coverage on 4 sub-rows (`polygonMask`), fast enough for a 4000-point lasso on an A4 300 ppi page.
- **Crop (C).** A box covers the canvas; drag to draw a new one. Handles resize (Alt: about the centre, Shift: keep shape), inside moves, outside rotates (Shift: 15° steps), Shift-drag outside draws a new box. Ratio presets (Original, 1:1, 4:5, 5:7, 2:3, 3:4, 16:9, A4 portrait/landscape) with a portrait/landscape swap, exact W/H in px and Angle. **Straighten**: draw a line along a horizon or edge; the box turns with it and shrinks to the largest box of the canvas's shape that has no empty corners. Enter, ✓ or a double-click crops; Esc or Reset goes back to the whole canvas. A box past the canvas grows it, with the Background layer filled with the background colour. An unrotated crop copies pixels exactly; a rotated one resamples like Free Transform. One undo step.
- **Color Sampler (Shift+I).** Up to 10 numbered points; drag to move, Alt-click to remove, Clear All. Readouts (#1–#10, using the Eyedropper's sample size) are in the Info panel and follow edits.
- **Ruler (Shift+I).** Drag to measure (Shift: 45°), drag an end to adjust, click to clear. The options bar and Info panel show X, Y, W, H, angle and length. **Straighten Layer** turns the image so the line is level (or upright) and crops off the empty corners.
- Arrow keys nudge the selection outline with the Lasso tools and the Magic Wand too.

## Small screens
- The window starts maximised on screens smaller than 1600 × 1000.
- The toolbar switches to two columns when one column does not fit the height.
- Every docked panel can shrink and scroll; Layers keeps at least room for a few layers.
- The options bar shortens its hint text first and then scrolls sideways (the mouse wheel scrolls it).
- Menus scroll when they are taller than the screen.
- A document that was fully on screen is fitted again when the window gets smaller; the A4 Print Layout page keeps fitting until you zoom or pan, and its settings columns get slimmer below 1200 px width.
- Checked at 1024 × 600, 1093 × 614 (1366 × 768 at 125 %), 1280 × 720 and 1366 × 768 (`tests/e2e/phase3.spec.ts`).
## Several layers, linked layers and groups (Phase 2)
- **Select several layers** in the Layers panel: Ctrl-click adds or removes one, Shift-click takes everything between it and the active layer. Select › All Layers (Ctrl+Alt+A) picks every layer except the Background.
- **Move and Free Transform** act on all the selected layers together, with one box around them. Arrow keys nudge them all. With the Move tool, clicking a layer that is already selected keeps the selection.
- **Link layers** with the chain button (or Layer › Link / Unlink Layers): linked layers move and transform together whenever one of them is selected. Linking layers from two links joins them; a duplicate is never linked.
- **Groups.** Layer › Group Layers (Ctrl+G, or the folder button) puts the selected layers in a new group where the topmost of them was; Ctrl+Shift+G ungroups. Groups nest, open and close (the arrow), and have their own visibility, opacity and lock. A hidden group hides its layers; a locked group locks them. A group below 100 % is flattened on its own first and then blended, as in Photoshop. Click a group to select everything in it; new layers made while a group is picked go inside it. Drag layers or whole groups up and down, into a group (drop on its middle) or out of it.
- Delete (the bin), Duplicate (Ctrl+J) and Merge (Ctrl+E merges the selected layers into the bottom one) work on the whole selection or the picked group. Merge Visible and Flatten include groups' visibility and opacity. Layer › Arrange keeps layers inside their own group.
- **PSD.** Groups (with nesting, opacity, visibility, lock and open/closed) and links are saved to PSD and read back from PSD files.
- Tests: `src/engine/document/layerGroups.test.ts`, `src/engine/psd/psdImport.test.ts`, `tests/e2e/layers-multi.spec.ts`.
## Move tool picks layers
- **Auto-Select Layer** is on by default (remembered): clicking a picture with the Move tool selects its layer; Ctrl-click does the opposite for one click.
- **Right-click** with the Move tool lists every layer with pixels under the pointer (top first) to pick one.
- **Layer via Copy / Cut** (Ctrl+J / Shift+Ctrl+J) drops the selection as in Photoshop, so the Move tool then moves whole layers; Undo or Select › Reselect brings it back.

## Saving and file formats (Phase 9, first slice)
- **File › Save (Ctrl+S) / Save As (Ctrl+Shift+S)** write a PhotoStudio document (`.pss`; `.pstudio` files from 0.7.0 still open; `src/engine/file/pstudio.ts`). **Save As lets you pick the type**: PhotoStudio (.pss, keeps everything), Photoshop (.psd, keeps layers and groups), or a flattened copy as PNG, JPEG, WebP, TIFF, BMP, GIF, PDF or SVG (the open document keeps its layers and stays unsaved). Ctrl+S saves back to the .pss or .psd the document came from; a PSD that needed changes when it was opened asks where to save instead of overwriting the original. It keeps everything exactly: every layer's pixels (including parts pushed past the canvas), name, visibility, lock, opacity and blend mode, groups, links, guides, the selection, the resolution and the active layer. Pixels are deflate-compressed (a blank A4 at 300 ppi is under 200 KB). Ctrl+S on a document opened from or saved to a `.pstudio` file writes straight back to it; otherwise it asks where.
- The format is versioned: an 8-byte signature, a format number, a "lowest reader" number, a JSON contents list and compressed chunks. Newer PhotoStudio versions can add fields that older ones skip; a file that needs a newer reader is refused with "Update PhotoStudio to open it". Damaged files are refused with a reason, never half-opened.
- **Restart & Update keeps your work.** Every open document (unsaved changes included) and the print layout are saved to PhotoStudio's app-data folder (`recovery/`), the app restarts into the update, and they reopen exactly as they were, still marked unsaved. If they can't be kept, the update is not started.
- **The A4 Print Layout keeps its pictures** (app-data `print-layout.pss`, updated shortly after every change), so closing the app, a crash or an update no longer empties it.
- **Save Print Layout** (Print Layout bar › Save Layout, File › Save Print Layout…, or Ctrl+S in the Print Layout workspace) writes a layout `.pss` with the page setup, each frame's fit/alignment/crop and the original pictures. File › Open puts it back in the Print Layout workspace to change it. Export PSD is for sending and Photoshop; the PSD is a finished page.
- **PSD lock fix.** The bottom layer (Background, or Paper in a print layout) used to be written with Photoshop's Lock All, which made it uneditable in Photoshop and again in PhotoStudio. It is now locked the way Photoshop locks its own Background (position only). PSDs saved by 0.7.0 and older open in PhotoStudio with it unlocked.
- **Closing with unsaved changes** (Close, Close All, the tab's ×, closing the window, installing an update) asks Save / Don't Save / Cancel for each document with a `*`.
- **File › Export › Export As… (Ctrl+Alt+Shift+W)**: PNG, JPEG and WebP (with quality), BMP (24-bit), TIFF (uncompressed, with transparency when needed), GIF (up to 256 colours, median cut), SVG (the image at its printed size) and PDF (one page at the printed size), plus layered PSD. Output size in percent; the resolution scales with it so the printed size stays the same. Formats without transparency use a matte colour (white by default). PNG, JPEG, BMP, TIFF, SVG and PDF carry the resolution.
- **Opening**: `.pss` (and `.pstudio`), PSD, PNG, JPEG, WebP, GIF, BMP, AVIF, ICO and TIFF (8-bit grey, palette, RGB and RGBA; uncompressed, LZW, Deflate or PackBits). Files are recognised by their contents, not only the name. PNG, JPEG and TIFF open at their stored resolution instead of 72 ppi. Windows opens `.pstudio` files in PhotoStudio on double-click.
- Not yet: PSD masks, text, adjustment layers and effects as editable layers (they don't exist in the document model yet; they are reported when a PSD is opened), 16-bit/CMYK/tiled TIFF (refused with a message), multi-page PDF import, a PSD round-trip test corpus.
- Tests: `src/engine/file/files.test.ts` (exact round trip, compression, damaged/foreign/newer files, BMP/TIFF/GIF/SVG/PDF/JPEG resolution), `tests/e2e/files.spec.ts` (Save then Open, Export As in five formats, the unsaved-changes question).

## Selections, clipboard and Image/Layer commands (Phases 2–4, first slice)
- **Marquee tools (M).** Rectangular, Elliptical (anti-aliased), Single Row and Single Column. New/Add/Subtract/Intersect from the options bar, or Shift (add), Alt (subtract), Shift+Alt (intersect) at the start of the drag; Shift pressed later draws a square/circle, Alt draws from the centre. Styles: Normal, Fixed Ratio and Fixed Size (W × H px). Feather. Click to deselect; drag inside the selection (or use the arrows) to move only the outline. Marching ants.
- **Select menu.** All (Ctrl+A), Deselect (Ctrl+D), Reselect (Shift+Ctrl+D), Inverse (Shift+Ctrl+I), Modify › Border / Expand / Contract / Feather (Shift+F6). Every selection change is a history step.
- **Move tool with a selection** moves the selected pixels (Alt-drag moves a copy); arrows nudge them. On the Background layer the hole is filled with the background colour, as in Photoshop.
- **Edit menu.** Cut, Copy, Copy Merged (Shift+Ctrl+C), Paste (centred, or in place when copied from this app), Paste in Place (Shift+Ctrl+V), Clear (Delete/Backspace), Fill… (Shift+F5: foreground, background, colour, black, 50% grey, white; opacity; preserve transparency), Alt+Backspace / Ctrl+Backspace fill with the foreground / background colour. Copies also go to the system clipboard as PNG; images copied in other apps paste as a new layer.
- **Image menu.** Image Size (px, %, mm, cm, in; constrain proportions; resample on/off; area-averaging when shrinking, premultiplied so edges stay clean), Canvas Size (units, relative, 9-point anchor, extension colour), Image Rotation (180°, 90° CW/CCW, flip horizontal/vertical, lossless, guides follow), Crop (to the selection), Trim (transparent pixels or a corner colour, per side).
- **Layer menu.** Layer via Copy (Ctrl+J with a selection) and Layer via Cut (Shift+Ctrl+J), Merge Down (Ctrl+E), Merge Visible (Shift+Ctrl+E), Flatten Image (onto white; hidden layers discarded).

## A4 Print Layout (Phase 1, mandatory)
Open it from the Home screen, **File › New A4 Print Layout** (Ctrl/⌘+Alt+P) or **Window › Workspace › Print Layout (A4)**.
- **Page.** A4 portrait (210 × 297 mm) or landscape (297 × 210 mm). A3, A5 and Letter are also available.
- **Split.** Two halves, top/bottom or left/right. The default is an exact 50/50 split. You can drag the divider or type a percentage, and **Exact 50/50** puts it back.
- **Spacing.** Zero gap and no margins by default. Margins can be set to a preset (None or 8.55 mm) or entered per side, linked or independent. An optional gap can also be set.
- **Images.** One image per half. Drag files onto a half, or click a half to choose a file. You can swap and replace them.
- **Placement, per image.** Fit shows the whole image. Fill covers the frame and crops the excess. Crop gives free size and position: drag to pan, Alt+wheel to scale. Aspect ratio is always preserved.
- **Exact size.** Set the image's printed width or height in mm, and offset X/Y in mm. Align left, centre, right, top, middle or bottom, or centre in frame. **Fill & center both** sets both images at once.
- **On-screen guides.** Millimetre rulers marking frame and margin edges, margin guides, frame outlines with live dimension labels, and the effective ppi of each placed image with a warning below 300.
- **Dimension readout.** Exact print dimensions of the page and each frame in mm and in device pixels, plus an edge-to-edge check.
- **Export PDF.** One A4 page. Each frame is a lossless raster at the chosen DPI (default 300), placed at exact point coordinates. MediaBox, TrimBox and BleedBox are set to the page size.
- **Export PNG.** 150, 300 or 600 DPI (2480 × 3508 px at 300 DPI), with the DPI written into the file so it prints at A4 size.
- **Export PSD.** Layered PSD at the layout DPI: a locked white "Paper" layer plus one page-sized layer per placed image ("Image 1 · Top – file.png"), each cropped to its frame by the same rasteriser as PDF/PNG, so the halves meet edge-to-edge. Guides at the split and at margin edges; resolution stored so it opens at A4 size.
- **Print Preview.** Shows the same raster as the export. Options: frame outlines, actual size on screen, and **Print…**, which prints at physical size on a zero-margin page.

Precision: frame edges are computed once in mm and shared. Pixel boundaries are rounded per edge from those shared values, so neighbouring frames always meet on the same pixel row or column. At 300 DPI, A4 portrait halves are rows 0–1753 and 1754–3507.

## Auto-update
This uses electron-updater with GitHub Releases. It checks at start-up and every 4 hours, downloads in the background with progress, offers Restart & Update or installs on quit, and verifies each download by checksum. **Help › Check for Updates…** runs a check by hand. A self-hosted feed can be set with `PHOTOSTUDIO_UPDATE_URL`. The whole flow was tested end to end (0.1.0 → 0.2.0). See `docs/RELEASING.md`.

## Known limitations (deliberate, tracked for later phases)
- Layers are 8-bit RGBA buffers sized to their own bounds. Tiling and copy-on-write come in Phase 2.
- Only Normal blending renders. Other blend modes are saved on the layer and render from Phase 6.
- Thumbnails use nearest-neighbour sampling. The Navigator recomputes only when layer content changes.
- Saving and Export As: see *Saving and file formats (Phase 9)* above. **File › Export › Export as PSD (layered)**: every raster layer with name, opacity, visibility, blend mode and lock, plus guides, resolution and a composite preview, via `ag-psd` (`src/engine/psd`, loaded on demand). 8-bit RGB only; other modes are refused with a message, never silently converted. Groups and linked layers are written too. Masks, text, adjustment layers and effects are not written yet (no such layers exist yet).
- **PSD import** (File › Open / Place Embedded, `src/engine/psd/psdImport.ts`): 8-bit RGB PSDs open as layered documents with names, opacity, visibility, blend modes, locks, guides and resolution. What the document model cannot hold yet is converted *and reported* in a dialog, never dropped silently: groups are kept (a group blend mode other than Pass Through shows as Pass Through, group masks are not imported), layer masks are applied to alpha, text/shape/smart-object layers come in as pixels, adjustment layers and effects are listed as not imported, unsupported blend modes fall back to Normal. Other colour modes and bit depths are refused. Place Embedded adds a PSD's flattened image as one layer.
- Windows/Linux: Electron's default native menu is removed (the app draws its own); the main window is sized to fit the screen's work area.
- Grayscale/CMYK and 16/32-bit options are visible in New Document but disabled until Phase 10.
- Pen pressure and tilt are configurable in Brush Settings but have no effect until Phase 4.
- Panels dock in the left and right columns. Floating panel windows are not implemented yet (planned for Phase 14).

## Verification (Phase 1 acceptance)
- `npm test`: 80 unit tests. 56 of them cover the print engine: A4 sizes, exact 210 × 148.5 mm halves, 8.55 mm margins, no gap/overlap at 72–600 DPI for every orientation and split, fit/fill/crop aspect, mm sizing, align/centre, effective ppi, PDF structure and placement, PNG DPI.
- `tests/e2e/print-layout.spec.ts`: 6 Playwright acceptance tests that check the downloaded files themselves. The PDF is parsed and its image streams inflated. The PNG is decoded and checked to be exactly 1754 rows of image 1 then 1754 rows of image 2, with no paper rows.
- The exported PDF was checked independently with poppler (`pdfinfo`: 595.276 × 841.89 pt, A4) and `qpdf --check` (no errors). Rasterising it with `pdftoppm` at 300 DPI shows a single seam and no white rows.
- `npm run typecheck`: strict TypeScript, no errors.
- `npm run build`: renderer and Electron bundles.
- `npm run test:e2e`: Playwright workflows (see `tests/e2e/workspace.spec.ts`).
- The Electron app was launched headless under Xvfb. The preload API is present, `require` is undefined in the renderer, and documents create and render.

## Painting (Phase 4)

- Brush, Pencil (aliased) and Eraser: dab-based strokes, size/hardness/opacity/flow/smoothing, Brush Settings spacing, roundness, angle and pen pressure (size); one undo step per stroke; selection clips painting; the Eraser paints the background colour on a locked Background.
- Shift-click draws a straight line from the last stroke; `[` / `]` size, Shift+`[` / `]` hardness, 1–9/0 opacity; brush-size outline cursor.
- Clone Stamp: Alt-click the source, Aligned, Sample Current/All Layers.
- Paint Bucket and Magic Wand: tolerance, contiguous, anti-alias, all layers (wand: Shift add, Alt subtract).
- Gradient tool: linear, radial, angle, reflected, diamond; presets, opacity, reverse, Shift for 45° steps; dithered.
- Edit › Stroke: width, colour, inside/center/outside, opacity.
- Not yet: Mixer Brush, History Brush, blend modes while painting (Mode is ignored), brush tip images.
