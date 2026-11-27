# Local Face Studio — Clean-Room Feature & UX Specification

> **Clean-Room & Privacy Notice**: This specification defines clean-room UX and feature parity for **photo and collage editing only**, grounded in static inspection of `io.faceapp.apk` (v14.0.1, `versionCode 22544`) via REA (`jadx-headless-mcp 0.7.1`, 11,045 classes, 2,765 resources). No proprietary code, ML weights, assets, or backend endpoints are copied. **All video features, cloud/server APIs, billing, and analytics/telemetry are explicitly excluded.**

---

## 1. Architectural & Privacy Guarantees

1. **100% Offline Processing**: Every photo adjustment, filter preset, portrait region/landmark detection, skin/lighting/bokeh/warp effect, collage composition, and project persistence runs locally on-device using Canvas2D/WebGL2 + IndexedDB/`localStorage`, optionally assisted by on-device native bridges (`WKWebView` + `Vision`/`Photos`/`UIKit` on iOS; `WebViewAssetLoader` + `@JavascriptInterface` on Android).
2. **Zero Network Traffic**:
   - No `http://` or `https://` runtime URLs, no `fetch()`, `XMLHttpRequest`, `WebSocket`, `URLSession`, or `android.permission.INTERNET`.
   - System fonts and inline SVGs only (inline SVGs omit `xmlns` URIs).
   - Bundled offline sample portraits included so all workflows work immediately in browsers, Android emulators, and the iOS Simulator without network or photo permissions.
3. **Non-Destructive Edit Pipeline**: The original source image is never mutated; edits are stored as structured parameters applied in a deterministic pipeline (`Crop/Rotate -> Portrait Effects -> Adjustments -> Filter Preset Blend`) with immutable undo/redo history.

---

## 2. Screen Flow & Navigation

*(Grounded in `MainActivity`, `SharingLaunchActivity`, `io.faceapp.ui.media_picker.collections.*`, `io.faceapp.feature.gallery.ui.*`, and `io.faceapp.ui.image_editor.*`)*

### 2.1 Home / Import Screen (`home`)
- **Header**: App title (`Local Face Studio`), offline-ready status indicator, and quick **New Collage** action.
- **Import Source Bar** *(mirrors `SourceButtonItemView`)*:
  - **Photo Library**: Opens native `PHPickerViewController` (iOS), Android photo picker, or `<input type="file" accept="image/*">` (Web).
  - **Camera**: Opens native `UIImagePickerController` (iOS), Android camera capture, or Web file/camera capture fallback.
  - **New Collage**: Launches the Collage Maker screen with a default 2-photo or 4-photo template.
- **Sample Portraits Strip** *(mirrors `DemoPhotosItemView` / `DemoPhotosSubItemView`)*:
  - Displays 4 bundled offline portrait samples (`sample-1` through `sample-4`) as quick-launch thumbnails. Tapping any sample immediately opens it in the Photo Editor.
- **Saved Projects Gallery** *(mirrors `LastEditedMediaItemView` / `LastEditedSubItemView` / `LastEditedEmptyItemView`)*:
  - Local persistent grid of saved `photo` and `collage` projects ordered by `updatedAt` descending.
  - Each card shows thumbnail preview, project name, type badge (`Photo` / `Collage`), last modified timestamp, and actions: **Open**, **Duplicate**, **Delete**.
  - Displays a clean empty-state prompt when no saved projects exist yet.

### 2.2 Photo Editor Screen (`photo-editor`)
- **Top Toolbar**:
  - **Back**: Returns to Home (prompts or auto-saves dirty state).
  - **Undo / Redo**: Steps through immutable edit history snapshots.
  - **Save Project**: Persists non-destructive edit state + thumbnail to `projectStore`.
  - **Export**: Renders full-resolution output and saves to device Photos / downloads locally.
- **Central Viewport** *(mirrors `RendererViewportView`, `ZoomableContentView`, `BeforeAfterView`)*:
  - Displays the live non-destructive canvas render centered in dark studio framing (`#0b0d11`).
  - Supports pinch/wheel zoom & pan reset, plus **Before/After Comparison Controls** (Section 3).
