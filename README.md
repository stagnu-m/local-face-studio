# Local Face Studio

**Local Face Studio** is a **100% local, offline-only** mobile photo and collage editing studio—iOS-first (`WKWebView` + Swift 5 + Apple `Vision`) with cross-platform Android (`WebViewAssetLoader` + Kotlin) and Web support.

Every filter, portrait retouch, blemish heal, liquify warp, hair recolor, multi-scale object removal, collage export, and project save executes completely on-device with **zero network requests**, **zero telemetry**, and **zero external ML/WASM weights**.

---

## How This Project Was Built (Antigravity Swarm Mode)

This project was built using **Swarm Mode (`/swarm`) in Google Antigravity**, where a coordinator agent orchestrated specialized parallel worker agents across a shared message board with **strictly disjoint file ownership** and an **independent read-only `@verifier` gate** across two development rounds:

### Round 1 — Clean-Room Foundation & Mobile Shells
- **`rea-researcher`**: Produced the clean-room UX and feature specification ([`docs/FEATURE_SPEC.md`](docs/FEATURE_SPEC.md)) from static inspection of a reference Android package via REA (`jadx-headless-mcp`), strictly scoped to photo/collage UX with zero proprietary code or cloud/video features.
- **`core-engine`**: Bootstrapped React 18 + TypeScript 5 + Vite 5, implemented the non-destructive image/portrait processing engine, IndexedDB/`localStorage` persistence (`projectStore.ts`), unified native bridge (`nativeBridge.ts`), zero-pod Swift 5 iOS shell (`ios/`), Kotlin Android shell (`android/`), and `build:ipa` packaging.
- **`ui-collage`**: Implemented the 15-template (2–6 photo) collage layout & renderer (`src/collage/`) and the dark-studio mobile UI (`HomeScreen.tsx`, `PhotoEditor.tsx`, `CollageEditor.tsx`, `src/styles/app.css`).
- **`docs-qa`**: Configured ESLint 9 (`eslint.config.mjs`), Vitest + React Testing Library (`vitest.config.ts`), the automated static privacy gate (`scripts/privacy-audit.mjs`), GitHub Actions CI ([`.github/workflows/ios-build.yml`](.github/workflows/ios-build.yml)), and [`TESTING.md`](TESTING.md).
- **`verifier`**: Ran the 5-point verification gate—privacy audit, lint/typecheck, all 5 Round 1 test suites, live Xcode 14.2 `iphonesimulator16.2` build/install/launch on `iPhone 14` (iOS 16.2) with zero crash logs, and docs/CI validation.

### Round 2 — GPU Performance, Zoom/Pan, Retouch, Heal, Liquify, Hair & Object Remover
- **`perf-viewport`**: Locked Round 2 types and `normalizePhotoEditState` migration in `src/types/studio.ts`; built the strictly 8-bit RGBA `WebGLPreviewRenderer` (`src/engine/webglRenderer.ts`), rAF frame coalescing (`previewScheduler.ts`), decoupled 60 FPS `SmoothSlider.tsx`, pinch-to-zoom/pan `EditorViewport.tsx` (`1.0x–8.0x`), 12-bitmap history cap (`history.ts`), WKWebView pinch lock & Vision person-segmentation mask hook (`ios/LocalFaceStudio/ViewController.swift`), and full pipeline/editor integration.
- **`retouch-heal`**: Built the 7-tool frequency-separation **Retouch Suite** (`src/engine/portrait.ts`, `RetouchPanel.tsx`) and ROI texture-preserving **Spot/Line Heal** + 2.5× **Magnifier Loupe** (`src/engine/spotHeal.ts`, `HealPanel.tsx`).
- **`reshape-hair`**: Built the 48×48 UV **Liquify / Reshape** displacement mesh with **Freeze** protection (`src/engine/liquify.ts`, `ReshapePanel.tsx`) and lightweight Vision-assisted **Offline Hair Studio** (`src/engine/hair.ts`, `HairPanel.tsx`).
- **`object-inpaint`**: Built the inline Web Worker multi-scale PatchMatch **People & Object Remover** (`src/engine/inpaint.ts`, `inpaint.worker.ts`, `inpaintRunner.ts`, `ObjectRemoverPanel.tsx`), Round 1 -> Round 2 `projectStore.ts` migration, and updated `docs/FEATURE_SPEC.md` and `TESTING.md`.
- **`verifier`**: Re-verified all 5 Round 2 gate criteria (privacy & 8-bit shader safety audit, lint/typecheck/build, all 9 Vitest suites / 51 tests, live iOS 16.2 Simulator build & launch, and unsigned `arm64` `.ipa` archive for iPhone 12 / iOS 26.x).

