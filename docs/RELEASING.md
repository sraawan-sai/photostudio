# Releasing & Auto-Update

## How auto-update works
- Installed builds check for updates **10 seconds after launch and every 4 hours**. You can also check from **Help › Check for Updates…** or from **About**.
- When a newer version is published, it downloads in the background, with progress shown in a small notification.
- When the download finishes, PhotoStudio shows **"Restart & Update"**. If you choose **Later**, the update installs automatically the next time you quit.
- Downloads are checked against the SHA-512 hash in the release feed before installing.
- Background checks stay silent. You only see a notification when an update is found, or when you checked manually.
- Development runs (`npm run dev`) never update; a manual check says so.

Code: `electron/updater.ts` (main process), `electron/preload.cts` (`window.photostudio.updates`), `src/app/updates.ts` and `src/ui/chrome/UpdateToast.tsx` (UI).

## One-time setup
Done: releases are published to **github.com/sraawan-sai/photostudio** (`build.publish` and `repository.url` in `package.json`). The release workflow builds Windows only; add `macos-latest` to its matrix once Apple signing secrets exist.

Copies installed from builds made before this (0.1.0–0.3.0) point at a placeholder feed and cannot update themselves: install the first GitHub release by hand once, and later versions arrive automatically.

Original setup notes:
1. Create a GitHub repository (public is simplest: private repos need a token on every client) and push this project.
2. In `package.json`, replace `YOUR_GITHUB_USERNAME` in **both** `build.publish[0].owner` and `repository.url`.
3. *(Recommended)* Add code-signing secrets; see the comments in `.github/workflows/release.yml`.
   - Windows: unsigned installers work and auto-update works, but SmartScreen warns on first install.
   - macOS: auto-update **requires** a signed and notarised app (Apple Developer account).

## Publishing a release
```bash
npm version patch          # 0.1.0 → 0.1.1, commits and tags v0.1.1
git push --follow-tags     # GitHub Actions builds Windows + macOS and publishes the release
```
The release contains `PhotoStudio-Setup-X.Y.Z.exe`, its `.blockmap` and `latest.yml` (Windows), plus the `.dmg`, `.zip` and `latest-mac.yml` (macOS). Installed copies pick it up automatically.

## Building locally
- Windows installer on a Windows PC: `npm run package:win` → `release/PhotoStudio-Setup-X.Y.Z.exe`
- macOS: `npm run package:mac`
- Building the Windows installer on Linux/macOS needs a working Wine; CI is the reliable route.

## Self-hosted updates (instead of GitHub)
Upload the `release/` output (installer, `.blockmap`, `latest.yml`) to any static web folder. Then either:
- change `build.publish` to `{ "provider": "generic", "url": "https://your.server/photostudio" }`, or
- start the app with the environment variable `PHOTOSTUDIO_UPDATE_URL=https://your.server/photostudio`.

## Verified
The full update flow was tested end to end: a packaged v0.1.0 pointed at a local feed containing v0.2.0 detected it, downloaded it, verified it and showed "Restart & Update" (states: idle → available 0.2.0 → ready 0.2.0).

Note: the **portable** build (zipped `win-unpacked` folder) runs without installing but cannot auto-update. Auto-update needs the NSIS installer.
