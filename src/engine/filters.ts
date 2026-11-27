import type { FilterCategory, FilterPreset, FilterPresetId } from '../types/studio';
import { clamp01, clampByte, cloneImageData, createCompatibleImageData, smoothstep } from './adjustments';

export const FILTER_CATEGORIES: { id: FilterCategory; label: string }[] = [
  { id: 'natural', label: 'Natural' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'film', label: 'Film' },
  { id: 'mono', label: 'Mono' },
];

export const FILTER_PRESETS: FilterPreset[] = [
  { id: 'original', name: 'Original', category: 'natural', description: 'Unfiltered original photo' },
  { id: 'warm-glow', name: 'Warm Glow', category: 'natural', description: 'Golden highlights with soft midtone warmth' },
  { id: 'crisp-daylight', name: 'Crisp Daylight', category: 'natural', description: 'Clean contrast and neutral-cool clarity' },
  { id: 'soft-matte', name: 'Soft Matte', category: 'natural', description: 'Lifted blacks and gentle highlight roll-off' },
  { id: 'golden-hour', name: 'Golden Hour', category: 'natural', description: 'Warm amber highlights for sunset skin tones' },
  { id: 'studio-clean', name: 'Studio Clean', category: 'portrait', description: 'Balanced skin luminosity and neutral shadows' },
  { id: 'porcelain', name: 'Porcelain', category: 'portrait', description: 'Bright cool-neutral skin tone' },
  { id: 'peach-bloom', name: 'Peach Bloom', category: 'portrait', description: 'Warm peach midtones and facial radiance' },
  { id: 'editorial', name: 'Editorial', category: 'portrait', description: 'High-definition contrast with muted greens' },
  { id: 'kodak-warm', name: 'Kodak Warm', category: 'film', description: 'Classic warm film curve with rich ambers' },
  { id: 'fuji-cool', name: 'Fuji Cool', category: 'film', description: 'Cool cyan shadows and crisp greens' },
  { id: 'vintage-90s', name: 'Vintage 90s', category: 'film', description: 'Warm faded shadows with retro character' },
  { id: 'cine-teal', name: 'Cine Teal', category: 'film', description: 'Teal shadows and warm skin highlights' },
  { id: 'classic-mono', name: 'Classic B&W', category: 'mono', description: 'Balanced tonal monochrome' },
  { id: 'noir', name: 'Noir', category: 'mono', description: 'Deep blacks and dramatic specular contrast' },
  { id: 'silver-soft', name: 'Silver Soft', category: 'mono', description: 'Gentle silvery low-contrast monochrome' },
  { id: 'warm-sepia', name: 'Warm Sepia', category: 'mono', description: 'Soft monochrome with warm sepia split-tone' },
];

interface GradeSpec {
  contrast: number;
  saturation: number;
  brightness: number;
  fade: number;
  rGain: number;
  gGain: number;
  bGain: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  mono?: boolean;
}