- **Bottom Tool Sheet** *(mirrors `ToolsBottomSheet`, `RootToolsRecyclerView`, `FiltersRecyclerView`, `ApplyCancelView`)*:
  - **Root Category Tabs**: `Filters`, `Portrait`, `Adjust`, `Crop`.
  - **Sub-Category / Tool Strip**: Horizontal scrollable list of presets or tools in the active category.
  - **Active Parameter Slider**: Precision range slider (`CustomSeekBar` / `ValueRangeView` pattern) with live numeric value readout, reset-to-default control, and optional **Apply / Cancel** confirmation for modal/sub-tool edits (or immediate non-destructive commit with undo step).

### 2.3 Collage Maker Screen (`collage-editor`)
*(Clean-room multi-photo extension of `before_after_saver.duo` layout UX)*
- **Top Toolbar**: Back, Reset Layout/Edits, Save Collage Project, Export Full-Res PNG/JPEG.
- **Collage Canvas Viewport**:
  - Live interactive preview honoring selected aspect ratio, outer border, inner spacing, corner radius, and background color.
  - Tapping a cell selects it (highlighted border); empty cells show a `+ Add Photo` affordance.
  - Dragging inside a selected cell pans the photo; pinch or zoom slider scales it.
- **Bottom Collage Controls** (tabbed):
  - **Layouts**: Photo count filter (`2`, `3`, `4`, `5`, `6`) + visual grid template thumbnails.
  - **Canvas / Style**: Aspect Ratio (`1:1`, `4:5`, `9:16`), Outer Border (`0–48px`), Inner Spacing (`0–48px`), Corner Radius (`0–48px`), Background Color swatches.
  - **Cell**: Replace Photo (`Library` / `Camera` / `Samples`), Zoom (`1.0x–3.0x`), Pan X/Y reset, Per-Cell Filter Preset + Intensity (`0–100%`), Swap with Cell, Clear Cell.

---

## 3. Before / After Comparison Controls

*(Grounded in `BeforeAfterView` and `before_after_saver.duo.item.DragHandle`)*

1. **Press-and-Hold Preview** *(Primary)*:
   - Dedicated Compare button (`data-testid="before-after-hold"`) in the editor viewport overlay.
   - Pressing (`pointerdown` / `mousedown` / `touchstart`) switches the viewport immediately to render the unedited original image and displays an `"Original"` pill indicator.
   - Releasing (`pointerup` / `pointerleave` / `pointercancel` / `mouseup` / `touchend`) restores the edited render immediately.
2. **Accessible Lock Toggle**:
   - Companion toggle or click-lock control (`aria-pressed`, `data-testid="before-after-toggle"`) allowing keyboard users, screen readers, and automated UI tests to toggle Before/After state without holding a pointer.
3. **Split-Screen Slider** *(Optional / Duo DragHandle pattern)*:
   - Toggleable vertical split divider (`splitPosition`: `0–100%`, default `50%`) showing Original on the left and Edited on the right with a draggable handle.

---

## 4. Photo Editor Tool Categories & Behavior

### 4.1 Filter Presets (`filters` — `filter_tool`)
*(Mirrors `FilterOptionBarView`: single-tap preset selection + 0–100% intensity slider + Clear/Original option)*

- **Intensity Slider**: `0` to `100` (integer percentage). Selecting a preset sets intensity to `80` by default (unless already customized). Setting intensity to `0` or choosing `Original` produces an un-filtered pass-through.
- **Categories & Presets**:

