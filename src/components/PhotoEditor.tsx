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
  applyCropToImageData,
  applyFreezeBrushSegment,
  applyWarpBrushSegment,
  canRedo,
  canUndo,
  clearFreezeMask,
  cloneImageData,
  computeCenteredAspectCrop,
  createHistory,
  createInteractivePipelineCache,
  createPreviewScheduler,
  createThumbnailDataUrl,
  decodePersonMaskToFloat32,
  detectFaceLandmarksWithFallback,
  exportCanvasToDataUrl,
  extractImageDataFromSource,
  FILTER_CATEGORIES,
  FILTER_PRESETS,
  hasActiveFreeze,
  INTERACTIVE_PREVIEW_MAX_DIMENSION,
  loadImageElement,
  pushHistory,
  rasterizeObjectMask,
  redoHistory,
  releaseCanvas,
  renderEditPipelineToCanvas,
  renderFreezeOverlayToCanvas,
  renderObjectMaskOverlayToCanvas,
  resetWarpMesh,
  runInpaintPass,
  undoHistory,
  WebGLPreviewRenderer,
  type HistoryState,
  type InpaintTaskHandle,
} from '../engine';
import { generateProjectId, saveProject } from '../storage/projectStore';
import {
  createDefaultCrop,
  createDefaultHairStudioState,
  createDefaultObjectRemovalState,
  createDefaultPhotoEditState,
  createDefaultPortraitEffects,
  createDefaultRetouchState,
  createDefaultViewportTransform,
  normalizePhotoEditState,
  type AdjustmentKey,
  type CropAspectPreset,
  type EditorTab,
  type FilterCategory,
  type FilterPresetId,
  type PhotoEditState,
  type PhotoProject,
  type Point2D,
  type PortraitToolKey,
  type ReshapeMode,
  type RetouchToolKey,
  type RotationDegrees,
  type ViewportTransform,
} from '../types/studio';
import { EditorViewport } from './EditorViewport';
import { HairPanel, type HairRefineBrushMode, type HairSubTab } from './HairPanel';
import { HealPanel, MagnifierLoupe } from './HealPanel';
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
import { ObjectRemoverPanel, type ObjectRemoverTool } from './ObjectRemoverPanel';
import { ReshapePanel } from './ReshapePanel';
import { RetouchPanel, type RetouchRefineTarget } from './RetouchPanel';
import { SmoothSlider } from './SmoothSlider';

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

interface RenderJob {
  previewData: ImageData;
  editState: PhotoEditState;
  inpaintedLayer: ImageData | null;
  personMask: Float32Array | null;
  isShowingOriginal: boolean;
  splitMode: boolean;
  splitPosition: number;
}

