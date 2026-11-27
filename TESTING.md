# Testing, Verification & Device Deployment Guide

Local Face Studio runs **100% on-device** with zero network requests, zero telemetry/analytics SDKs, and zero remote assets. All photo adjustments, categorized filters, offline face-region/landmark detection, portrait retouching/warps, collage rendering, and project persistence execute locally inside the app bundle.

---

## 1. Automated Tests, Lint, Typecheck & Local iOS 16.2 Simulator

### 1.1 Automated QA Checks (Node 22 + Vitest + ESLint 9 + TypeScript 5)

Run the full static and automated test suite from the project root:

```bash
npm run audit:privacy
npm run lint
npm run typecheck
npm test
```

What each suite verifies:
- `npm run audit:privacy` (`scripts/privacy-audit.mjs`): fails non-zero if `package.json` contains analytics/telemetry/network dependencies, if `src/`, `index.html`, `ios/`, `android/`, or `dist/` contain runtime `http://`/`https://` URLs or `fetch(`/`XMLHttpRequest`/`WebSocket`/`URLSession`/`NSURLConnection`, or if `AndroidManifest.xml` declares `android.permission.INTERNET`.
- `npm run lint` (`eslint.config.mjs`): ESLint 9 flat config across `src/`, `scripts/`, and test suites.
- `npm run typecheck`: strict TypeScript check (`tsc --noEmit`).
- `npm test` (`vitest.config.ts`):
  - `src/__tests__/pipeline.test.ts` — non-destructive adjustments, 4 filter categories + `0–100%` intensity blending, crop/rotate/flip/straighten, and immutable undo/redo history (including `MAX_BITMAP_SNAPSHOTS = 12` cap).
  - `src/__tests__/portrait.test.ts` — offline skin mask & landmark detection, skin smoothing, portrait glow/blush/eye brightening, background bokeh blur/dim, and expression/contour warps (`smileLift`, `eyeEnlarge`, `faceSlim`).
  - `src/__tests__/collage.test.ts` — 2–6 photo grid templates, `1:1` / `4:5` / `9:16` aspect ratios, border/spacing/corner radius geometry, per-cell pan/zoom/filter, and canvas export.
  - `src/__tests__/storage.test.ts` — local save, list, reopen, duplicate, and delete persistence across simulated reloads.
  - `src/__tests__/editor-ui.test.tsx` — interactive React UI tests for importing bundled sample portraits, applying filters + intensity sliders, press-and-hold Before/After preview, undo/redo, collage maker flows, and saving/restoring projects.
  - `src/__tests__/viewport-perf.test.ts` — Round 2 viewport transform clamping (`1.0x–8.0x`), pinch/double-tap zoom, `screenToImage`/`imageToScreen` round-trips, brush cursor scaling, rAF coalescing (`createPreviewScheduler`), 8-bit WebGL2/Canvas2D fallback (`WebGLPreviewRenderer`), `SmoothSlider` decoupled `onLiveChange`/`onCommit` & double-tap reset, and `normalizePhotoEditState`.
  - `src/__tests__/retouch-heal.test.ts` — Round 2 frequency-separation skin smoothing, wrinkle/under-eye softening, teeth whitening, eye brightening, matte/contour, manual refine strokes, and texture-preserving spot/stroke blemish healing (`feather` & `brushSize`).
  - `src/__tests__/reshape-hair.test.ts` — Round 2 48×48 UV liquify mesh (`push`, `slim`, `expand`, `restore`, `freeze` protection), `encodeWarpMeshToRgba8`, `applyWarpMeshToImageData`, offline hair mask + `encodeHairMaskToRgba8`, luminance-preserving hair recoloring, and volume warp.
  - `src/__tests__/inpaint.test.ts` — Round 2 brush/lasso/eraser mask rasterization, ruby overlay rendering, multi-scale PatchMatch inpainting on textured and gradient backgrounds, unmasked pixel preservation, iterative passes, cancellation, `ObjectRemoverPanel` UI + progress bar, and Round 1 -> Round 2 `projectStore.ts` migration.

### 1.2 Local macOS 12.7.6 / Xcode 14.2 / iOS 16.2 Simulator (`iPhone 14`)

1. Build the production web bundle and sync it into `ios/LocalFaceStudio/Resources/www/` (and Android assets):
   ```bash
   npm run build:ios
   ```