| Category | Preset ID | Display Name | Visual Character |
| :--- | :--- | :--- | :--- |
| **Natural** | `original` | Original | No filter (0% pass-through) |
| **Natural** | `warm-glow` | Warm Glow | Subtle golden highlights, soft midtone warmth |
| **Natural** | `crisp-daylight` | Crisp Daylight | Clean contrast, neutral-cool clarity boost |
| **Natural** | `soft-matte` | Soft Matte | Lifted blacks, gentle highlight roll-off |
| **Natural** | `golden-hour` | Golden Hour | Warm amber highlights, soft sunset skin tone |
| **Portrait** | `studio-clean` | Studio Clean | Balanced skin luminosity, crisp neutral shadows |
| **Portrait** | `porcelain` | Porcelain | Cool-bright skin tone, reduced red cast |
| **Portrait** | `peach-bloom` | Peach Bloom | Warm peach midtones, gentle facial radiance |
| **Portrait** | `editorial` | Editorial | High-definition contrast, desaturated greens |
| **Film** | `kodak-warm` | Kodak Warm | Classic warm film curve, rich reds/ambers |
| **Film** | `fuji-cool` | Fuji Cool | Cool cyan shadows, natural foliage & skin |
| **Film** | `vintage-90s` | Vintage 90s | Slight warm cast, faded shadows, gentle grain feel |
| **Film** | `cine-teal` | Cine Teal | Teal shadows, warm skin-tone highlights |
| **Mono** | `classic-mono` | Classic B&W | Balanced luminance monochrome |
| **Mono** | `noir` | Noir | Deep blacks, bright specular contrast B&W |
| **Mono** | `silver-soft` | Silver Soft | Low-contrast silvery monochrome |
| **Mono** | `warm-sepia` | Warm Sepia | Soft monochrome with warm sepia split-tone |

### 4.2 Portrait & Face Effects (`portrait` — `background_tool`, `lens_blur_tool`, `reshape_tool`)
*(All effects run 100% offline using on-device face-region/landmark detection: pure JS skin-tone & facial-proportion region detector, optionally upgraded with native Apple `Vision` landmarks via `nativeBridge.detectFaceLandmarks`)*

Every portrait tool uses an intensity slider (`0–100`, default `0`, except bidirectional controls noted below). When no explicit landmarks are returned by native Vision, the pure JS detector infers face center, oval bounds, skin mask, eye centers, and mouth center from image geometry and skin-chrominance clustering.

| Sub-Group | Tool ID | Display Name | Range (Default) | Clean-Room On-Device Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Skin** | `skinSmooth` | Skin Smooth | `0–100` (`0`) | Edge-preserving surface/bilateral blur masked to detected skin/face region, keeping eyes, brows, and lips sharp. |
| **Skin** | `blemishSoften` | Soften Texture | `0–100` (`0`) | High-frequency skin texture smoothing within facial skin mask without blurring hair/background. |
| **Lighting** | `portraitGlow` | Portrait Glow | `0–100` (`0`) | Radial soft key-light illumination centered on the face (`LightSourceView` pattern) + gentle warmth. |
| **Lighting** | `rosyBlush` | Cheek Blush | `0–100` (`0`) | Warm coral/rose tint & saturation lift localized to left/right cheek landmark regions. |
| **Lighting** | `eyeBrighten` | Eye & Smile Bright | `0–100` (`0`) | Local luminance + micro-contrast boost over detected eye and smile regions. |
| **Background** | `backgroundBlur` | Portrait Bokeh | `0–100` (`0`) | Depth-style Gaussian/bokeh blur applied outside the soft elliptical/person-segmented face-and-torso mask (`RadialControlView` pattern). |
| **Background** | `backgroundDim` | Studio Backdrop | `0–100` (`0`) | Smoothly dims/vignettes background outside the subject mask to emphasize the portrait (`ColorView` pattern). |
| **Expression / Warp** | `smileLift` | Smile Lift | `0–100` (`0`) | Playful local displacement warp lifting outer mouth/lip corners upward (`reshape_tool`). |
| **Expression / Warp** | `eyeEnlarge` | Eye Enlarge | `0–100` (`0`) | Subtle-to-playful local radial magnification centered on left and right eye landmarks (`EnlargeMarkView` pattern). |
| **Expression / Warp** | `faceSlim` | Face Slim | `0–100` (`0`) | Gentle horizontal inward contour warp along lower cheek / jawline edges (`SlimMarkView` / `WidthMarkView` pattern). |
| **Action** | *(reset)* | Restore Face | Button | Resets all portrait/warp tools back to `0` (`ReshapeRestoreMarkView` pattern) without clearing filters/adjustments. |

### 4.3 Color & Tone Adjustments (`adjust` — `adjustments_tool`, `curves_tool`)
*(Mirrors `ArcValueView` + optional live `HistogramView`)*

