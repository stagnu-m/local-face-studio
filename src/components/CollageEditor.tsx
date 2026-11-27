import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { SAMPLE_PORTRAITS } from '../assets/samples';
import {
  captureFromCamera,
  pickFromLibrary,
  saveToPhotoLibrary,
} from '../bridge/nativeBridge';
import {
  COLLAGE_BACKGROUND_SWATCHES,
  computeCellRects,
  exportCollageDataUrl,
  getCollageCanvasDimensions,
  getCollageTemplate,
  getTemplatesForCount,
  renderCollageThumbnail,
  renderCollageToCanvas,
  syncCellsForTemplate,
} from '../collage';
import { FILTER_PRESETS } from '../engine';
import { generateProjectId, saveProject } from '../storage/projectStore';
import {
  createDefaultCollageSettings,
  type CollageAspectRatio,
  type CollageCellState,
  type CollagePhotoCount,
  type CollageProject,
  type CollageSettings,
  type CollageTemplateId,
  type FilterPresetId,
} from '../types/studio';
import {
  IconBack,
  IconCamera,
  IconExport,
  IconPhotoLibrary,
  IconReset,
  IconSave,
  IconTrash,
} from './Icons';

export interface CollageEditorProps {
  initialProject?: CollageProject | null;
  onBack: () => void;
  onProjectSaved: (project: CollageProject) => void;
}

type CollageTab = 'layouts' | 'style' | 'cell';

const PHOTO_COUNTS: CollagePhotoCount[] = [2, 3, 4, 5, 6];
const ASPECT_RATIOS: { id: CollageAspectRatio; label: string }[] = [
  { id: '1:1', label: '1:1 Square' },
  { id: '4:5', label: '4:5 Portrait' },
  { id: '9:16', label: '9:16 Story' },
];

