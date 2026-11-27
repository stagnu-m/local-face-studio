import { useState, type ReactElement } from 'react';
import { HAIR_COLOR_PRESETS, hasActiveHairStudio } from '../engine/hair';
import type { HairColorPresetId, HairStudioState } from '../types/studio';
import { IconReset } from './Icons';

export type HairSubTab = 'color' | 'volume' | 'refine';
export type HairRefineBrushMode = 'add' | 'erase';

export interface HairPanelProps {
  hair: HairStudioState;
  activeSubTab?: HairSubTab;
  refineMode?: HairRefineBrushMode;
  refineBrushSize?: number;
  onSubTabChange?: (tab: HairSubTab) => void;
  onRefineModeChange?: (mode: HairRefineBrushMode) => void;
  onRefineBrushSizeChange?: (size: number) => void;
  onChange: (updater: (prev: HairStudioState) => HairStudioState) => void;
  onSliderChange?: (updater: (prev: HairStudioState) => HairStudioState) => void;
  onSliderPointerDown?: () => void;
  onSliderPointerEnd?: () => void;
  onReset: () => void;
}

const SUB_TABS: { id: HairSubTab; label: string }[] = [
  { id: 'color', label: 'Color & Shine' },
  { id: 'volume', label: 'Volume & Smooth' },
  { id: 'refine', label: 'Refine Mask' },
];

function formatPercent(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Math.abs(rounded - Math.round(rounded)) < 0.05
    ? `${Math.round(rounded)}%`
    : `${rounded.toFixed(1)}%`;
}

