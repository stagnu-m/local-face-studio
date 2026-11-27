import type {
  AdjustmentsState,
  FilterPresetId,
  RetouchState,
} from '../types/studio';
import { applyAdjustmentsToImageData, clamp01, cloneImageData } from './adjustments';
import { applyFilterToImageData } from './filters';

/**
 * Explicitly releases a temporary HTMLCanvasElement's backing store so iOS
 * WKWebView reclaims GPU/bitmap memory immediately.
 */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export interface WebGLWarpTextureData {
  width: number;
  height: number;
  rgba8: Uint8Array;
}

export interface WebGLHairMaskTextureData {
  width: number;
  height: number;
  rgba8: Uint8Array;
  targetRgb: [number, number, number];
  intensity: number;
  shine: number;
  luminanceBias?: number;
  chromaStrength?: number;
}

export interface WebGLRendererOptions {
  adjustments: AdjustmentsState;
  filterId: FilterPresetId;
  filterIntensity: number;
  retouch?: RetouchState | null;
  warpTexture?: WebGLWarpTextureData | null;
  hairMaskTexture?: WebGLHairMaskTextureData | null;
  bypassEdits?: boolean;
}

interface FilterGradeUniforms {
  contrast: number;
  saturation: number;
  brightness: number;
  fade: number;
  gain: [number, number, number];
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  mono: boolean;
}

const FILTER_GRADE_MAP: Record<FilterPresetId, FilterGradeUniforms> = {
  original: {
    contrast: 1,
    saturation: 1,
    brightness: 0,
    fade: 0,
    gain: [1, 1, 1],
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    mono: false,
  },
  'warm-glow': {
    contrast: 1.06,
    saturation: 1.1,
    brightness: 5,
    fade: 0,
    gain: [1.06, 1.01, 0.93],
    shadowTint: [6, 2, -4],
    highlightTint: [14, 7, -6],
    mono: false,
  },
  'crisp-daylight': {
    contrast: 1.14,
    saturation: 1.08,
    brightness: 4,
    fade: 0,
    gain: [0.98, 1.01, 1.05],
    shadowTint: [-4, 0, 6],
    highlightTint: [2, 4, 8],
    mono: false,
  },
  'soft-matte': {
    contrast: 0.94,
    saturation: 0.92,
    brightness: 4,
    fade: 18,
    gain: [1.02, 1.0, 0.98],
    shadowTint: [6, 4, 8],
    highlightTint: [4, 2, -2],
    mono: false,
  },
  'golden-hour': {
    contrast: 1.08,
    saturation: 1.16,
    brightness: 6,
    fade: 4,
    gain: [1.11, 1.02, 0.86],
    shadowTint: [10, 4, -8],
    highlightTint: [20, 10, -12],
    mono: false,
  },
  'studio-clean': {
    contrast: 1.1,
    saturation: 1.02,
    brightness: 8,
    fade: 0,
    gain: [1.01, 1.01, 1.02],
    shadowTint: [0, 0, 2],
    highlightTint: [4, 4, 4],
    mono: false,
  },
  porcelain: {
    contrast: 1.04,
    saturation: 0.9,
    brightness: 12,
    fade: 6,
    gain: [0.97, 1.01, 1.06],
    shadowTint: [-2, 2, 8],
    highlightTint: [6, 6, 10],
    mono: false,
  },
  'peach-bloom': {
    contrast: 1.05,
    saturation: 1.12,
    brightness: 7,
    fade: 4,
    gain: [1.08, 0.99, 0.94],
    shadowTint: [8, 2, 0],
    highlightTint: [14, 6, 0],
    mono: false,
  },
  editorial: {
    contrast: 1.24,
    saturation: 0.84,
    brightness: -2,
    fade: 2,
    gain: [1.02, 0.99, 0.98],
    shadowTint: [-4, -2, 2],
    highlightTint: [6, 4, 0],
    mono: false,
  },
  'kodak-warm': {
    contrast: 1.12,
    saturation: 1.14,
    brightness: 2,
    fade: 6,
    gain: [1.08, 1.01, 0.89],
    shadowTint: [12, 4, -8],
    highlightTint: [16, 8, -8],
    mono: false,
  },
  'fuji-cool': {
    contrast: 1.1,
    saturation: 1.06,
    brightness: 2,
    fade: 5,
    gain: [0.94, 1.03, 1.08],
    shadowTint: [-8, 6, 12],
    highlightTint: [0, 4, 6],
    mono: false,
  },
  'vintage-90s': {
    contrast: 0.92,
    saturation: 0.86,
    brightness: 4,
    fade: 22,
    gain: [1.05, 1.02, 0.9],
    shadowTint: [12, 8, 2],
    highlightTint: [8, 6, -6],
    mono: false,
  },
  'cine-teal': {
    contrast: 1.16,
    saturation: 1.08,
    brightness: -1,
    fade: 4,
    gain: [1.04, 1.0, 1.02],
    shadowTint: [-14, 8, 16],
    highlightTint: [18, 8, -8],
    mono: false,
  },
  'classic-mono': {
    contrast: 1.12,
    saturation: 0,
    brightness: 2,
    fade: 0,
    gain: [1, 1, 1],
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    mono: true,
  },
  noir: {
    contrast: 1.38,
    saturation: 0,
    brightness: -6,
    fade: 0,
    gain: [1, 1, 1],
    shadowTint: [-4, -4, 0],
    highlightTint: [4, 4, 6],
    mono: true,
  },
  'silver-soft': {
    contrast: 0.94,
    saturation: 0,
    brightness: 8,
    fade: 16,
    gain: [1, 1, 1],
    shadowTint: [2, 4, 8],
    highlightTint: [4, 4, 6],
    mono: true,
  },
  'warm-sepia': {
    contrast: 1.06,
    saturation: 0,
    brightness: 4,
    fade: 10,
    gain: [1.08, 0.98, 0.82],
    shadowTint: [14, 6, -10],
    highlightTint: [18, 10, -12],
    mono: true,
  },
};

