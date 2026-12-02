/** Client-side AI background removal (@imgly/background-removal) with a safe canvas fallback. */
import { loadImage } from './canvas';

export interface BgRemovalResult {
  /** Source canvas with a transparent background, or the untouched source if removal failed. */
  canvas: HTMLCanvasElement;
  removed: boolean;
}

/**
 * Remove the background of a photo. The returned canvas has a transparent
 * background so callers can composite (`flatten`) onto any solid color.
 * Falls back to returning the original pixels (removed=false) on any failure.
 */
export async function removeBackgroundToCanvas(source: HTMLCanvasElement | Blob): Promise<BgRemovalResult> {
  const asCanvas = async (c: HTMLCanvasElement | Blob): Promise<HTMLCanvasElement> => {
    if (c instanceof HTMLCanvasElement) return c;
    return loadImage(c);
  };
  try {
    const { removeBackground } = await import('@imgly/background-removal');
    const inputBlob = source instanceof HTMLCanvasElement ? await canvasToBlob(source) : source;
    const out = await removeBackground(inputBlob, { output: { format: 'image/png' }, model: 'isnet_fp16' });
    return { canvas: await loadImage(out), removed: true };
  } catch (e) {
    console.warn('Background removal failed, using original', e);
    return { canvas: await asCanvas(source), removed: false };
  }
}

function canvasToBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png'));
}