export function CollageEditor({
  initialProject,
  onBack,
  onProjectSaved,
}: CollageEditorProps): ReactElement {
  const [projectId, setProjectId] = useState<string>(
    () => initialProject?.id ?? generateProjectId('collage')
  );
  const [createdAt, setCreatedAt] = useState<number>(
    () => initialProject?.createdAt ?? Date.now()
  );
  const [projectName, setProjectName] = useState<string>(
    () => initialProject?.name ?? 'Studio Collage'
  );

  const [settings, setSettings] = useState<CollageSettings>(() => {
    if (initialProject) {
      return {
        templateId: initialProject.templateId,
        aspectRatio: initialProject.aspectRatio,
        borderWidth: initialProject.borderWidth,
        cellSpacing: initialProject.cellSpacing,
        cornerRadius: initialProject.cornerRadius,
        backgroundColor: initialProject.backgroundColor,
        cells: initialProject.cells,
      };
    }
    return createDefaultCollageSettings();
  });

  const currentTemplate = useMemo(
    () => getCollageTemplate(settings.templateId),
    [settings.templateId]
  );

  const [photoCountFilter, setPhotoCountFilter] = useState<CollagePhotoCount>(
    currentTemplate.photoCount
  );
  const [activeTab, setActiveTab] = useState<CollageTab>('layouts');
  const [selectedCellId, setSelectedCellId] = useState<string>(
    () => settings.cells[0]?.cellId ?? 'cell-1'
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{
    cellId: string;
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setStatusMessage(msg);
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const timer = setTimeout(() => setStatusMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [statusMessage]);

  const previewDimensions = useMemo(
    () => getCollageCanvasDimensions(settings.aspectRatio, 720),
    [settings.aspectRatio]
  );

  const cellHitboxes = useMemo(
    () =>
      computeCellRects(
        settings,
        previewDimensions.width,
        previewDimensions.height
      ),
    [settings, previewDimensions.width, previewDimensions.height]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    renderCollageToCanvas(settings, {
      width: previewDimensions.width,
      height: previewDimensions.height,
      targetCanvas: canvas,
      selectedCellId,
      showEmptySlots: true,
    }).catch(() => {
      if (!cancelled) {
        showToast('Failed to render collage preview');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [settings, previewDimensions, selectedCellId, showToast]);

  const selectedCellIndex = Math.max(
    0,
    settings.cells.findIndex((c) => c.cellId === selectedCellId)
  );
  const selectedCell = settings.cells[selectedCellIndex] ?? settings.cells[0];

  const updateSelectedCell = useCallback(
    (updater: (cell: CollageCellState) => CollageCellState) => {
      setSettings((prev) => ({
        ...prev,
        cells: prev.cells.map((cell, idx) =>
          idx === selectedCellIndex ? updater(cell) : cell
        ),
      }));
    },
    [selectedCellIndex]
  );

  const handleSelectTemplate = (templateId: CollageTemplateId) => {
    const template = getCollageTemplate(templateId);
    setPhotoCountFilter(template.photoCount);
    setSettings((prev) => {
      const nextCells = syncCellsForTemplate(prev.cells, templateId);
      return {
        ...prev,
        templateId,
        cells: nextCells,
      };
    });
    if (!template.cells.some((c) => c.id === selectedCellId)) {
      setSelectedCellId(template.cells[0]?.id ?? 'cell-1');
    }
  };

  const handlePickCellPhoto = async (source: 'library' | 'camera') => {
    const picked =
      source === 'library'
        ? await pickFromLibrary()
        : await captureFromCamera();
    if (!picked?.dataUrl) return;
    updateSelectedCell((cell) => ({
      ...cell,
      imageDataUrl: picked.dataUrl,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    }));
  };

  const handleAssignSampleToCell = (sampleSrc: string) => {
    updateSelectedCell((cell) => ({
      ...cell,
      imageDataUrl: sampleSrc,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    }));
  };

  const handleSaveCollage = async () => {
    setIsSaving(true);
    try {
      const thumbnailDataUrl = await renderCollageThumbnail(settings, 320);
      const record: CollageProject = {
        id: projectId,
        kind: 'collage',
        name: projectName.trim() || 'Studio Collage',
        createdAt,
        updatedAt: Date.now(),
        thumbnailDataUrl,
        ...settings,
      };
      const saved = await saveProject(record);
      setProjectId(saved.id);
      setCreatedAt(saved.createdAt);
      onProjectSaved(saved as CollageProject);
      showToast('Collage saved locally');
    } catch {
      showToast('Failed to save collage');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportCollage = async () => {
    setIsExporting(true);
    try {
      const dataUrl = await exportCollageDataUrl(settings, 'image/png', 0.95);
      const safeName = (projectName.trim() || 'local-face-collage')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const res = await saveToPhotoLibrary(dataUrl, `${safeName}.png`);
      showToast(res.saved ? res.message : 'Export cancelled');
    } catch {
      showToast('Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCellPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    cell: CollageCellState
  ) => {
    setSelectedCellId(cell.cellId);
    if (!cell.imageDataUrl) {
      setActiveTab('cell');
      return;
    }
    dragStateRef.current = {
      cellId: cell.cellId,
      startX: e.clientX,
      startY: e.clientY,
      origOffsetX: cell.offsetX,
      origOffsetY: cell.offsetY,
    };
  };

  const handleCellPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / 90;
    const dy = (e.clientY - drag.startY) / 90;
    const nextX = Math.max(-1, Math.min(1, Number((drag.origOffsetX + dx).toFixed(2))));
    const nextY = Math.max(-1, Math.min(1, Number((drag.origOffsetY + dy).toFixed(2))));

    setSettings((prev) => ({
      ...prev,
      cells: prev.cells.map((c) =>
        c.cellId === drag.cellId ? { ...c, offsetX: nextX, offsetY: nextY } : c
      ),
    }));
  };

  const handleCellPointerUp = () => {
    dragStateRef.current = null;
  };

  const templatesForCount = useMemo(
    () => getTemplatesForCount(photoCountFilter),
    [photoCountFilter]
  );

  return (
    <div className="screen editor-screen" data-testid="collage-editor-screen">
      <header className="editor-topbar">
        <button
          type="button"
          className="icon-btn"
          onClick={onBack}
          data-testid="collage-back-btn"
          aria-label="Back to Home"
        >
          <IconBack size={20} />
        </button>

        <input
          type="text"
          className="project-title-input"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Collage project name"
          data-testid="collage-project-name"
        />

        <div className="topbar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettings(createDefaultCollageSettings())}
            data-testid="collage-reset-btn"
            aria-label="Reset collage"
            title="Reset collage"
          >
            <IconReset size={18} />
          </button>
          <button
            type="button"
            className="btn-pill btn-secondary"
            onClick={handleSaveCollage}
            disabled={isSaving}
            data-testid="collage-save-btn"
          >
            <IconSave size={15} />
            <span>{isSaving ? 'Saving' : 'Save'}</span>
          </button>
          <button
            type="button"
            className="btn-pill btn-accent"
            onClick={handleExportCollage}
            disabled={isExporting}
            data-testid="collage-export-btn"
          >
            <IconExport size={15} />
            <span>{isExporting ? 'Saving' : 'Export'}</span>
          </button>
        </div>
      </header>

      {statusMessage ? (
        <div
          className="toast-banner toast-floating"
          role="status"
          data-testid="collage-status-banner"
        >
          {statusMessage}
        </div>
      ) : null}

      <div className="editor-viewport" data-testid="collage-viewport">
        <div
          className="collage-canvas-stage"
          style={{
            aspectRatio: `${previewDimensions.width} / ${previewDimensions.height}`,
          }}
        >
          <canvas
            ref={canvasRef}
            className="collage-canvas"
            data-testid="collage-canvas"
            aria-label="Collage preview"
          />
          <div className="collage-hitboxes">
            {cellHitboxes.map((rect, idx) => {
              const cell = settings.cells[idx];
              if (!cell) return null;
              const isSelected = cell.cellId === selectedCellId;
              return (
                <button
                  key={cell.cellId}
                  type="button"
                  className={`collage-hitbox ${isSelected ? 'is-selected' : ''} ${
                    cell.imageDataUrl ? 'has-image' : 'is-empty'
                  }`}
                  style={{
                    left: `${(rect.x / previewDimensions.width) * 100}%`,
                    top: `${(rect.y / previewDimensions.height) * 100}%`,
                    width: `${(rect.width / previewDimensions.width) * 100}%`,
                    height: `${(rect.height / previewDimensions.height) * 100}%`,
                  }}
                  onPointerDown={(e) => handleCellPointerDown(e, cell)}
                  onPointerMove={handleCellPointerMove}
                  onPointerUp={handleCellPointerUp}
                  onPointerCancel={handleCellPointerUp}
                  onClick={() => {
                    setSelectedCellId(cell.cellId);
                    if (!cell.imageDataUrl) {
                      setActiveTab('cell');
                    }
                  }}
                  data-testid={`collage-cell-${cell.cellId}`}
                  aria-label={`Select collage cell ${idx + 1}`}
                >
                  {!cell.imageDataUrl ? (
                    <span className="cell-empty-badge">+ Cell {idx + 1}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <section className="bottom-sheet" aria-label="Collage Controls">
        <div className="sheet-controls">
          {activeTab === 'layouts' ? (
            <div className="panel-stack" data-testid="collage-panel-layouts">
              <div className="chip-row">
                <span className="slider-label">Photos</span>
                {PHOTO_COUNTS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={`chip-btn ${photoCountFilter === count ? 'is-active' : ''}`}
                    onClick={() => setPhotoCountFilter(count)}
                    data-testid={`collage-count-${count}`}
                  >
                    {count}
                  </button>
                ))}
              </div>

              <div className="tool-strip">
                {templatesForCount.map((tpl) => {
                  const selected = settings.templateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      className={`template-card ${selected ? 'is-active' : ''}`}
                      onClick={() => handleSelectTemplate(tpl.id)}
                      aria-pressed={selected}
                      data-testid={`collage-template-${tpl.id}`}
                    >
                      <div className="template-mini-grid">
                        {tpl.cells.map((c) => (
                          <span
                            key={c.id}
                            className="template-mini-cell"
                            style={{
                              left: `${c.x * 100}%`,
                              top: `${c.y * 100}%`,
                              width: `${c.w * 100}%`,
                              height: `${c.h * 100}%`,
                            }}
                          />
                        ))}
                      </div>
                      <span className="preset-name">{tpl.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeTab === 'style' ? (
            <div className="panel-stack" data-testid="collage-panel-style">
              <div className="chip-row">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio.id}
                    type="button"
                    className={`chip-btn ${settings.aspectRatio === ratio.id ? 'is-active' : ''}`}
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, aspectRatio: ratio.id }))
                    }
                    data-testid={`collage-aspect-${ratio.id}`}
                  >
                    {ratio.label}
                  </button>
                ))}
              </div>

              <div className="slider-row">
                <span className="slider-label">Border</span>
                <input
                  type="range"
                  min={0}
                  max={48}
                  value={settings.borderWidth}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      borderWidth: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-border-slider"
                  aria-label="Outer border width"
                />
                <span className="slider-value">{settings.borderWidth}px</span>
              </div>

              <div className="slider-row">
                <span className="slider-label">Spacing</span>
                <input
                  type="range"
                  min={0}
                  max={48}
                  value={settings.cellSpacing}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      cellSpacing: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-spacing-slider"
                  aria-label="Inner spacing"
                />
                <span className="slider-value">{settings.cellSpacing}px</span>
              </div>

              <div className="slider-row">
                <span className="slider-label">Corners</span>
                <input
                  type="range"
                  min={0}
                  max={48}
                  value={settings.cornerRadius}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      cornerRadius: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-radius-slider"
                  aria-label="Corner radius"
                />
                <span className="slider-value">{settings.cornerRadius}px</span>
              </div>

              <div className="swatch-row">
                <span className="slider-label">Frame</span>
                {COLLAGE_BACKGROUND_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`color-swatch ${settings.backgroundColor === hex ? 'is-active' : ''}`}
                    style={{ backgroundColor: hex }}
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, backgroundColor: hex }))
                    }
                    data-testid={`collage-bg-${hex.replace('#', '')}`}
                    aria-label={`Background ${hex}`}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {activeTab === 'cell' && selectedCell ? (
            <div className="panel-stack" data-testid="collage-panel-cell">
              <div className="chip-row">
                <span className="slider-label">
                  Cell {selectedCellIndex + 1}/{settings.cells.length}
                </span>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => handlePickCellPhoto('library')}
                  data-testid="collage-cell-library"
                >
                  <IconPhotoLibrary size={14} />
                  <span>Library</span>
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => handlePickCellPhoto('camera')}
                  data-testid="collage-cell-camera"
                >
                  <IconCamera size={14} />
                  <span>Camera</span>
                </button>
                {selectedCell.imageDataUrl ? (
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() =>
                      updateSelectedCell((cell) => ({
                        ...cell,
                        imageDataUrl: null,
                        offsetX: 0,
                        offsetY: 0,
                        scale: 1,
                      }))
                    }
                    data-testid="collage-cell-clear"
                  >
                    <IconTrash size={14} />
                    <span>Clear</span>
                  </button>
                ) : null}
              </div>

              <div className="cell-sample-strip">
                {SAMPLE_PORTRAITS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    className="cell-sample-btn"
                    onClick={() => handleAssignSampleToCell(sample.src)}
                    data-testid={`collage-cell-sample-${sample.id}`}
                    aria-label={`Use ${sample.name} in cell ${selectedCellIndex + 1}`}
                  >
                    <img src={sample.src} alt={sample.name} />
                    <span>{sample.name}</span>
                  </button>
                ))}
              </div>

              <div className="slider-row">
                <span className="slider-label">Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={selectedCell.scale}
                  onChange={(e) =>
                    updateSelectedCell((cell) => ({
                      ...cell,
                      scale: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-cell-zoom-slider"
                  aria-label="Cell zoom"
                />
                <span className="slider-value">{selectedCell.scale.toFixed(2)}x</span>
              </div>

              <div className="slider-row">
                <span className="slider-label">Pan X / Y</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={selectedCell.offsetX}
                  onChange={(e) =>
                    updateSelectedCell((cell) => ({
                      ...cell,
                      offsetX: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-cell-panx-slider"
                  aria-label="Cell pan horizontal"
                />
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={selectedCell.offsetY}
                  onChange={(e) =>
                    updateSelectedCell((cell) => ({
                      ...cell,
                      offsetY: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-cell-pany-slider"
                  aria-label="Cell pan vertical"
                />
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() =>
                    updateSelectedCell((cell) => ({
                      ...cell,
                      offsetX: 0,
                      offsetY: 0,
                      scale: 1,
                    }))
                  }
                  data-testid="collage-cell-reset-transform"
                >
                  Reset
                </button>
              </div>

              <div className="slider-row">
                <span className="slider-label">Filter</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={
                    selectedCell.filterId === 'original'
                      ? 0
                      : selectedCell.filterIntensity
                  }
                  disabled={selectedCell.filterId === 'original'}
                  onChange={(e) =>
                    updateSelectedCell((cell) => ({
                      ...cell,
                      filterIntensity: Number(e.target.value),
                    }))
                  }
                  className="studio-slider"
                  data-testid="collage-cell-filter-intensity"
                  aria-label="Cell filter intensity"
                />
                <span className="slider-value">
                  {selectedCell.filterId === 'original'
                    ? 0
                    : selectedCell.filterIntensity}
                  %
                </span>
              </div>

              <div className="tool-strip">
                {FILTER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip-btn ${selectedCell.filterId === preset.id ? 'is-active' : ''}`}
                    onClick={() =>
                      updateSelectedCell((cell) => ({
                        ...cell,
                        filterId: preset.id as FilterPresetId,
                        filterIntensity:
                          preset.id !== 'original' && cell.filterIntensity === 0
                            ? 80
                            : cell.filterIntensity,
                      }))
                    }
                    data-testid={`collage-cell-filter-${preset.id}`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <nav className="category-tabs" role="tablist" aria-label="Collage categories">
          {(
            [
              { id: 'layouts', label: 'Layouts' },
              { id: 'style', label: 'Style' },
              { id: 'cell', label: 'Cell' },
            ] as { id: CollageTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`category-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              data-testid={`collage-tab-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </section>
    </div>
  );
}
