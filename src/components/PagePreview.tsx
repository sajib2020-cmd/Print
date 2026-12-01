import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { PageEdit } from '../types';
import { nextFrame, pixelsToCanvas, renderPage } from '../lib/imaging/canvas';
import type { DetectKind } from '../lib/imaging/detect';

export default function PagePreview({ source, edit, kind }: { source: HTMLCanvasElement; edit: PageEdit; kind: DetectKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setError('');
    void nextFrame().then(() => {
      if (cancelled || !ref.current) return;
      try {
        const out = pixelsToCanvas(renderPage(source, edit, kind));
        ref.current.width = out.width; ref.current.height = out.height;
        ref.current.getContext('2d')!.drawImage(out, 0, 0);
      } catch {
        setError('এই কোণাগুলো দিয়ে ছবি বানানো যাচ্ছে না। Please adjust the corners.');
      }
      setBusy(false);
    });
    return () => { cancelled = true; };
  }, [source, edit, kind]);

  return (
    <div className="relative flex min-h-32 items-center justify-center overflow-hidden rounded-xl bg-slate-200">
      <canvas ref={ref} data-testid="preview" className="max-h-80 max-w-full" />
      {busy && <div className="absolute inset-0 flex items-center justify-center bg-white/60"><LoaderCircle className="animate-spin" /></div>}
      {error && <p className="absolute inset-x-2 text-center text-sm font-semibold text-red-700">{error}</p>}
    </div>
  );
}
