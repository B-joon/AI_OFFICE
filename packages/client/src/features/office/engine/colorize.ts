/**
 * HSV/HSL color palette swap for PixiJS sprites.
 *
 * Ported from pixel-agents-main colorize.ts.
 * Two modes:
 * - Colorize: grayscale → fixed HSL (for floor tiles)
 * - Adjust: shift original pixel HSL values (for characters/furniture)
 */

export interface ColorValue {
  h: number; // hue 0-360
  s: number; // saturation 0-100
  b: number; // brightness -100 to 100
  c: number; // contrast -100 to 100
  colorize?: boolean;
}

/** Colorized ImageData cache: key → ImageData */
const colorizeCache = new Map<string, ImageData>();

/**
 * Get a color-adjusted ImageData from cache, or compute and cache it.
 * Works with PixiJS by operating on raw ImageData from a temporary canvas.
 */
export function getColorizedImageData(
  cacheKey: string,
  imageData: ImageData,
  color: ColorValue,
): ImageData {
  const cached = colorizeCache.get(cacheKey);
  if (cached) return cached;
  const result = color.colorize
    ? colorizeImageData(imageData, color)
    : adjustImageData(imageData, color);
  colorizeCache.set(cacheKey, result);
  return result;
}

export function clearColorizeCache(): void {
  colorizeCache.clear();
}

/**
 * Colorize mode: convert grayscale → fixed HSL.
 * Algorithm: perceived luminance → contrast → brightness → HSL output.
 */
function colorizeImageData(src: ImageData, color: ColorValue): ImageData {
  const { h, s, b, c } = color;
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const data = out.data;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    const r = data[i];
    const g = data[i + 1];
    const bv = data[i + 2];

    // Perceived luminance
    let lightness = (0.299 * r + 0.587 * g + 0.114 * bv) / 255;

    // Contrast
    if (c !== 0) {
      const factor = (100 + c) / 100;
      lightness = 0.5 + (lightness - 0.5) * factor;
    }

    // Brightness
    if (b !== 0) {
      lightness = lightness + b / 200;
    }

    lightness = Math.max(0, Math.min(1, lightness));

    const [nr, ng, nb] = hslToRgb(h, s / 100, lightness);
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
    // Alpha preserved
  }

  return out;
}

/**
 * Adjust mode: shift original pixel HSL values.
 * H: rotate hue, S: shift saturation, B: shift lightness, C: contrast.
 */
function adjustImageData(src: ImageData, color: ColorValue): ImageData {
  const { h: hShift, s: sShift, b, c } = color;
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const data = out.data;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    const r = data[i];
    const g = data[i + 1];
    const bv = data[i + 2];
    const [origH, origS, origL] = rgbToHsl(r, g, bv);

    const newH = (((origH + hShift) % 360) + 360) % 360;
    const newS = Math.max(0, Math.min(1, origS + sShift / 100));

    let lightness = origL;
    if (c !== 0) {
      const factor = (100 + c) / 100;
      lightness = 0.5 + (lightness - 0.5) * factor;
    }
    if (b !== 0) {
      lightness = lightness + b / 200;
    }
    lightness = Math.max(0, Math.min(1, lightness));

    const [nr, ng, nb] = hslToRgb(newH, newS, lightness);
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }

  return out;
}

/** HSL (h: 0-360, s: 0-1, l: 0-1) → RGB (0-255 each) */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0,
    g1 = 0,
    b1 = 0;

  if (hp < 1) { r1 = c; g1 = x; }
  else if (hp < 2) { r1 = x; g1 = c; }
  else if (hp < 3) { g1 = c; b1 = x; }
  else if (hp < 4) { g1 = x; b1 = c; }
  else if (hp < 5) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }

  const m = l - c / 2;
  return [
    clamp255(Math.round((r1 + m) * 255)),
    clamp255(Math.round((g1 + m) * 255)),
    clamp255(Math.round((b1 + m) * 255)),
  ];
}

/** RGB (0-255 each) → HSL (h: 0-360, s: 0-1, l: 0-1) */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255,
    gf = g / 255,
    bf = b / 255;
  const max = Math.max(rf, gf, bf),
    min = Math.min(rf, gf, bf);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rf) h = ((gf - bf) / d + (gf < bf ? 6 : 0)) * 60;
  else if (max === gf) h = ((bf - rf) / d + 2) * 60;
  else h = ((rf - gf) / d + 4) * 60;
  return [h, s, l];
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, v));
}
