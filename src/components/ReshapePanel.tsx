import type { ReactElement } from 'react';
import { hasActiveFreeze, hasActiveWarp } from '../engine/liquify';
import type { ReshapeMode, WarpMeshState } from '../types/studio';
import { IconReset } from './Icons';

export interface ReshapePanelProps {
  mesh: WarpMeshState;
  activeMode: ReshapeMode;
  brushSize: number;
  strength: number;
  freezeErase?: boolean;
  onModeChange: (mode: ReshapeMode) => void;
  onBrushSizeChange: (brushSize: number) => void;
  onStrengthChange: (strength: number) => void;
  onFreezeEraseChange?: (erase: boolean) => void;
  onSliderPointerDown?: () => void;
  onSliderPointerEnd?: () => void;
  onClearFreeze: () => void;
  onResetReshape: () => void;
}

const RESHAPE_MODES: { id: ReshapeMode; label: string; hint: string }[] = [
  { id: 'push', label: 'Push', hint: 'Nudge contours' },
  { id: 'slim', label: 'Slim', hint: 'Pinch inward' },
  { id: 'expand', label: 'Expand', hint: 'Bloat outward' },
  { id: 'restore', label: 'Restore', hint: 'Relax toward original' },
  { id: 'freeze', label: 'Freeze', hint: 'Protect background' },
];

function formatPercent(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Math.abs(rounded - Math.round(rounded)) < 0.05
    ? `${Math.round(rounded)}%`
    : `${rounded.toFixed(1)}%`;
}

export function ReshapePanel({
  mesh,
  activeMode,
  brushSize,
  strength,
  freezeErase = false,
  onModeChange,
  onBrushSizeChange,
  onStrengthChange,
  onFreezeEraseChange,
  onSliderPointerDown,
  onSliderPointerEnd,
  onClearFreeze,
  onResetReshape,
}: ReshapePanelProps): ReactElement {
  const hasWarp = hasActiveWarp(mesh);
  const hasFreeze = hasActiveFreeze(mesh);
  const sizePercent = Math.round(Math.max(1, Math.min(25, brushSize * 100)) * 10) / 10;

  return (
    <div className="panel-stack" data-testid="panel-reshape">
      <div className="chip-row">
        {RESHAPE_MODES.map((mode) => {
          const selected = activeMode === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              className={`chip-btn ${selected ? 'is-active' : ''}`}
              onClick={() => onModeChange(mode.id)}
              aria-pressed={selected}
              data-testid={`reshape-mode-${mode.id}`}
              title={mode.hint}
            >
              {mode.label}
            </button>
          );
        })}
      </div>

      <div className="slider-row">
        <span className="slider-label">Brush Size</span>
        <input
          type="range"
          min={1}
          max={25}
          step={0.5}
          value={sizePercent}
          onPointerDown={onSliderPointerDown}
          onPointerUp={onSliderPointerEnd}
          onPointerCancel={onSliderPointerEnd}
          onChange={(e) => onBrushSizeChange(Number(e.target.value) / 100)}
          className="studio-slider"
          data-testid="reshape-size-slider"
          aria-label="Reshape brush size"
        />
        <span className="slider-value" data-testid="reshape-size-value">
          {formatPercent(sizePercent)}
        </span>
      </div>

      <div className="slider-row">
        <span className="slider-label">Strength</span>
        <input
          type="range"
          min={1}
          max={100}
          step={0.5}
          value={strength}
          disabled={activeMode === 'freeze'}
          onPointerDown={onSliderPointerDown}
          onPointerUp={onSliderPointerEnd}
          onPointerCancel={onSliderPointerEnd}
          onChange={(e) => onStrengthChange(Number(e.target.value))}
          className="studio-slider"
          data-testid="reshape-strength-slider"
          aria-label="Reshape strength"
        />
        <span className="slider-value" data-testid="reshape-strength-value">
          {formatPercent(strength)}
        </span>
      </div>

      <div className="crop-actions-row">
        {activeMode === 'freeze' && onFreezeEraseChange ? (
          <button
            type="button"
            className={`chip-btn ${freezeErase ? 'is-active' : ''}`}
            onClick={() => onFreezeEraseChange(!freezeErase)}
            aria-pressed={freezeErase}
            data-testid="reshape-freeze-erase-toggle"
          >
            {freezeErase ? 'Erasing Freeze' : 'Erase Freeze'}
          </button>
        ) : null}

        <button
          type="button"
          className="chip-btn"
          onClick={onClearFreeze}
          disabled={!hasFreeze}
          data-testid="reshape-clear-freeze-btn"
        >
          Clear Freeze
        </button>

        <button
          type="button"
          className="chip-btn"
          onClick={onResetReshape}
          disabled={!hasWarp}
          data-testid="reshape-reset-btn"
        >
          <IconReset size={13} />
          <span>Reset Reshape</span>
        </button>
      </div>
    </div>
  );
}