---

## Key Features

- **Photo Editor & Non-Destructive Pipeline**:
  - **17 Filter Presets** across 4 categories (`Natural`, `Portrait`, `Film`, `Mono`) with `0–100%` intensity blending.
  - **9 Color & Tone Adjustments** (`Exposure`, `Contrast`, `Saturation`, `Warmth`, `Highlights`, `Shadows`, `Sharpen`, `Vignette`, `Matte Fade`).
  - **Crop & Orientation** (`Free`, `Original`, `1:1`, `4:5`, `3:4`, `16:9`, `9:16`, `±90°` rotate, horizontal/vertical flip, `±45°` straighten).
  - **Before / After Comparison** (press-and-hold `Hold Before`, lock toggle `Compare`, and draggable `Split` divider) + **Undo / Redo** history.
  - **60 FPS GPU Interactive Preview & Zoom/Pan**: Downscaled 1080px working buffer, `requestAnimationFrame` coalescing, 8-bit RGBA WebGL2 fragment shader pass (with Canvas2D fallback), continuous `0.5`-step `SmoothSlider` with double-tap reset, and pinch-to-zoom (`1.0x–8.0x`) + two-finger pan + double-tap `Fit <-> 2.5x`.
- **Dedicated Retouch Suite**: Frequency-separation `Skin Smooth`, `Wrinkle Soften`, `Under-Eye Lift`, `Teeth Whiten`, `Eye Brighten`, `Matte De-Shine`, `Soft Contour`, and manual `Refine` brush targets (`Teeth`, `Eyes`, `Wrinkles`) alongside Round 1 Portrait Effects (`Portrait Glow`, `Cheek Blush`, `Portrait Bokeh`, `Studio Backdrop`, `Smile Lift`, `Eye Enlarge`, `Face Slim`).
- **Spot / Line Heal + Magnifier Loupe**: Single-tap `Spot` and continuous `Stroke` blemish/wrinkle removal using annular ROI patch sampling with feathered boundary alignment and an offset 2.5× circular `MagnifierLoupe`.
- **Liquify / Reshape + Freeze Mask**: 48×48 continuous UV displacement mesh supporting `Push`, `Slim`, `Expand`, `Restore`, and cyan `Freeze` protection so walls, floors, and doorframes stay rigid.
- **Offline Hair Studio**: Local hair segmentation combining optional Apple `Vision` person masks (`VNGeneratePersonSegmentationRequest`), `FaceLandmarks`, color clustering, and manual `Add` / `Erase` refine strokes, with 8 luminance-preserving color presets, `Intensity`, `Shine`, `Volume`, and `Flyaway Smooth`.
- **People & Object Remover**: `Brush`, closed polygon `Lasso / Fill`, and `Mask Eraser` tools with ruby overlay, running coarse-to-fine multi-scale PatchMatch exemplar inpainting inside a Vite inline Web Worker (`?worker&inline`) with live progress, `Cancel`, iterative multi-pass refinement, and `Reset Removed Layer`.
- **2–6 Photo Collage Maker**: 15 layout templates, `1:1` / `4:5` / `9:16` aspect ratios, outer border, inner cell spacing, corner radius, background swatches, and per-cell pan, zoom, swap, and filter presets.
- **Local Saved Projects & Bundled Sample Portraits**: Persistent gallery backed by IndexedDB (`local-face-studio-db`) with `localStorage` fallback and automatic Round 1 -> Round 2 migration, plus 4 bundled offline portraits (`Clara`, `Marcus`, `Hana`, `Mateo`).

---

## Privacy & Zero-Network Guarantee

- **Custom Local Scheme (iOS)**: `ios/LocalFaceStudio/ViewController.swift` serves bundled web assets from `app://localhost/` via `WKURLSchemeHandler`, while `WKNavigationDelegate` cancels any external HTTP/HTTPS navigation.
- **Zero Network Permissions (Android)**: `android/app/src/main/AndroidManifest.xml` omits `android.permission.INTERNET` and serves assets offline via `WebViewAssetLoader`.
- **No Remote Assets or Inline SVG URIs**: System fonts only; inline SVGs omit `xmlns` URIs; Web Workers bundle inline via `?worker&inline`.
- **No Analytics, Telemetry, or Cloud APIs**: Only `react` and `react-dom` are runtime dependencies in `package.json`; all face detection and photo processing run locally on-device.
- **Automated Enforcement**: `npm run audit:privacy` (`scripts/privacy-audit.mjs`) scans `package.json`, `index.html`, `src/`, `ios/`, `android/`, and `dist/` and exits non-zero on any banned dependency, network API (`fetch`, `XMLHttpRequest`, `WebSocket`, `URLSession`, `NSURLConnection`), `INTERNET` permission, or external URL.