2. Build the native iOS shell for the iOS 16.2 Simulator (`iphoneos16.2` / `iphonesimulator16.2`, zero CocoaPods):
   ```bash
   xcodebuild \
     -project ios/LocalFaceStudio.xcodeproj \
     -scheme LocalFaceStudio \
     -sdk iphonesimulator16.2 \
     -destination 'platform=iOS Simulator,name=iPhone 14,OS=16.2' \
     -derivedDataPath /tmp/lfs-derived \
     CODE_SIGNING_ALLOWED=NO \
     build
   ```
3. Boot the `iPhone 14` (iOS 16.2) simulator, install, and launch (`com.localfacestudio.app`):
   ```bash
   xcrun simctl list devices available
   xcrun simctl boot "iPhone 14"
   open -a Simulator
   xcrun simctl install booted /tmp/lfs-derived/Build/Products/Debug-iphonesimulator/LocalFaceStudio.app
   xcrun simctl launch booted com.localfacestudio.app
   ```
4. Manual Simulator smoke checklist (`iPhone 14`, iOS 16.2):
   - Tap any bundled **Sample Portrait** (`Clara`, `Marcus`, `Hana`, `Mateo`) — works immediately without needing Photos permissions.
   - **Round 1 core tools**: Test **Filters**, **Portrait** (`Skin Smooth`, `Portrait Glow`, `Portrait Bokeh`, `Smile Lift`, `Eye Enlarge`, `Face Slim`), **Adjust**, **Crop**, **Hold Before** compare button, **Undo/Redo**, and **Save**.
   - **Round 2 Feature 1 (60 FPS Sliders & 8-bit WebGL2 Preview)**: Scrub `Filters` intensity and `Adjust` sliders continuously (`0.5` step precision); confirm smooth live GPU preview without scroll jitter and double-tap a slider track to reset to default.
   - **Round 2 Feature 2 (Zoom & Pan Viewport)**: Test `+` / `-` / `Fit` buttons (`zoom-in-btn`, `zoom-out-btn`, `zoom-fit-btn`), Option-drag pinch or double-tap on the canvas to toggle `1.0x` Fit <-> `2.5x`, and pan across the zoomed photo.
   - **Round 2 Feature 3 (Retouch Suite)**: Open **Retouch** (`tab-retouch`) and test `Skin Smooth`, `Wrinkle Soften`, `Under-Eye Lift`, `Teeth Whiten`, `Eye Brighten`, `Matte De-Shine`, `Soft Contour`, plus the manual `Refine` brush (`Teeth` / `Eyes` / `Wrinkles`).
   - **Round 2 Feature 4 (Spot / Line Heal + Loupe)**: Open **Heal** (`tab-heal`), tap a skin blemish in `Spot` mode and drag across a line in `Line` mode; confirm the circular **Magnifier Loupe** (`heal-magnifier-loupe`) appears offset above the pointer and blends surrounding skin grain cleanly.
   - **Round 2 Feature 5 (Reshape Liquify + Freeze)**: Open **Reshape** (`tab-reshape`), paint `Freeze` over background edges (confirm cyan `reshape-freeze-overlay`), then drag `Push` / `Slim` / `Expand` / `Restore` next to the frozen zone and verify frozen background stays straight.
   - **Round 2 Feature 6 (Offline Hair Studio)**: Open **Hair** (`tab-hair`), switch hair colors (`Blonde`, `Auburn`, `Rose Pastel`), adjust `Intensity`, `Shine`, `Volume`, `Flyaway Smooth`, and refine mask edges with `Add` / `Erase`.
   - **Round 2 Feature 7 (People & Object Remover)**: Open **Remove** (`tab-remover`), paint over a region with `Brush` or `Lasso / Fill`, trim with `Mask Eraser`, tap **Remove Object**, verify live progress bar + **Cancel** responsiveness (and run a second iterative `Pass`), then test **Reset Removed Layer**.
   - **Collage & Migration**: Create a **New Collage**, choose a 2–6 photo template and `1:1`/`4:5`/`9:16` ratio, populate cells with samples, adjust Border/Spacing/Radius, Save, return Home, and relaunch the Simulator app to verify Round 1 + Round 2 persistence.

---

## 2. Verifying Zero Network Traffic

1. **Automated Privacy Audit**:
   ```bash
   npm run build:ios && npm run audit:privacy
   ```
