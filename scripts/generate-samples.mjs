import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outDir = path.resolve(__dirname, '..', 'src', 'assets', 'samples');

fs.mkdirSync(outDir, { recursive: true });

// CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgbBuffer) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type None
    rgbBuffer.copy(raw, rowStart + 1, y * width * 3, (y + 1) * width * 3);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function mixRGB(c1, c2, t) {
  return [mix(c1[0], c2[0], t), mix(c1[1], c2[1], t), mix(c1[2], c2[2], t)];
}

// Deterministic hash noise for subtle natural skin texture and hair strands
function hash2(x, y) {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

const PROFILES = [
  {
    filename: 'portrait-clara.png',
    bgTop: [28, 36, 54],
    bgBottom: [64, 52, 74],
    bokehColor: [248, 196, 130],
    skinBase: [232, 184, 156],
    skinShadow: [176, 118, 96],
    skinSpec: [255, 232, 218],
    blushColor: [224, 124, 118],
    lipColor: [188, 86, 92],
    hairColor: [64, 38, 28],
    hairHighlight: [118, 72, 48],
    irisColor: [74, 128, 118],
    shirtColor: [38, 66, 94],
    jawWidth: 0.215,
    jawTaper: 0.28,
    smileCurve: 0.018,
    eyeSize: 1.04,
    hairStyle: 'long-wavy',
    freckles: true,
    stubble: false,
  },
  {
    filename: 'portrait-marcus.png',
    bgTop: [22, 40, 44],
    bgBottom: [48, 68, 62],
    bokehColor: [152, 224, 198],
    skinBase: [134, 88, 66],
    skinShadow: [82, 48, 34],
    skinSpec: [184, 136, 108],
    blushColor: [148, 82, 72],
    lipColor: [118, 66, 60],
    hairColor: [24, 22, 24],
    hairHighlight: [54, 48, 52],
    irisColor: [56, 38, 26],
    shirtColor: [198, 188, 174],
    jawWidth: 0.23,
    jawTaper: 0.18,
    smileCurve: 0.012,
    eyeSize: 0.96,
    hairStyle: 'short-fade',
    freckles: false,
    stubble: true,
  },
  {
    filename: 'portrait-hana.png',
    bgTop: [46, 30, 44],
    bgBottom: [92, 56, 72],
    bokehColor: [252, 176, 206],
    skinBase: [240, 206, 182],
    skinShadow: [194, 146, 124],
    skinSpec: [255, 244, 236],
    blushColor: [232, 134, 138],
    lipColor: [204, 88, 104],
    hairColor: [30, 26, 34],
    hairHighlight: [72, 62, 82],
    irisColor: [48, 36, 30],
    shirtColor: [28, 28, 36],
    jawWidth: 0.205,
    jawTaper: 0.34,
    smileCurve: 0.022,
    eyeSize: 1.06,
    hairStyle: 'bob',
    freckles: false,
    stubble: false,
  },
  {
    filename: 'portrait-mateo.png',
    bgTop: [36, 32, 26],
    bgBottom: [84, 64, 48],
    bokehColor: [255, 212, 148],
    skinBase: [204, 152, 118],
    skinShadow: [146, 94, 68],
    skinSpec: [242, 198, 168],
    blushColor: [196, 116, 96],
    lipColor: [158, 86, 78],
    hairColor: [44, 30, 22],
    hairHighlight: [92, 64, 44],
    irisColor: [84, 62, 38],
    shirtColor: [56, 74, 62],
    jawWidth: 0.225,
    jawTaper: 0.22,
    smileCurve: 0.015,
    eyeSize: 1.0,
    hairStyle: 'curly-top',
    freckles: true,
    stubble: true,
  },
];

function renderPortrait(profile, width = 480, height = 600) {
  const buf = Buffer.alloc(width * height * 3);

  const bokehCircles = [
    { x: 0.16, y: 0.22, r: 0.09, a: 0.28 },
    { x: 0.84, y: 0.18, r: 0.11, a: 0.24 },
    { x: 0.12, y: 0.62, r: 0.07, a: 0.2 },
    { x: 0.88, y: 0.56, r: 0.08, a: 0.22 },
    { x: 0.28, y: 0.12, r: 0.05, a: 0.18 },
    { x: 0.74, y: 0.36, r: 0.06, a: 0.16 },
  ];

  // Canonical portrait coordinates (aspect-corrected around center 0.5, 0.43)
  const cx = 0.5;
  const cy = 0.43;
  const aspect = width / height;

  for (let py = 0; py < height; py++) {
    const ny = py / height;
    for (let px = 0; px < width; px++) {
      const nx = px / width;

      // 1. Studio / depth background with soft bokeh circles
      let col = mixRGB(profile.bgTop, profile.bgBottom, smoothstep(0.0, 1.0, ny));
      const vignetteBg = Math.hypot((nx - 0.5) * aspect, ny - 0.45);
      col = mixRGB(col, [col[0] * 0.6, col[1] * 0.6, col[2] * 0.65], smoothstep(0.25, 0.85, vignetteBg));

      for (const b of bokehCircles) {
        const d = Math.hypot((nx - b.x) * aspect, ny - b.y);
        const k = (1 - smoothstep(b.r * 0.55, b.r, d)) * b.a;
        col = mixRGB(col, profile.bokehColor, k);
      }

      // Coordinates relative to face center in aspect-normalized units
      const dx = (nx - cx) * aspect;
      const dy = ny - cy;

      // 2. Hair back layer (for long wavy or bob)
      if (profile.hairStyle === 'long-wavy') {
        const wave = Math.sin(dy * 24 + (dx > 0 ? 0.4 : -0.4)) * 0.014;
        const hairBackDist = Math.hypot(dx / (0.29 + wave + Math.max(0, dy) * 0.18), (dy - 0.1) / 0.42);
        const hairBackMask = 1 - smoothstep(0.95, 1.02, hairBackDist);
        if (hairBackMask > 0 && ny < 0.96) {
          const strand = valueNoise(nx * 90, ny * 22);
          const hCol = mixRGB(profile.hairColor, profile.hairHighlight, strand * 0.45);
          col = mixRGB(col, hCol, hairBackMask);
        }
      } else if (profile.hairStyle === 'bob') {
        const bobDist = Math.hypot(dx / (0.275 + Math.max(0, dy) * 0.09), (dy - 0.05) / 0.28);
        const bobMask = dy < 0.24 ? 1 - smoothstep(0.94, 1.02, bobDist) : 0;
        if (bobMask > 0) {
          const strand = valueNoise(nx * 110, ny * 18);
          const hCol = mixRGB(profile.hairColor, profile.hairHighlight, strand * 0.4);
          col = mixRGB(col, hCol, bobMask);
        }
      }

      // 3. Shoulders & Shirt
      const shoulderY = 0.72 + Math.pow(Math.abs(dx) * 1.45, 1.65) * 0.24;
      if (ny > shoulderY - 0.02) {
        const sMask = smoothstep(shoulderY - 0.02, shoulderY + 0.006, ny);
        const foldShade = 0.84 + 0.16 * Math.sin(dx * 16 + dy * 4);
        const lightFactor = clamp(0.85 - dx * 0.45) * foldShade;
        const shirtLit = [
          profile.shirtColor[0] * lightFactor,
          profile.shirtColor[1] * lightFactor,
          profile.shirtColor[2] * lightFactor,
        ];
        col = mixRGB(col, shirtLit, sMask);
      }

      // 4. Neck & Collar Shadow
      const neckWidth = 0.105 + Math.max(0, dy - 0.22) * 0.14;
      const neckDist = Math.abs(dx) / neckWidth;
      if (dy > 0.14 && ny < shoulderY + 0.11) {
        const neckMask = (1 - smoothstep(0.92, 1.02, neckDist)) * (1 - smoothstep(shoulderY + 0.04, shoulderY + 0.105, ny));
        if (neckMask > 0) {
          const chinShadow = smoothstep(0.18, 0.30, dy);
          const cylLight = clamp(0.92 - Math.abs(dx / neckWidth) * 0.42 - dx * 0.3);
          const nCol = mixRGB(profile.skinShadow, profile.skinBase, chinShadow * 0.75 + 0.25);
          const shadedNeck = [nCol[0] * cylLight, nCol[1] * cylLight, nCol[2] * cylLight];
          col = mixRGB(col, shadedNeck, neckMask);
        }
      }

      // 5. Ears
      for (const side of [-1, 1]) {
        const ex = (dx - side * (profile.jawWidth - 0.005)) / 0.032;
        const ey = (dy - 0.015) / 0.058;
        const earDist = Math.hypot(ex, ey);
        const earMask = 1 - smoothstep(0.9, 1.05, earDist);
        if (earMask > 0) {
          const innerEar = 1 - smoothstep(0.35, 0.72, Math.hypot(ex - side * 0.12, ey));
          const earCol = mixRGB(profile.skinBase, profile.skinShadow, 0.25 + innerEar * 0.25);
          col = mixRGB(col, earCol, earMask);
        }
      }

      // 6. Head / Face silhouette (oval + tapered jaw)
      const jawFactor = dy > 0 ? smoothstep(0, 0.26, dy) * profile.jawTaper : 0;
      const rx = profile.jawWidth * (1 - jawFactor);
      const ry = dy > 0 ? 0.265 : 0.245;
      const faceR = Math.hypot(dx / rx, dy / ry);
      const faceMask = 1 - smoothstep(0.96, 1.01, faceR);

      if (faceMask > 0) {
        // 3D spherical/ellipsoid normal approximation
        const nx3 = clamp(dx / rx, -1, 1);
        const ny3 = clamp(dy / ry, -1, 1);
        const nz3 = Math.sqrt(Math.max(0.02, 1 - nx3 * nx3 * 0.78 - ny3 * ny3 * 0.72));
        // Key light from upper-left-front
        const lx = -0.34;
        const ly = -0.38;
        const lz = 0.86;
        const ndotl = clamp(nx3 * lx + ny3 * ly + nz3 * lz);

        // Soft subsurface + ambient + specular highlight
        let skin = mixRGB(profile.skinShadow, profile.skinBase, Math.pow(ndotl, 0.75) * 0.72 + 0.28);
        const spec = Math.pow(clamp(ndotl), 10) * 0.22;
        skin = mixRGB(skin, profile.skinSpec, spec);

        // Rim light on right edge
        const rim = smoothstep(0.75, 0.98, faceR) * clamp(nx3 * 0.8 + 0.2) * 0.14;
        skin = mixRGB(skin, profile.bokehColor, rim);

        // Subtle cheek blush
        for (const side of [-1, 1]) {
          const cd = Math.hypot((dx - side * 0.092) / 0.056, (dy - 0.042) / 0.036);
          const blush = (1 - smoothstep(0.0, 1.0, cd)) * 0.26;
          skin = mixRGB(skin, profile.blushColor, blush);
        }

        // Subtle skin texture / pores + optional freckles (gives skin smoothing real signal!)
        const pore = (valueNoise(nx * 240, ny * 240) - 0.5) * 14;
        skin = [
          clamp(skin[0] + pore, 0, 255),
          clamp(skin[1] + pore * 0.85, 0, 255),
          clamp(skin[2] + pore * 0.75, 0, 255),
        ];

        if (profile.freckles && dy > -0.02 && dy < 0.085 && Math.abs(dx) < 0.125) {
          const fNoise = hash2(Math.floor(nx * 190), Math.floor(ny * 190));
          if (fNoise > 0.968) {
            const centerFalloff = 1 - smoothstep(0.02, 0.125, Math.abs(dx));
            skin = mixRGB(skin, profile.skinShadow, 0.34 * centerFalloff);
          }
        }

        // Stubble / beard shading for male profiles
        if (profile.stubble && dy > 0.065) {
          const beardLine = smoothstep(0.065, 0.115, dy) * smoothstep(0.14, 0.05, Math.abs(dx) - 0.04);
          const coarse = valueNoise(nx * 280, ny * 280);
          const sAmt = beardLine * (0.22 + coarse * 0.22);
          skin = mixRGB(skin, profile.hairColor, sAmt);
        }

        // 7. Nose bridge & tip shading
        const noseBridge = (1 - smoothstep(0.0, 0.022, Math.abs(dx))) * (1 - smoothstep(-0.04, 0.065, Math.abs(dy + 0.005)));
        skin = mixRGB(skin, profile.skinSpec, noseBridge * 0.24);
        const noseTipShadow = 1 - smoothstep(0.012, 0.044, Math.hypot(dx / 1.15, dy - 0.062));
        skin = mixRGB(skin, profile.skinShadow, noseTipShadow * 0.25);
        for (const side of [-1, 1]) {
          const nostril = 1 - smoothstep(0.004, 0.013, Math.hypot(dx - side * 0.017, dy - 0.064));
          skin = mixRGB(skin, [profile.skinShadow[0] * 0.55, profile.skinShadow[1] * 0.5, profile.skinShadow[2] * 0.5], nostril * 0.75);
        }

        // 8. Eyes (sclera, iris, pupil, specular catchlight, upper lash)
        for (const side of [-1, 1]) {
          const eyeCx = side * 0.072;
          const eyeCy = -0.032;
          const ex = (dx - eyeCx) / (0.036 * profile.eyeSize);
          const ey = (dy - eyeCy) / (0.019 * profile.eyeSize);
          const eyeDist = Math.hypot(ex, ey * (1 + 0.25 * ex * ex));

          // Eye socket soft shadow
          const socket = (1 - smoothstep(0.7, 1.55, eyeDist)) * 0.16;
          skin = mixRGB(skin, profile.skinShadow, socket);

          const eyeMask = 1 - smoothstep(0.88, 1.02, eyeDist);
          if (eyeMask > 0) {
            let eyeCol = [244, 240, 238]; // sclera
            // Upper lid shadow on sclera
            eyeCol = mixRGB(eyeCol, [195, 188, 192], smoothstep(-0.3, -0.95, ey) * 0.55);

            // Iris
            const irDist = Math.hypot((dx - eyeCx) / (0.0165 * profile.eyeSize), (dy - eyeCy) / (0.0165 * profile.eyeSize));
            const irMask = 1 - smoothstep(0.86, 1.0, irDist);
            if (irMask > 0) {
              const limbal = smoothstep(0.68, 0.98, irDist);
              let iCol = mixRGB(profile.irisColor, [24, 22, 26], limbal * 0.65);
              // Pupil
              const pupMask = 1 - smoothstep(0.36, 0.48, irDist);
              iCol = mixRGB(iCol, [14, 14, 18], pupMask);
              eyeCol = mixRGB(eyeCol, iCol, irMask);
            }

            // Catchlight dot
            const catchDist = Math.hypot(dx - (eyeCx - 0.005), dy - (eyeCy - 0.005));
            const catchMask = 1 - smoothstep(0.0025, 0.0055, catchDist);
            eyeCol = mixRGB(eyeCol, [255, 255, 255], catchMask * 0.95);

            skin = mixRGB(skin, eyeCol, eyeMask);
          }

          // Upper lash line
          const lashY = eyeCy - 0.0165 * profile.eyeSize * Math.sqrt(Math.max(0, 1 - Math.min(1, ex * ex)));
          const lashDist = Math.abs(dy - lashY);
          if (Math.abs(ex) < 1.04 && lashDist < 0.0045) {
            const lashMask = (1 - smoothstep(0.0015, 0.0045, lashDist)) * (1 - smoothstep(0.8, 1.04, Math.abs(ex)));
            skin = mixRGB(skin, [26, 20, 22], lashMask * 0.88);
          }

          // Eyebrow
          const browY = -0.072 - 0.011 * Math.sin((1 - Math.abs(ex)) * Math.PI * 0.85);
          const browDx = (dx - side * 0.073) / 0.048;
          const browDy = (dy - browY) / 0.0095;
          const browDist = Math.hypot(browDx, browDy);
          const browMask = (1 - smoothstep(0.65, 1.05, browDist)) * 0.85;
          if (browMask > 0) {
            skin = mixRGB(skin, profile.hairColor, browMask);
          }
        }

        // 9. Lips & Smile
        const mouthCy = 0.118;
        const mouthW = 0.068;
        const mx = dx / mouthW;
        if (Math.abs(mx) < 1.05) {
          const smileOffset = -profile.smileCurve * (mx * mx);
          const upperBow = -0.014 * (1 - mx * mx) + 0.004 * Math.cos(mx * Math.PI * 2);
          const lowerFull = 0.022 * (1 - mx * mx);
          const my = dy - (mouthCy + smileOffset);
          if (my > upperBow - 0.003 && my < lowerFull + 0.003) {
            const edge = Math.min(1 - smoothstep(upperBow - 0.003, upperBow + 0.003, my) * 0, 1);
            const topBlend = smoothstep(upperBow - 0.003, upperBow + 0.003, my);
            const botBlend = 1 - smoothstep(lowerFull - 0.003, lowerFull + 0.003, my);
            const sideBlend = 1 - smoothstep(0.84, 1.02, Math.abs(mx));
            const lipMask = topBlend * botBlend * sideBlend * edge;
            if (lipMask > 0) {
              let lCol = profile.lipColor;
              // Lip crease / subtle teeth peek
              const crease = 1 - smoothstep(0.0, 0.0045, Math.abs(my));
              const teethPeek = (1 - smoothstep(0.0, 0.005, Math.abs(my - 0.001))) * (1 - smoothstep(0.4, 0.72, Math.abs(mx))) * (profile.smileCurve > 0.015 ? 1 : 0);
              lCol = mixRGB(lCol, [78, 36, 40], crease * 0.65);
              lCol = mixRGB(lCol, [242, 238, 232], teethPeek * 0.85);
              // Lower lip glossy highlight
              const gloss = (1 - smoothstep(0.0, 0.009, Math.abs(my - 0.011))) * (1 - smoothstep(0.0, 0.5, Math.abs(mx)));
              lCol = mixRGB(lCol, [255, 224, 224], gloss * 0.28);
              skin = mixRGB(skin, lCol, lipMask);
            }
          }
        }

        col = mixRGB(col, skin, faceMask);
      }

      // 10. Front hair crown & bangs framing face
      let hairFrontMask = 0;
      const crownDist = Math.hypot(dx / (profile.jawWidth * 1.12), (dy + 0.14) / 0.18);
      if (profile.hairStyle === 'short-fade') {
        const topCap = dy < -0.115 + 0.03 * (dx * dx * 18) ? 1 - smoothstep(0.88, 1.02, Math.hypot(dx / (profile.jawWidth * 1.02), (dy + 0.12) / 0.175)) : 0;
        hairFrontMask = topCap;
      } else if (profile.hairStyle === 'curly-top') {
        const curls = Math.sin(dx * 65) * 0.012 + Math.cos(dy * 55) * 0.008;
        const topCap = dy < -0.10 + curls + 0.025 * (dx * dx * 14) ? 1 - smoothstep(0.92, 1.05, Math.hypot(dx / (profile.jawWidth * 1.15), (dy + 0.13) / 0.19)) : 0;
        hairFrontMask = topCap;
      } else {
        // Parted front framing hair for long-wavy & bob
        const partLine = -0.125 + Math.abs(dx - 0.025) * 0.28;
        const cap = dy < partLine ? 1 - smoothstep(0.92, 1.03, crownDist) : 0;
        const sideFraming =
          (1 - smoothstep(0.92, 1.02, Math.hypot((dx + 0.19) / 0.065, (dy - 0.0) / 0.26))) +
          (1 - smoothstep(0.92, 1.02, Math.hypot((dx - 0.19) / 0.065, (dy - 0.0) / 0.26)));
        hairFrontMask = clamp(Math.max(cap, sideFraming * (dy < 0.2 ? 1 : 0)));
      }

      if (hairFrontMask > 0) {
        const strand = valueNoise(nx * 130, ny * 26);
        const crownSheen = 1 - smoothstep(0.0, 0.14, Math.hypot(dx + 0.04, dy + 0.21));
        const hCol = mixRGB(profile.hairColor, profile.hairHighlight, strand * 0.45 + crownSheen * 0.35);
        col = mixRGB(col, hCol, hairFrontMask);
      }

      const idx = (py * width + px) * 3;
      buf[idx] = clamp(Math.round(col[0]), 0, 255);
      buf[idx + 1] = clamp(Math.round(col[1]), 0, 255);
      buf[idx + 2] = clamp(Math.round(col[2]), 0, 255);
    }
  }

  return encodePNG(width, height, buf);
}

for (const profile of PROFILES) {
  const png = renderPortrait(profile);
  const outPath = path.join(outDir, profile.filename);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${path.relative(process.cwd(), outPath)} (${png.length} bytes)`);
}