| Adjustment Key | Label | Min | Max | Default | Behavior |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `exposure` | Exposure | `-100` | `+100` | `0` | Global EV-style brightness scaling |
| `contrast` | Contrast | `-100` | `+100` | `0` | Midtone S-curve contrast expansion/compression |
| `saturation` | Saturation | `-100` | `+100` | `0` | HSL/luminance-preserving chroma scaling |
| `warmth` | Warmth | `-100` | `+100` | `0` | Red/Blue temperature channel balance |
| `highlights` | Highlights | `-100` | `+100` | `0` | Upper-tonal recovery / boost |
| `shadows` | Shadows | `-100` | `+100` | `0` | Lower-tonal lift / deepen |
| `sharpen` | Sharpen | `0` | `100` | `0` | 3×3 unsharp-mask detail enhancement |
| `vignette` | Vignette | `0` | `100` | `0` | Smooth radial edge darkening |
| `fade` | Matte Fade | `0` | `100` | `0` | Lifted black-point tone curve (`curves_tool` pattern) |

### 4.4 Crop & Orientation (`crop` — `crop_tool`)
*(Mirrors `CropContentView`, `CropOrientationView`, `CropTypeView`)*
- **Aspect Ratio Presets**: `free`, `original`, `1:1`, `4:5`, `3:4`, `16:9`, `9:16`.
- **90° Rotation**: `0 | 90 | 180 | 270` degrees via Rotate Left (`-90°`) / Rotate Right (`+90°`) buttons.
- **Flip**: `flipHorizontal: boolean`, `flipVertical: boolean`.
- **Straighten**: `-45` to `+45` degrees (default `0`).
- **Crop Rect**: Normalized `{ x, y, width, height }` in `[0, 1]` relative to oriented image bounds.

---

## 5. Collage Layout Templates & Specification

### 5.1 Supported Aspect Ratios
| ID | Label | Ratio (`w:h`) | Default Export Resolution |
| :--- | :--- | :---: | :---: |
| `1:1` | Square | `1 : 1` | `1200 × 1200` |
| `4:5` | Portrait | `4 : 5` | `1080 × 1350` |
| `9:16` | Story | `9 : 16` | `1080 × 1920` |

### 5.2 Frame & Spacing Parameters
- `borderWidth`: `0–48` px (outer margin around the collage grid; default `12`)
- `cellSpacing`: `0–48` px (inner gutter between adjacent cells; default `8`)
- `cornerRadius`: `0–48` px (rounded clip radius applied to each cell; default `12`)
- `backgroundColor`: Hex color string (default `#0f1115`; preset swatches include `#0f1115`, `#ffffff`, `#f4efe9`, `#1f2430`, `#d8cfc4`, `#2b1f26`).

### 5.3 Normalized Template Registry (2 to 6 Photos)
Each template defines `id`, `name`, `photoCount` (`2 | 3 | 4 | 5 | 6`), and `cells` as normalized rectangles `{ id, x, y, w, h }` in `[0, 1] × [0, 1]` covering the inner frame area before border/spacing insets are computed:

