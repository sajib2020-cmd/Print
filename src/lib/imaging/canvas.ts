/** Browser-only helpers that connect the pure pixel maths to <canvas>. */
import { LIMITS } from '../../config';
import type { PageEdit, Quad } from '../../types';
import { detectDocument, type DetectKind } from './detect';
import { fullQuad, insetQuad } from './geometry';
import { autoEnhance } from './enhance';
import type { Pixels } from './pixels';
import { planWarp, rotatePixels, warpPerspective } from './warp';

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
    const c = makeCanvas(Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale));
    const ctx = ctx2d(c);
    ctx.fillStyle = '#fff'; // transparent PNGs become white, not black
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function toJpeg(c: HTMLCanvasElement, quality = LIMITS.jpegQuality): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress image'))), 'image/jpeg', quality));
}

/** Run auto-detection and choose a sensible starting crop. */
export function suggestQuad(c: HTMLCanvasElement, kind: DetectKind): { quad: Quad; detected: boolean } {
  const found = detectDocument(readPixels(c), kind);
  // Photos for "document" jobs are only cropped when we are quite sure.
  const need = kind === 'id_card' ? 0.55 : 0.72;
  if (found && found.confidence >= need) return { quad: found.quad, detected: true };
  return { quad: kind === 'id_card' ? insetQuad() : fullQuad(), detected: false };
}

/** original photo + edit  ->  straightened (and optionally enhanced) pixels */
export function renderPage(source: HTMLCanvasElement, edit: PageEdit, kind: DetectKind): Pixels {
  const plan = planWarp(source, edit.quad, kind);
  let out = warpPerspective(readPixels(source), plan.quad, plan.width, plan.height);
  if (edit.enhance) out = autoEnhance(out, kind);
  return rotatePixels(out, edit.rotation);
}

/** Lets the browser paint a spinner before a heavy synchronous step. */
export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