---

## Tech Stack & Project Structure

- **Web / App Core**: React 18, TypeScript 5, Vite 5, 8-bit RGBA WebGL2 + Canvas2D fallback, IndexedDB / `localStorage`
- **QA & Tooling**: Vitest 2, jsdom, React Testing Library, ESLint 9 (`typescript-eslint`, `eslint-plugin-react-hooks`), Node.js 22
- **Native Shells**: Zero-pod Swift 5 (`WKWebView`, `PHPickerViewController`, `Vision` face landmarks & person segmentation) targeting `IPHONEOS_DEPLOYMENT_TARGET = 15.0` (built with Xcode 14.2 locally & Xcode 27 in CI); Kotlin Android (`WebViewAssetLoader`, `@JavascriptInterface`)

```text
local-face-studio/
├── .github/workflows/
│   └── ios-build.yml                 # CI workflow (xcode-27, Node 22, QA + unsigned IPA)
├── android/                          # Kotlin Android shell (no INTERNET permission)
│   └── app/src/main/
│       ├── AndroidManifest.xml
│       └── java/com/localfacestudio/app/MainActivity.kt
├── docs/
│   └── FEATURE_SPEC.md               # Clean-room Round 1 & Round 2 feature specification
├── ios/                              # Zero-pod Swift 5 / Xcode 14.2+ iOS shell
│   ├── LocalFaceStudio.xcodeproj/
│   └── LocalFaceStudio/
│       ├── AppDelegate.swift
│       ├── Info.plist
│       ├── SceneDelegate.swift
│       └── ViewController.swift
├── scripts/
│   ├── build-ipa.mjs                 # Builds unsigned arm64 Release .ipa in build/
│   ├── generate-samples.mjs          # Generates bundled offline portrait samples
│   ├── privacy-audit.mjs             # Static zero-network & zero-telemetry gate
│   └── sync-mobile.mjs               # Copies dist/ into iOS & Android www assets
├── src/
│   ├── __tests__/                    # 9 Vitest unit & React Testing Library suites
│   ├── assets/samples/               # 4 bundled offline sample portraits
│   ├── bridge/nativeBridge.ts        # Unified iOS / Android / Web native bridge
│   ├── collage/                      # 15-template collage layouts & canvas renderer
│   ├── components/                   # HomeScreen, PhotoEditor, CollageEditor, panels
│   ├── engine/                       # Filters, portrait/retouch, heal, liquify, hair,
│   │                                 # PatchMatch inpaint + worker, WebGL2, viewport
│   ├── storage/projectStore.ts       # IndexedDB + localStorage persistence & migration
│   ├── styles/app.css                # Mobile dark-studio styling
│   ├── test/setup.ts                 # Vitest + jsdom Canvas2D polyfills
│   └── types/studio.ts               # Shared TypeScript interfaces & state normalizer
├── TESTING.md                        # Automated QA, Simulator & Airplane Mode guide
├── LICENSE                           # MIT License
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## Quick Start & Commands

```bash
# Install dependencies
npm install

# Start local Vite dev server
npm run dev

# Static checks, automated tests & privacy audit
npm run lint
npm run typecheck
npm test
npm run audit:privacy

# Production web build & mobile asset sync (iOS www + Android assets/www)
npm run build:ios
npm run build:android

# Build unsigned arm64 Release .ipa (build/LocalFaceStudio-unsigned.ipa)
npm run build:ipa
```

---

## Documentation & CI

- **Feature & Architecture Specification**: [`docs/FEATURE_SPEC.md`](docs/FEATURE_SPEC.md)
- **Testing, Simulator & Airplane Mode Device Guide**: [`TESTING.md`](TESTING.md)
- **iOS CI Workflow**: [`.github/workflows/ios-build.yml`](.github/workflows/ios-build.yml)

---

## License

Released under the **MIT License**. See [`LICENSE`](LICENSE) for details.