const VERTEX_SHADER_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2((a_pos.x + 1.0) * 0.5, (1.0 - a_pos.y) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// Strictly 8-bit RGBA sampler2D textures only (NO float textures, NO texture3D, NO isampler2D)
const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_image;
uniform sampler2D u_warp;
uniform sampler2D u_hairMask;
uniform int u_hasWarp;
uniform vec2 u_warpDims;
uniform int u_hasHairMask;
uniform vec2 u_texelSize;
uniform int u_bypass;

uniform vec3 u_hairTargetRgb;
uniform float u_hairIntensity;
uniform float u_hairShine;
uniform float u_hairLumBias;
uniform float u_hairChromaStrength;

uniform float u_retouchMatte;
uniform float u_retouchBrighten;

uniform float u_exposureMul;
uniform float u_contrastFactor;
uniform float u_satFactor;
uniform float u_warmthShift;
uniform float u_highlightAmt;
uniform float u_shadowAmt;
uniform float u_blackFloor;
uniform float u_highlightCompress;
uniform float u_vignetteStrength;
uniform float u_sharpenAmt;

uniform float u_filterContrast;
uniform float u_filterSat;
uniform float u_filterBrightness;
uniform float u_filterFade;
uniform vec3 u_filterGain;
uniform vec3 u_filterShadowTint;
uniform vec3 u_filterHighlightTint;
uniform int u_filterMono;
uniform float u_filterMix;

vec2 sampleWarpedUv(vec2 uv) {
  if (u_hasWarp == 0) {
    return clamp(uv, 0.0, 1.0);
  }
  vec2 maxIdx = max(vec2(1.0), u_warpDims - vec2(1.0));
  vec2 grid = clamp(uv, 0.0, 1.0) * maxIdx;
  vec2 i0 = floor(grid);
  vec2 i1 = min(i0 + vec2(1.0), maxIdx);
  vec2 f = grid - i0;

  vec2 uv00 = (i0 + vec2(0.5)) / u_warpDims;
  vec2 uv10 = (vec2(i1.x, i0.y) + vec2(0.5)) / u_warpDims;
  vec2 uv01 = (vec2(i0.x, i1.y) + vec2(0.5)) / u_warpDims;
  vec2 uv11 = (i1 + vec2(0.5)) / u_warpDims;

  vec2 d00 = (texture(u_warp, uv00).rg - vec2(0.5)) * 0.5;
  vec2 d10 = (texture(u_warp, uv10).rg - vec2(0.5)) * 0.5;
  vec2 d01 = (texture(u_warp, uv01).rg - vec2(0.5)) * 0.5;
  vec2 d11 = (texture(u_warp, uv11).rg - vec2(0.5)) * 0.5;

  vec2 disp = mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
  return clamp(uv - disp, 0.0, 1.0);
}

vec3 applyHairGpuPass(vec3 rgb01, vec2 uv) {
  if (u_hasHairMask == 0 || (u_hairIntensity <= 0.001 && u_hairShine <= 0.001)) {
    return rgb01;
  }
  float mask = texture(u_hairMask, uv).r;
  if (mask <= 0.01) {
    return rgb01;
  }
  float lum = dot(rgb01, vec3(0.299, 0.587, 0.114));
  float midWeight = 0.4 + 0.6 * (1.0 - abs(lum * 2.0 - 1.0));
  float targetLum = clamp(lum + u_hairLumBias * u_hairIntensity * midWeight, 0.0, 1.0);
  float targetBaseLum = max(0.02, dot(u_hairTargetRgb, vec3(0.299, 0.587, 0.114)));
  vec3 tinted = clamp(u_hairTargetRgb * (targetLum / targetBaseLum), 0.0, 1.0);
  vec3 outHair = mix(rgb01, tinted, clamp(u_hairIntensity * u_hairChromaStrength, 0.0, 1.0));
  if (u_hairShine > 0.001) {
    float sheen = u_hairShine * smoothstep(0.28, 0.88, lum) * 0.24;
    outHair = clamp(outHair + vec3(sheen), 0.0, 1.0);
  }
  return mix(rgb01, outHair, mask);
}

vec3 applyRetouchGpuHint(vec3 rgb255) {
  vec3 c = rgb255;
  if (u_retouchMatte > 0.001) {
    float lum = clamp((0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255.0, 0.0, 1.0);
    float spec = smoothstep(0.7, 1.0, lum);
    c -= vec3(spec * u_retouchMatte * 18.0);
  }
  if (u_retouchBrighten > 0.001) {
    c += vec3(u_retouchBrighten * 6.0);
  }
  return clamp(c, 0.0, 255.0);
}

vec3 applyTonalAdjustments(vec3 rgb255, vec2 uv) {
  vec3 c = rgb255 * u_exposureMul;

  if (abs(u_highlightAmt) > 0.001 || abs(u_shadowAmt) > 0.001) {
    float lum = clamp((0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255.0, 0.0, 1.0);
    float hw = smoothstep(0.45, 1.0, lum);
    float sw = 1.0 - smoothstep(0.0, 0.55, lum);
    c += vec3(u_highlightAmt * hw + u_shadowAmt * sw);
  }

  c = (c - 127.5) * u_contrastFactor + 127.5;
  c += vec3(u_warmthShift, u_warmthShift * 0.15, -u_warmthShift);

  float lumS = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  c = vec3(lumS) + (c - vec3(lumS)) * u_satFactor;

  if (u_blackFloor > 0.0) {
    c = vec3(u_blackFloor) + c * u_highlightCompress;
  }

  if (u_vignetteStrength > 0.0) {
    vec2 n = (uv - 0.5) * 2.0;
    float dist = length(n);
    float vig = 1.0 - smoothstep(0.42, 1.38, dist) * u_vignetteStrength;
    c *= vig;
  }

  return clamp(c, 0.0, 255.0);
}

vec3 applyFilterPreset(vec3 sr255) {
  if (u_filterMix <= 0.0001) {
    return sr255;
  }
  vec3 c = sr255 * u_filterGain + vec3(u_filterBrightness);
  float lum = clamp((0.299 * sr255.r + 0.587 * sr255.g + 0.114 * sr255.b) / 255.0, 0.0, 1.0);

  if (u_filterMono == 1) {
    float monoVal = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    c = vec3(monoVal) * u_filterGain;
  } else if (abs(u_filterSat - 1.0) > 0.001) {
    float l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    c = vec3(l) + (c - vec3(l)) * u_filterSat;
  }

  c = (c - 127.5) * u_filterContrast + 127.5;

  if (u_filterFade > 0.0) {
    float f = u_filterFade / 100.0;
    c = vec3(f * 30.0) + c * (1.0 - f * 0.12);
  }

  float sw = 1.0 - smoothstep(0.0, 0.5, lum);
  float hw = smoothstep(0.5, 1.0, lum);
  c += u_filterShadowTint * sw + u_filterHighlightTint * hw;

  return clamp(mix(sr255, c, u_filterMix), 0.0, 255.0);
}

void main() {
  vec2 uv = sampleWarpedUv(v_uv);
  vec4 baseSample = texture(u_image, uv);
  if (u_bypass == 1) {
    outColor = baseSample;
    return;
  }

  vec3 hairRgb = applyHairGpuPass(baseSample.rgb, uv);
  vec3 retouched = applyRetouchGpuHint(hairRgb * 255.0);
  vec3 adjusted = applyTonalAdjustments(retouched, v_uv);

  if (u_sharpenAmt > 0.001) {
    vec2 uvTop = sampleWarpedUv(v_uv + vec2(0.0, -u_texelSize.y));
    vec2 uvBot = sampleWarpedUv(v_uv + vec2(0.0, u_texelSize.y));
    vec2 uvLeft = sampleWarpedUv(v_uv + vec2(-u_texelSize.x, 0.0));
    vec2 uvRight = sampleWarpedUv(v_uv + vec2(u_texelSize.x, 0.0));

    vec3 t = applyTonalAdjustments(applyRetouchGpuHint(applyHairGpuPass(texture(u_image, uvTop).rgb, uvTop) * 255.0), v_uv + vec2(0.0, -u_texelSize.y));
    vec3 b = applyTonalAdjustments(applyRetouchGpuHint(applyHairGpuPass(texture(u_image, uvBot).rgb, uvBot) * 255.0), v_uv + vec2(0.0, u_texelSize.y));
    vec3 l = applyTonalAdjustments(applyRetouchGpuHint(applyHairGpuPass(texture(u_image, uvLeft).rgb, uvLeft) * 255.0), v_uv + vec2(-u_texelSize.x, 0.0));
    vec3 r = applyTonalAdjustments(applyRetouchGpuHint(applyHairGpuPass(texture(u_image, uvRight).rgb, uvRight) * 255.0), v_uv + vec2(u_texelSize.x, 0.0));
    vec3 blur = (t + b + l + r) * 0.25;
    adjusted = clamp(adjusted + (adjusted - blur) * u_sharpenAmt, 0.0, 255.0);
  }

  vec3 finalRgb = applyFilterPreset(adjusted);
  outColor = vec4(finalRgb / 255.0, baseSample.a);
}`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createRgba8Texture(
  gl: WebGL2RenderingContext,
  filterMode: number
): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filterMode);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filterMode);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([128, 128, 0, 255])
  );
  return tex;
}

/**
 * Interactive 8-bit RGBA WebGL2 preview engine for single-pass rAF GPU rendering
 * of UV warp displacement, hair mask tint/shine, retouch uniforms, tonal
 * adjustments, and all 17 filter presets, with automatic 2D Canvas fallback.
 */
export class WebGLPreviewRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private imageTexture: WebGLTexture | null = null;
  private warpTexture: WebGLTexture | null = null;
  private hairMaskTexture: WebGLTexture | null = null;
  private lastSourceRef: ImageData | null = null;
  private lastSourceWidth = 0;
  private lastSourceHeight = 0;
  private lastWarpRef: Uint8Array | null = null;
  private lastHairRef: Uint8Array | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initWebGL2();
  }

  private initWebGL2(): void {
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      });
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return;
      }

      const program = gl.createProgram();
      if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return;
      }
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return;
      }

      const vao = gl.createVertexArray();
      const vbo = gl.createBuffer();
      const imageTexture = createRgba8Texture(gl, gl.LINEAR);
      const warpTexture = createRgba8Texture(gl, gl.NEAREST);
      const hairMaskTexture = createRgba8Texture(gl, gl.LINEAR);

      if (!vao || !vbo || !imageTexture || !warpTexture || !hairMaskTexture) {
        gl.deleteProgram(program);
        return;
      }

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      const posLoc = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      const uniformNames = [
        'u_image',
        'u_warp',
        'u_hairMask',
        'u_hasWarp',
        'u_warpDims',
        'u_hasHairMask',
        'u_texelSize',
        'u_bypass',
        'u_hairTargetRgb',
        'u_hairIntensity',
        'u_hairShine',
        'u_hairLumBias',
        'u_hairChromaStrength',
        'u_retouchMatte',
        'u_retouchBrighten',
        'u_exposureMul',
        'u_contrastFactor',
        'u_satFactor',
        'u_warmthShift',
        'u_highlightAmt',
        'u_shadowAmt',
        'u_blackFloor',
        'u_highlightCompress',
        'u_vignetteStrength',
        'u_sharpenAmt',
        'u_filterContrast',
        'u_filterSat',
        'u_filterBrightness',
        'u_filterFade',
        'u_filterGain',
        'u_filterShadowTint',
        'u_filterHighlightTint',
        'u_filterMono',
        'u_filterMix',
      ];
      for (const name of uniformNames) {
        this.uniforms[name] = gl.getUniformLocation(program, name);
      }

      this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
      this.gl = gl;
      this.program = program;
      this.vao = vao;
      this.vbo = vbo;
      this.imageTexture = imageTexture;
      this.warpTexture = warpTexture;
      this.hairMaskTexture = hairMaskTexture;
    } catch {
      this.gl = null;
    }
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  isWebGL2Active(): boolean {
    return this.gl !== null && !this.contextLost && !this.gl.isContextLost();
  }

  invalidateSource(): void {
    this.lastSourceRef = null;
    this.lastWarpRef = null;
    this.lastHairRef = null;
  }

  render(source: ImageData, options: WebGLRendererOptions): 'webgl2' | 'canvas2d' {
    if (!this.isWebGL2Active()) {
      this.renderCanvas2DFallback(source, options);
      return 'canvas2d';
    }

    const gl = this.gl!;
    if (this.canvas.width !== source.width || this.canvas.height !== source.height) {
      this.canvas.width = source.width;
      this.canvas.height = source.height;
    }

    gl.viewport(0, 0, source.width, source.height);
    gl.useProgram(this.program);

    // Upload base 8-bit RGBA texture only when working buffer changes
    if (
      this.lastSourceRef !== source ||
      this.lastSourceWidth !== source.width ||
      this.lastSourceHeight !== source.height
    ) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        source.width,
        source.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        source.data
      );
      this.lastSourceRef = source;
      this.lastSourceWidth = source.width;
      this.lastSourceHeight = source.height;
    }

    // Optional 8-bit RGBA UV displacement map
    const warp = options.warpTexture;
    if (warp && warp.width > 0 && warp.height > 0) {
      if (this.lastWarpRef !== warp.rgba8) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.warpTexture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          warp.width,
          warp.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          warp.rgba8
        );
        this.lastWarpRef = warp.rgba8;
      }
      gl.uniform1i(this.uniforms.u_hasWarp, 1);
      gl.uniform2f(this.uniforms.u_warpDims, warp.width, warp.height);
    } else {
      gl.uniform1i(this.uniforms.u_hasWarp, 0);
      gl.uniform2f(this.uniforms.u_warpDims, 1, 1);
    }

    // Optional 8-bit RGBA hair mask texture
    const hair = options.hairMaskTexture;
    if (hair && hair.width > 0 && hair.height > 0) {
      if (this.lastHairRef !== hair.rgba8) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.hairMaskTexture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          hair.width,
          hair.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          hair.rgba8
        );
        this.lastHairRef = hair.rgba8;
      }
      gl.uniform1i(this.uniforms.u_hasHairMask, 1);
      gl.uniform3f(
        this.uniforms.u_hairTargetRgb,
        hair.targetRgb[0] / 255,
        hair.targetRgb[1] / 255,
        hair.targetRgb[2] / 255
      );
      gl.uniform1f(this.uniforms.u_hairIntensity, clamp01(hair.intensity / 100));
      gl.uniform1f(this.uniforms.u_hairShine, clamp01(hair.shine / 100));
      gl.uniform1f(this.uniforms.u_hairLumBias, hair.luminanceBias ?? 0);
      gl.uniform1f(this.uniforms.u_hairChromaStrength, hair.chromaStrength ?? 0.85);
    } else {
      gl.uniform1i(this.uniforms.u_hasHairMask, 0);
      gl.uniform3f(this.uniforms.u_hairTargetRgb, 0, 0, 0);
      gl.uniform1f(this.uniforms.u_hairIntensity, 0);
      gl.uniform1f(this.uniforms.u_hairShine, 0);
      gl.uniform1f(this.uniforms.u_hairLumBias, 0);
      gl.uniform1f(this.uniforms.u_hairChromaStrength, 0);
    }

    const adj = options.adjustments;
    const exposureMul = Math.pow(2, (adj.exposure / 100) * 1.15);
    const contrastFactor =
      adj.contrast >= 0
        ? 1 + (adj.contrast / 100) * 0.9
        : 1 / (1 + (-adj.contrast / 100) * 0.85);
    const satFactor = 1 + adj.saturation / 100;
    const warmthShift = (adj.warmth / 100) * 34;
    const highlightAmt = (adj.highlights / 100) * 58;
    const shadowAmt = (adj.shadows / 100) * 58;
    const fadeAmt = clamp01(adj.fade / 100);
    const blackFloor = fadeAmt * 34;
    const highlightCompress = 1 - fadeAmt * 0.14;
    const vignetteStrength = clamp01(adj.vignette / 100) * 0.72;
    const sharpenAmt = adj.sharpen > 0 ? (adj.sharpen / 100) * 1.15 : 0;

    const grade = FILTER_GRADE_MAP[options.filterId] ?? FILTER_GRADE_MAP.original;
    const filterMix =
      options.filterId === 'original' ? 0 : clamp01(options.filterIntensity / 100);

    gl.uniform1i(this.uniforms.u_image, 0);
    gl.uniform1i(this.uniforms.u_warp, 1);
    gl.uniform1i(this.uniforms.u_hairMask, 2);
    gl.uniform2f(
      this.uniforms.u_texelSize,
      1 / Math.max(1, source.width),
      1 / Math.max(1, source.height)
    );
    gl.uniform1i(this.uniforms.u_bypass, options.bypassEdits ? 1 : 0);

    gl.uniform1f(
      this.uniforms.u_retouchMatte,
      options.retouch ? clamp01(options.retouch.matteDeShine / 100) : 0
    );
    gl.uniform1f(
      this.uniforms.u_retouchBrighten,
      options.retouch ? clamp01(options.retouch.eyeBrighten / 100) : 0
    );

    gl.uniform1f(this.uniforms.u_exposureMul, exposureMul);
    gl.uniform1f(this.uniforms.u_contrastFactor, contrastFactor);
    gl.uniform1f(this.uniforms.u_satFactor, satFactor);
    gl.uniform1f(this.uniforms.u_warmthShift, warmthShift);
    gl.uniform1f(this.uniforms.u_highlightAmt, highlightAmt);
    gl.uniform1f(this.uniforms.u_shadowAmt, shadowAmt);
    gl.uniform1f(this.uniforms.u_blackFloor, blackFloor);
    gl.uniform1f(this.uniforms.u_highlightCompress, highlightCompress);
    gl.uniform1f(this.uniforms.u_vignetteStrength, vignetteStrength);
    gl.uniform1f(this.uniforms.u_sharpenAmt, sharpenAmt);

    gl.uniform1f(this.uniforms.u_filterContrast, grade.contrast);
    gl.uniform1f(this.uniforms.u_filterSat, grade.saturation);
    gl.uniform1f(this.uniforms.u_filterBrightness, grade.brightness);
    gl.uniform1f(this.uniforms.u_filterFade, grade.fade);
    gl.uniform3fv(this.uniforms.u_filterGain, grade.gain);
    gl.uniform3fv(this.uniforms.u_filterShadowTint, grade.shadowTint);
    gl.uniform3fv(this.uniforms.u_filterHighlightTint, grade.highlightTint);
    gl.uniform1i(this.uniforms.u_filterMono, grade.mono ? 1 : 0);
    gl.uniform1f(this.uniforms.u_filterMix, filterMix);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    return 'webgl2';
  }

  private renderCanvas2DFallback(
    source: ImageData,
    options: WebGLRendererOptions
  ): void {
    const output = options.bypassEdits
      ? cloneImageData(source)
      : applyFilterToImageData(
          applyAdjustmentsToImageData(source, options.adjustments),
          options.filterId,
          options.filterIntensity
        );

    if (this.canvas.width !== output.width || this.canvas.height !== output.height) {
      this.canvas.width = output.width;
      this.canvas.height = output.height;
    }
    const ctx = this.canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(output, 0, 0);
    }
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    const gl = this.gl;
    if (gl) {
      if (this.imageTexture) gl.deleteTexture(this.imageTexture);
      if (this.warpTexture) gl.deleteTexture(this.warpTexture);
      if (this.hairMaskTexture) gl.deleteTexture(this.hairMaskTexture);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.imageTexture = null;
    this.warpTexture = null;
    this.hairMaskTexture = null;
    this.lastSourceRef = null;
    this.lastWarpRef = null;
    this.lastHairRef = null;
  }
}
