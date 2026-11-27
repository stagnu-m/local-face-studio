import type {
  CollageAspectRatio,
  CollageCellState,
  CollageNormalizedCell,
  CollagePhotoCount,
  CollageSettings,
  CollageTemplate,
  CollageTemplateId,
} from '../types/studio';

export const COLLAGE_ASPECT_DIMENSIONS: Record<
  CollageAspectRatio,
  { width: number; height: number; label: string }
> = {
  '1:1': { width: 1200, height: 1200, label: 'Square 1:1' },
  '4:5': { width: 1080, height: 1350, label: 'Portrait 4:5' },
  '9:16': { width: 1080, height: 1920, label: 'Story 9:16' },
};

export const COLLAGE_BACKGROUND_SWATCHES: string[] = [
  '#0f1115',
  '#ffffff',
  '#f4efe9',
  '#1f2430',
  '#d8cfc4',
  '#2b1f26',
];

function makeCells(
  rects: Array<[number, number, number, number]>
): CollageNormalizedCell[] {
  return rects.map(([x, y, w, h], index) => ({
    id: `cell-${index + 1}`,
    x,
    y,
    w,
    h,
  }));
}

export const COLLAGE_TEMPLATES: CollageTemplate[] = [
  // 2 photos
  {
    id: '2-vertical',
    name: 'Side by Side',
    photoCount: 2,
    cells: makeCells([
      [0, 0, 0.5, 1],
      [0.5, 0, 0.5, 1],
    ]),
  },
  {
    id: '2-horizontal',
    name: 'Top & Bottom',
    photoCount: 2,
    cells: makeCells([
      [0, 0, 1, 0.5],
      [0, 0.5, 1, 0.5],
    ]),
  },
  {
    id: '2-hero-left',
    name: 'Feature Left',
    photoCount: 2,
    cells: makeCells([
      [0, 0, 0.62, 1],
      [0.62, 0, 0.38, 1],
    ]),
  },

  // 3 photos
  {
    id: '3-cols',
    name: 'Three Columns',
    photoCount: 3,
    cells: makeCells([
      [0, 0, 1 / 3, 1],
      [1 / 3, 0, 1 / 3, 1],
      [2 / 3, 0, 1 / 3, 1],
    ]),
  },
  {
    id: '3-hero-top',
    name: 'Hero Top',
    photoCount: 3,
    cells: makeCells([
      [0, 0, 1, 0.55],
      [0, 0.55, 0.5, 0.45],
      [0.5, 0.55, 0.5, 0.45],
    ]),
  },
  {
    id: '3-hero-left',
    name: 'Hero Left',
    photoCount: 3,
    cells: makeCells([
      [0, 0, 0.55, 1],
      [0.55, 0, 0.45, 0.5],
      [0.55, 0.5, 0.45, 0.5],
    ]),
  },

  // 4 photos
  {
    id: '4-grid',
    name: 'Classic 2x2',
    photoCount: 4,
    cells: makeCells([
      [0, 0, 0.5, 0.5],
      [0.5, 0, 0.5, 0.5],
      [0, 0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5, 0.5],
    ]),
  },
  {
    id: '4-hero-top',
    name: 'Story Header',
    photoCount: 4,
    cells: makeCells([
      [0, 0, 1, 0.55],
      [0, 0.55, 1 / 3, 0.45],
      [1 / 3, 0.55, 1 / 3, 0.45],
      [2 / 3, 0.55, 1 / 3, 0.45],
    ]),
  },
  {
    id: '4-hero-left',
    name: 'Sidebar Trio',
    photoCount: 4,
    cells: makeCells([
      [0, 0, 0.58, 1],
      [0.58, 0, 0.42, 1 / 3],
      [0.58, 1 / 3, 0.42, 1 / 3],
      [0.58, 2 / 3, 0.42, 1 / 3],
    ]),
  },

  // 5 photos
  {
    id: '5-bento-top',
    name: 'Two Over Three',
    photoCount: 5,
    cells: makeCells([
      [0, 0, 0.5, 0.5],
      [0.5, 0, 0.5, 0.5],
      [0, 0.5, 1 / 3, 0.5],
      [1 / 3, 0.5, 1 / 3, 0.5],
      [2 / 3, 0.5, 1 / 3, 0.5],
    ]),
  },
  {
    id: '5-hero-left',
    name: 'Hero + 2x2',
    photoCount: 5,
    cells: makeCells([
      [0, 0, 0.5, 1],
      [0.5, 0, 0.25, 0.5],
      [0.75, 0, 0.25, 0.5],
      [0.5, 0.5, 0.25, 0.5],
      [0.75, 0.5, 0.25, 0.5],
    ]),
  },
  {
    id: '5-center-stage',
    name: 'Center Focus',
    photoCount: 5,
    cells: makeCells([
      [0, 0, 0.28, 0.5],
      [0, 0.5, 0.28, 0.5],
      [0.28, 0, 0.44, 1],
      [0.72, 0, 0.28, 0.5],
      [0.72, 0.5, 0.28, 0.5],
    ]),
  },

  // 6 photos
  {
    id: '6-grid-2x3',
    name: 'Grid 2x3',
    photoCount: 6,
    cells: makeCells([
      [0, 0, 0.5, 1 / 3],
      [0.5, 0, 0.5, 1 / 3],
      [0, 1 / 3, 0.5, 1 / 3],
      [0.5, 1 / 3, 0.5, 1 / 3],
      [0, 2 / 3, 0.5, 1 / 3],
      [0.5, 2 / 3, 0.5, 1 / 3],
    ]),
  },
  {
    id: '6-grid-3x2',
    name: 'Grid 3x2',
    photoCount: 6,
    cells: makeCells([
      [0, 0, 1 / 3, 0.5],
      [1 / 3, 0, 1 / 3, 0.5],
      [2 / 3, 0, 1 / 3, 0.5],
      [0, 0.5, 1 / 3, 0.5],
      [1 / 3, 0.5, 1 / 3, 0.5],
      [2 / 3, 0.5, 1 / 3, 0.5],
    ]),
  },
  {
    id: '6-hero-bento',
    name: 'Bento Showcase',
    photoCount: 6,
    cells: makeCells([
      [0, 0, 2 / 3, 2 / 3],
      [2 / 3, 0, 1 / 3, 1 / 3],
      [2 / 3, 1 / 3, 1 / 3, 1 / 3],
      [0, 2 / 3, 1 / 3, 1 / 3],
      [1 / 3, 2 / 3, 1 / 3, 1 / 3],
      [2 / 3, 2 / 3, 1 / 3, 1 / 3],
    ]),
  },
];

