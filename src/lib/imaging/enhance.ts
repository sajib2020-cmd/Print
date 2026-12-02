import { createPixels, type Pixels } from './pixels';
import type { DetectKind } from './detect';

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function percentile(hist: Uint32Array, total: number, p: number): number {
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * p) return i; }
  return 255;
}

function histogram(img: Pixels): Uint32Array {
  const h = new Uint32Array(256);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) h[Math.round(luma(d[i], d[i + 1], d[i + 2]))]++;
  return h;
}

/** Coarse map of the paper/card brightness, used to remove shadows and uneven lighting. */
function backgroundMap(img: Pixels) {
  const G = 16;
  const cols = G, rows = G;
  const grid = new Float32Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) {
    const hist = new Uint32Array(256);
    let n = 0;
    const x0 = Math.floor((gx * img.width) / cols), x1 = Math.floor(((gx + 1) * img.width) / cols);
    const y0 = Math.floor((gy * img.height) / rows), y1 = Math.floor(((gy + 1) * img.height) / rows);
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const i = (y * img.width + x) * 4;
      hist[Math.round(luma(img.data[i], img.data[i + 1], img.data[i + 2]))]++; n++;
    }
    grid[gy * cols + gx] = n ? percentile(hist, n, 0.9) : 255;
  }
  const at = (a: Float32Array, x: number, y: number) =>
    a[Math.min(rows - 1, Math.max(0, y)) * cols + Math.min(cols - 1, Math.max(0, x))];
  // Dilate (so text/photos don't count as shadow) then smooth.
  const dil = new Float32Array(grid.length), smooth = new Float32Array(grid.length);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, at(grid, x + dx, y + dy));
    dil[y * cols + x] = m;
  }
  let peak = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += at(dil, x + dx, y + dy);
    smooth[y * cols + x] = s / 9;
    peak = Math.max(peak, s / 9);
  }
  for (let i = 0; i < smooth.length; i++) smooth[i] = Math.max(smooth[i], peak * 0.55, 1);
  return {
    peak,
    sample(x: number, y: number) {
      const fx = (x / img.width) * cols - 0.5, fy = (y / img.height) * rows - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const top = at(smooth, ix, iy) * (1 - tx) + at(smooth, ix + 1, iy) * tx;
      const bot = at(smooth, ix, iy + 1) * (1 - tx) + at(smooth, ix + 1, iy + 1) * tx;
      return top * (1 - ty) + bot * ty;
    },
  };
}

export function sharpen(img: Pixels, amount: number): Pixels {
  if (amount <= 0) return img;
  const { width: w, height: h, data: s } = img;
  const out = createPixels(w, h);
  const d = out.data;
  d.set(s);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4;
    for (let k = 0; k < 3; k++) {
      const j = i + k, up = j - w * 4, dn = j + w * 4;
      const blur = (4 * s[j] + 2 * (s[j - 4] + s[j + 4] + s[up] + s[dn]) +
        s[up - 4] + s[up + 4] + s[dn - 4] + s[dn + 4]) / 16;
      d[j] = s[j] + (s[j] - blur) * amount;
    }
  }
  return out;
}

/** "Scanner look". Documents get strong whitening; ID cards are treated gently so the photo stays natural. */
export function autoEnhance(src: Pixels, kind: DetectKind): Pixels {
  const out = createPixels(src.width, src.height);
  const d = out.data;
  d.set(src.data);
  const doc = kind === 'document';
  const bg = backgroundMap(src);
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
    const i = (y * src.width + x) * 4;
    const local = bg.sample(x, y);
    const gain = doc ? Math.min(2.2, 245 / local) : Math.min(1.35, (bg.peak / local) ** 0.6);
    d[i] *= gain; d[i + 1] *= gain; d[i + 2] *= gain;
  }
  const hist = histogram(out);
  const total = out.width * out.height;
  const black = Math.min(doc ? 110 : 70, percentile(hist, total, 0.01));
  const white = doc
    ? Math.max(180, Math.min(236, percentile(hist, total, 0.75)))
    : Math.max(165, percentile(hist, total, 0.99));
  const target = doc ? 255 : 250;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = ((v - black) * target) / (white - black);
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  return sharpen(out, doc ? 0.6 : 0.45);
}

export interface Adjustments {
  brightness: number; // -100..100
  contrast: number;   // -100..100
  sharpness: number;  // 0..100
  saturation: number; // -100..100 (0 = no change, -100 = grayscale)
  grayscale: boolean;
}

export const NEUTRAL: Adjustments = { brightness: 0, contrast: 0, sharpness: 0, saturation: 0, grayscale: false };

export function adjust(src: Pixels, a: Adjustments): Pixels {
  const base = sharpen(src, (a.sharpness / 100) * 1.8);
  const sat = a.saturation / 100; // -1..1
  if (!a.brightness && !a.contrast && !a.grayscale && !a.saturation) return base;
  const out = createPixels(base.width, base.height);
  const d = out.data, s = base.data;
  const c = a.contrast >= 0 ? 1 + a.contrast / 100 : 1 + a.contrast / 200;
  const offset = a.brightness * 1.2;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (v - 128) * c + 128 + offset;
  for (let i = 0; i < s.length; i += 4) {
    if (a.grayscale) {
      const g = lut[Math.round(luma(s[i], s[i + 1], s[i + 2]))];
      d[i] = d[i + 1] = d[i + 2] = g;
    } else {
      let r = lut[s[i]], g = lut[s[i + 1]], b = lut[s[i + 2]];
      if (sat !== 0) {
        const l = luma(r, g, b);
        r = l + (r - l) * (1 + sat); g = l + (g - l) * (1 + sat); b = l + (b - l) * (1 + sat);
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
    d[i + 3] = 255;
  }
  return out;
}
