import type { ReactElement } from 'react';

export type ObjectRemoverTool = 'brush' | 'lasso' | 'eraser';

export interface ObjectRemoverPanelProps {
  activeTool: ObjectRemoverTool;
  onSelectTool: (tool: ObjectRemoverTool) => void;
  brushSize: number;
  onChangeBrushSize: (size: number) => void;
  strokesCount: number;
  passCount: number;
  hasRemovedLayer: boolean;
  isProcessing: boolean;
  progress: number;
  onClearMask: () => void;
  onRemoveObject: () => void;
  onCancel: () => void;
  onResetRemovedLayer: () => void;
}

const REMOVER_TOOLS: { id: ObjectRemoverTool; label: string }[] = [
  { id: 'brush', label: 'Brush' },
  { id: 'lasso', label: 'Lasso / Fill' },
  { id: 'eraser', label: 'Mask Eraser' },
];

export function ObjectRemoverPanel({
  activeTool,
  onSelectTool,
  brushSize,
  onChangeBrushSize,
  strokesCount,
  passCount,
  hasRemovedLayer,
  isProcessing,
  progress,
  onClearMask,
  onRemoveObject,
  onCancel,
  onResetRemovedLayer,
}: ObjectRemoverPanelProps): ReactElement {
  const clampedProgress = Math.max(0, Math.min(100, Math.round(progress * 100)));
  const sizePercent = Math.round(brushSize * 1000) / 10;

  return (
    <div className="panel-stack" data-testid="panel-remover">
      <div className="chip-row">
        {REMOVER_TOOLS.map((tool) => {
          const selected = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              className={`chip-btn ${selected ? 'is-active' : ''}`}
              aria-pressed={selected}
              disabled={isProcessing}
              onClick={() => onSelectTool(tool.id)}
              data-testid={`remover-tool-${tool.id}`}
            >
              {tool.label}
            </button>
          );
        })}

        <span className="section-caption" data-testid="remover-pass-count">
          Pass {passCount}
        </span>
      </div>

      <div className="slider-row">
        <span className="slider-label">Brush Size</span>
        <input
          type="range"
          min={0.005}
          max={0.2}
          step={0.005}
          value={brushSize}
          disabled={isProcessing}
          onChange={(e) => onChangeBrushSize(Number(e.target.value))}
          className="studio-slider"
          data-testid="remover-brush-size-slider"
          aria-label="Object remover brush size"
        />
        <span className="slider-value" data-testid="remover-brush-size-value">
          {sizePercent}%
        </span>
      </div>

      <div className="crop-actions-row">
        {isProcessing ? (
          <>
            <div
              className="remover-progress-wrap"
              style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 140 }}
            >
              <div
                role="progressbar"
                aria-label="Object removal progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={clampedProgress}
                data-testid="remover-progress-bar"
                style={{
                  flex: 1,
                  height: 6,
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.14)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${clampedProgress}%`,
                    height: '100%',
                    background: 'var(--accent, #ff6b4a)',
                    transition: 'width 100ms linear',
                  }}
                />
              </div>
              <span className="section-caption" data-testid="remover-progress">
                Removing… {clampedProgress}%
              </span>
            </div>
            <button
              type="button"
              className="chip-btn is-active"
              onClick={onCancel}
              data-testid="remover-cancel-btn"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="chip-btn is-active"
              disabled={strokesCount === 0}
              onClick={onRemoveObject}
              data-testid="remover-apply-btn"
            >
              {passCount > 0 ? `Remove Object (Pass ${passCount + 1})` : 'Remove Object'}
            </button>
            <button
              type="button"
              className="chip-btn"
              disabled={strokesCount === 0}
              onClick={onClearMask}
              data-testid="remover-clear-mask-btn"
            >
              Clear Mask
            </button>
            <button
              type="button"
              className="chip-btn"
              disabled={!hasRemovedLayer && passCount === 0}
              onClick={onResetRemovedLayer}
              data-testid="remover-reset-btn"
            >
              Reset Removed Layer
            </button>
          </>
        )}
      </div>
    </div>
  );
}