export function HairPanel({
  hair,
  activeSubTab,
  refineMode,
  refineBrushSize = 0.05,
  onSubTabChange,
  onRefineModeChange,
  onRefineBrushSizeChange,
  onChange,
  onSliderChange,
  onSliderPointerDown,
  onSliderPointerEnd,
  onReset,
}: HairPanelProps): ReactElement {
  const [internalTab, setInternalTab] = useState<HairSubTab>('color');
  const [internalRefineMode, setInternalRefineMode] =
    useState<HairRefineBrushMode>('add');
  const [internalRefineSize, setInternalRefineSize] = useState<number>(refineBrushSize);

  const currentTab = activeSubTab ?? internalTab;
  const currentRefineMode = refineMode ?? internalRefineMode;
  const currentRefineSize = onRefineBrushSizeChange ? refineBrushSize : internalRefineSize;

  const updateSlider = onSliderChange ?? onChange;
  const isDirty = hasActiveHairStudio(hair) || hair.maskStrokes.length > 0;
  const refineSizePercent =
    Math.round(Math.max(1, Math.min(25, currentRefineSize * 100)) * 10) / 10;

  const handleTabSelect = (tab: HairSubTab): void => {
    setInternalTab(tab);
    onSubTabChange?.(tab);
  };

  const handleRefineModeSelect = (mode: HairRefineBrushMode): void => {
    setInternalRefineMode(mode);
    onRefineModeChange?.(mode);
  };

  const handleSelectColor = (colorId: HairColorPresetId): void => {
    onChange((prev) => ({
      ...prev,
      colorId,
      intensity: colorId !== 'natural' && prev.intensity === 0 ? 65 : prev.intensity,
    }));
  };

  return (
    <div className="panel-stack" data-testid="panel-hair">
      <div className="chip-row">
        {SUB_TABS.map((tab) => {
          const selected = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`chip-btn ${selected ? 'is-active' : ''}`}
              onClick={() => handleTabSelect(tab.id)}
              aria-pressed={selected}
              data-testid={`hair-subtab-${tab.id}`}
            >
              {tab.label}
            </button>
          );
        })}

        <button
          type="button"
          className="chip-btn"
          onClick={onReset}
          disabled={!isDirty}
          data-testid="hair-reset-btn"
          title="Reset all hair adjustments"
        >
          <IconReset size={13} />
          <span>Reset</span>
        </button>
      </div>

      {currentTab === 'color' ? (
        <div className="panel-stack" data-testid="hair-section-color">
          <div className="swatch-row">
            {HAIR_COLOR_PRESETS.map((preset) => {
              const selected = hair.colorId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-card ${selected ? 'is-active' : ''}`}
                  onClick={() => handleSelectColor(preset.id)}
                  aria-pressed={selected}
                  data-testid={`hair-color-${preset.id}`}
                >
                  <span
                    className={`color-swatch ${selected ? 'is-active' : ''}`}
                    style={{ backgroundColor: preset.swatchHex }}
                  />
                  <span className="preset-name">{preset.name}</span>
                </button>
              );
            })}
          </div>

          <div className="slider-row">
            <span className="slider-label">Intensity</span>
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={hair.colorId === 'natural' ? 0 : hair.intensity}
              disabled={hair.colorId === 'natural'}
              onPointerDown={onSliderPointerDown}
              onPointerUp={onSliderPointerEnd}
              onPointerCancel={onSliderPointerEnd}
              onChange={(e) => {
                const val = Number(e.target.value);
                updateSlider((prev) => ({ ...prev, intensity: val }));
              }}
              className="studio-slider"
              data-testid="hair-intensity-slider"
              aria-label="Hair color intensity"
            />
            <span className="slider-value" data-testid="hair-intensity-value">
              {formatPercent(hair.colorId === 'natural' ? 0 : hair.intensity)}
            </span>
          </div>

          <div className="slider-row">
            <span className="slider-label">Shine</span>
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={hair.shine}
              onPointerDown={onSliderPointerDown}
              onPointerUp={onSliderPointerEnd}
              onPointerCancel={onSliderPointerEnd}
              onChange={(e) => {
                const val = Number(e.target.value);
                updateSlider((prev) => ({ ...prev, shine: val }));
              }}
              className="studio-slider"
              data-testid="hair-shine-slider"
              aria-label="Hair shine"
            />
            <span className="slider-value" data-testid="hair-shine-value">
              {formatPercent(hair.shine)}
            </span>
          </div>
        </div>
      ) : null}

      {currentTab === 'volume' ? (
        <div className="panel-stack" data-testid="hair-section-volume">
          <div className="slider-row">
            <span className="slider-label">Volume</span>
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={hair.volume}
              onPointerDown={onSliderPointerDown}
              onPointerUp={onSliderPointerEnd}
              onPointerCancel={onSliderPointerEnd}
              onChange={(e) => {
                const val = Number(e.target.value);
                updateSlider((prev) => ({ ...prev, volume: val }));
              }}
              className="studio-slider"
              data-testid="hair-volume-slider"
              aria-label="Hair volume"
            />
            <span className="slider-value" data-testid="hair-volume-value">
              {formatPercent(hair.volume)}
            </span>
          </div>

          <div className="slider-row">
            <span className="slider-label">Flyaways</span>
            <input
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={hair.flyawaySmooth}
              onPointerDown={onSliderPointerDown}
              onPointerUp={onSliderPointerEnd}
              onPointerCancel={onSliderPointerEnd}
              onChange={(e) => {
                const val = Number(e.target.value);
                updateSlider((prev) => ({ ...prev, flyawaySmooth: val }));
              }}
              className="studio-slider"
              data-testid="hair-flyaway-slider"
              aria-label="Flyaway smoothing"
            />
            <span className="slider-value" data-testid="hair-flyaway-value">
              {formatPercent(hair.flyawaySmooth)}
            </span>
          </div>
        </div>
      ) : null}

      {currentTab === 'refine' ? (
        <div className="panel-stack" data-testid="hair-section-refine">
          <div className="crop-actions-row">
            <button
              type="button"
              className={`chip-btn ${currentRefineMode === 'add' ? 'is-active' : ''}`}
              onClick={() => handleRefineModeSelect('add')}
              aria-pressed={currentRefineMode === 'add'}
              data-testid="hair-refine-mode-add"
            >
              Add Hair
            </button>
            <button
              type="button"
              className={`chip-btn ${currentRefineMode === 'erase' ? 'is-active' : ''}`}
              onClick={() => handleRefineModeSelect('erase')}
              aria-pressed={currentRefineMode === 'erase'}
              data-testid="hair-refine-mode-erase"
            >
              Erase Hair
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => onChange((prev) => ({ ...prev, maskStrokes: [] }))}
              disabled={hair.maskStrokes.length === 0}
              data-testid="hair-refine-clear-btn"
            >
              Clear Refine ({hair.maskStrokes.length})
            </button>
          </div>

          <div className="slider-row">
            <span className="slider-label">Brush Size</span>
            <input
              type="range"
              min={1}
              max={25}
              step={0.5}
              value={refineSizePercent}
              onPointerDown={onSliderPointerDown}
              onPointerUp={onSliderPointerEnd}
              onPointerCancel={onSliderPointerEnd}
              onChange={(e) => {
                const next = Number(e.target.value) / 100;
                setInternalRefineSize(next);
                onRefineBrushSizeChange?.(next);
              }}
              className="studio-slider"
              data-testid="hair-refine-size-slider"
              aria-label="Hair refine brush size"
            />
            <span className="slider-value" data-testid="hair-refine-size-value">
              {formatPercent(refineSizePercent)}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
