export type StudioScreen = 'home' | 'photo-editor' | 'collage-editor';

export type EditorTab = 'filters' | 'portrait' | 'adjust' | 'crop';

export type FilterCategory = 'natural' | 'portrait' | 'film' | 'mono';

export type FilterPresetId =
  | 'original'
  | 'warm-glow'
  | 'crisp-daylight'
  | 'soft-matte'
  | 'golden-hour'
  | 'studio-clean'
  | 'porcelain'
  | 'peach-bloom'
  | 'editorial'
  | 'kodak-warm'
  | 'fuji-cool'
  | 'vintage-90s'
  | 'cine-teal'
  | 'classic-mono'
  | 'noir'
  | 'silver-soft'
  | 'warm-sepia';

export interface FilterPreset {
  id: FilterPresetId;
  name: string;
  category: FilterCategory;
  description: string;
}

export interface PortraitEffectsState {
  skinSmooth: number;
  blemishSoften: number;
  portraitGlow: number;
  rosyBlush: number;
  eyeBrighten: number;
  backgroundBlur: number;
  backgroundDim: number;
  smileLift: number;
  eyeEnlarge: number;
  faceSlim: number;
}

export type PortraitToolKey = keyof PortraitEffectsState;

export interface AdjustmentsState {
  exposure: number;
  contrast: number;
  saturation: number;
  warmth: number;
  highlights: number;
  shadows: number;
  sharpen: number;
  vignette: number;
  fade: number;
}

export type AdjustmentKey = keyof AdjustmentsState;

export type CropAspectPreset = 'free' | 'original' | '1:1' | '4:5' | '3:4' | '16:9' | '9:16';

export type RotationDegrees = 0 | 90 | 180 | 270;

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropState {
  aspect: CropAspectPreset;
  rotation: RotationDegrees;
  flipHorizontal: boolean;
  flipVertical: boolean;
  straighten: number;
  rect: NormalizedRect;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface FaceLandmarks {
  source: 'vision' | 'heuristic';
  confidence: number;
  bounds: NormalizedRect;
  leftEye: Point2D;
  rightEye: Point2D;
  nose: Point2D;
  mouth: Point2D;
  leftMouthCorner: Point2D;
  rightMouthCorner: Point2D;
  leftCheek: Point2D;
  rightCheek: Point2D;
  jawContour: Point2D[];
  personMaskDataUrl?: string;
}

export interface PhotoEditState {
  filterId: FilterPresetId;
  filterIntensity: number;
  portrait: PortraitEffectsState;
  adjustments: AdjustmentsState;
  crop: CropState;
  landmarks: FaceLandmarks | null;
}

export type CollageAspectRatio = '1:1' | '4:5' | '9:16';

export type CollagePhotoCount = 2 | 3 | 4 | 5 | 6;

export type CollageTemplateId =
  | '2-vertical'
  | '2-horizontal'
  | '2-hero-left'
  | '3-cols'
  | '3-hero-top'
  | '3-hero-left'
  | '4-grid'
  | '4-hero-top'
  | '4-hero-left'
  | '5-bento-top'
  | '5-hero-left'
  | '5-center-stage'
  | '6-grid-2x3'
  | '6-grid-3x2'
  | '6-hero-bento';

export interface CollageNormalizedCell {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CollageTemplate {
  id: CollageTemplateId;
  name: string;
  photoCount: CollagePhotoCount;
  cells: CollageNormalizedCell[];
}

export interface CollageCellState {
  cellId: string;
  imageDataUrl: string | null;
  offsetX: number;
  offsetY: number;
  scale: number;
  filterId: FilterPresetId;
  filterIntensity: number;
}

export interface CollageSettings {
  templateId: CollageTemplateId;
  aspectRatio: CollageAspectRatio;
  borderWidth: number;
  cellSpacing: number;
  cornerRadius: number;
  backgroundColor: string;
  cells: CollageCellState[];
}

export type ProjectKind = 'photo' | 'collage';

export interface PhotoProject {
  id: string;
  kind: 'photo';
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnailDataUrl: string;
  sourceImageDataUrl: string;
  editState: PhotoEditState;
}

export interface CollageProject extends CollageSettings {
  id: string;
  kind: 'collage';
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnailDataUrl: string;
}

export type SavedProject = PhotoProject | CollageProject;

export interface CustomPreset {
  id: string;
  name: string;
  category: string;
  createdAt: number;
  filterId: FilterPresetId;
  filterIntensity: number;
  adjustments: AdjustmentsState;
  portrait: PortraitEffectsState;
}

export function createDefaultPortraitEffects(): PortraitEffectsState {
  return {
    skinSmooth: 0,
    blemishSoften: 0,
    portraitGlow: 0,
    rosyBlush: 0,
    eyeBrighten: 0,
    backgroundBlur: 0,
    backgroundDim: 0,
    smileLift: 0,
    eyeEnlarge: 0,
    faceSlim: 0,
  };
}

export function createDefaultAdjustments(): AdjustmentsState {
  return {
    exposure: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    highlights: 0,
    shadows: 0,
    sharpen: 0,
    vignette: 0,
    fade: 0,
  };
}

export function createDefaultCrop(): CropState {
  return {
    aspect: 'free',
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
    straighten: 0,
    rect: { x: 0, y: 0, width: 1, height: 1 },
  };
}

export function createDefaultPhotoEditState(landmarks: FaceLandmarks | null = null): PhotoEditState {
  return {
    filterId: 'original',
    filterIntensity: 80,
    portrait: createDefaultPortraitEffects(),
    adjustments: createDefaultAdjustments(),
    crop: createDefaultCrop(),
    landmarks,
  };
}

export function createDefaultCollageSettings(
  templateId: CollageTemplateId = '4-grid'
): CollageSettings {
  const parsedCount = Number.parseInt(templateId.split('-')[0], 10);
  const count = Number.isFinite(parsedCount) && parsedCount >= 2 && parsedCount <= 6 ? parsedCount : 4;
  const cells: CollageCellState[] = Array.from({ length: count }, (_, idx) => ({
    cellId: `cell-${idx + 1}`,
    imageDataUrl: null,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    filterId: 'original',
    filterIntensity: 80,
  }));

  return {
    templateId,
    aspectRatio: '1:1',
    borderWidth: 12,
    cellSpacing: 8,
    cornerRadius: 12,
    backgroundColor: '#0f1115',
    cells,
  };
}