const FILTER_GRADES: Record<FilterPresetId, GradeSpec> = {
  original: {
    contrast: 1,
    saturation: 1,
    brightness: 0,
    fade: 0,
    rGain: 1,
    gGain: 1,
    bGain: 1,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
  },
  'warm-glow': {
    contrast: 1.06,
    saturation: 1.1,
    brightness: 5,
    fade: 0,
    rGain: 1.06,
    gGain: 1.01,
    bGain: 0.93,
    shadowTint: [6, 2, -4],
    highlightTint: [14, 7, -6],
  },
  'crisp-daylight': {
    contrast: 1.14,
    saturation: 1.08,
    brightness: 4,
    fade: 0,
    rGain: 0.98,
    gGain: 1.01,
    bGain: 1.05,
    shadowTint: [-4, 0, 6],
    highlightTint: [2, 4, 8],
  },
  'soft-matte': {
    contrast: 0.94,
    saturation: 0.92,
    brightness: 4,
    fade: 18,
    rGain: 1.02,
    gGain: 1.0,
    bGain: 0.98,
    shadowTint: [6, 4, 8],
    highlightTint: [4, 2, -2],
  },
  'golden-hour': {
    contrast: 1.08,
    saturation: 1.16,
    brightness: 6,
    fade: 4,
    rGain: 1.11,
    gGain: 1.02,
    bGain: 0.86,
    shadowTint: [10, 4, -8],
    highlightTint: [20, 10, -12],
  },
  'studio-clean': {
    contrast: 1.1,
    saturation: 1.02,
    brightness: 8,
    fade: 0,
    rGain: 1.01,
    gGain: 1.01,
    bGain: 1.02,
    shadowTint: [0, 0, 2],
    highlightTint: [4, 4, 4],
  },
  porcelain: {
    contrast: 1.04,
    saturation: 0.9,
    brightness: 12,
    fade: 6,
    rGain: 0.97,
    gGain: 1.01,
    bGain: 1.06,
    shadowTint: [-2, 2, 8],
    highlightTint: [6, 6, 10],
  },
  'peach-bloom': {
    contrast: 1.05,
    saturation: 1.12,
    brightness: 7,
    fade: 4,
    rGain: 1.08,
    gGain: 0.99,
    bGain: 0.94,
    shadowTint: [8, 2, 0],
    highlightTint: [14, 6, 0],
  },
  editorial: {
    contrast: 1.24,
    saturation: 0.84,
    brightness: -2,
    fade: 2,
    rGain: 1.02,
    gGain: 0.99,
    bGain: 0.98,
    shadowTint: [-4, -2, 2],
    highlightTint: [6, 4, 0],
  },
  'kodak-warm': {
    contrast: 1.12,
    saturation: 1.14,
    brightness: 2,
    fade: 6,
    rGain: 1.08,
    gGain: 1.01,
    bGain: 0.89,
    shadowTint: [12, 4, -8],
    highlightTint: [16, 8, -8],
  },
  'fuji-cool': {
    contrast: 1.1,
    saturation: 1.06,
    brightness: 2,
    fade: 5,
    rGain: 0.94,
    gGain: 1.03,
    bGain: 1.08,
    shadowTint: [-8, 6, 12],
    highlightTint: [0, 4, 6],
  },
  'vintage-90s': {
    contrast: 0.92,
    saturation: 0.86,
    brightness: 4,
    fade: 22,
    rGain: 1.05,
    gGain: 1.02,
    bGain: 0.9,
    shadowTint: [12, 8, 2],
    highlightTint: [8, 6, -6],
  },
  'cine-teal': {
    contrast: 1.16,
    saturation: 1.08,
    brightness: -1,
    fade: 4,
    rGain: 1.04,
    gGain: 1.0,
    bGain: 1.02,
    shadowTint: [-14, 8, 16],
    highlightTint: [18, 8, -8],
  },
  'classic-mono': {
    contrast: 1.12,
    saturation: 0,
    brightness: 2,
    fade: 0,
    rGain: 1,
    gGain: 1,
    bGain: 1,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    mono: true,
  },
  noir: {
    contrast: 1.38,
    saturation: 0,
    brightness: -6,
    fade: 0,
    rGain: 1,
    gGain: 1,
    bGain: 1,
    shadowTint: [-4, -4, 0],
    highlightTint: [4, 4, 6],
    mono: true,
  },
  'silver-soft': {
    contrast: 0.94,
    saturation: 0,
    brightness: 8,
    fade: 16,
    rGain: 1,
    gGain: 1,
    bGain: 1,
    shadowTint: [2, 4, 8],
    highlightTint: [4, 4, 6],
    mono: true,
  },
  'warm-sepia': {
    contrast: 1.06,
    saturation: 0,
    brightness: 4,
    fade: 10,
    rGain: 1.08,
    gGain: 0.98,
    bGain: 0.82,
    shadowTint: [14, 6, -10],
    highlightTint: [18, 10, -12],
    mono: true,
  },
};

export function getFilterPreset(id: FilterPresetId): FilterPreset {
  return FILTER_PRESETS.find((p) => p.id === id) ?? FILTER_PRESETS[0];
}

export function applyFilterToImageData(
  source: ImageData,
  filterId: FilterPresetId,
  intensity = 80
): ImageData {
  const mix = clamp01(intensity / 100);
  if (filterId === 'original' || mix <= 0) {
    return cloneImageData(source);
  }

  const grade = FILTER_GRADES[filterId] ?? FILTER_GRADES.original;
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(data.length);

  for (let i = 0; i < data.length; i += 4) {
    const sr = data[i];
    const sg = data[i + 1];
    const sb = data[i + 2];
    const sa = data[i + 3];

    let r = sr * grade.rGain + grade.brightness;
    let g = sg * grade.gGain + grade.brightness;
    let b = sb * grade.bGain + grade.brightness;

    const lum = clamp01((0.299 * sr + 0.587 * sg + 0.114 * sb) / 255);
    if (grade.mono) {
      const monoVal = 0.299 * r + 0.587 * g + 0.114 * b;
      r = monoVal * grade.rGain;
      g = monoVal * grade.gGain;
      b = monoVal * grade.bGain;
    } else if (grade.saturation !== 1) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = l + (r - l) * grade.saturation;
      g = l + (g - l) * grade.saturation;
      b = l + (b - l) * grade.saturation;
    }

    r = (r - 127.5) * grade.contrast + 127.5;
    g = (g - 127.5) * grade.contrast + 127.5;
    b = (b - 127.5) * grade.contrast + 127.5;

    if (grade.fade > 0) {
      const f = grade.fade / 100;
      const floor = f * 30;
      const scale = 1 - f * 0.12;
      r = floor + r * scale;
      g = floor + g * scale;
      b = floor + b * scale;
    }

    const sw = 1 - smoothstep(0.0, 0.5, lum);
    const hw = smoothstep(0.5, 1.0, lum);
    r += grade.shadowTint[0] * sw + grade.highlightTint[0] * hw;
    g += grade.shadowTint[1] * sw + grade.highlightTint[1] * hw;
    b += grade.shadowTint[2] * sw + grade.highlightTint[2] * hw;

    out[i] = clampByte(sr + (r - sr) * mix);
    out[i + 1] = clampByte(sg + (g - sg) * mix);
    out[i + 2] = clampByte(sb + (b - sb) * mix);
    out[i + 3] = sa;
  }

  return createCompatibleImageData(out, width, height);
}
