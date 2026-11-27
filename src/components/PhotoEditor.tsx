import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { saveToPhotoLibrary } from '../bridge/nativeBridge';
import {
  canRedo,
  canUndo,
  computeCenteredAspectCrop,
  createHistory,
  createThumbnailDataUrl,
  detectFaceLandmarksWithFallback,
  exportCanvasToDataUrl,
  extractImageDataFromSource,
  FILTER_CATEGORIES,
  FILTER_PRESETS,
  loadImageElement,
  pushHistory,
  redoHistory,
  renderEditPipelineToCanvas,
  undoHistory,
  type HistoryState,
} from '../engine';
import { generateProjectId, saveProject } from '../storage/projectStore';
import {
  createDefaultCrop,
  createDefaultPhotoEditState,
  createDefaultPortraitEffects,
  type AdjustmentKey,
  type CropAspectPreset,
  type EditorTab,
  type FilterCategory,
  type FilterPresetId,
  type PhotoEditState,
  type PhotoProject,
  type PortraitToolKey,
  type RotationDegrees,
} from '../types/studio';
import {
  IconBack,
  IconCompare,
  IconExport,
  IconFlipH,
  IconFlipV,
  IconRedo,
  IconReset,
  IconRotateLeft,
  IconRotateRight,
  IconSave,
  IconUndo,
} from './Icons';

export interface PhotoEditorProps {
  initialProject?: PhotoProject | null;
  sourceImageDataUrl: string;
  initialName?: string;
  onBack: () => void;
  onProjectSaved: (project: PhotoProject) => void;
}

interface PortraitToolMeta {
  key: PortraitToolKey;
  label: string;
  group: 'Skin' | 'Lighting' | 'Background' | 'Expression';
}

const PORTRAIT_TOOLS: PortraitToolMeta[] = [
  { key: 'skinSmooth', label: 'Skin Smooth', group: 'Skin' },
  { key: 'blemishSoften', label: 'Soften Texture', group: 'Skin' },
  { key: 'portraitGlow', label: 'Portrait Glow', group: 'Lighting' },
  { key: 'rosyBlush', label: 'Cheek Blush', group: 'Lighting' },
  { key: 'eyeBrighten', label: 'Eye & Smile', group: 'Lighting' },
  { key: 'backgroundBlur', label: 'Portrait Bokeh', group: 'Background' },
  { key: 'backgroundDim', label: 'Studio Backdrop', group: 'Background' },
  { key: 'smileLift', label: 'Smile Lift', group: 'Expression' },
  { key: 'eyeEnlarge', label: 'Eye Enlarge', group: 'Expression' },
  { key: 'faceSlim', label: 'Face Slim', group: 'Expression' },
];

interface AdjustToolMeta {
  key: AdjustmentKey;
  label: string;
  min: number;
  max: number;
}

const ADJUST_TOOLS: AdjustToolMeta[] = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 100 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
  { key: 'fade', label: 'Matte Fade', min: 0, max: 100 },
];

