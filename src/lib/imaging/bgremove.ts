/**
 * Non-blocking, timeout-protected AI background removal with smooth edge feathering.
 *
 * The heavy ONNX inference runs in a dedicated module Web Worker on a
 * downscaled copy (max 1024px longest side). The main UI thread stays
 * responsive, progress is reported, and an AbortSignal or timeout terminates
 * the worker cleanly. On any failure the original pixels are returned so the
 * page never hangs or crashes.
 */
import { hasAlpha, loadImage, makeCanvas, pixelsToCanvas, readPixels } from './canvas';
import { featherAlpha } from './warp';

const MAX_WORKER_SIDE = 1024;
const DEFAULT_TIMEOUT_MS = 45_000;

export interface BgRemovalResult {
  /** Canvas with transparent background, or the untouched source on failure. */
  canvas: HTMLCanvasElement;
  removed: boolean;
  /** True when the source already had alpha (no AI needed). */
  alreadyTransparent?: boolean;
  /** Failure reason, if the AI path was abandoned. */
  error?: string;
}

export interface BgRemovalOptions {
  signal?: AbortSignal;
  onProgress?: (label: string, percent: number) => void;
  timeoutMs?: number;
  /** Edge feather in px (0 = sharp, applies Gaussian/box blur to alpha only). */
  feather?: number;
}

/** Downscale a canvas to max `limit` on its longest side, preserving alpha. */
export function downscaleForSegmentation(source: HTMLCanvasElement, limit = MAX_WORKER_SIDE): HTMLCanvasElement {
  const scale = Math.min(1, limit / Math.max(source.width, source.height));
  if (scale === 1) return source;
  const out = makeCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

function canvasToBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode canvas'))), 'image/png'));
}

function runWorker(blob: Blob, options: BgRemovalOptions): Promise<Blob> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./bgRemoveWorker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      reject(e);
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(new Error('Background removal cancelled')));
    const timer = setTimeout(
      () => finish(() => reject(new Error('Background removal timed out'))),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) { onAbort(); return; }

    const id = Math.floor(Math.random() * 1e9);
    worker.onerror = (e) => finish(() => reject(new Error(e.message || 'Worker failed to start')));
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'progress') {
        const pct = msg.total > 0 ? Math.round((msg.current / msg.total) * 100) : 0;
        options.onProgress?.('Removing background…', Math.max(5, Math.min(95, pct)));
      } else if (msg.type === 'done' && msg.blob instanceof Blob) {
        finish(() => resolve(msg.blob as Blob));
      } else if (msg.type === 'error') {
        finish(() => reject(new Error(msg.message || 'Segmentation failed')));
      }
    };
    options.onProgress?.('Loading AI model…', 2);
    worker.postMessage({ id, blob });
  });
}

export async function removeBackgroundToCanvas(
  source: HTMLCanvasElement | Blob,
  options: BgRemovalOptions = {},
): Promise<BgRemovalResult> {
  const asCanvas = async (input: HTMLCanvasElement | Blob): Promise<HTMLCanvasElement> =>
    input instanceof HTMLCanvasElement ? input : loadImage(input);

  try {
    const original = await asCanvas(source);
    // Already transparent PNG: keep its exact alpha, skip segmentation entirely.
    if (hasAlpha(original)) {
      options.onProgress?.('Transparent PNG detected', 100);
      const feathered = featherAlpha(readPixels(original), options.feather ?? 0);
      return { canvas: pixelsToCanvas(feathered), removed: true, alreadyTransparent: true };
    }

    const small = downscaleForSegmentation(original);
    const inputBlob = await canvasToBlob(small);
    if (options.signal?.aborted) return { canvas: original, removed: false, error: 'cancelled' };
    const outBlob = await runWorker(inputBlob, options);
    const cutout = await loadImage(outBlob);

    // Composite the downscaled transparent cutout back to the original size.
    const full = makeCanvas(original.width, original.height);
    const ctx = full.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, full.width, full.height);
    ctx.drawImage(cutout, 0, 0, full.width, full.height);

    // Apply edge feathering so hair/shoulder edges blend smoothly.
    const feathered = featherAlpha(readPixels(full), options.feather ?? 0);
    options.onProgress?.('Done', 100);
    return { canvas: pixelsToCanvas(feathered), removed: true };
  } catch (e) {
    console.warn('Background removal failed, keeping original', e);
    try {
      return { canvas: await asCanvas(source), removed: false, error: (e as Error).message };
    } catch {
      throw e;
    }
  }
}
