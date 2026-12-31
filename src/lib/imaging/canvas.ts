/** Browser-only helpers that connect the pure pixel maths to <canvas>. */
import { LIMITS } from '../../config';
import { PASSPORT_TRANSPARENT_BG, type PageEdit, type Quad, type Rotation } from '../../types';
import { detectDocument, type DetectKind } from './detect';
import { fullQuad, insetQuad } from './geometry';
import { autoEnhance } from './enhance';
import { createPixels, type Pixels } from './pixels';
import {
  featherAlpha,
  flatten,
  hexToRgb,
  JOINT_PHOTO_OUTPUT,
  planWarp,
  rotateByAngle,
  rotatePixels,
  warpPerspective,
} from './warp';

export function makeCanvas(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c;
}

const ctx2d = (c: HTMLCanvasElement) => {
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available in this browser');
  return ctx;
};

export const readPixels = (c: HTMLCanvasElement): Pixels => ctx2d(c).getImageData(0, 0, c.width, c.height);

export function pixelsToCanvas(p: Pixels) {
  const c = makeCanvas(p.width, p.height);
  const ctx = ctx2d(c);
  const img = ctx.createImageData(p.width, p.height);
  img.data.set(p.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Decode a photo (EXIF orientation is honoured by the browser) and shrink it to the upload size. */
export async function loadImage(blob: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, LIMITS.uploadMaxWidth / img.naturalWidth, LIMITS.uploadMaxHeight / img.naturalHeight);
    const c = makeCanvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)));
    const ctx = ctx2d(c);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height); // transparency preserved
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** JPEG cannot store alpha, so paint on white first (matches `renderPage` flattening). */
export function toJpeg(c: HTMLCanvasElement, quality = LIMITS.jpegQuality): Promise<Blob> {
  const flat = makeCanvas(c.width, c.height);
  const ctx = ctx2d(flat);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(c, 0, 0);
  return new Promise((resolve, reject) =>
    flat.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress image'))), 'image/jpeg', quality));
}

/** PNG output preserves transparency (passport background removal). */
export function toPng(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode PNG'))), 'image/png'));
}

/** Opaque copy of a (possibly transparent) canvas on a solid background. */
export function flattenCanvas(c: HTMLCanvasElement, bgColor: string): HTMLCanvasElement {
  const out = makeCanvas(c.width, c.height);
  const ctx = ctx2d(out);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(c, 0, 0);
  return out;
}

/** Run auto-detection and choose a sensible starting crop. */
export function suggestQuad(c: HTMLCanvasElement, kind: DetectKind): { quad: Quad; detected: boolean } {
  if (kind === 'passport_photo') return { quad: suggestPassportQuad(c), detected: false };
  if (kind === 'international_passport') return { quad: suggestId3Quad(c, false), detected: false };
  const found = detectDocument(readPixels(c), kind);
  // Photos for "document" jobs are only cropped when we are quite sure.
  const need = kind === 'id_card' ? 0.55 : 0.72;
  if (found && found.confidence >= need) return { quad: found.quad, detected: true };
  return { quad: kind === 'id_card' ? insetQuad() : fullQuad(), detected: false };
}

/**
 * Passport starting crop: centered 4:5 portrait with headroom for the head + shoulders.
 * (No face model is bundled; users can drag/zoom with the corner editor + zoom.)
 */
export function suggestPassportQuad(c: { width: number; height: number }): Quad {
  const target = 4 / 5; // w/h
  const sw = c.width, sh = c.height;
  let ch = sh * 0.92;
  let cw = ch * target;
  if (cw > sw * 0.98) { cw = sw * 0.98; ch = cw / target; }
  if (ch > sh) { ch = sh; cw = ch * target; }
  const left = (sw - cw) / 2;
  const top = Math.max(0, (sh - ch) * 0.14); // a little headroom above the head
  const nx = (x: number) => x / sw, ny = (y: number) => y / sh;
  return [
    { x: nx(left), y: ny(top) },
    { x: nx(left + cw), y: ny(top) },
    { x: nx(left + cw), y: ny(top + ch) },
    { x: nx(left), y: ny(top + ch) },
  ];
}

/** International passport ID-3 starting crop, locked to 125:88 (or 125:176 spread). */
export function suggestId3Quad(c: { width: number; height: number }, spread = false): Quad {
  const target = spread ? 125 / 176 : 125 / 88;
  const sw = c.width, sh = c.height;
  let ch = sh * 0.9;
  let cw = ch * target;
  if (cw > sw * 0.98) { cw = sw * 0.98; ch = cw / target; }
  if (ch > sh) { ch = sh; cw = ch * target; }
  const left = (sw - cw) / 2;
  const top = Math.max(0, (sh - ch) * 0.1);
  const nx = (x: number) => x / sw, ny = (y: number) => y / sh;
  return [
    { x: nx(left), y: ny(top) },
    { x: nx(left + cw), y: ny(top) },
    { x: nx(left + cw), y: ny(top + ch) },
    { x: nx(left), y: ny(top + ch) },
  ];
}

/** Default studio background for passport photos (Bangladesh passport blue). */
export const PASSPORT_DEFAULT_BG = '#2B7DE9';

/** True when a canvas carries real transparency (alpha < 250 on at least 0.5% of pixels). */
export function hasAlpha(c: HTMLCanvasElement, minFraction = 0.005): boolean {
  try {
    const { data } = readPixels(c);
    let clear = 0;
    for (let i = 3; i < data.length; i += 16) if (data[i] < 250) clear++;
    return clear > (data.length / 16) * minFraction;
  } catch {
    return false;
  }
}

/** Rotate a source canvas in 90° steps; the returned canvas is the new source space for `quad`. */
export function rotateCanvas(source: HTMLCanvasElement, r: Rotation): HTMLCanvasElement {
  if (!r) return source;
  const swap = r === 90 || r === 270;
  const c = makeCanvas(swap ? source.height : source.width, swap ? source.width : source.height);
  const ctx = ctx2d(c);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return c;
}

/** original photo + edit  ->  straightened (and optionally enhanced) pixels */
export function renderPage(source: HTMLCanvasElement, edit: PageEdit, kind: DetectKind): Pixels {
  // Passport ±90° orientation fixes happen BEFORE the crop so the ratio survives.
  const src = edit.sourceRotation ? rotateCanvas(source, edit.sourceRotation) : source;
  const plan = planWarp(src, edit.quad, kind);
  let out = warpPerspective(readPixels(src), plan.quad, plan.width, plan.height);
  // Tilt / কঙ্কুনি straightening, auto-zoomed so no empty corners appear.
  if (edit.tilt) out = rotateByAngle(out, edit.tilt);
  if (edit.enhance) out = autoEnhance(out, kind);
  out = rotatePixels(out, edit.rotation ?? 0);
  // Transparent PNG passport: keep the alpha channel (never fill white), optional feather for smooth edges.
  if (kind === 'passport_photo' && (edit.background === PASSPORT_TRANSPARENT_BG || !edit.background)) {
    if (edit.feather) out = featherAlpha(out, edit.feather);
    return out;
  }
  // Everything else gets an opaque background: chosen studio color or white.
  out = flatten(out, kind === 'passport_photo' ? (edit.background ?? PASSPORT_DEFAULT_BG) : '#FFFFFF');
  return out;
}

/**
 * Merge two already-cropped passport photos (4:5) into one joint passport photo
 * (50×40mm landscape, 5:4) at ~500 dpi. Each photo is scaled to fit its half
 * with its own zoom/dy alignment; shared background fills the rest.
 */
export async function mergeJointPhoto(
  left: { pixels: Pixels; dy: number; zoom: number },
  right: { pixels: Pixels; dy: number; zoom: number },
  bgColor: string,
): Promise<Pixels> {
  const out = createPixels(JOINT_PHOTO_OUTPUT.width, JOINT_PHOTO_OUTPUT.height);
  const d = out.data;
  const [br, bg, bb] = hexToRgb(bgColor);
  // Fill background.
  for (let i = 0; i < d.length; i += 4) { d[i] = br; d[i + 1] = bg; d[i + 2] = bb; d[i + 3] = 255; }

  const halfW = out.width / 2;

  /** Draw `src` (already cropped 4:5 passport pixels) into cell [dx, dx+halfW) x [0, out.height). */
  const drawCell = (src: Pixels, dx: number, dy: number, zoom: number) => {
    const sw = src.width, sh = src.height, sd = src.data;
    // Zoom into source: effective crop is `1/zoom` of the source, shifted vertically by `dy`.
    const cropW = Math.max(1, sw / Math.max(zoom, 0.3));
    const cropH = Math.max(1, cropW * (sh / sw));
    const sy0 = Math.max(0, Math.min(sh - cropH, (0.5 + dy) * sh)); // dy: -0.5..0.5 shifts the crop window
    const sx0 = (sw - cropW) / 2;
    // Fit the zoomed crop into the cell preserving aspect; cell = halfW x out.height.
    const cellAspect = halfW / out.height;
    const cropAspect = cropW / cropH;
    let tw = halfW, th = halfW / cropAspect;
    if (th > out.height) { th = out.height; tw = out.height * cropAspect; }
    const dx0 = dx + (halfW - tw) / 2;
    const dy0 = (out.height - th) / 2;
    for (let y = 0; y < th; y++) {
      const oy = Math.round(dy0 + y);
      if (oy < 0 || oy >= out.height) continue;
      const sy = sy0 + (y / th) * cropH;
      for (let x = 0; x < tw; x++) {
        const ox = Math.round(dx0 + x);
        if (ox < 0 || ox >= out.width) continue;
        const sx = sx0 + (x / tw) * cropW;
        const x0 = sx | 0, y0 = sy | 0;
        const x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
        const fx = sx - x0, fy = sy - y0;
        const base = (oy * out.width + ox) * 4;
        for (let k = 0; k < 3; k++) {
          const i00 = (y0 * sw + x0) * 4 + k;
          const i10 = (y0 * sw + x1) * 4 + k;
          const i01 = (y1 * sw + x0) * 4 + k;
          const i11 = (y1 * sw + x1) * 4 + k;
          const top = sd[i00] + (sd[i10] - sd[i00]) * fx;
          const bot = sd[i01] + (sd[i11] - sd[i01]) * fx;
          d[base + k] = top + (bot - top) * fy;
        }
        d[base + 3] = 255;
      }
    }
  };

  drawCell(left.pixels, 0, left.dy, left.zoom);
  drawCell(right.pixels, halfW, right.dy, right.zoom);
  return out;
}

/** Lets the browser paint a spinner before a heavy synchronous step. */
export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
