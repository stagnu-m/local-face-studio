import { useEffect, useRef, type ReactElement } from 'react';
import type { HealStroke, Point2D } from '../types/studio';

export interface HealPanelProps {
  mode: 'spot' | 'stroke';
  onChangeMode: (mode: 'spot' | 'stroke') => void;
  brushSize: number;
  onChangeBrushSize: (size: number) => void;
  feather: number;
  onChangeFeather: (feather: number) => void;
  strokes: HealStroke[];
  onUndoStroke: () => void;
  onClearAll: () => void;
}

export function HealPanel({
  mode,
  onChangeMode,
  brushSize,
  onChangeBrushSize,
  feather,
  onChangeFeather,
  strokes,
  onUndoStroke,
  onClearAll,
}: HealPanelProps): ReactElement {
  const brushPct = brushSize <= 1 ? brushSize * 100 : Math.min(15, Math.max(0.5, brushSize));
  const featherPct = feather <= 1 ? feather * 100 : feather;

  return (
    <div className="panel-stack" data-testid="panel-heal">
      <div className="chip-row">
        <button
          type="button"
          className={`chip-btn ${mode === 'spot' ? 'is-active' : ''}`}
          aria-pressed={mode === 'spot'}
          onClick={() => onChangeMode('spot')}
          data-testid="heal-mode-spot"
        >
          Spot Heal
        </button>
        <button
          type="button"
          className={`chip-btn ${mode === 'stroke' ? 'is-active' : ''}`}
          aria-pressed={mode === 'stroke'}
          onClick={() => onChangeMode('stroke')}
          data-testid="heal-mode-stroke"
        >
          Line / Stroke
        </button>
        <button
          type="button"
          className="chip-btn"
          disabled={strokes.length === 0}
          onClick={onUndoStroke}
          data-testid="heal-undo-btn"
        >
          Undo Stroke
        </button>
        <button
          type="button"
          className="chip-btn"
          disabled={strokes.length === 0}
          onClick={onClearAll}
          data-testid="heal-clear-btn"
        >
          Clear ({strokes.length})
        </button>
      </div>

      <div className="slider-row">
        <span className="slider-label">Brush Size</span>
        <input
          type="range"
          min={0.5}
          max={15}
          step={0.5}
          value={brushPct}
          onDoubleClick={() => onChangeBrushSize(0.035)}
          onChange={(e) => onChangeBrushSize(Number(e.target.value) / 100)}
          className="studio-slider"
          data-testid="heal-brush-slider"
          aria-label="Heal brush size"
        />
        <span className="slider-value" data-testid="heal-brush-value">
          {brushPct.toFixed(1)}%
        </span>
      </div>

      <div className="slider-row">
        <span className="slider-label">Feather</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={featherPct}
          onDoubleClick={() => onChangeFeather(0.45)}
          onChange={(e) => onChangeFeather(Number(e.target.value) / 100)}
          className="studio-slider"
          data-testid="heal-feather-slider"
          aria-label="Heal brush feather"
        />
        <span className="slider-value" data-testid="heal-feather-value">
          {Math.round(featherPct)}%
        </span>
      </div>
    </div>
  );
}

export interface MagnifierLoupeProps {
  active: boolean;
  pointer: Point2D | null;
  sourceCanvas: HTMLCanvasElement | null;
  brushSize: number;
  zoom?: number;
  size?: number;
  viewportPoint?: Point2D | null;
}

export function MagnifierLoupe({
  active,
  pointer,
  sourceCanvas,
  brushSize,
  zoom = 2.5,
  size = 112,
  viewportPoint,
}: MagnifierLoupeProps): ReactElement | null {
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active || !pointer || !sourceCanvas) return;
    const loupe = loupeCanvasRef.current;
    if (!loupe) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    if (srcW <= 0 || srcH <= 0) return;

    const cx = Math.max(0, Math.min(srcW, pointer.x * srcW));
    const cy = Math.max(0, Math.min(srcH, pointer.y * srcH));
    const sampleSpan = size / zoom;
    const halfSpan = sampleSpan * 0.5;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, size, size);

    const sx = cx - halfSpan;
    const sy = cy - halfSpan;

    try {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sourceCanvas, sx, sy, sampleSpan, sampleSpan, 0, 0, size, size);
      ctx.restore();
    } catch {
      // Ignore synthetic canvas errors in test environments
    }
  }, [active, pointer, sourceCanvas, zoom, size]);

  if (!active || !pointer) {
    return null;
  }

  const srcMinDim = sourceCanvas
    ? Math.max(1, Math.min(sourceCanvas.width, sourceCanvas.height))
    : 400;
  const brushRadiusPx =
    brushSize <= 1 ? brushSize * srcMinDim : Math.max(1.5, brushSize);
  const ringDiameter = Math.max(
    8,
    Math.min(size - 10, Math.round(brushRadiusPx * 2 * zoom))
  );

  const posStyle = viewportPoint
    ? {
        left: `${Math.round(viewportPoint.x)}px`,
        top: `${Math.round(Math.max(size + 12, viewportPoint.y - 36))}px`,
      }
    : {
        left: `${Math.round(pointer.x * 100)}%`,
        top: `${Math.max(16, Math.round(pointer.y * 100) - 18)}%`,
      };

  return (
    <div
      className="heal-magnifier-loupe"
      data-testid="heal-magnifier-loupe"
      aria-hidden="true"
      style={{
        position: 'absolute',
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: '9999px',
        overflow: 'hidden',
        border: '2px solid #ffffff',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
        pointerEvents: 'none',
        transform: 'translate(-50%, -100%)',
        zIndex: 30,
        background: '#0f1115',
        ...posStyle,
      }}
    >
      <canvas
        ref={loupeCanvasRef}
        width={size}
        height={size}
        className="heal-loupe-canvas"
        data-testid="heal-loupe-canvas"
        style={{ width: '100%', height: '100%', display: 'block' }}
      />
      <div
        className="heal-loupe-crosshair-h"
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: '14px',
          height: '1px',
          transform: 'translate(-50%, -50%)',
          background: 'rgba(255, 255, 255, 0.75)',
        }}
      />
      <div
        className="heal-loupe-crosshair-v"
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: '1px',
          height: '14px',
          transform: 'translate(-50%, -50%)',
          background: 'rgba(255, 255, 255, 0.75)',
        }}
      />
      <div
        className="heal-loupe-brush-ring"
        data-testid="heal-loupe-brush-ring"
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: `${ringDiameter}px`,
          height: `${ringDiameter}px`,
          borderRadius: '9999px',
          border: '1.5px solid #ff6b4a',
          transform: 'translate(-50%, -50%)',
          boxSizing: 'border-box',
        }}
      />
    </div>
  );
}