2. **Independent Static Source & Bundle Check**:
   Confirm zero runtime `http://`/`https://` URLs, zero network APIs, and zero `INTERNET` permissions:
   ```bash
   grep -rnE "fetch\(|XMLHttpRequest|WebSocket|URLSession|NSURLConnection|android\.permission\.INTERNET" src index.html ios android
   grep -rnE "http://|https://" src index.html ios/LocalFaceStudio/*.swift android/app/src/main/java
   ```
   *(Expected: `app://localhost/` custom scheme in `WKURLSchemeHandler`, plus standard Apple DTD in `Info.plist` and Android XML `xmlns` in `AndroidManifest.xml`, and `<!-- Explicitly NO android.permission.INTERNET ... -->` comment only — zero runtime network calls or external URLs.)*
3. **Airplane Mode Functional Test**:
   - Enable **Airplane Mode** (and disable Wi-Fi + Cellular) on your **iPhone 12 (iOS 26.x)** and **iPhone 15 (iOS 27.x)**, or disconnect macOS networking while running the **iOS 16.2 Simulator (`iPhone 14`)**.
   - Launch Local Face Studio and exercise **all 7 Round 2 features** end-to-end offline:
     1. **60 FPS Sliders & 8-bit WebGL2 Preview**: Rapidly scrub `Adjust` / `Filters` sliders and verify smooth real-time preview + full-resolution **Export** to Photos.
     2. **Zoom & Pan Viewport**: Pinch-zoom to `4x–8x`, two-finger pan, double-tap `Fit <-> 2.5x`, and draw a stroke while zoomed in.
     3. **Dedicated Retouch Suite**: Apply `Skin Smooth`, `Wrinkle Soften`, `Under-Eye Lift`, `Teeth Whiten`, `Eye Brighten`, `Matte De-Shine`, `Soft Contour`, and `Refine` strokes.
     4. **Spot / Line Heal + Magnifier Loupe**: Heal spots and wrinkle lines zoomed in; confirm the circular loupe renders cleanly with zero network requests.
     5. **Reshape Liquify + Freeze Mask**: Paint a cyan `Freeze` zone, warp nearby contours (`Push` / `Slim` / `Expand` / `Restore`), and confirm frozen areas stay rigid.
     6. **Offline Hair Studio**: Apply hair color presets (`Blonde`, `Auburn`, `Silver`, `Rose Pastel`), adjust `Volume` / `Flyaway Smooth`, and refine edges with `Add` / `Erase`.
     7. **People & Object Remover (Inline Web Worker Inpainting)**: Paint a `Brush` or `Lasso / Fill` ruby mask, run **Remove Object** (confirm `inpaint.worker.ts` runs cleanly under `app://localhost/` with live progress bar, **Cancel** works mid-pass, and **Pass 2** refinement succeeds), then **Save** and **Export** in Airplane Mode with zero errors or stalls.
4. **Local Network Monitor Check on macOS**:
   - **Live socket monitor (`nettop`)**: while Local Face Studio is running in Simulator, run:
     ```bash
     nettop -p "$(pgrep -f LocalFaceStudio)" -m tcp -m udp
     ```
     Confirm `0` bytes in/out and zero outbound TCP/UDP connections.
   - **Network Link Conditioner (Xcode Additional Tools)**: enable the **100% Loss** profile and verify the app operates identically with zero failed requests or stalls.
   - **Local HTTP/HTTPS Proxy (Proxyman or Charles Proxy)**: configure macOS/Simulator proxy to Proxyman/Charles and inspect traffic while editing, detecting faces, saving, and exporting — confirm **0 requests** appear for Local Face Studio (`WKNavigationDelegate` in `ViewController.swift` also explicitly cancels any `http://`/`https://` navigation).

---

## 3. Deploying & Verifying on Physical Devices (iPhone 12 / iOS 26.x and iPhone 15 / iOS 27.x)

### Why Xcode 14.2 Cannot USB-Debug iOS 17+ / iOS 26.x / iOS 27.x Directly
macOS 12.7.6 Monterey supports at most **Xcode 14.2** (which ships the `iphoneos16.2` SDK and legacy DeviceSupport images). Starting with iOS 17 and continuing through **iOS 26.x** (iPhone 12) and **iOS 27.x** (iPhone 15), Apple replaced legacy USB Developer Disk Image mounting with CoreDevice, which requires Xcode 15+ on macOS Ventura/Sonoma or newer. Attempting to Run directly via USB from Xcode 14.2 onto an **iPhone 12 (iOS 26.x)** or **iPhone 15 (iOS 27.x)** fails with an unsupported OS version / missing device support error.

