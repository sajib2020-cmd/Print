/**
 * Passport auto-crop: face / head-and-shoulders framing with a chain of
 * fallbacks so it never crashes a browser:
 *   1. Native window.FaceDetector (Chromium)
 *   2. MediaPipe FaceDetector (WASM + model from CDN)
 *   3. Canvas skin-tone bounding box
 *   4. Centered head-and-shoulders crop
 * Also estimates skew ("কঙ্কুনি") so the editor can prefill the tilt slider.
 */
import type { Quad } from '../../types';
import { PASSPORT_TILT_LIMIT } from '../../types';
import { suggestId3Quad, suggestPassportQuad } from './canvas';
import { detectTiltDegrees } from './detect';

interface FaceBox { originX: number; originY: number; width: number; height: number }

export interface PassportSuggestion {
  quad: Quad;
  /** Auto-detected straightening angle (-25..25). */
  tilt: number;
  /** True when a real face (native/MediaPipe/skin) was found. */
  detected: boolean;
  method: 'native' | 'mediapipe' | 'skin' | 'center';
}

let detectorPromise: Promise<{
  detect: (c: HTMLCanvasElement) => { detections: Array<{ boundingBox?: FaceBox }> };
}> | null = null;

/* ------------------------------------------------------------------ detectors */

async function nativeDetect(c: HTMLCanvasElement): Promise<FaceBox | null> {
  const Ctor = (window as unknown as { FaceDetector?: new (o: object) => { detect: (s: CanvasImageSource) => Promise<Array<{ boundingBox?: FaceBox }>> } }).FaceDetector;
  if (!Ctor) return null;
  try {
    const det = new Ctor({ fastMode: true, maxDetectedFaces: 1 });
    const faces = await det.detect(c);
    const bb = faces?.[0]?.boundingBox;
    return bb && bb.width > 1 && bb.height > 1 ? bb : null;
  } catch {
    return null;
  }
}

async function mediaPipeDetect(c: HTMLCanvasElement): Promise<FaceBox | null> {
  try {
    detectorPromise ??= (async () => {
      const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
      const wasm = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm');
      const det = await FaceDetector.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite' },
        runningMode: 'IMAGE',
      });
      return det as unknown as {
        detect: (c: HTMLCanvasElement) => { detections: Array<{ boundingBox?: FaceBox }> };
      };
    })();
    const det = await detectorPromise;
    const bb = det.detect(c).detections?.[0]?.boundingBox;
    return bb && bb.width > 1 && bb.height > 1 ? bb : null;
  } catch {
    detectorPromise = null;
    return null;
  }
}

/** Skin-tone region estimate used when no face API is available. */
function skinDetect(c: HTMLCanvasElement): FaceBox | null {
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const w = c.width, h = c.height;
    const { data } = ctx.getImageData(0, 0, w, h);
    let minX = w, minY = h, maxX = 0, maxY = 0, n = 0;
    const step = 4;
    for (let y = Math.floor(h * 0.05); y < h * 0.85; y += step) {
      for (let x = Math.floor(w * 0.12); x < w * 0.88; x += step) {
        const i = (y * w + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (r > 95 && g > 40 && b > 20 && mx - mn > 15 && Math.abs(r - g) > 15 && r > g && r > b) {
          n++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    const sampled = (h * 0.8 / step) * (w * 0.76 / step);
    if (n < sampled * 0.01) return null;
    if (maxX - minX < w * 0.05 || maxY - minY < h * 0.05) return null;
    return { originX: minX, originY: minY, width: maxX - minX, height: maxY - minY };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ framing */

/** Bangladesh passport 4:5 crop around a face: headroom + shoulders, clamped in bounds. */
export function faceToPassportQuad(
  bb: { originX: number; originY: number; width: number; height: number },
  imgW: number, imgH: number,
): Quad {
  const target = 4 / 5;
  const fx = bb.originX, fy = bb.originY, fw = Math.max(1, bb.width), fh = Math.max(1, bb.height);
  // Enough height for head + shoulders; never narrower than the face itself.
  let ch = Math.max(fh * 2.2, (fw * 1.25) / target);
  let cw = ch * target;
  if (cw < fw * 1.18) { cw = fw * 1.18; ch = cw / target; }
  if (cw > imgW) { cw = imgW; ch = cw / target; }
  if (ch > imgH) { ch = imgH; cw = ch * target; }
  const cx = fx + fw / 2;
  let left = cx - cw / 2;
  let top = fy - fh * 0.55; // headroom above the head
  left = Math.max(0, Math.min(left, imgW - cw));
  top = Math.max(0, Math.min(top, imgH - ch));
  const nx = (x: number) => x / imgW, ny = (y: number) => y / imgH;
  return [
    { x: nx(left), y: ny(top) },
    { x: nx(left + cw), y: ny(top) },
    { x: nx(left + cw), y: ny(top + ch) },
    { x: nx(left), y: ny(top + ch) },
  ];
}

function readCanvasPixels(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Old API kept for compatibility: returns only the quad. */
export async function detectPassportQuad(c: HTMLCanvasElement): Promise<Quad | null> {
  const result = await suggestPassport(c);
  return result.detected ? result.quad : null;
}

/** Full passport suggestion: 4:5 crop + tilt + which detector succeeded. */
export async function suggestPassport(c: HTMLCanvasElement): Promise<PassportSuggestion> {
  let bb = await nativeDetect(c);
  let method: PassportSuggestion['method'] = 'native';
  if (!bb) { bb = await mediaPipeDetect(c); method = 'mediapipe'; }
  if (!bb) { bb = skinDetect(c); method = 'skin'; }

  let tilt = 0;
  try {
    const px = readCanvasPixels(c);
    if (px) tilt = detectTiltDegrees(px);
  } catch {
    tilt = 0;
  }
  tilt = Math.max(-PASSPORT_TILT_LIMIT, Math.min(PASSPORT_TILT_LIMIT, tilt));

  if (bb) return { quad: faceToPassportQuad(bb, c.width, c.height), tilt, detected: true, method };
  return { quad: suggestPassportQuad(c), tilt, detected: false, method: 'center' };
}

/** International passport ID-3 suggestion: face-crop spread or centered ID-3 frame. */
export async function suggestId3(c: HTMLCanvasElement, spread: boolean): Promise<PassportSuggestion> {
  let bb = await nativeDetect(c);
  let method: PassportSuggestion['method'] = 'native';
  if (!bb) { bb = await mediaPipeDetect(c); method = 'mediapipe'; }
  if (!bb) { bb = skinDetect(c); method = 'skin'; }

  let tilt = 0;
  try {
    const px = readCanvasPixels(c);
    if (px) tilt = detectTiltDegrees(px);
  } catch {
    tilt = 0;
  }
  tilt = Math.max(-PASSPORT_TILT_LIMIT, Math.min(PASSPORT_TILT_LIMIT, tilt));

  if (bb) return { quad: faceToPassportQuad(bb, c.width, c.height), tilt, detected: true, method };
  return { quad: suggestId3Quad(c, spread), tilt, detected: false, method: 'center' };
}

/** Auto-crop for passport: face detection if possible, else centered 4:5 head-and-shoulders. */
export async function suggestPassportLegacy(c: HTMLCanvasElement): Promise<{ quad: Quad; detected: boolean }> {
  const r = await suggestPassport(c);
  return { quad: r.quad, detected: r.detected };
}
