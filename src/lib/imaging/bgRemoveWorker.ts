/**
 * Dedicated module worker for AI background removal.
 * Runs ONNX inference off the main thread so the shop UI never freezes.
 * Receives a downscaled PNG Blob (<=1024px) and returns a transparent PNG Blob.
 */
import { removeBackground } from '@imgly/background-removal';

interface Request {
  id: number;
  blob: Blob;
}

type Reply =
  | { id: number; type: 'progress'; stage: string; current: number; total: number }
  | { id: number; type: 'done'; blob: Blob }
  | { id: number; type: 'error'; message: string };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage: (data: Reply) => void;
};

ctx.onmessage = async (e: MessageEvent<Request>) => {
  const { id, blob } = e.data;
  try {
    const out = await removeBackground(blob, {
      // quint8 is the smallest/fastest model — critical for phone CPUs.
      model: 'isnet_quint8',
      device: 'cpu',
      output: { format: 'image/png' },
      progress: (stage: string, current: number, total: number) => {
        ctx.postMessage({ id, type: 'progress', stage, current, total });
      },
    });
    ctx.postMessage({ id, type: 'done', blob: out });
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