export function PhotoEditor({
  initialProject,
  sourceImageDataUrl,
  initialName,
  onBack,
  onProjectSaved,
}: PhotoEditorProps): ReactElement {
  const initialEditState = useMemo(
    () =>
      initialProject?.editState
        ? normalizePhotoEditState(initialProject.editState)
        : createDefaultPhotoEditState(null),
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
  const draftStateRef = useRef<PhotoEditState | null>(null);
  const liveEditRef = useRef<PhotoEditState | null>(null);
  const isPointerScrubbingRef = useRef(false);

  const activeState = draftState ?? history.present;

  const [activeTab, setActiveTab] = useState<EditorTab>('filters');
  const [filterCat, setFilterCat] = useState<FilterCategory | 'all'>('all');
  const [activePortraitTool, setActivePortraitTool] =
    useState<PortraitToolKey>('skinSmooth');
  const [activeAdjustTool, setActiveAdjustTool] =
    useState<AdjustmentKey>('exposure');

  // Round 2 tool states
  const [activeRetouchTool, setActiveRetouchTool] =
    useState<RetouchToolKey>('skinSmooth');
  const [retouchRefineTarget, setRetouchRefineTarget] =
    useState<RetouchRefineTarget>('none');
  const [retouchRefineBrushSize, setRetouchRefineBrushSize] = useState(0.035);

  const [healMode, setHealMode] = useState<'spot' | 'stroke'>('spot');
  const [healBrushSize, setHealBrushSize] = useState(0.035);
  const [healFeather, setHealFeather] = useState(0.45);

  const [reshapeMode, setReshapeMode] = useState<ReshapeMode>('push');
  const [reshapeBrushSize, setReshapeBrushSize] = useState(0.06);
  const [reshapeStrength, setReshapeStrength] = useState(20);
  const [reshapeFreezeErase, setReshapeFreezeErase] = useState(false);

  const [hairSubTab, setHairSubTab] = useState<HairSubTab>('color');
  const [hairRefineMode, setHairRefineMode] = useState<HairRefineBrushMode>('add');
  const [hairRefineBrushSize, setHairRefineBrushSize] = useState(0.05);

  const [removerTool, setRemoverTool] = useState<ObjectRemoverTool>('brush');
  const [removerBrushSize, setRemoverBrushSize] = useState(0.05);
  const [isRemovingObject, setIsRemovingObject] = useState(false);
  const [removerProgress, setRemoverProgress] = useState(0);

  const [viewportTransform, setViewportTransform] = useState<ViewportTransform>(
    createDefaultViewportTransform
  );

  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const [compareLocked, setCompareLocked] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitPosition, setSplitPosition] = useState(50);

  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [previewData, setPreviewData] = useState<ImageData | null>(null);
  const [resolvedInpaintedLayer, setResolvedInpaintedLayer] =
    useState<ImageData | null>(null);
  const [resolvedPersonMask, setResolvedPersonMask] =
    useState<Float32Array | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const freezeOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectMaskOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglRendererRef = useRef<WebGLPreviewRenderer | null>(null);
  const offscreenGlCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipelineCacheRef = useRef(createInteractivePipelineCache());
  const inpaintTaskRef = useRef<InpaintTaskHandle | null>(null);
  const strokeSessionRef = useRef<{
    id: string;
    lastPoint: Point2D;
    active: boolean;
  } | null>(null);
  const previewSchedulerRef = useRef<ReturnType<
    typeof createPreviewScheduler<RenderJob>
  > | null>(null);

  const isShowingOriginal = holdingOriginal || compareLocked;

  const showToast = useCallback((msg: string) => {
    setStatusMessage(msg);
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const timer = setTimeout(() => setStatusMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [statusMessage]);

  // Load source image, extract 1080px interactive buffer, and run offline landmarks
  useEffect(() => {
    let cancelled = false;
    setSourceImage(null);
    setPreviewData(null);
    pipelineCacheRef.current.invalidate();

    loadImageElement(sourceImageDataUrl)
      .then(async (img) => {
        if (cancelled) return;
        setSourceImage(img);
        const extracted = extractImageDataFromSource(
          img,
          INTERACTIVE_PREVIEW_MAX_DIMENSION
        );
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

  // Decode persisted object-removal layer when DataURL changes
  const inpaintedDataUrl = activeState.objectRemoval.inpaintedLayerDataUrl;
  useEffect(() => {
    if (!inpaintedDataUrl) {
      setResolvedInpaintedLayer(null);
      return;
    }
    let cancelled = false;
    loadImageElement(inpaintedDataUrl)
      .then((img) => {
        if (cancelled) return;
        setResolvedInpaintedLayer(extractImageDataFromSource(img));
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedInpaintedLayer(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [inpaintedDataUrl]);

  // Decode optional Apple Vision personMaskDataUrl once preview dimensions are known
  const personMaskUrl = activeState.landmarks?.personMaskDataUrl;
  useEffect(() => {
    if (!personMaskUrl || !previewData) {
      setResolvedPersonMask(null);
      return;
    }
    let cancelled = false;
    decodePersonMaskToFloat32(personMaskUrl, previewData.width, previewData.height)
      .then((mask) => {
        if (!cancelled) {
          setResolvedPersonMask(mask);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedPersonMask(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [personMaskUrl, previewData]);

  // Cancel active inpaint worker on unmount
  useEffect(() => {
    return () => {
      inpaintTaskRef.current?.cancel();
      inpaintTaskRef.current = null;
    };
  }, []);

  // Initialize rAF preview scheduler + 8-bit WebGL2 renderer
  useEffect(() => {
    const scheduler = createPreviewScheduler<RenderJob>((job) => {
      const displayCanvas = canvasRef.current;
      if (!displayCanvas) return;

      if (job.isShowingOriginal) {
        renderEditPipelineToCanvas(job.previewData, job.editState, displayCanvas, {
          bypassEdits: true,
        });
        return;
      }

      if (!offscreenGlCanvasRef.current) {
        offscreenGlCanvasRef.current = document.createElement('canvas');
      }
      if (!webglRendererRef.current) {
        webglRendererRef.current = new WebGLPreviewRenderer(
          offscreenGlCanvasRef.current
        );
      }

      const upstream = pipelineCacheRef.current.getUpstreamBuffer(
        job.previewData,
        job.editState,
        {
          inpaintedLayer: job.inpaintedLayer,
          personMask: job.personMask,
        }
      );

      if (job.splitMode) {
        webglRendererRef.current.render(upstream, {
          adjustments: job.editState.adjustments,
          filterId: job.editState.filterId,
          filterIntensity: job.editState.filterIntensity,
          bypassEdits: false,
        });

        const editedCanvas = offscreenGlCanvasRef.current;
        const originalCanvas = renderEditPipelineToCanvas(
          job.previewData,
          job.editState,
          undefined,
          { bypassEdits: true }
        );
        displayCanvas.width = editedCanvas.width;
        displayCanvas.height = editedCanvas.height;
        const ctx = displayCanvas.getContext('2d');
        if (!ctx) {
          releaseCanvas(originalCanvas);
          return;
        }

        ctx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
        ctx.drawImage(editedCanvas, 0, 0);

        const splitX = Math.round((job.splitPosition / 100) * displayCanvas.width);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, displayCanvas.height);
        ctx.clip();
        ctx.drawImage(
          originalCanvas,
          0,
          0,
          displayCanvas.width,
          displayCanvas.height
        );
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(2, Math.round(displayCanvas.width * 0.004));
        ctx.beginPath();
        ctx.moveTo(splitX, 0);
        ctx.lineTo(splitX, displayCanvas.height);
        ctx.stroke();
        ctx.restore();

        releaseCanvas(originalCanvas);
        return;
      }

      if (!webglRendererRef.current.isWebGL2Active()) {
        const directRenderer = new WebGLPreviewRenderer(displayCanvas);
        directRenderer.render(upstream, {
          adjustments: job.editState.adjustments,
          filterId: job.editState.filterId,
          filterIntensity: job.editState.filterIntensity,
          bypassEdits: false,
        });
        directRenderer.dispose();
        return;
      }

      webglRendererRef.current.render(upstream, {
        adjustments: job.editState.adjustments,
        filterId: job.editState.filterId,
        filterIntensity: job.editState.filterIntensity,
        bypassEdits: false,
      });
      const glCanvas = offscreenGlCanvasRef.current;
      if (
        displayCanvas.width !== glCanvas.width ||
        displayCanvas.height !== glCanvas.height
      ) {
        displayCanvas.width = glCanvas.width;
        displayCanvas.height = glCanvas.height;
      }
      const ctx = displayCanvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
        ctx.drawImage(glCanvas, 0, 0);
      }
    });

    previewSchedulerRef.current = scheduler;
    return () => {
      scheduler.cancel();
      previewSchedulerRef.current = null;
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      releaseCanvas(offscreenGlCanvasRef.current);
      offscreenGlCanvasRef.current = null;
    };
  }, []);

  // Schedule render on state/preview changes
  useEffect(() => {
    if (!previewData || !previewSchedulerRef.current) return;
    liveEditRef.current = activeState;
    previewSchedulerRef.current.schedule({
      previewData,
      editState: activeState,
      inpaintedLayer: resolvedInpaintedLayer,
      personMask: resolvedPersonMask,
      isShowingOriginal,
      splitMode,
      splitPosition,
    });
    if (isShowingOriginal || !isPointerScrubbingRef.current) {
      previewSchedulerRef.current.flush();
    }
  }, [
    previewData,
    activeState,
    resolvedInpaintedLayer,
    resolvedPersonMask,
    isShowingOriginal,
    splitMode,
    splitPosition,
  ]);

  // Decoupled 60 FPS live GPU update on pointermove without React re-renders
  const scheduleLiveGpuRender = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      if (!previewData || !previewSchedulerRef.current) return;
      const base = liveEditRef.current ?? activeState;
      const next = updater(base);
      liveEditRef.current = next;
      previewSchedulerRef.current.schedule({
        previewData,
        editState: next,
        inpaintedLayer: resolvedInpaintedLayer,
        personMask: resolvedPersonMask,
        isShowingOriginal,
        splitMode,
        splitPosition,
      });
    },
    [
      previewData,
      activeState,
      resolvedInpaintedLayer,
      resolvedPersonMask,
      isShowingOriginal,
      splitMode,
      splitPosition,
    ]
  );

  // Render Freeze / Object Mask overlays
  useEffect(() => {
    const canvas = freezeOverlayCanvasRef.current;
    if (!canvas || activeTab !== 'reshape' || !hasActiveFreeze(activeState.liquify)) {
      return;
    }
    const w = previewData?.width ?? 480;
    const h = previewData?.height ?? 600;
    renderFreezeOverlayToCanvas(canvas, activeState.liquify, w, h);
  }, [activeTab, activeState.liquify, previewData]);

  useEffect(() => {
    const canvas = objectMaskOverlayCanvasRef.current;
    if (
      !canvas ||
      activeTab !== 'remover' ||
      activeState.objectRemoval.strokes.length === 0
    ) {
      return;
    }
    const w = previewData?.width ?? 480;
    const h = previewData?.height ?? 600;
    renderObjectMaskOverlayToCanvas(
      canvas,
      w,
      h,
      activeState.objectRemoval.strokes
    );
  }, [activeTab, activeState.objectRemoval.strokes, previewData]);

  const commitState = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      draftStateRef.current = null;
      liveEditRef.current = null;
      setDraftState(null);
      setHistory((prev) => pushHistory(prev, updater(prev.present)));
    },
    []
  );

  const handleSliderChange = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      if (isPointerScrubbingRef.current) {
        const next = updater(draftStateRef.current ?? history.present);
        draftStateRef.current = next;
        liveEditRef.current = next;
        setDraftState(next);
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
    const finalDraft = draftStateRef.current ?? liveEditRef.current;
    draftStateRef.current = null;
    liveEditRef.current = null;
    if (finalDraft) {
      setHistory((prev) => pushHistory(prev, finalDraft));
      setDraftState(null);
    }
  }, []);

  const handleUndo = () => {
    draftStateRef.current = null;
    liveEditRef.current = null;
    setDraftState(null);
    setHistory((prev) => undoHistory(prev));
  };

  const handleRedo = () => {
    draftStateRef.current = null;
    liveEditRef.current = null;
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
      let inpaintedLayer = resolvedInpaintedLayer;
      if (!inpaintedLayer && activeState.objectRemoval.inpaintedLayerDataUrl) {
        try {
          const layerImg = await loadImageElement(
            activeState.objectRemoval.inpaintedLayerDataUrl
          );
          inpaintedLayer = extractImageDataFromSource(layerImg);
        } catch {
          inpaintedLayer = null;
        }
      }
      let thumbnailDataUrl = sourceImageDataUrl;
      if (renderSource) {
        const thumbCanvas = renderEditPipelineToCanvas(
          renderSource,
          activeState,
          undefined,
          { maxDimension: 360, inpaintedLayer, personMask: resolvedPersonMask }
        );
        thumbnailDataUrl = createThumbnailDataUrl(thumbCanvas, 280);
        releaseCanvas(thumbCanvas);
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
      let inpaintedLayer = resolvedInpaintedLayer;
      if (!inpaintedLayer && activeState.objectRemoval.inpaintedLayerDataUrl) {
        try {
          const layerImg = await loadImageElement(
            activeState.objectRemoval.inpaintedLayerDataUrl
          );
          inpaintedLayer = extractImageDataFromSource(layerImg);
        } catch {
          inpaintedLayer = null;
        }
      }
      const fullW =
        sourceImage?.naturalWidth || previewData?.width || 480;
      const fullH =
        sourceImage?.naturalHeight || previewData?.height || 600;
      const exportPersonMask = activeState.landmarks?.personMaskDataUrl
        ? await decodePersonMaskToFloat32(
            activeState.landmarks.personMaskDataUrl,
            fullW,
            fullH
          )
        : null;

      const fullCanvas = renderEditPipelineToCanvas(
        renderSource,
        activeState,
        undefined,
        { inpaintedLayer, personMask: exportPersonMask }
      );
      const dataUrl = exportCanvasToDataUrl(fullCanvas, 'image/png', 0.95);
      releaseCanvas(fullCanvas);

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

  const interactiveToolActive =
    (activeTab === 'retouch' && retouchRefineTarget !== 'none') ||
    activeTab === 'heal' ||
    activeTab === 'reshape' ||
    (activeTab === 'hair' && hairSubTab === 'refine') ||
    (activeTab === 'remover' && !isRemovingObject);

  const activeBrushSize =
    activeTab === 'retouch'
      ? retouchRefineBrushSize
      : activeTab === 'heal'
        ? healBrushSize
        : activeTab === 'reshape'
          ? reshapeBrushSize
          : activeTab === 'hair'
            ? hairRefineBrushSize
            : removerBrushSize;

  const updateDraft = useCallback(
    (updater: (prev: PhotoEditState) => PhotoEditState) => {
      const next = updater(draftStateRef.current ?? history.present);
      draftStateRef.current = next;
      liveEditRef.current = next;
      setDraftState(next);
    },
    [history.present]
  );

  const handleStrokeStart = useCallback(
    (pt: Point2D) => {
      if (!interactiveToolActive) return;
      const strokeId = `stroke_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      isPointerScrubbingRef.current = true;
      strokeSessionRef.current = { id: strokeId, lastPoint: pt, active: true };

      if (activeTab === 'retouch' && retouchRefineTarget !== 'none') {
        const target = retouchRefineTarget;
        updateDraft((prev) => ({
          ...prev,
          retouch: {
            ...prev.retouch,
            refineStrokes: [
              ...prev.retouch.refineStrokes,
              {
                id: strokeId,
                target,
                points: [pt],
                brushSize: retouchRefineBrushSize,
              },
            ],
          },
        }));
      } else if (activeTab === 'heal') {
        updateDraft((prev) => ({
          ...prev,
          healStrokes: [
            ...prev.healStrokes,
            {
              id: strokeId,
              mode: healMode,
              points: [pt],
              brushSize: healBrushSize,
              feather: healFeather,
            },
          ],
        }));
      } else if (activeTab === 'reshape') {
        updateDraft((prev) => ({
          ...prev,
          liquify:
            reshapeMode === 'freeze'
              ? applyFreezeBrushSegment(
                  prev.liquify,
                  pt,
                  pt,
                  reshapeBrushSize,
                  reshapeFreezeErase
                )
              : applyWarpBrushSegment(
                  prev.liquify,
                  reshapeMode,
                  pt,
                  pt,
                  reshapeBrushSize,
                  reshapeStrength
                ),
        }));
      } else if (activeTab === 'hair' && hairSubTab === 'refine') {
        updateDraft((prev) => ({
          ...prev,
          hair: {
            ...prev.hair,
            maskStrokes: [
              ...prev.hair.maskStrokes,
              {
                id: strokeId,
                mode: hairRefineMode,
                points: [pt],
                brushSize: hairRefineBrushSize,
              },
            ],
          },
        }));
      } else if (activeTab === 'remover') {
        updateDraft((prev) => ({
          ...prev,
          objectRemoval: {
            ...prev.objectRemoval,
            strokes: [
              ...prev.objectRemoval.strokes,
              {
                id: strokeId,
                tool: removerTool,
                points: [pt],
                brushSize: removerBrushSize,
              },
            ],
          },
        }));
      }
    },
    [
      interactiveToolActive,
      activeTab,
      retouchRefineTarget,
      retouchRefineBrushSize,
      healMode,
      healBrushSize,
      healFeather,
      reshapeMode,
      reshapeBrushSize,
      reshapeStrength,
      reshapeFreezeErase,
      hairSubTab,
      hairRefineMode,
      hairRefineBrushSize,
      removerTool,
      removerBrushSize,
      updateDraft,
    ]
  );

  const handleStrokeMove = useCallback(
    (pt: Point2D) => {
      const session = strokeSessionRef.current;
      if (!session || !session.active) return;
      const prevPt = session.lastPoint;
      const dist = Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y);
      if (dist < 0.002) return;
      session.lastPoint = pt;

      if (activeTab === 'retouch' && retouchRefineTarget !== 'none') {
        updateDraft((prev) => {
          const strokes = [...prev.retouch.refineStrokes];
          const last = strokes[strokes.length - 1];
          if (!last || last.id !== session.id) return prev;
          strokes[strokes.length - 1] = { ...last, points: [...last.points, pt] };
          return { ...prev, retouch: { ...prev.retouch, refineStrokes: strokes } };
        });
      } else if (activeTab === 'heal' && healMode === 'stroke') {
        updateDraft((prev) => {
          const strokes = [...prev.healStrokes];
          const last = strokes[strokes.length - 1];
          if (!last || last.id !== session.id) return prev;
          strokes[strokes.length - 1] = { ...last, points: [...last.points, pt] };
          return { ...prev, healStrokes: strokes };
        });
      } else if (activeTab === 'reshape') {
        updateDraft((prev) => ({
          ...prev,
          liquify:
            reshapeMode === 'freeze'
              ? applyFreezeBrushSegment(
                  prev.liquify,
                  prevPt,
                  pt,
                  reshapeBrushSize,
                  reshapeFreezeErase
                )
              : applyWarpBrushSegment(
                  prev.liquify,
                  reshapeMode,
                  prevPt,
                  pt,
                  reshapeBrushSize,
                  reshapeStrength
                ),
        }));
      } else if (activeTab === 'hair' && hairSubTab === 'refine') {
        updateDraft((prev) => {
          const strokes = [...prev.hair.maskStrokes];
          const last = strokes[strokes.length - 1];
          if (!last || last.id !== session.id) return prev;
          strokes[strokes.length - 1] = { ...last, points: [...last.points, pt] };
          return { ...prev, hair: { ...prev.hair, maskStrokes: strokes } };
        });
      } else if (activeTab === 'remover') {
        updateDraft((prev) => {
          const strokes = [...prev.objectRemoval.strokes];
          const last = strokes[strokes.length - 1];
          if (!last || last.id !== session.id) return prev;
          strokes[strokes.length - 1] = { ...last, points: [...last.points, pt] };
          return {
            ...prev,
            objectRemoval: { ...prev.objectRemoval, strokes },
          };
        });
      }
    },
    [
      activeTab,
      retouchRefineTarget,
      healMode,
      reshapeMode,
      reshapeBrushSize,
      reshapeStrength,
      reshapeFreezeErase,
      hairSubTab,
      updateDraft,
    ]
  );

  const handleStrokeEnd = useCallback(() => {
    const session = strokeSessionRef.current;
    strokeSessionRef.current = null;
    isPointerScrubbingRef.current = false;
    if (!session || !session.active) return;

    const finalDraft = draftStateRef.current;
    draftStateRef.current = null;
    liveEditRef.current = null;
    if (finalDraft) {
      setHistory((prev) => pushHistory(prev, finalDraft));
      setDraftState(null);
    }
  }, []);

  const handleStrokeCancel = useCallback(() => {
    strokeSessionRef.current = null;
    isPointerScrubbingRef.current = false;
    draftStateRef.current = null;
    liveEditRef.current = null;
    setDraftState(null);
  }, []);

  const handleRemoveObject = async () => {
    if (!previewData || activeState.objectRemoval.strokes.length === 0 || isRemovingObject) {
      return;
    }
    const cropped = applyCropToImageData(previewData, activeState.crop);
    const base =
      resolvedInpaintedLayer &&
      resolvedInpaintedLayer.width === cropped.width &&
      resolvedInpaintedLayer.height === cropped.height
        ? cloneImageData(resolvedInpaintedLayer)
        : cropped;

    const mask = rasterizeObjectMask(
      base.width,
      base.height,
      activeState.objectRemoval.strokes
    );

    setIsRemovingObject(true);
    setRemoverProgress(0.05);
    const handle = runInpaintPass(base, mask, {
      passIndex: activeState.objectRemoval.passCount + 1,
      onProgress: (p) => setRemoverProgress(p),
    });
    inpaintTaskRef.current = handle;

    try {
      const result = await handle.promise;
      if (result.cancelled || !result.imageData) {
        showToast('Object removal cancelled');
        return;
      }
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = result.imageData.width;
      tempCanvas.height = result.imageData.height;
      const ctx = tempCanvas.getContext('2d');
      if (ctx) {
        ctx.putImageData(result.imageData, 0, 0);
      }
      const dataUrl = tempCanvas.toDataURL('image/png');
      releaseCanvas(tempCanvas);

      setResolvedInpaintedLayer(result.imageData);
      commitState((prev) => ({
        ...prev,
        objectRemoval: {
          strokes: [],
          inpaintedLayerDataUrl: dataUrl,
          passCount: prev.objectRemoval.passCount + 1,
        },
      }));
      showToast('Object removed locally');
    } catch {
      showToast('Object removal failed');
    } finally {
      inpaintTaskRef.current = null;
      setIsRemovingObject(false);
      setRemoverProgress(0);
    }
  };

  const handleCancelRemoveObject = () => {
    inpaintTaskRef.current?.cancel();
    inpaintTaskRef.current = null;
    setIsRemovingObject(false);
    setRemoverProgress(0);
  };

  const handleResetRemovedLayer = () => {
    setResolvedInpaintedLayer(null);
    commitState((prev) => ({
      ...prev,
      objectRemoval: createDefaultObjectRemovalState(),
    }));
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
        <div
          className="toast-banner toast-floating"
          role="status"
          data-testid="editor-status-banner"
        >
          {statusMessage}
        </div>
      ) : null}

      <div
        className="editor-viewport"
        data-testid="editor-viewport"
        data-showing-original={isShowingOriginal ? 'true' : 'false'}
      >
        <EditorViewport
          imageWidth={previewData?.width ?? sourceImage?.naturalWidth ?? 480}
          imageHeight={previewData?.height ?? sourceImage?.naturalHeight ?? 600}
          transform={viewportTransform}
          onTransformChange={setViewportTransform}
          interactiveToolActive={interactiveToolActive}
          brushSize={activeBrushSize}
          showBrushCursor={interactiveToolActive}
          onStrokeStart={handleStrokeStart}
          onStrokeMove={handleStrokeMove}
          onStrokeEnd={handleStrokeEnd}
          onStrokeCancel={handleStrokeCancel}
          renderCanvasOverlay={() => (
            <>
              {activeTab === 'reshape' && hasActiveFreeze(activeState.liquify) ? (
                <canvas
                  ref={freezeOverlayCanvasRef}
                  className="mask-overlay-canvas"
                  data-testid="reshape-freeze-overlay"
                />
              ) : null}
              {activeTab === 'remover' &&
              activeState.objectRemoval.strokes.length > 0 ? (
                <canvas
                  ref={objectMaskOverlayCanvasRef}
                  className="mask-overlay-canvas"
                  data-testid="remover-mask-overlay"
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
            </>
          )}
          renderViewportOverlay={(ctx) =>
            activeTab === 'heal' ? (
              <MagnifierLoupe
                active={ctx.isDrawingStroke}
                pointer={ctx.activePointerImage}
                sourceCanvas={canvasRef.current}
                brushSize={healBrushSize}
                viewportPoint={ctx.activePointerScreen}
              />
            ) : null
          }
        >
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
        </EditorViewport>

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

              <SmoothSlider
                label="Intensity"
                min={0}
                max={100}
                step={0.5}
                defaultValue={80}
                unit="%"
                value={activeState.filterId === 'original' ? 0 : activeState.filterIntensity}
                disabled={activeState.filterId === 'original'}
                onLiveChange={(val) =>
                  scheduleLiveGpuRender((prev) => ({
                    ...prev,
                    filterIntensity: val,
                  }))
                }
                onCommit={(val) =>
                  commitState((prev) => ({ ...prev, filterIntensity: val }))
                }
                onChange={(val) =>
                  handleSliderChange((prev) => ({ ...prev, filterIntensity: val }))
                }
                onReset={() =>
                  commitState((prev) => ({ ...prev, filterIntensity: 80 }))
                }
                testId="filter-intensity-slider"
                valueTestId="filter-intensity-value"
                ariaLabel="Filter intensity"
              />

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

          {activeTab === 'retouch' ? (
            <RetouchPanel
              value={activeState.retouch}
              activeTool={activeRetouchTool}
              onSelectTool={setActiveRetouchTool}
              onChange={(nextRetouch) =>
                handleSliderChange((prev) => ({
                  ...prev,
                  retouch: nextRetouch,
                }))
              }
              onSliderPointerDown={handleSliderPointerDown}
              onSliderPointerEnd={handleSliderPointerEnd}
              refineTarget={retouchRefineTarget}
              onSelectRefineTarget={setRetouchRefineTarget}
              refineBrushSize={retouchRefineBrushSize}
              onChangeRefineBrushSize={setRetouchRefineBrushSize}
              onClearRefineStrokes={() =>
                commitState((prev) => ({
                  ...prev,
                  retouch: { ...prev.retouch, refineStrokes: [] },
                }))
              }
              onReset={() =>
                commitState((prev) => ({
                  ...prev,
                  retouch: createDefaultRetouchState(),
                }))
              }
            />
          ) : null}

          {activeTab === 'heal' ? (
            <HealPanel
              mode={healMode}
              onChangeMode={setHealMode}
              brushSize={healBrushSize}
              onChangeBrushSize={setHealBrushSize}
              feather={healFeather}
              onChangeFeather={setHealFeather}
              strokes={activeState.healStrokes}
              onUndoStroke={() =>
                commitState((prev) => ({
                  ...prev,
                  healStrokes: prev.healStrokes.slice(0, -1),
                }))
              }
              onClearAll={() =>
                commitState((prev) => ({
                  ...prev,
                  healStrokes: [],
                }))
              }
            />
          ) : null}

          {activeTab === 'reshape' ? (
            <ReshapePanel
              mesh={activeState.liquify}
              activeMode={reshapeMode}
              brushSize={reshapeBrushSize}
              strength={reshapeStrength}
              freezeErase={reshapeFreezeErase}
              onModeChange={setReshapeMode}
              onBrushSizeChange={setReshapeBrushSize}
              onStrengthChange={setReshapeStrength}
              onFreezeEraseChange={setReshapeFreezeErase}
              onClearFreeze={() =>
                commitState((prev) => ({
                  ...prev,
                  liquify: clearFreezeMask(prev.liquify),
                }))
              }
              onResetReshape={() =>
                commitState((prev) => ({
                  ...prev,
                  liquify: resetWarpMesh(prev.liquify),
                }))
              }
            />
          ) : null}

          {activeTab === 'hair' ? (
            <HairPanel
              hair={activeState.hair}
              activeSubTab={hairSubTab}
              refineMode={hairRefineMode}
              refineBrushSize={hairRefineBrushSize}
              onSubTabChange={setHairSubTab}
              onRefineModeChange={setHairRefineMode}
              onRefineBrushSizeChange={setHairRefineBrushSize}
              onChange={(updater) =>
                commitState((prev) => ({
                  ...prev,
                  hair: updater(prev.hair),
                }))
              }
              onSliderChange={(updater) =>
                handleSliderChange((prev) => ({
                  ...prev,
                  hair: updater(prev.hair),
                }))
              }
              onSliderPointerDown={handleSliderPointerDown}
              onSliderPointerEnd={handleSliderPointerEnd}
              onReset={() =>
                commitState((prev) => ({
                  ...prev,
                  hair: createDefaultHairStudioState(),
                }))
              }
            />
          ) : null}

          {activeTab === 'remover' ? (
            <ObjectRemoverPanel
              activeTool={removerTool}
              onSelectTool={setRemoverTool}
              brushSize={removerBrushSize}
              onChangeBrushSize={setRemoverBrushSize}
              strokesCount={activeState.objectRemoval.strokes.length}
              passCount={activeState.objectRemoval.passCount}
              hasRemovedLayer={
                activeState.objectRemoval.inpaintedLayerDataUrl !== null
              }
              isProcessing={isRemovingObject}
              progress={removerProgress}
              onClearMask={() =>
                commitState((prev) => ({
                  ...prev,
                  objectRemoval: { ...prev.objectRemoval, strokes: [] },
                }))
              }
              onRemoveObject={() => void handleRemoveObject()}
              onCancel={handleCancelRemoveObject}
              onResetRemovedLayer={handleResetRemovedLayer}
            />
          ) : null}

          {activeTab === 'portrait' ? (
            <div className="panel-stack" data-testid="panel-portrait">
              <div className="slider-row">
                <SmoothSlider
                  label={currentPortraitMeta.label}
                  min={0}
                  max={100}
                  step={0.5}
                  defaultValue={0}
                  value={activeState.portrait[activePortraitTool]}
                  onPointerDown={handleSliderPointerDown}
                  onPointerEnd={handleSliderPointerEnd}
                  onChange={(val) =>
                    handleSliderChange((prev) => ({
                      ...prev,
                      portrait: { ...prev.portrait, [activePortraitTool]: val },
                    }))
                  }
                  onReset={() =>
                    commitState((prev) => ({
                      ...prev,
                      portrait: { ...prev.portrait, [activePortraitTool]: 0 },
                    }))
                  }
                  testId="portrait-slider"
                  valueTestId="portrait-slider-value"
                  ariaLabel={currentPortraitMeta.label}
                  className="slider-flex-grow"
                />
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
                <SmoothSlider
                  label={currentAdjustMeta.label}
                  min={currentAdjustMeta.min}
                  max={currentAdjustMeta.max}
                  step={0.5}
                  defaultValue={0}
                  value={activeState.adjustments[activeAdjustTool]}
                  onLiveChange={(val) =>
                    scheduleLiveGpuRender((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: val },
                    }))
                  }
                  onCommit={(val) =>
                    commitState((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: val },
                    }))
                  }
                  onChange={(val) =>
                    handleSliderChange((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: val },
                    }))
                  }
                  onReset={() =>
                    commitState((prev) => ({
                      ...prev,
                      adjustments: { ...prev.adjustments, [activeAdjustTool]: 0 },
                    }))
                  }
                  testId="adjust-slider"
                  valueTestId="adjust-slider-value"
                  ariaLabel={currentAdjustMeta.label}
                  className="slider-flex-grow"
                />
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
                <SmoothSlider
                  label="Straighten"
                  min={-45}
                  max={45}
                  step={0.5}
                  defaultValue={0}
                  unit="°"
                  value={activeState.crop.straighten}
                  onPointerDown={handleSliderPointerDown}
                  onPointerEnd={handleSliderPointerEnd}
                  onChange={(val) =>
                    handleSliderChange((prev) => ({
                      ...prev,
                      crop: { ...prev.crop, straighten: val },
                    }))
                  }
                  onReset={() =>
                    commitState((prev) => ({
                      ...prev,
                      crop: { ...prev.crop, straighten: 0 },
                    }))
                  }
                  testId="crop-straighten-slider"
                  valueTestId="crop-straighten-value"
                  ariaLabel="Straighten angle"
                  className="slider-flex-grow"
                />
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
              { id: 'retouch', label: 'Retouch' },
              { id: 'heal', label: 'Heal' },
              { id: 'reshape', label: 'Reshape' },
              { id: 'hair', label: 'Hair' },
              { id: 'remover', label: 'Remove' },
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
