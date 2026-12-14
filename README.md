# PhotoStudio

A professional desktop image editor for Windows and macOS (Electron + React + TypeScript), built phase by phase to cover the breadth of Photoshop.

**Current state: Phase 1 complete.** The desktop foundation, the full workspace interface and the **A4 Print Layout** are done. The print layout places two images in exact halves, edge to edge, and exports a 300 DPI PDF or PNG. See [`docs/STATUS.md`](docs/STATUS.md) for what works today and [`docs/ROADMAP.md`](docs/ROADMAP.md) for phases 2–14. Inside the app, **Help › Feature Status & Roadmap** shows the same information, and every feature that hasn't landed yet is marked with its phase.

## Requirements
- Node.js 20+ (tested on 22)
- Windows 10/11 or macOS 12+ (Linux also runs)

## Getting started
```bash
npm install          # also downloads the Electron binary
npm run dev          # Vite dev server + Electron window with hot reload
```
If you only want the UI in a browser tab: `npm run dev:web` and open http://localhost:5173. Browser mode uses browser file pickers and downloads. In a browser, Chrome reserves Ctrl+N/W/T for itself; the desktop app doesn't.

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | Desktop app in development mode |
| `npm run build` | Typecheck + build the renderer (`dist/`) and Electron (`dist-electron/`) |
| `npm start` | Run the built app |
| `npm test` | Engine unit tests (Vitest) |
| `npm run typecheck` | Strict TypeScript for renderer + Electron |
| `npm run test:e2e` | Playwright workflows (run `npx playwright install chromium` once, or set `PW_CHROME` to an installed Chrome) |
| `npm run package:win` | Windows installer → `release/PhotoStudio-Setup-X.Y.Z.exe` (run on Windows) |
| `npm run package:mac` | macOS DMG + ZIP |
| `npm run release` | Build and publish to GitHub Releases (used by CI; feeds the auto-updater) |

## Layout
```
electron/        main process + secure preload
src/engine/      UI-independent engine: document, history, view, render, tools, keymap, colour
src/store/       Zustand stores (ids and metadata only, never pixel buffers)
src/app/         command registry, keyboard dispatcher, platform bridge, roadmap
src/ui/          React workspace: chrome (menus, toolbar, docks), canvas, panels, dialogs
docs/            ARCHITECTURE, ROADMAP, STATUS
tests/e2e/       Playwright workflows
```

## Updates
Installed copies update themselves from GitHub Releases. See [`docs/RELEASING.md`](docs/RELEASING.md) for the one-time setup (set your GitHub username in `package.json`) and how to publish a version.