Because `ios/LocalFaceStudio.xcodeproj` targets **`IPHONEOS_DEPLOYMENT_TARGET = 15.0`** (`arm64`, zero CocoaPods, zero remote SPM dependencies), the compiled app binary is forward-compatible across **iOS 15.0 through iOS 26.x / 27.x**. You have **two supported paths** to install on both **iPhone 12 (iOS 26.x)** and **iPhone 15 (iOS 27.x)**:

### Option A: Build `build/LocalFaceStudio-unsigned.ipa` Locally with Xcode 14.2 and Sideload via Sideloadly or AltStore

1. Run the single-command IPA build script from the project root:
   ```bash
   npm run build:ipa
   ```
   Under the hood, `npm run build:ipa` runs `npm run build:ios`, archives an unsigned Release `iphoneos` (`arm64`) `.xcarchive` with Xcode 14.2, and packages `Payload/LocalFaceStudio.app` into `build/LocalFaceStudio-unsigned.ipa`:
   ```bash
   npm run build:ios
   xcodebuild \
     -project ios/LocalFaceStudio.xcodeproj \
     -scheme LocalFaceStudio \
     -configuration Release \
     -sdk iphoneos \
     -archivePath build/LocalFaceStudio.xcarchive \
     CODE_SIGNING_ALLOWED=NO \
     CODE_SIGNING_REQUIRED=NO \
     CODE_SIGN_IDENTITY="" \
     archive
   mkdir -p build/Payload
   rm -rf build/Payload/LocalFaceStudio.app
   cp -R build/LocalFaceStudio.xcarchive/Products/Applications/LocalFaceStudio.app build/Payload/
   (cd build && zip -r -y LocalFaceStudio-unsigned.ipa Payload)
   ```
   *(Alternatively, in Xcode 14.2 GUI, select **Any iOS Device (arm64)** -> **Product -> Archive** with your Apple Developer Team selected in Signing & Capabilities, then Export -> Development / Ad Hoc `.ipa`.)*
2. Install `build/LocalFaceStudio-unsigned.ipa` onto your **iPhone 12 (iOS 26.x)** and **iPhone 15 (iOS 27.x)** over USB/Wi-Fi using **Sideloadly** or **AltStore**:
   - **Sideloadly**: Connect your iPhone via USB, open Sideloadly on macOS 12.7.6, drop `build/LocalFaceStudio-unsigned.ipa`, enter your Apple ID (Sideloadly generates a free 7-day personal provisioning profile or uses your paid Developer account), and click **Start**.
   - **AltStore / AltServer**: Install AltServer on macOS 12.7.6, install AltStore onto your iPhone, then open `LocalFaceStudio-unsigned.ipa` in AltStore on-device to sign and install (supports automatic Wi-Fi refresh every 7 days).
3. On each device (**iPhone 12 / iOS 26.x** and **iPhone 15 / iOS 27.x**), enable Developer Mode if prompted (`Settings -> Privacy & Security -> Developer Mode`), trust your Apple ID certificate (`Settings -> General -> VPN & Device Management`), and launch **Local Face Studio**.

### Option B: Build via GitHub Actions CI (`.github/workflows/ios-build.yml`, `runs-on: xcode-27`)

This repository includes [`.github/workflows/ios-build.yml`](.github/workflows/ios-build.yml), configured with `runs-on: xcode-27` and Node 22. Because `ios/LocalFaceStudio.xcodeproj` sets `IPHONEOS_DEPLOYMENT_TARGET = 15.0`, the resulting `.ipa` is compatible with both **iPhone 12 (iOS 26.x)** and **iPhone 15 (iOS 27.x)**:

1. Push to `main` (or trigger **iOS Build & QA** manually via GitHub Actions **Run workflow**).
2. The `xcode-27` runner executes:
   - `npm ci`
   - `npm run audit:privacy`
   - `npm run lint`
   - `npm run typecheck`
   - `npm test`
   - `npm run build:ios`
   - `npm run audit:privacy` (re-verifying `dist/` and synced `ios/LocalFaceStudio/Resources/www/`)
   - `xcodebuild ... -sdk iphoneos -archivePath "${{ runner.temp }}/LocalFaceStudio.xcarchive" CODE_SIGNING_ALLOWED=NO ... archive`
   - Packages `build/LocalFaceStudio-unsigned.ipa` (`Payload/LocalFaceStudio.app`) and uploads the artifact `LocalFaceStudio-unsigned-ipa`.
