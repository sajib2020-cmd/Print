/** PDF preview + page rendering + crop, via pdf.js. */
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
// Vite: ship the worker as a URL asset.
// vite `?url` import
import workerSrc from 'pdfjs-dist/build/pdf.worker.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

async function toArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (blob instanceof ArrayBuffer) return blob;
  return blob.arrayBuffer();
}

export async function loadPdf(blob: Blob): Promise<PDFDocumentProxy> {
  const data = await toArrayBuffer(blob);
  return pdfjs.getDocument({ data }).promise;
}

export async function pdfPageCount(blob: Blob): Promise<number> {
  const pdf = await loadPdf(blob);
  return pdf.numPages;
}

/** Render a PDF page (1-based) to an opaque canvas at `scale`. */
export async function renderPdfPage(pdf: PDFDocumentProxy, pageNumber: number, scale = 1.5): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas;
}

export interface CropRect { x: number; y: number; w: number; h: number } // normalised 0..1

/** Crop a region of a rendered canvas -> opaque canvas. */
export function cropCanvas(src: HTMLCanvasElement, rect: CropRect): HTMLCanvasElement {
  const sx = Math.round(Math.max(0, rect.x) * src.width);
  const sy = Math.round(Math.max(0, rect.y) * src.height);
  const sw = Math.round(Math.min(1, rect.w) * src.width);
  const sh = Math.round(Math.min(1, rect.h) * src.height);
  const out = document.createElement('canvas');
  out.width = Math.max(1, sw); out.height = Math.max(1, sh);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}

export function canvasToDataUrl(c: HTMLCanvasElement, type = 'image/png', quality = 0.95): string {
  return c.toDataURL(type, quality);
}