| Count | Template ID | Name | Cell Rects `(x, y, w, h)` |
| :---: | :--- | :--- | :--- |
| **2** | `2-vertical` | Side by Side | `(0, 0, 0.5, 1)`, `(0.5, 0, 0.5, 1)` |
| **2** | `2-horizontal` | Top & Bottom | `(0, 0, 1, 0.5)`, `(0, 0.5, 1, 0.5)` |
| **2** | `2-hero-left` | Feature Left | `(0, 0, 0.62, 1)`, `(0.62, 0, 0.38, 1)` |
| **3** | `3-cols` | Three Columns | `(0, 0, 1/3, 1)`, `(1/3, 0, 1/3, 1)`, `(2/3, 0, 1/3, 1)` |
| **3** | `3-hero-top` | Hero Top | `(0, 0, 1, 0.55)`, `(0, 0.55, 0.5, 0.45)`, `(0.5, 0.55, 0.5, 0.45)` |
| **3** | `3-hero-left` | Hero Left | `(0, 0, 0.55, 1)`, `(0.55, 0, 0.45, 0.5)`, `(0.55, 0.5, 0.45, 0.5)` |
| **4** | `4-grid` | Classic 2×2 | `(0, 0, 0.5, 0.5)`, `(0.5, 0, 0.5, 0.5)`, `(0, 0.5, 0.5, 0.5)`, `(0.5, 0.5, 0.5, 0.5)` |
| **4** | `4-hero-top` | Story Header | `(0, 0, 1, 0.55)`, `(0, 0.55, 1/3, 0.45)`, `(1/3, 0.55, 1/3, 0.45)`, `(2/3, 0.55, 1/3, 0.45)` |
| **4** | `4-hero-left` | Sidebar Trio | `(0, 0, 0.58, 1)`, `(0.58, 0, 0.42, 1/3)`, `(0.58, 1/3, 0.42, 1/3)`, `(0.58, 2/3, 0.42, 1/3)` |
| **5** | `5-bento-top` | Two Over Three | `(0, 0, 0.5, 0.5)`, `(0.5, 0, 0.5, 0.5)`, `(0, 0.5, 1/3, 0.5)`, `(1/3, 0.5, 1/3, 0.5)`, `(2/3, 0.5, 1/3, 0.5)` |
| **5** | `5-hero-left` | Hero + 2×2 | `(0, 0, 0.5, 1)`, `(0.5, 0, 0.25, 0.5)`, `(0.75, 0, 0.25, 0.5)`, `(0.5, 0.5, 0.25, 0.5)`, `(0.75, 0.5, 0.25, 0.5)` |
| **5** | `5-center-stage` | Center Focus | `(0, 0, 0.28, 0.5)`, `(0, 0.5, 0.28, 0.5)`, `(0.28, 0, 0.44, 1)`, `(0.72, 0, 0.28, 0.5)`, `(0.72, 0.5, 0.28, 0.5)` |
| **6** | `6-grid-2x3` | Grid 2×3 | 2 columns × 3 rows equal cells |
| **6** | `6-grid-3x2` | Grid 3×2 | 3 columns × 2 rows equal cells |
| **6** | `6-hero-bento` | Bento Showcase | `(0, 0, 2/3, 2/3)`, `(2/3, 0, 1/3, 1/3)`, `(2/3, 1/3, 1/3, 1/3)`, `(0, 2/3, 1/3, 1/3)`, `(1/3, 2/3, 1/3, 1/3)`, `(2/3, 2/3, 1/3, 1/3)` |

### 5.4 Per-Cell Controls & Geometry Calculation
- **Inset Calculation**: Given canvas dimensions `(W, H)`, `border = borderWidth`, and `gap = cellSpacing`:
  - Inner content box starts at `(border, border)` with size `(W - 2*border, H - 2*border)`.
  - Each normalized cell `(nx, ny, nw, nh)` maps to pixel coordinates inset by `gap / 2` on interior edges (i.e. edges touching `0` or `1` remain flush with the inner content box; shared interior edges get `gap / 2` on each side so total gap between adjacent cells equals `cellSpacing`).
- **Per-Cell State**:
  - `cellId: string`
  - `imageDataUrl: string | null`
  - `offsetX: number` (`-1.0` to `+1.0`, default `0`) — pan within cover-fitted frame
  - `offsetY: number` (`-1.0` to `+1.0`, default `0`) — pan within cover-fitted frame
  - `scale: number` (`1.0` to `3.0`, default `1.0`) — zoom multiplier over cover-fit scale
  - `filterId: FilterPresetId` (default `'original'`)
  - `filterIntensity: number` (`0–100`, default `80`)

---

## 6. Local Storage & Native Bridge Contracts

### 6.1 Project Persistence (`src/storage/projectStore.ts`)
- **Storage Backend**: IndexedDB (`local-face-studio-db`) with automatic `localStorage` fallback when IndexedDB is unavailable.
- **Record Types**:
  - `PhotoProject`: `id`, `kind: 'photo'`, `name`, `createdAt`, `updatedAt`, `thumbnailDataUrl`, `sourceImageDataUrl`, `editState` (filter, portrait, adjustments, crop, landmarks).
  - `CollageProject`: `id`, `kind: 'collage'`, `name`, `createdAt`, `updatedAt`, `thumbnailDataUrl`, `templateId`, `aspectRatio`, `borderWidth`, `cellSpacing`, `cornerRadius`, `backgroundColor`, `cells[]`.
