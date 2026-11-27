import {
  useEffect,
  useRef,
  type ChangeEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';

export interface SmoothSliderProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  /**
   * Optional high-frequency callback invoked on pointermove without requiring
   * parent React state updates; commits via `onCommit` (or `onChange`) on pointerup.
   */
  onLiveChange?: (value: number) => void;
  onCommit?: (value: number) => void;
  onPointerDown?: () => void;
  onPointerEnd?: () => void;
  onReset?: () => void;
  testId?: string;
  valueTestId?: string;
  ariaLabel?: string;
  className?: string;
}

export function formatSliderValue(value: number, unit = ''): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.round(safe * 10) / 10;
  const normalized = Object.is(rounded, -0) || Math.abs(rounded) < 0.05 ? 0 : rounded;
  if (Math.abs(normalized - Math.round(normalized)) < 0.05) {
    return `${Math.round(normalized)}${unit}`;
  }
  return `${normalized.toFixed(1)}${unit}`;
}

function quantizeToStep(
  raw: number,
  min: number,
  max: number,
  step: number
): number {
  const clamped = Math.min(max, Math.max(min, raw));
  if (step <= 0) return clamped;
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  const rounded = Math.round(snapped * 1000) / 1000;
  return Math.min(max, Math.max(min, Object.is(rounded, -0) ? 0 : rounded));
}

export function SmoothSlider({
  label,
  value,
  min,
  max,
  step = 0.5,
  defaultValue = 0,
  unit = '',
  disabled = false,
  onChange,
  onLiveChange,
  onCommit,
  onPointerDown,
  onPointerEnd,
  onReset,
  testId,
  valueTestId,
  ariaLabel,
  className = '',
}: SmoothSliderProps): ReactElement {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const valuePillRef = useRef<HTMLSpanElement | null>(null);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);

  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const liveValueRef = useRef<number>(value);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapTimeRef = useRef(0);
  const lastResetTimeRef = useRef(0);

  const safeValue = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const span = Math.max(0.0001, max - min);
  const percent = ((safeValue - min) / span) * 100;

  const syncDomVisual = (nextVal: number): void => {
    const pct = Math.max(0, Math.min(100, ((nextVal - min) / span) * 100));
    if (fillRef.current) {
      fillRef.current.style.width = `${pct}%`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${pct}%`;
    }
    if (valuePillRef.current) {
      valuePillRef.current.textContent = formatSliderValue(nextVal, unit);
    }
    if (nativeInputRef.current) {
      nativeInputRef.current.value = String(nextVal);
    }
  };

  useEffect(() => {
    if (!draggingRef.current) {
      liveValueRef.current = safeValue;
      syncDomVisual(safeValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeValue, min, max, unit]);

  const computeValueFromClientX = (clientX: number): number | null => {
    const track = trackRef.current;
    if (!track) return null;
    const rect = track.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return quantizeToStep(min + ratio * (max - min), min, max, step);
  };

  const triggerReset = (): void => {
    const resetVal = quantizeToStep(defaultValue, min, max, step);
    liveValueRef.current = resetVal;
    syncDomVisual(resetVal);
    lastResetTimeRef.current = Date.now();
    lastTapTimeRef.current = 0;
    if (onReset) {
      onReset();
    } else {
      onChange(resetVal);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (disabled) return;
    const now = Date.now();
    const prevTap = lastTapTimeRef.current;

    if (now - prevTap > 0 && now - prevTap < 300) {
      draggingRef.current = false;
      activePointerIdRef.current = null;
      triggerReset();
      return;
    }
    lastTapTimeRef.current = now;

    draggingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    downPosRef.current = { x: e.clientX, y: e.clientY };

    onPointerDown?.();

    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic test environments
      }
    }

    const next = computeValueFromClientX(e.clientX);
    if (next !== null) {
      liveValueRef.current = next;
      syncDomVisual(next);
      if (onLiveChange) {
        onLiveChange(next);
      } else {
        onChange(next);
      }
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (disabled || !draggingRef.current) return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    if (downPosRef.current) {
      const dist = Math.hypot(
        e.clientX - downPosRef.current.x,
        e.clientY - downPosRef.current.y
      );
      if (dist > 8) {
        lastTapTimeRef.current = 0;
      }
    }
    const next = computeValueFromClientX(e.clientX);
    if (next !== null) {
      liveValueRef.current = next;
      syncDomVisual(next);
      if (onLiveChange) {
        onLiveChange(next);
      } else {
        onChange(next);
      }
    }
  };

  const finishPointerDrag = (e: PointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    draggingRef.current = false;
    activePointerIdRef.current = null;
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    if (onLiveChange) {
      if (onCommit) {
        onCommit(liveValueRef.current);
      } else {
        onChange(liveValueRef.current);
      }
    }
    onPointerEnd?.();
  };

  const handleDoubleClick = (): void => {
    if (disabled) return;
    if (Date.now() - lastResetTimeRef.current < 250) {
      return;
    }
    triggerReset();
  };

  const handleNativeChange = (e: ChangeEvent<HTMLInputElement>): void => {
    if (disabled) return;
    const raw = Number(e.target.value);
    if (!Number.isFinite(raw)) return;
    const quantized = quantizeToStep(raw, min, max, step);
    liveValueRef.current = quantized;
    syncDomVisual(quantized);
    onChange(quantized);
  };

  return (
    <div className={`slider-row smooth-slider-row ${className}`.trim()}>
      {label ? <span className="slider-label">{label}</span> : null}

      <div
        ref={trackRef}
        className={`smooth-slider-hitarea ${disabled ? 'is-disabled' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onDoubleClick={handleDoubleClick}
      >
        <div className="smooth-slider-track" aria-hidden="true">
          <div
            ref={fillRef}
            className="smooth-slider-fill"
            style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
          />
          <div
            ref={thumbRef}
            className="smooth-slider-thumb"
            style={{ left: `${Math.max(0, Math.min(100, percent))}%` }}
          />
        </div>
        <input
          ref={nativeInputRef}
          type="range"
          min={min}
          max={max}
          step={step}
          value={safeValue}
          disabled={disabled}
          onChange={handleNativeChange}
          className="smooth-slider-native studio-slider"
          data-testid={testId}
          aria-label={ariaLabel ?? label ?? 'Slider'}
        />
      </div>

      <span ref={valuePillRef} className="slider-value" data-testid={valueTestId}>
        {formatSliderValue(safeValue, unit)}
      </span>
    </div>
  );
}
