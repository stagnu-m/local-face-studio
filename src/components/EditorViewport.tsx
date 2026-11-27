import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type WheelEvent,
} from 'react';
import {
  clampViewportTransform,
  computeDoubleTapZoom,
  computeFitRect,
  computePinchTransform,
  imageBrushRadiusToScreen,
  MAX_VIEWPORT_SCALE,
  MIN_VIEWPORT_SCALE,
  screenToImage,
  stepViewportZoom,
  type ViewportSize,
} from '../engine/viewport';
import type { Point2D, ViewportTransform } from '../types/studio';
import { IconZoomIn, IconZoomOut } from './Icons';

export interface ViewportOverlayContext {
  transform: ViewportTransform;
  containerSize: ViewportSize;
  imageSize: ViewportSize;
  activePointerScreen: Point2D | null;
  activePointerImage: Point2D | null;
  isDrawingStroke: boolean;
}

export interface EditorViewportProps {
  imageWidth: number;
  imageHeight: number;
  transform: ViewportTransform;
  onTransformChange: (next: ViewportTransform) => void;
  interactiveToolActive?: boolean;
  brushSize?: number;
  showBrushCursor?: boolean;
  onStrokeStart?: (imagePoint: Point2D) => void;
  onStrokeMove?: (imagePoint: Point2D) => void;
  onStrokeEnd?: (imagePoint: Point2D) => void;
  onStrokeCancel?: () => void;
  renderCanvasOverlay?: (ctx: ViewportOverlayContext) => ReactNode;
  renderViewportOverlay?: (ctx: ViewportOverlayContext) => ReactNode;
  children: ReactNode;
}

interface ActivePointer {
  x: number;
  y: number;
}

function getTwoPointerMetrics(pointers: Map<number, ActivePointer>): {
  midpoint: Point2D;
  distance: number;
} {
  const values = Array.from(pointers.values());
  const p0 = values[0];
  const p1 = values[1];
  return {
    midpoint: { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 },
    distance: Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
  };
}