- **Operations**: `listProjects()`, `getProject(id)`, `saveProject(project)`, `duplicateProject(id)`, `deleteProject(id)`.

### 6.2 Native Bridge (`src/bridge/nativeBridge.ts`)
Unified cross-platform API wrapping iOS `window.webkit.messageHandlers.localFaceNative`, Android `window.AndroidBridge`, and Web fallbacks:
- `pickPhoto(): Promise<string | null>` — returns local data URL / base64 image.
- `capturePhoto(): Promise<string | null>` — captures camera photo as local data URL.
- `saveImage(dataUrl: string, filename?: string): Promise<boolean>` — saves exported PNG/JPEG to device Photos or triggers local download.
- `detectFaceLandmarks(dataUrl: string): Promise<FaceLandmarks | null>` — invokes on-device Apple `Vision` (`VNDetectFaceLandmarksRequest` + `VNGeneratePersonSegmentationRequest`) on iOS when available, returning normalized `{ bounds, leftEye, rightEye, nose, mouth, jawContour, personMaskDataUrl }`, or `null` so the pure JS detector handles fallback seamlessly.

---

## 7. Round 2 Upgrade Architecture & Feature Specification

All Round 2 features preserve 100% offline execution (zero `http://`/`https://` runtime URLs, zero network APIs, inline SVGs without `xmlns`), non-destructive edit state, WKWebView memory hygiene (`INTERACTIVE_PREVIEW_MAX_DIMENSION = 1080`, `MAX_BITMAP_SNAPSHOTS = 12` in `src/engine/history.ts`, `releaseCanvas()` cleanup), and backward-compatible Round 1 project migration via `normalizePhotoEditState(raw)` in `src/storage/projectStore.ts`.

### 7.1 Deterministic Edit Pipeline & 60 FPS GPU Preview (`src/engine/pipeline.ts`, `previewScheduler.ts`, `webglRenderer.ts`)
- **Full Deterministic Pipeline Order**:
  `Crop/Rotate -> Object Removal Layer -> Spot/Line Heal -> Liquify Warp Mesh -> Retouch Suite + Portrait Effects -> Hair Style Studio -> Adjustments -> Filter Preset`
- **Downscaled Interactive Preview vs. Full-Resolution Export**:
  - Interactive editing uses a downscaled working buffer (`INTERACTIVE_PREVIEW_MAX_DIMENSION = 1080`) with `createInteractivePipelineCache()` caching upstream stage outputs so tonal, filter, and shader uniform changes avoid redundant CPU pixel passes.
  - Full-resolution export (`renderEditPipelineToCanvas` without `maxDimension`) runs the full deterministic pipeline at native source resolution.
- **8-Bit RGBA WebGL2 GPU Preview (`src/engine/webglRenderer.ts`) & rAF Scheduler (`src/engine/previewScheduler.ts`)**:
  - `createPreviewScheduler()` coalesces rapid pointer/slider updates via `requestAnimationFrame` (max 1 render per animation frame).
  - `WebGLPreviewRenderer` uses strictly 8-bit RGBA textures (`gl.RGBA` + `gl.UNSIGNED_BYTE`; zero float textures, `texture3D`, or `isampler2D` for iOS WKWebView compatibility) to upload the working image, optional 8-bit RGBA UV warp displacement map (`encodeWarpMeshToRgba8`), and optional 8-bit hair mask (`encodeHairMaskToRgba8`), executing UV liquify warp, luminance-preserving hair tint/shine, retouch uniforms, tonal adjustments, and all 17 filter presets in a single GPU pass—with automatic Canvas2D fallback when WebGL2 is unavailable plus `dispose()` and `releaseCanvas(canvas)`.
- **Decoupled Continuous Sliders (`src/components/SmoothSlider.tsx`)**:
  - `onLiveChange` updates GPU uniforms and DOM value pills directly via refs on `pointermove` without full React tree re-renders, committing via `onCommit` (or `onChange`) on `pointerup`.
  - Continuous floating-point precision (`step = 0.5` default), 44px `touch-action: none` hit area, pointer capture, and double-tap reset to default.

