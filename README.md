# Alt1-Electron (Linux Hardened Fork)

An experimental, lightweight port of the Alt1 Toolkit for Linux, specifically optimized for **Ubuntu Flashback (X11)**.

## ⚠️ ALPHA STATUS / EXPERIMENTAL
This fork is currently in an experimental stage. While it achieves functional "Zero-G" OCR and capture on X11, it is not yet feature-complete or fully stabilized.

### Verified Apps
*   **RS Wiki**: Capture and OCR verified. "Examine" text search fallbacks implemented for high reliability.

### Untested / Likely Broken
*   **AFK Warden**: Untested.
*   **Clue Solvers**: Untested.
*   **Archaeology**: Untested.

## 🛡️ Security Disclosure
**Current Security State: Low Isolation**

This fork currently uses legacy configuration inherited from the original Alt1 API:
*   `nodeIntegration: true`
*   `contextIsolation: false`
*   Usage of `@electron/remote`

**Warning**: This means that loaded RuneApps have direct access to Node.js APIs and the Electron main process. Only use trusted RuneApps (like the official RS Wiki). Migration to `contextBridge` and proper context isolation is planned for future stability releases.

## 🛠️ Build and Run

### Prerequisites
*   Node.js & npm
*   Build essentials (for native X11 addon)
*   `libx11-dev`, `libxtst-dev`, `libpng-dev`

### Installation
```bash
npm install
npm run native
npm run build
```

### Running
```bash
npm run ui
```
*Note: If running within an AppImage or restrictive environment, you may need `--no-sandbox`.*

## 🧪 Technical Notes
*   **Zero-G OCR**: Uses adaptive thresholding and exhaustive vertical scanning to detect snapped RS menus regardless of transparency or background variations.
*   **X11 Capture**: Optimized for X11/Flashback. Wayland is currently unsupported.
*   **Absolute Preloads**: Fixed AppImage mount-point issues by utilizing absolute file paths for preload scripts.

---

*Forked from [skillbert/alt1-electron](https://github.com/skillbert/alt1-electron)*