export interface ComputedCellRect {
  cellId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export interface CoverImagePlacement {
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getCollageTemplate(templateId: CollageTemplateId): CollageTemplate {
  return (
    COLLAGE_TEMPLATES.find((template) => template.id === templateId) ??
    COLLAGE_TEMPLATES.find((template) => template.id === '4-grid') ??
    COLLAGE_TEMPLATES[0]
  );
}

export function getTemplatesForCount(count: CollagePhotoCount): CollageTemplate[] {
  return COLLAGE_TEMPLATES.filter((template) => template.photoCount === count);
}

export function getCollageCanvasDimensions(
  aspectRatio: CollageAspectRatio,
  maxDimension?: number
): { width: number; height: number } {
  const base = COLLAGE_ASPECT_DIMENSIONS[aspectRatio] ?? COLLAGE_ASPECT_DIMENSIONS['1:1'];
  if (!maxDimension || maxDimension <= 0) {
    return { width: base.width, height: base.height };
  }
  const scale = Math.min(1, maxDimension / Math.max(base.width, base.height));
  return {
    width: Math.max(1, Math.round(base.width * scale)),
    height: Math.max(1, Math.round(base.height * scale)),
  };
}

export function computeCellRects(
  settings: Pick<CollageSettings, 'templateId' | 'borderWidth' | 'cellSpacing' | 'cornerRadius'>,
  canvasWidth: number,
  canvasHeight: number
): ComputedCellRect[] {
  const template = getCollageTemplate(settings.templateId);
  const border = clampRange(settings.borderWidth, 0, 48);
  const gap = clampRange(settings.cellSpacing, 0, 48);
  const maxAllowedBorder = Math.min(canvasWidth, canvasHeight) * 0.25;
  const safeBorder = Math.min(border, maxAllowedBorder);

  const innerX = safeBorder;
  const innerY = safeBorder;
  const innerW = Math.max(1, canvasWidth - safeBorder * 2);
  const innerH = Math.max(1, canvasHeight - safeBorder * 2);
  const halfGap = gap / 2;
  const eps = 0.001;

  return template.cells.map((cell) => {
    const rawLeft = innerX + cell.x * innerW;
    const rawTop = innerY + cell.y * innerH;
    const rawRight = innerX + (cell.x + cell.w) * innerW;
    const rawBottom = innerY + (cell.y + cell.h) * innerH;

    const insetLeft = cell.x > eps ? halfGap : 0;
    const insetTop = cell.y > eps ? halfGap : 0;
    const insetRight = cell.x + cell.w < 1 - eps ? halfGap : 0;
    const insetBottom = cell.y + cell.h < 1 - eps ? halfGap : 0;

    const x = rawLeft + insetLeft;
    const y = rawTop + insetTop;
    const width = Math.max(1, rawRight - insetRight - x);
    const height = Math.max(1, rawBottom - insetBottom - y);
    const cornerRadius = Math.min(
      clampRange(settings.cornerRadius, 0, 48),
      width / 2,
      height / 2
    );

    return {
      cellId: cell.id,
      x,
      y,
      width,
      height,
      cornerRadius,
    };
  });
}

export function syncCellsForTemplate(
  existingCells: CollageCellState[],
  templateId: CollageTemplateId
): CollageCellState[] {
  const template = getCollageTemplate(templateId);
  return template.cells.map((normCell, index) => {
    const prev = existingCells[index];
    if (prev) {
      return {
        ...prev,
        cellId: normCell.id,
      };
    }
    return {
      cellId: normCell.id,
      imageDataUrl: null,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      filterId: 'original',
      filterIntensity: 80,
    };
  });
}

export function computeCoverImagePlacement(
  imageWidth: number,
  imageHeight: number,
  cellWidth: number,
  cellHeight: number,
  scale: number,
  offsetX: number,
  offsetY: number
): CoverImagePlacement {
  const safeImgW = Math.max(1, imageWidth);
  const safeImgH = Math.max(1, imageHeight);
  const safeCellW = Math.max(1, cellWidth);
  const safeCellH = Math.max(1, cellHeight);

  const zoom = clampRange(scale, 1, 3);
  const panX = clampRange(offsetX, -1, 1);
  const panY = clampRange(offsetY, -1, 1);

  const coverScale = Math.max(safeCellW / safeImgW, safeCellH / safeImgH) * zoom;
  const drawWidth = safeImgW * coverScale;
  const drawHeight = safeImgH * coverScale;

  const slackX = Math.max(0, (drawWidth - safeCellW) / 2);
  const slackY = Math.max(0, (drawHeight - safeCellH) / 2);

  const drawX = (safeCellW - drawWidth) / 2 + panX * slackX;
  const drawY = (safeCellH - drawHeight) / 2 + panY * slackY;

  return {
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  };
}