export function EditorViewport({
  imageWidth,
  imageHeight,
  transform,
  onTransformChange,
  interactiveToolActive = false,
  brushSize = 0.04,
  showBrushCursor = false,
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
  onStrokeCancel,
  renderCanvasOverlay,
  renderViewportOverlay,
  children,
}: EditorViewportProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState<ViewportSize>({
    width: 360,
    height: 440,
  });

  const imageSize = useMemo<ViewportSize>(
    () => ({
      width: Math.max(1, imageWidth),
      height: Math.max(1, imageHeight),
    }),
    [imageWidth, imageHeight]
  );

  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const pinchStartRef = useRef<{
    transform: ViewportTransform;
    midpoint: Point2D;
    distance: number;
  } | null>(null);
  const panStartRef = useRef<{
    pointerId: number;
    startPoint: Point2D;
    startTransform: ViewportTransform;
  } | null>(null);
  const strokePointerIdRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; point: Point2D } | null>(null);

  const [activePointerScreen, setActivePointerScreen] = useState<Point2D | null>(null);
  const [isDrawingStroke, setIsDrawingStroke] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const toContainerPoint = useCallback((clientX: number, clientY: number): Point2D => {
    const el = containerRef.current;
    if (!el) return { x: clientX, y: clientY };
    const rect = el.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      return { x: clientX, y: clientY };
    }
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }, []);

  const activePointerImage = useMemo(() => {
    if (!activePointerScreen) return null;
    return screenToImage(
      activePointerScreen,
      transform,
      containerSize,
      imageSize,
      true
    );
  }, [activePointerScreen, transform, containerSize, imageSize]);

  const overlayCtx = useMemo<ViewportOverlayContext>(
    () => ({
      transform,
      containerSize,
      imageSize,
      activePointerScreen,
      activePointerImage,
      isDrawingStroke,
    }),
    [
      transform,
      containerSize,
      imageSize,
      activePointerScreen,
      activePointerImage,
      isDrawingStroke,
    ]
  );

  const fitRect = useMemo(
    () => computeFitRect(containerSize, imageSize),
    [containerSize, imageSize]
  );

  const brushScreenRadius = useMemo(
    () => imageBrushRadiusToScreen(brushSize, transform, containerSize, imageSize),
    [brushSize, transform, containerSize, imageSize]
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    const pt = toContainerPoint(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, pt);
    setActivePointerScreen(pt);

    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic test environments
      }
    }

    if (pointersRef.current.size >= 2) {
      if (strokePointerIdRef.current !== null) {
        strokePointerIdRef.current = null;
        setIsDrawingStroke(false);
        onStrokeCancel?.();
      }
      panStartRef.current = null;
      const { midpoint, distance } = getTwoPointerMetrics(pointersRef.current);
      pinchStartRef.current = {
        transform,
        midpoint,
        distance,
      };
      lastTapRef.current = null;
      return;
    }

    if (interactiveToolActive) {
      strokePointerIdRef.current = e.pointerId;
      setIsDrawingStroke(true);
      const imgPt = screenToImage(pt, transform, containerSize, imageSize, true);
      onStrokeStart?.(imgPt);
      return;
    }

    const now = Date.now();
    const prevTap = lastTapRef.current;
    if (
      prevTap &&
      now - prevTap.time < 300 &&
      Math.hypot(pt.x - prevTap.point.x, pt.y - prevTap.point.y) < 28
    ) {
      lastTapRef.current = null;
      panStartRef.current = null;
      onTransformChange(
        computeDoubleTapZoom(transform, pt, containerSize, imageSize)
      );
      return;
    }
    lastTapRef.current = { time: now, point: pt };

    if (transform.scale > MIN_VIEWPORT_SCALE + 0.02) {
      panStartRef.current = {
        pointerId: e.pointerId,
        startPoint: pt,
        startTransform: transform,
      };
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const pt = toContainerPoint(e.clientX, e.clientY);
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, pt);
    }
    setActivePointerScreen(pt);

    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const { midpoint, distance } = getTwoPointerMetrics(pointersRef.current);
      onTransformChange(
        computePinchTransform(
          pinchStartRef.current.transform,
          pinchStartRef.current.midpoint,
          midpoint,
          pinchStartRef.current.distance,
          distance,
          containerSize,
          imageSize
        )
      );
      return;
    }

    if (strokePointerIdRef.current === e.pointerId && interactiveToolActive) {
      const imgPt = screenToImage(pt, transform, containerSize, imageSize, true);
      onStrokeMove?.(imgPt);
      return;
    }

    if (panStartRef.current && panStartRef.current.pointerId === e.pointerId) {
      const dx = pt.x - panStartRef.current.startPoint.x;
      const dy = pt.y - panStartRef.current.startPoint.y;
      if (Math.hypot(dx, dy) > 6) {
        lastTapRef.current = null;
      }
      onTransformChange(
        clampViewportTransform(
          {
            scale: panStartRef.current.startTransform.scale,
            offsetX: panStartRef.current.startTransform.offsetX + dx,
            offsetY: panStartRef.current.startTransform.offsetY + dy,
          },
          containerSize,
          imageSize
        )
      );
    }
  };

  const handlePointerEnd = (
    e: PointerEvent<HTMLDivElement>,
    cancelled: boolean
  ): void => {
    const pt = toContainerPoint(e.clientX, e.clientY);
    pointersRef.current.delete(e.pointerId);

    if (strokePointerIdRef.current === e.pointerId) {
      strokePointerIdRef.current = null;
      setIsDrawingStroke(false);
      if (cancelled) {
        onStrokeCancel?.();
      } else {
        const imgPt = screenToImage(pt, transform, containerSize, imageSize, true);
        onStrokeEnd?.(imgPt);
      }
    }

    if (panStartRef.current?.pointerId === e.pointerId) {
      panStartRef.current = null;
    }

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    if (pointersRef.current.size === 0 && (cancelled || e.pointerType === 'touch')) {
      setActivePointerScreen(null);
    }
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(e.deltaY) < 0.5) return;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    onTransformChange(
      stepViewportZoom(transform, factor, containerSize, imageSize)
    );
  };

  const handleZoomIn = (): void => {
    onTransformChange(stepViewportZoom(transform, 1.35, containerSize, imageSize));
  };

  const handleZoomOut = (): void => {
    onTransformChange(stepViewportZoom(transform, 1 / 1.35, containerSize, imageSize));
  };

  const handleZoomFit = (): void => {
    onTransformChange({ scale: MIN_VIEWPORT_SCALE, offsetX: 0, offsetY: 0 });
  };

  const isZoomed = transform.scale > MIN_VIEWPORT_SCALE + 0.02;

  return (
    <div className="zoomable-viewport-shell">
      <div
        ref={containerRef}
        className={`canvas-frame zoomable-canvas-frame ${interactiveToolActive ? 'is-tool-active' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => handlePointerEnd(e, false)}
        onPointerCancel={(e) => handlePointerEnd(e, true)}
        onPointerLeave={() => {
          if (!isDrawingStroke) setActivePointerScreen(null);
        }}
        onWheel={handleWheel}
        data-testid="zoomable-canvas-stage"
      >
        <div
          className="zoomable-transform-layer"
          style={{
            transform: `translate(${transform.offsetX}px, ${transform.offsetY}px) scale(${transform.scale})`,
          }}
        >
          <div
            className="zoomable-image-box"
            style={{
              width: `${Math.round(fitRect.width)}px`,
              height: `${Math.round(fitRect.height)}px`,
            }}
          >
            {children}
            {renderCanvasOverlay ? (
              <div className="zoomable-canvas-overlay">
                {renderCanvasOverlay(overlayCtx)}
              </div>
            ) : null}
          </div>
        </div>

        {showBrushCursor && activePointerScreen ? (
          <div
            className="brush-cursor-ring"
            data-testid="brush-cursor-ring"
            aria-hidden="true"
            style={{
              width: `${Math.round(brushScreenRadius * 2)}px`,
              height: `${Math.round(brushScreenRadius * 2)}px`,
              left: `${activePointerScreen.x}px`,
              top: `${activePointerScreen.y}px`,
            }}
          />
        ) : null}

        {renderViewportOverlay ? renderViewportOverlay(overlayCtx) : null}
      </div>

      <div className="zoom-controls-bar" data-testid="zoom-controls-bar">
        <button
          type="button"
          className="zoom-ctrl-btn"
          onClick={handleZoomOut}
          disabled={transform.scale <= MIN_VIEWPORT_SCALE + 0.01}
          data-testid="zoom-out-btn"
          aria-label="Zoom out"
        >
          <IconZoomOut size={14} />
        </button>
        <span className="zoom-level-pill" data-testid="zoom-level-pill">
          {Math.round(transform.scale * 100)}% ({transform.scale.toFixed(1)}x)
        </span>
        <button
          type="button"
          className="zoom-ctrl-btn"
          onClick={handleZoomIn}
          disabled={transform.scale >= MAX_VIEWPORT_SCALE - 0.01}
          data-testid="zoom-in-btn"
          aria-label="Zoom in"
        >
          <IconZoomIn size={14} />
        </button>
        <button
          type="button"
          className={`zoom-fit-btn ${!isZoomed ? 'is-fit' : ''}`}
          onClick={handleZoomFit}
          data-testid="zoom-fit-btn"
        >
          Fit
        </button>
      </div>
    </div>
  );
}