### 7.2 Zoom & Pan Viewport (`src/engine/viewport.ts`, `src/components/EditorViewport.tsx`, `ios/LocalFaceStudio/ViewController.swift`)
- **Native Pinch Isolation**: `ViewController.swift` disables `webView.scrollView.pinchGestureRecognizer` and locks `minimumZoomScale = 1.0` / `maximumZoomScale = 1.0` so custom Pointer Event gestures handle zooming smoothly.
- **Viewport Math & Controls**:
  - `clampViewportTransform` bounds zoom `scale` to `[1.0, 8.0]` and constrains `(offsetX, offsetY)` within the fitted image frame.
  - Pinch-to-zoom (`computePinchTransform`) and two-finger pan via Pointer Events, double-tap toggle between `1.0x` Fit and `2.5x` anchored on the tap (`computeDoubleTapZoom`), plus `+` (`zoom-in-btn`), `-` (`zoom-out-btn`), `Fit` (`zoom-fit-btn`), and live zoom pill (`zoom-level-pill`).
  - `screenToImage` / `imageToScreen` map screen pointer events accurately to normalized `[0..1]` image coordinates for single-finger tool strokes, while `imageBrushRadiusToScreen` keeps the `brush-cursor-ring` scaled to zoom.

### 7.3 Dedicated Retouch Suite (`src/engine/portrait.ts`, `src/components/RetouchPanel.tsx`)
- **Tab / Panel**: `tab-retouch` / `data-testid="panel-retouch"`.
- **Sub-Tools (`RETOUCH_TOOLS` / `RetouchToolKey`)**:
  1. **Skin Smooth (`skinSmooth`)**: Frequency-separation / bilateral smoothing preserving skin grain within the facial skin mask.
  2. **Wrinkle & Under-Eye (`wrinkleSoften`, `underEyeLift`)**: Targeted line softening and shadow lift under eyes and nasolabial zones (landmark-guided plus manual `refineStrokes` `'wrinkles'`).
  3. **Teeth & Eyes (`teethWhiten`, `eyeBrighten`)**: Local brightening, clarity, and yellow-cast reduction guided by `FaceLandmarks` plus manual `refineStrokes` (`'teeth'`, `'eyes'`).
  4. **Matte & Contour (`matteDeShine`, `softContour`)**: Harsh specular glare roll-off plus subtle portrait shading/contouring.
- **Manual Refine Brush**: Toggleable target selector (`retouch-refine-none`, `retouch-refine-teeth`, `retouch-refine-eyes`, `retouch-refine-wrinkles`) with adjustable brush size (`retouch-refine-brush-slider`) and clear (`retouch-refine-clear`).

### 7.4 Manual Blemish & Wrinkle Spot/Line Heal (`src/engine/spotHeal.ts`, `src/components/HealPanel.tsx`)
- **Tab / Panel**: `tab-heal` / `data-testid="panel-heal"`.
- **Modes**: Single-tap **Spot** (`heal-mode-spot`, `mode: 'spot'`) and continuous **Line/Stroke** (`heal-mode-stroke`, `mode: 'stroke'`) with Brush Size (`heal-brush-slider`, `brushSize`), Feather/Softness (`heal-feather-slider`, `feather`), Undo (`heal-undo-btn`), and Clear (`heal-clear-btn`).
- **Texture-Preserving ROI Patch Healing**: Samples nearby skin patches in an annular neighborhood around the spot/stroke and blends with feathered boundary alignment so blemishes and wrinkles heal without blurry smears.
- **Magnifier Loupe (`MagnifierLoupe`)**: Renders an offset circular magnified preview (`heal-magnifier-loupe`, `heal-loupe-canvas`) with a scaled brush ring (`heal-loupe-brush-ring`) above the active pointer during strokes.

### 7.5 Liquify / Reshape Displacement Mesh & Freeze (`src/engine/liquify.ts`, `src/components/ReshapePanel.tsx`)
- **Tab / Panel**: `tab-reshape` / `data-testid="panel-reshape"`.
- **Continuous 48 × 48 UV Mesh (`WarpMeshState`)**: Stores normalized `(dx, dy)` displacements and per-vertex protection weights `freeze` in `[0..1]`, plus `encodeWarpMeshToRgba8` (8-bit RGBA texture encoding for `webglRenderer.ts`) and `applyWarpMeshToImageData` (2D bilinear mesh interpolation for full-res export).
- **Modes (`ReshapeMode`)**: `push` (`reshape-mode-push`), `slim` (`reshape-mode-slim`), `expand` (`reshape-mode-expand`), `restore` (`reshape-mode-restore`), and `freeze` (`reshape-mode-freeze`), with gentle `20%` default strength (`reshape-strength-slider`) and Brush Size (`reshape-size-slider`).
- **Freeze Protection**: Applied warp deltas scale strictly by `(1 - freeze[idx])` so frozen walls, floors, and doorframes remain rigid (`reshape-freeze-overlay`).