const CROP_ASPECTS: { id: CropAspectPreset; label: string }[] = [
  { id: 'free', label: 'Free' },
  { id: 'original', label: 'Original' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '3:4', label: '3:4' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
];

export function PhotoEditor({
  initialProject,
  sourceImageDataUrl,
  initialName,
  onBack,
  onProjectSaved,
}: PhotoEditorProps): ReactElement {
  const initialEditState = useMemo(
    () => initialProject?.editState ?? createDefaultPhotoEditState(null),
    [initialProject]
  );

  const [projectId, setProjectId] = useState<string>(
    () => initialProject?.id ?? generateProjectId('photo')
  );
  const [createdAt, setCreatedAt] = useState<number>(
    () => initialProject?.createdAt ?? Date.now()
  );
  const [projectName, setProjectName] = useState<string>(
    () => initialProject?.name ?? initialName ?? 'Portrait Edit'
  );

  const [history, setHistory] = useState<HistoryState<PhotoEditState>>(() =>
    createHistory(initialEditState, 50)
  );
  const [draftState, setDraftState] = useState<PhotoEditState | null>(null);
  const isPointerScrubbingRef = useRef(false);

  const activeState = draftState ?? history.present;

  const [activeTab, setActiveTab] = useState<EditorTab>('filters');
  const [filterCat, setFilterCat] = useState<FilterCategory | 'all'>('all');
  const [activePortraitTool, setActivePortraitTool] =
    useState<PortraitToolKey>('skinSmooth');
  const [activeAdjustTool, setActiveAdjustTool] =
    useState<AdjustmentKey>('exposure');

  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const [compareLocked, setCompareLocked] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitPosition, setSplitPosition] = useState(50);

  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [previewData, setPreviewData] = useState<ImageData | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isShowingOriginal = holdingOriginal || compareLocked;

  const showToast = useCallback((msg: string) => {
    setStatusMessage(msg);
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const timer = setTimeout(() => setStatusMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [statusMessage]);

  // Load source image and compute preview ImageData + offline landmarks
  useEffect(() => {
    let cancelled = false;
    setSourceImage(null);
    setPreviewData(null);

    loadImageElement(sourceImageDataUrl)
      .then(async (img) => {
        if (cancelled) return;
        setSourceImage(img);
        const extracted = extractImageDataFromSource(img, 760);
        if (cancelled) return;
        setPreviewData(extracted);

        if (!initialEditState.landmarks) {
          const detected = await detectFaceLandmarksWithFallback(
            extracted,
            sourceImageDataUrl
          );
          if (cancelled) return;
          setHistory((prev) => ({
            ...prev,
            present: { ...prev.present, landmarks: detected },
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          showToast('Unable to decode image locally');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sourceImageDataUrl, initialEditState.landmarks, showToast]);

  // Render viewport canvas whenever previewData, activeState, or compare state changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewData) return;

    if (splitMode && !isShowingOriginal) {
      const editedCanvas = renderEditPipelineToCanvas(previewData, activeState);
      const originalCanvas = renderEditPipelineToCanvas(
        previewData,
        activeState,
        undefined,
        { bypassEdits: true }
      );
      canvas.width = editedCanvas.width;
      canvas.height = editedCanvas.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(editedCanvas, 0, 0);

      const splitX = Math.round((splitPosition / 100) * canvas.width);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, canvas.height);
      ctx.clip();
      ctx.drawImage(originalCanvas, 0, 0, canvas.width, canvas.height);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, Math.round(canvas.width * 0.004));
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, canvas.height);
      ctx.stroke();
      ctx.restore();
      return;
    }

    renderEditPipelineToCanvas(previewData, activeState, canvas, {
      bypassEdits: isShowingOriginal,
    });
  }, [previewData, activeState, isShowingOriginal, splitMode, splitPosition]);

  const commitState = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      setDraftState(null);
      setHistory((prev) => pushHistory(prev, updater(prev.present)));
    },
    []
  );

  const handleSliderChange = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      if (isPointerScrubbingRef.current) {
        setDraftState((prev) => updater(prev ?? history.present));
      } else {
        commitState(updater);
      }
    },
    [commitState, history.present]
  );

  const handleSliderPointerDown = useCallback(() => {
    isPointerScrubbingRef.current = true;
  }, []);

  const handleSliderPointerEnd = useCallback(() => {
    if (!isPointerScrubbingRef.current) return;
    isPointerScrubbingRef.current = false;
    if (draftState) {
      setHistory((prev) => pushHistory(prev, draftState));
      setDraftState(null);
    }
  }, [draftState]);

  const handleUndo = () => {
    setDraftState(null);
    setHistory((prev) => undoHistory(prev));
  };

  const handleRedo = () => {
    setDraftState(null);
    setHistory((prev) => redoHistory(prev));
  };

  const handleSelectFilter = (presetId: FilterPresetId) => {
    commitState((prev) => ({
      ...prev,
      filterId: presetId,
      filterIntensity:
        presetId === 'original'
          ? prev.filterIntensity
          : prev.filterId === 'original' || prev.filterIntensity === 0
            ? 80
            : prev.filterIntensity,
    }));
  };

  const handleRestoreFace = () => {
    commitState((prev) => ({
      ...prev,
      portrait: createDefaultPortraitEffects(),
    }));
  };

  const handleRotate = (delta: 90 | -90) => {
    commitState((prev) => {
      const nextRot = (((prev.crop.rotation + delta + 360) % 360) as RotationDegrees);
      return {
        ...prev,
        crop: {
          ...prev.crop,
          rotation: nextRot,
        },
      };
    });
  };

  const handleCropAspect = (aspect: CropAspectPreset) => {
    const imgW = sourceImage?.naturalWidth || previewData?.width || 480;
    const imgH = sourceImage?.naturalHeight || previewData?.height || 600;
    commitState((prev) => {
      const rotated =
        prev.crop.rotation === 90 || prev.crop.rotation === 270;
      const orientedW = rotated ? imgH : imgW;
      const orientedH = rotated ? imgW : imgH;
      return {
        ...prev,
        crop: {
          ...prev.crop,
          aspect,
          rect: computeCenteredAspectCrop(aspect, orientedW, orientedH),
        },
      };
    });
  };

  const handleSaveProject = async () => {
    setIsSaving(true);
    try {
      const renderSource = sourceImage ?? previewData;
      let thumbnailDataUrl = sourceImageDataUrl;
      if (renderSource) {
        const thumbCanvas = renderEditPipelineToCanvas(
          renderSource,
          activeState,
          undefined,
          { maxDimension: 360 }
        );
        thumbnailDataUrl = createThumbnailDataUrl(thumbCanvas, 280);
      }

      const project: PhotoProject = {
        id: projectId,
        kind: 'photo',
        name: projectName.trim() || 'Portrait Edit',
        createdAt,
        updatedAt: Date.now(),
        thumbnailDataUrl,
        sourceImageDataUrl,
        editState: activeState,
      };
      const saved = await saveProject(project);
      setProjectId(saved.id);
      setCreatedAt(saved.createdAt);
      onProjectSaved(saved as PhotoProject);
      showToast('Project saved locally');
    } catch {
      showToast('Failed to save project');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const renderSource = sourceImage ?? previewData;
      if (!renderSource) {
        showToast('Image is still loading');
        return;
      }
      const fullCanvas = renderEditPipelineToCanvas(renderSource, activeState);
      const dataUrl = exportCanvasToDataUrl(fullCanvas, 'image/png', 0.95);
      const safeName = (projectName.trim() || 'local-face-studio')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const result = await saveToPhotoLibrary(dataUrl, `${safeName}.png`);
      showToast(result.saved ? result.message : 'Export cancelled');
    } catch {
      showToast('Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const filteredPresets = useMemo(() => {
    if (filterCat === 'all') return FILTER_PRESETS;
    return FILTER_PRESETS.filter(
      (preset) => preset.category === filterCat || preset.id === 'original'
    );
  }, [filterCat]);

  const currentAdjustMeta =
    ADJUST_TOOLS.find((t) => t.key === activeAdjustTool) ?? ADJUST_TOOLS[0];
  const currentPortraitMeta =
    PORTRAIT_TOOLS.find((t) => t.key === activePortraitTool) ?? PORTRAIT_TOOLS[0];

  return (
    <div className="screen editor-screen" data-testid="photo-editor-screen">
      <header className="editor-topbar">
        <button
          type="button"
          className="icon-btn"
          onClick={onBack}
          data-testid="editor-back-btn"
          aria-label="Back to Home"
        >
          <IconBack size={20} />
        </button>

        <input
          type="text"
          className="project-title-input"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
          data-testid="editor-project-name"
        />

        <div className="topbar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={handleUndo}
            disabled={!canUndo(history)}
            data-testid="editor-undo-btn"
            aria-label="Undo"
            title="Undo"
          >
            <IconUndo size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={handleRedo}
            disabled={!canRedo(history)}
            data-testid="editor-redo-btn"
            aria-label="Redo"
            title="Redo"
          >
            <IconRedo size={18} />
          </button>
          <button
            type="button"
            className="btn-pill btn-secondary"
            onClick={handleSaveProject}
            disabled={isSaving}
            data-testid="editor-save-btn"
          >
            <IconSave size={15} />
            <span>{isSaving ? 'Saving' : 'Save'}</span>
          </button>
          <button
            type="button"
            className="btn-pill btn-accent"
            onClick={handleExport}
            disabled={isExporting}
            data-testid="editor-export-btn"
          >
            <IconExport size={15} />
            <span>{isExporting ? 'Saving' : 'Export'}</span>
          </button>
        </div>
      </header>

      {statusMessage ? (
        <div className="toast-banner toast-floating" role="status" data-testid="editor-status-banner">
          {statusMessage}
        </div>
      ) : null}

      <div
        className="editor-viewport"
        data-testid="editor-viewport"
        data-showing-original={isShowingOriginal ? 'true' : 'false'}
      >
        <div className="canvas-frame">
          <canvas
            ref={canvasRef}
            className="editor-canvas"
            data-testid="editor-canvas"
            aria-label="Edited photo preview"
          />
          {!previewData ? (
            <img
              src={sourceImageDataUrl}
              alt={projectName}
              className="editor-canvas-fallback"
            />
          ) : null}
          {isShowingOriginal ? (
            <span className="original-pill" data-testid="original-indicator">
              Original
            </span>
          ) : null}
          {splitMode && !isShowingOriginal ? (
            <div className="split-overlay-controls">
              <input
                type="range"
                min={0}
                max={100}
                value={splitPosition}
                onChange={(e) => setSplitPosition(Number(e.target.value))}
                className="split-range"
                data-testid="before-after-split-slider"
                aria-label="Split comparison position"
              />
            </div>
          ) : null}
        </div>

        <div className="compare-bar">
          <button
            type="button"
            className={`compare-btn ${holdingOriginal ? 'is-active' : ''}`}
            onPointerDown={() => setHoldingOriginal(true)}
            onPointerUp={() => setHoldingOriginal(false)}
            onPointerLeave={() => setHoldingOriginal(false)}
            onPointerCancel={() => setHoldingOriginal(false)}
            onMouseDown={() => setHoldingOriginal(true)}
            onMouseUp={() => setHoldingOriginal(false)}
            onTouchStart={() => setHoldingOriginal(true)}
            onTouchEnd={() => setHoldingOriginal(false)}
            data-testid="before-after-hold"
            aria-label="Press and hold to view original"
          >
            <IconCompare size={16} />
            <span>Hold Before</span>
          </button>

          <button
            type="button"
            className={`compare-btn ${compareLocked ? 'is-active' : ''}`}
            aria-pressed={compareLocked}
            onClick={() => setCompareLocked((v) => !v)}
            data-testid="before-after-toggle"
          >
            <span>{compareLocked ? 'Showing Original' : 'Compare'}</span>
          </button>

          <button
            type="button"
            className={`compare-btn ${splitMode ? 'is-active' : ''}`}
            aria-pressed={splitMode}
            onClick={() => setSplitMode((v) => !v)}
            data-testid="before-after-split-toggle"
          >
            <span>Split</span>
          </button>
        </div>
      </div>

      <section className="bottom-sheet" aria-label="Editor Tools">
        <div className="sheet-controls">
          {activeTab === 'filters' ? (
            <div className="panel-stack" data-testid="panel-filters">
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip-btn ${filterCat === 'all' ? 'is-active' : ''}`}
                  onClick={() => setFilterCat('all')}
                  data-testid="filter-cat-all"
                >
                  All
                </button>
                {FILTER_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`chip-btn ${filterCat === cat.id ? 'is-active' : ''}`}
                    onClick={() => setFilterCat(cat.id)}
                    data-testid={`filter-cat-${cat.id}`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="slider-row">
                <span className="slider-label">Intensity</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={activeState.filterId === 'original' ? 0 : activeState.filterIntensity}
                  disabled={activeState.filterId === 'original'}
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerEnd}
                  onPointerCancel={handleSliderPointerEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    handleSliderChange((prev) => ({ ...prev, filterIntensity: val }));
                  }}
                  className="studio-slider"
                  data-testid="filter-intensity-slider"
                  aria-label="Filter intensity"
                />
                <span className="slider-value" data-testid="filter-intensity-value">
                  {activeState.filterId === 'original' ? 0 : activeState.filterIntensity}%
                </span>
              </div>

              <div className="tool-strip">
                {filteredPresets.map((preset) => {
                  const selected = activeState.filterId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`preset-card ${selected ? 'is-active' : ''}`}
                      onClick={() => handleSelectFilter(preset.id)}
                      aria-pressed={selected}
                      data-testid={`filter-preset-${preset.id}`}
                    >
                      <span className={`preset-swatch preset-swatch-${preset.category}`} />
                      <span className="preset-name">{preset.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeTab === 'portrait' ? (
            <div className="panel-stack" data-testid="panel-portrait">
              <div className="slider-row">
                <span className="slider-label">{currentPortraitMeta.label}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={activeState.portrait[activePortraitTool]}
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerEnd}
                  onPointerCancel={handleSliderPointerEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    handleSliderChange((prev) => ({
                      ...prev,
                      portrait: { ...prev.portrait, [activePortraitTool]: val },
                    }));
                  }}
                  className="studio-slider"
                  data-testid="portrait-slider"
                  aria-label={currentPortraitMeta.label}
                />
                <span className="slider-value" data-testid="portrait-slider-value">
                  {activeState.portrait[activePortraitTool]}
                </span>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={handleRestoreFace}
                  data-testid="portrait-restore-btn"
                  title="Reset all portrait effects"
                >
                  <IconReset size={13} />
                  <span>Restore</span>
                </button>
              </div>

              <div className="tool-strip">
                {PORTRAIT_TOOLS.map((tool) => {
                  const value = activeState.portrait[tool.key];
                  const selected = activePortraitTool === tool.key;
                  return (
                    <button
                      key={tool.key}
                      type="button"
                      className={`tool-pill ${selected ? 'is-active' : ''} ${value > 0 ? 'has-value' : ''}`}
                      onClick={() => setActivePortraitTool(tool.key)}
                      aria-pressed={selected}
                      data-testid={`portrait-tool-${tool.key}`}
                    >
                      <span className="tool-group-tag">{tool.group}</span>
                      <span className="tool-name">{tool.label}</span>
                      {value > 0 ? <span className="tool-badge">{value}</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeTab === 'adjust' ? (
            <div className="panel-stack" data-testid="panel-adjust">
              <div className="slider-row">
                <span className="slider-label">{currentAdjustMeta.label}</span>
                <input
                  type="range"
                  min={currentAdjustMeta.min}
                  max={currentAdjustMeta.max}
                  value={activeState.adjustments[activeAdjustTool]}
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerEnd}
                  onPointerCancel={handleSliderPointerEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    handleSliderChange((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: val },
                    }));
                  }}
                  className="studio-slider"
                  data-testid="adjust-slider"
                  aria-label={currentAdjustMeta.label}
                />
                <span className="slider-value" data-testid="adjust-slider-value">
                  {activeState.adjustments[activeAdjustTool]}
                </span>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() =>
                    commitState((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: 0 },
                    }))
                  }
                  data-testid="adjust-reset-btn"
                >
                  Reset
                </button>
              </div>

              <div className="tool-strip">
                {ADJUST_TOOLS.map((tool) => {
                  const value = activeState.adjustments[tool.key];
                  const selected = activeAdjustTool === tool.key;
                  return (
                    <button
                      key={tool.key}
                      type="button"
                      className={`tool-pill ${selected ? 'is-active' : ''} ${value !== 0 ? 'has-value' : ''}`}
                      onClick={() => setActiveAdjustTool(tool.key)}
                      aria-pressed={selected}
                      data-testid={`adjust-tool-${tool.key}`}
                    >
                      <span className="tool-name">{tool.label}</span>
                      {value !== 0 ? <span className="tool-badge">{value}</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeTab === 'crop' ? (
            <div className="panel-stack" data-testid="panel-crop">
              <div className="slider-row">
                <span className="slider-label">Straighten</span>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  value={activeState.crop.straighten}
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerEnd}
                  onPointerCancel={handleSliderPointerEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    handleSliderChange((prev) => ({
                      ...prev,
                      crop: { ...prev.crop, straighten: val },
                    }));
                  }}
                  className="studio-slider"
                  data-testid="crop-straighten-slider"
                  aria-label="Straighten angle"
                />
                <span className="slider-value" data-testid="crop-straighten-value">
                  {activeState.crop.straighten}°
                </span>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() =>
                    commitState((prev) => ({
                      ...prev,
                      crop: createDefaultCrop(),
                    }))
                  }
                  data-testid="crop-reset-btn"
                >
                  Reset
                </button>
              </div>

              <div className="crop-actions-row">
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => handleRotate(-90)}
                  data-testid="crop-rotate-left"
                >
                  <IconRotateLeft size={15} />
                  <span>-90°</span>
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => handleRotate(90)}
                  data-testid="crop-rotate-right"
                >
                  <IconRotateRight size={15} />
                  <span>+90°</span>
                </button>
                <button
                  type="button"
                  className={`chip-btn ${activeState.crop.flipHorizontal ? 'is-active' : ''}`}
                  onClick={() =>
                    commitState((prev) => ({
                      ...prev,
                      crop: {
                        ...prev.crop,
                        flipHorizontal: !prev.crop.flipHorizontal,
                      },
                    }))
                  }
                  data-testid="crop-flip-h"
                >
                  <IconFlipH size={15} />
                  <span>Flip H</span>
                </button>
                <button
                  type="button"
                  className={`chip-btn ${activeState.crop.flipVertical ? 'is-active' : ''}`}
                  onClick={() =>
                    commitState((prev) => ({
                      ...prev,
                      crop: {
                        ...prev.crop,
                        flipVertical: !prev.crop.flipVertical,
                      },
                    }))
                  }
                  data-testid="crop-flip-v"
                >
                  <IconFlipV size={15} />
                  <span>Flip V</span>
                </button>
              </div>

              <div className="chip-row">
                {CROP_ASPECTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`chip-btn ${activeState.crop.aspect === item.id ? 'is-active' : ''}`}
                    onClick={() => handleCropAspect(item.id)}
                    data-testid={`crop-aspect-${item.id}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <nav className="category-tabs" role="tablist" aria-label="Editor categories">
          {(
            [
              { id: 'filters', label: 'Filters' },
              { id: 'portrait', label: 'Portrait' },
              { id: 'adjust', label: 'Adjust' },
              { id: 'crop', label: 'Crop' },
            ] as { id: EditorTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`category-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              data-testid={`tab-${tab.id}`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </section>
    </div>
  );
}
