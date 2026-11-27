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
- `detectFaceLandmarks(dataUrl: string): Promise<FaceLandmarks | null>` — invokes on-device Apple `Vision` (`VNDetectFaceLandmarksRequest`) on iOS when available, returning normalized `{ bounds, leftEye, rightEye, nose, mouth, jawContour }`, or `null` so the pure JS detector handles fallback seamlessly.