### 7.6 100% Offline Hair Studio (`src/engine/hair.ts`, `src/components/HairPanel.tsx`)
- **Tab / Panel**: `tab-hair` / `data-testid="panel-hair"`.
- **Offline Hair Masking (`computeHairMask`, `decodePersonMaskToFloat32`)**: Combines native Apple Vision person segmentation mask when available (or foreground/head heuristic fallback), `FaceLandmarks`, crown/hair-color clustering, and manual `Add` / `Erase` refine strokes (`maskStrokes`).
- **Sub-Tabs**:
  - **Color (`hair-subtab-color`)**: 8 luminance-preserving presets (`HAIR_COLOR_PRESETS`: `natural`, `blonde`, `brunette`, `espresso`, `jet-black`, `auburn`, `silver`, `rose-pastel`) + `intensity` (`hair-intensity-slider`) and `shine` (`hair-shine-slider`), plus `encodeHairMaskToRgba8` for 8-bit WebGL2 GPU tinting.
  - **Volume & Smooth (`hair-subtab-volume`)**: Crown/side volume boost (`hair-volume-slider`, reusing localized liquify warp within the hair mask) and `flyawaySmooth` (`hair-flyaway-slider`).
  - **Refine Mask (`hair-subtab-refine`)**: Manual `Add` (`hair-refine-mode-add`) and `Erase` (`hair-refine-mode-erase`) mask brush + size slider (`hair-refine-size-slider`) and clear (`hair-refine-clear-btn`).

### 7.7 People & Object Remover (`src/engine/inpaint.ts`, `inpaint.worker.ts`, `inpaintRunner.ts`, `src/components/ObjectRemoverPanel.tsx`)
- **Tab / Panel**: `tab-remover` / `data-testid="panel-remover"`.
- **Mask Tools**: `Brush` (`remover-tool-brush`), closed polygon `Lasso / Fill` (`remover-tool-lasso`), and `Mask Eraser` (`remover-tool-eraser`), rendered live as a semi-transparent ruby highlight overlay (`remover-mask-overlay`).
- **Multi-Scale PatchMatch Inpainting (`inpaintImageData`)**:
  - Coarse-to-fine image pyramid (averaging strictly unmasked pixels during downsampling) reconstructs large removed objects/people coherently at coarse scale and refines upward.
  - Exemplar PatchMatch propagation and randomized search sample strictly from valid unmasked patches (`mask === 0`) in boundary-ring confidence order with weighted patch voting.
  - Distance-field feathering and diffused boundary color-offset continuity blend edges smoothly across textured and gradient backgrounds.
- **Inline Web Worker & Iterative Passes (`runInpaintPass`)**:
  - Bundles `src/engine/inpaint.worker.ts` via Vite inline worker (`import InpaintWorker from './inpaint.worker?worker&inline'`) so it runs off the main thread inside `WKWebView` `app://localhost/` with zero network requests (with async CPU fallback when `Worker` is undefined).
  - Live progress bar (`remover-progress-bar`, `remover-progress`), instant `Cancel` (`remover-cancel-btn`), iterative multi-pass counter (`remover-pass-count`), `Clear Mask` (`remover-clear-mask-btn`), and `Reset Removed Layer` (`remover-reset-btn`).

### 7.8 Round 1 -> Round 2 Storage Migration (`src/storage/projectStore.ts`)
- Both IndexedDB (`local-face-studio-db`) and `localStorage` (`lfs_projects_v1`) normalize loaded/saved `PhotoProject.editState` records through `normalizePhotoEditState()` so legacy Round 1 saved projects open seamlessly with all Round 2 fields populated and Round 2 edits survive app restarts.
