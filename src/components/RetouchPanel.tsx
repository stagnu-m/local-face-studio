import { useState, type ReactElement } from 'react';
import { RETOUCH_TOOLS } from '../engine/portrait';
import type { RetouchState, RetouchToolKey } from '../types/studio';

export type RetouchRefineTarget = 'none' | 'teeth' | 'eyes' | 'wrinkles';

export interface RetouchPanelProps {
  value: RetouchState;
  activeTool?: RetouchToolKey;
  onSelectTool?: (tool: RetouchToolKey) => void;
  onChange: (next: RetouchState) => void;
  onSliderPointerDown?: () => void;
  onSliderPointerEnd?: () => void;
  refineTarget?: RetouchRefineTarget;
  onSelectRefineTarget?: (target: RetouchRefineTarget) => void;
  refineBrushSize?: number;
  onChangeRefineBrushSize?: (size: number) => void;
  onClearRefineStrokes?: () => void;
  onReset: () => void;
}

const REFINE_TARGETS: Array<{ id: RetouchRefineTarget; label: string }> = [
  { id: 'none', label: 'Auto' },
  { id: 'teeth', label: 'Teeth' },
  { id: 'eyes', label: 'Eyes' },
  { id: 'wrinkles', label: 'Wrinkles' },
];

export function RetouchPanel({
  value,
  activeTool,
  onSelectTool,
  onChange,
  onSliderPointerDown,
  onSliderPointerEnd,
  refineTarget,
  onSelectRefineTarget,
  refineBrushSize = 0.035,
  onChangeRefineBrushSize,
  onClearRefineStrokes,
  onReset,
}: RetouchPanelProps): ReactElement {
  const [internalTool, setInternalTool] = useState<RetouchToolKey>('skinSmooth');
  const [internalRefine, setInternalRefine] = useState<RetouchRefineTarget>('none');

  const resolvedTool = activeTool ?? internalTool;
  const resolvedRefine = refineTarget ?? internalRefine;

  const handleSelectTool = (tool: RetouchToolKey) => {
    setInternalTool(tool);
    onSelectTool?.(tool);
  };

  const handleSelectRefine = (target: RetouchRefineTarget) => {
    setInternalRefine(target);
    onSelectRefineTarget?.(target);
  };

  const currentMeta =
    RETOUCH_TOOLS.find((t) => t.key === resolvedTool) ?? RETOUCH_TOOLS[0];
  const currentValue = value[resolvedTool];
  const brushPct =
    refineBrushSize <= 1 ? refineBrushSize * 100 : Math.min(15, Math.max(1, refineBrushSize));

  const handleClearStrokes = () => {
    if (onClearRefineStrokes) {
      onClearRefineStrokes();
    } else {
      onChange({ ...value, refineStrokes: [] });
    }
  };

  return (
    <div className="panel-stack" data-testid="panel-retouch">
      <div className="slider-row">
        <span className="slider-label">{currentMeta.label}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={currentValue}
          onPointerDown={onSliderPointerDown}
          onPointerUp={onSliderPointerEnd}
          onPointerCancel={onSliderPointerEnd}
          onDoubleClick={() => onChange({ ...value, [resolvedTool]: 0 })}
          onChange={(e) => {
            const val = Number(e.target.value);
            onChange({ ...value, [resolvedTool]: val });
          }}
          className="studio-slider"
          data-testid="retouch-slider"
          aria-label={currentMeta.label}
        />
        <span className="slider-value" data-testid="retouch-slider-value">
          {Math.round(currentValue * 10) / 10}
        </span>
        <button
          type="button"
          className="chip-btn"
          onClick={onReset}
          data-testid="retouch-reset-btn"
          title="Reset all retouch adjustments"
        >
          Reset
        </button>
      </div>

      <div className="tool-strip">
        {RETOUCH_TOOLS.map((tool) => {
          const toolVal = value[tool.key];
          const selected = resolvedTool === tool.key;
          return (
            <button
              key={tool.key}
              type="button"
              className={`tool-pill ${selected ? 'is-active' : ''} ${toolVal > 0 ? 'has-value' : ''}`}
              onClick={() => handleSelectTool(tool.key)}
              aria-pressed={selected}
              data-testid={`retouch-tool-${tool.key}`}
            >
              <span className="tool-group-tag">{tool.group}</span>
              <span className="tool-name">{tool.label}</span>
              {toolVal > 0 ? <span className="tool-badge">{Math.round(toolVal)}</span> : null}
            </button>
          );
        })}
      </div>

      <div
        className="chip-row"
        data-testid="retouch-refine-toggle"
        role="group"
        aria-label="Manual refine brush"
      >
        <span className="slider-label">Refine</span>
        {REFINE_TARGETS.map((item) => {
          const active = resolvedRefine === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`chip-btn ${active ? 'is-active' : ''}`}
              aria-pressed={active}
              onClick={() => handleSelectRefine(item.id)}
              data-testid={`retouch-refine-${item.id}`}
            >
              {item.label}
            </button>
          );
        })}
        {value.refineStrokes.length > 0 ? (
          <button
            type="button"
            className="chip-btn"
            onClick={handleClearStrokes}
            data-testid="retouch-refine-clear"
          >
            Clear ({value.refineStrokes.length})
          </button>
        ) : null}
      </div>

      {resolvedRefine !== 'none' && onChangeRefineBrushSize ? (
        <div className="slider-row">
          <span className="slider-label">Brush</span>
          <input
            type="range"
            min={1}
            max={15}
            step={0.5}
            value={brushPct}
            onChange={(e) => onChangeRefineBrushSize(Number(e.target.value) / 100)}
            className="studio-slider"
            data-testid="retouch-refine-brush-slider"
            aria-label="Refine brush size"
          />
          <span className="slider-value" data-testid="retouch-refine-brush-value">
            {brushPct.toFixed(1)}%
          </span>
        </div>
      ) : null}
    </div>
  );
}