3. Deployment from the CI artifact:
   - **Sideloading**: Download `LocalFaceStudio-unsigned-ipa` (`LocalFaceStudio-unsigned.ipa`) from the GitHub Actions run summary and install onto your **iPhone 12 (iOS 26.x)** and **iPhone 15 (iOS 27.x)** via **Sideloadly** or **AltStore** as described in Option A.
   - **TestFlight / App Store Connect**: Add Apple Distribution certificate + App Store provisioning profile secrets to GitHub Actions, set `CODE_SIGNING_ALLOWED=YES` with `-exportArchive -exportOptionsPlist ExportOptions.plist`, and upload the signed `.ipa` with `xcrun altool` / `xcrun notarytool` / App Store Connect API key (`fastlane pilot` or `transporter`).

### Physical Device Airplane Mode Verification Checklist (iPhone 12 / iOS 26.x & iPhone 15 / iOS 27.x)
Run this checklist on both devices with **Airplane Mode ON** and **Wi-Fi OFF**:
1. **Import & Apple Vision Person Segmentation**: Import a real portrait from Photos (and test a bundled Sample Portrait); verify native `Vision` landmarks and `personMaskDataUrl` align Retouch and Hair masks cleanly.
2. **Smooth 60 FPS / 120Hz ProMotion Sliders & 8-bit WebGL2**: Scrub `Filters` and `Adjust` sliders continuously (`SmoothSlider`); verify zero WKWebView scroll interference, smooth live rendering, double-tap slider reset, and full-res **Export** to Photos.
3. **Zoom & Pan**: Two-finger pinch (`1.0x–8.0x`, without triggering native WKWebView page zoom), two-finger pan, double-tap `Fit <-> 2.5x`, and single-finger drawing while zoomed in.
4. **Retouch & Spot/Line Heal**: Test all 7 Retouch tools + manual Refine strokes, then zoom in under **Heal** and verify the **Magnifier Loupe** tracks smoothly above the finger during Spot & Line blemish removal.
5. **Reshape Liquify + Freeze**: Paint cyan **Freeze** over straight doorframe/wall lines, apply `Slim` / `Push` / `Expand` / `Restore`, and verify frozen background edges stay straight.
6. **Offline Hair Studio**: Recolor hair (`Blonde`, `Auburn`, `Silver`, `Rose Pastel`), adjust `Volume` / `Flyaway Smooth`, and refine edges with `Add` / `Erase`.
7. **People & Object Remover**: Paint a `Brush` or `Lasso / Fill` ruby mask over a background person/object, tap **Remove Object**, verify the inline Web Worker completes inside `app://localhost/` with live progress bar (test **Cancel** and iterative **Pass 2**), then **Save** and relaunch the app to confirm Round 2 project state restores cleanly.

---

## 4. Running on an Android Emulator & Physical Android Device

The same React/TypeScript web bundle powers the offline Android Kotlin shell in `android/` (`WebViewAssetLoader` serving `android/app/src/main/assets/www/` with **no** `android.permission.INTERNET` in `AndroidManifest.xml`).

### 4.1 Prerequisites
- **Temurin JDK 21** (with Gradle `compileOptions` / `kotlinOptions` targeting JVM 17)
- **Android SDK** (`compileSdk 34`, `minSdk 24`, `targetSdk 34`) & `adb` in `PATH` (`$ANDROID_HOME/platform-tools`)

### 4.2 Build & Install APK
1. Build the web app and sync `dist/` into `android/app/src/main/assets/www/`:
   ```bash
   npm run build:android
   ```
2. Compile the debug APK via Gradle:
   ```bash
   cd android
   ./gradlew assembleDebug
   ```
   Output APK: `android/app/build/outputs/apk/debug/app-debug.apk`.
3. Launch an Android Emulator or connect a physical Android device (with **USB Debugging** enabled in Developer Options):
   ```bash
   # Check connected devices / running emulators
   adb devices

   # Optional: start an AVD if none is running
   emulator -list-avds
   emulator -avd <your_avd_name> &
   adb wait-for-device
   ```
4. Install and launch **Local Face Studio** (`com.localfacestudio.app`):
   ```bash
   adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   adb shell am start -n com.localfacestudio.app/.MainActivity
   ```
5. Verify zero network permission on the installed APK:
   ```bash
   adb shell dumpsys package com.localfacestudio.app | grep -i permission
   ```
   Confirm `android.permission.INTERNET` is **absent**.
