/** Real face auto-crop for passport photos via MediaPipe FaceDetector, with a centered-4:5 fallback. */
import type { Quad } from '../../types';
import { suggestPassportQuad } from './canvas';

let detectorPromise: Promise<{ detect: (c: HTMLCanvasElement) => { detections: Array<{ boundingBox?: { originX: number; originY: number; width: number; height: number } }> } }> | null = null;

async function getDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
      const wasm = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm');
      const det = await FaceDetector.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite' },
        runningMode: 'IMAGE',
      });
      return det as unknown as { detect: (c: HTMLCanvasElement) => { detections: Array<{ boundingBox?: { originX: number; originY: number; width: number; height: number } }> } };
    })();
  }
  return detectorPromise;
}

/** Bangladesh passport 4:5 crop around the detected face + headroom + shoulders, or null. */
export function faceToPassportQuad(
  bb: { originX: number; originY: number; width: number; height: number },
  imgW: number, imgH: number,
): Quad {
  const target = 4 / 5;
  const fx = bb.originX, fy = bb.originY, fw = bb.width, fh = bb.height;
  let cw = fw * 1.7;
  let ch = Math.max(cw / target, fh * 2.0);
  cw = ch * target;
  const cx = fx + fw / 2;
  let left = cx - cw / 2;
  let top = fy - fh * 0.5; // headroom above the head
  // clamp inside the image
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

/** Detect a face and return a 4:5 passport quad; null if no face / model unavailable. */
export async function detectPassportQuad(c: HTMLCanvasElement): Promise<Quad | null> {
  try {
    const det = await getDetector();
    const res = det.detect(c);
    const bb = res.detections?.[0]?.boundingBox;
    if (!bb || bb.width < 1 || bb.height < 1) return null;
    return faceToPassportQuad(bb, c.width, c.height);
  } catch (e) {
    console.warn('Face detection unavailable, using centered crop', e);
    return null;
  }
}

/** Auto-crop for passport: face detection if possible, else centered 4:5 head-and-shoulders. */
export async function suggestPassport(c: HTMLCanvasElement): Promise<{ quad: Quad; detected: boolean }> {
  const quad = await detectPassportQuad(c);
  if (quad) return { quad, detected: true };
  return { quad: suggestPassportQuad(c), detected: false };
}
