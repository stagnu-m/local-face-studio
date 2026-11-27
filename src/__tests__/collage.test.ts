import { describe, expect, it } from 'vitest';
import {
  COLLAGE_ASPECT_DIMENSIONS,
  COLLAGE_TEMPLATES,
  computeCellRects,
  computeCoverImagePlacement,
  getCollageCanvasDimensions,
  getCollageTemplate,
  getTemplatesForCount,
  syncCellsForTemplate,
} from '../collage/layouts';
import { exportCollageDataUrl, renderCollageToCanvas } from '../collage/renderer';
import {
  createDefaultCollageSettings,
  type CollageAspectRatio,
  type CollagePhotoCount,
} from '../types/studio';

describe('Collage layouts & geometry', () => {
  it('provides multiple normalized templates for every photo count from 2 to 6', () => {
    const counts: CollagePhotoCount[] = [2, 3, 4, 5, 6];
    for (const count of counts) {
      const templates = getTemplatesForCount(count);
      expect(templates.length).toBeGreaterThanOrEqual(3);
      for (const tpl of templates) {
        expect(tpl.photoCount).toBe(count);
        expect(tpl.cells).toHaveLength(count);
        for (const cell of tpl.cells) {
          expect(cell.x).toBeGreaterThanOrEqual(0);
          expect(cell.y).toBeGreaterThanOrEqual(0);
          expect(cell.w).toBeGreaterThan(0);
          expect(cell.h).toBeGreaterThan(0);
          expect(cell.x + cell.w).toBeLessThanOrEqual(1.001);
          expect(cell.y + cell.h).toBeLessThanOrEqual(1.001);
        }
      }
    }
    expect(COLLAGE_TEMPLATES.length).toBeGreaterThanOrEqual(15);
    expect(getCollageTemplate('6-hero-bento').cells).toHaveLength(6);
  });

  it('computes canvas dimensions for 1:1, 4:5, and 9:16 aspect ratios', () => {
    const ratios: CollageAspectRatio[] = ['1:1', '4:5', '9:16'];
    for (const ratio of ratios) {
      const full = getCollageCanvasDimensions(ratio);
      expect(full).toEqual({
        width: COLLAGE_ASPECT_DIMENSIONS[ratio].width,
        height: COLLAGE_ASPECT_DIMENSIONS[ratio].height,
      });

      const scaled = getCollageCanvasDimensions(ratio, 600);
      expect(Math.max(scaled.width, scaled.height)).toBeLessThanOrEqual(600);
      expect(scaled.width / scaled.height).toBeCloseTo(full.width / full.height, 2);
    }
  });

  it('computes outer border, inner spacing gap, and clamped corner radius accurately', () => {
    const settings = {
      ...createDefaultCollageSettings(),
      templateId: '4-grid' as const,
      borderWidth: 20,
      cellSpacing: 10,
      cornerRadius: 16,
    };

    const rects = computeCellRects(settings, 1000, 1000);
    expect(rects).toHaveLength(4);

    // Top-left cell starts at outer border (20, 20)
    expect(rects[0].x).toBe(20);
    expect(rects[0].y).toBe(20);
    expect(rects[0].cornerRadius).toBe(16);

    // Inner gap between top-left (rects[0]) and top-right (rects[1]) equals cellSpacing (10px)
    const horizontalGap = rects[1].x - (rects[0].x + rects[0].width);
    expect(horizontalGap).toBeCloseTo(10, 5);

    // Vertical gap between top-left (rects[0]) and bottom-left (rects[2]) equals cellSpacing (10px)
    const verticalGap = rects[2].y - (rects[0].y + rects[0].height);
    expect(verticalGap).toBeCloseTo(10, 5);

    // Right edge of top-right cell aligns with 1000 - border (980)
    expect(rects[1].x + rects[1].width).toBeCloseTo(980, 5);
  });

  it('preserves cell images and adjusts cover placement for pan & zoom', () => {
    const base = createDefaultCollageSettings().cells;
    base[0].imageDataUrl = 'data:image/png;base64,img1';
    base[1].imageDataUrl = 'data:image/png;base64,img2';

    const synced6 = syncCellsForTemplate(base, '6-grid-2x3');
    expect(synced6).toHaveLength(6);
    expect(synced6[0].imageDataUrl).toBe('data:image/png;base64,img1');
    expect(synced6[1].imageDataUrl).toBe('data:image/png;base64,img2');
    expect(synced6[4].imageDataUrl).toBeNull();

    const zoomed = computeCoverImagePlacement(480, 600, 300, 300, 2.0, 0.5, -0.5);
    const unzoomed = computeCoverImagePlacement(480, 600, 300, 300, 1.0, 0, 0);
    expect(zoomed.drawWidth).toBeCloseTo(unzoomed.drawWidth * 2, 2);
    expect(zoomed.drawX).not.toBe(unzoomed.drawX);
    expect(zoomed.drawY).not.toBe(unzoomed.drawY);
  });

  it('renders collage with per-cell filters and exports a local data URL', async () => {
    const settings = {
      ...createDefaultCollageSettings(),
      templateId: '2-vertical' as const,
      aspectRatio: '4:5' as const,
      backgroundColor: '#ffffff',
      cells: syncCellsForTemplate(
        [
          {
            cellId: 'cell-1',
            imageDataUrl: 'data:image/png;base64,portraitA',
            offsetX: 0.2,
            offsetY: -0.1,
            scale: 1.4,
            filterId: 'kodak-warm',
            filterIntensity: 80,
          },
          {
            cellId: 'cell-2',
            imageDataUrl: 'data:image/png;base64,portraitB',
            offsetX: 0,
            offsetY: 0,
            scale: 1.0,
            filterId: 'noir',
            filterIntensity: 100,
          },
        ],
        '2-vertical'
      ),
    };

    const canvas = await renderCollageToCanvas(settings, { width: 400, height: 500 });
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(500);

    const ctx = canvas.getContext('2d')!;
    const bgPixel = ctx.getImageData(2, 2, 1, 1).data;
    expect(bgPixel[0]).toBe(255);
    expect(bgPixel[1]).toBe(255);
    expect(bgPixel[2]).toBe(255);

    const exported = await exportCollageDataUrl(settings, 'image/png');
    expect(exported.startsWith('data:image/png;base64,')).toBe(true);
  });
});
