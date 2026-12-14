/** PDF preview + page select + crop region + print. */
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Printer, X } from 'lucide-react';
import { canvasToDataUrl, cropCanvas, loadPdf, renderPdfPage, type CropRect } from '../lib/pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import Modal from './Modal';

interface Props {
  url: string; // object URL or remote URL for the PDF
  name: string;
  onClose: () => void;
  onPrintCrop?: (dataUrl: string, name: string) => void;
}

export default function PdfCrop({ url, name, onClose, onPrintCrop }: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCanvas, setPageCanvas] = useState<HTMLCanvasElement | null>(null);
  const [crop, setCrop] = useState<CropRect>({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  const [croppedUrl, setCroppedUrl] = useState<string>('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const previewRef = useRef<HTMLCanvasElement>(null);

  // load PDF
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    (async () => {
      try {
        const blob = await (await fetch(url)).blob();
        const doc = await loadPdf(blob);
        if (!alive) return;
        setPdf(doc); setNumPages(doc.numPages); setPage(1);
      } catch (e) { if (alive) setError('Could not open this PDF.'); }
      finally { if (alive) setBusy(false); }
    })();
    return () => { alive = false; };
  }, [url]);

  // render current page
  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    setBusy(true);
    renderPdfPage(pdf, page, 1.5).then((c) => { if (alive) { setPageCanvas(c); setBusy(false); } })
      .catch(() => { if (alive) { setError('Could not render page.'); setBusy(false); } });
    return () => { alive = false; };
  }, [pdf, page]);

  // draw preview + crop overlay
  useEffect(() => {
    const src = pageCanvas, c = previewRef.current;
    if (!src || !c) return;
    const W = 460, H = Math.round(W * src.height / src.width);
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0, W, H);
    // dim outside crop
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    const rx = crop.x * W, ry = crop.y * H, rw = crop.w * W, rh = crop.h * H;
    ctx.fillRect(0, 0, W, ry); ctx.fillRect(0, ry + rh, W, H - ry - rh);
    ctx.fillRect(0, ry, rx, rh); ctx.fillRect(rx + rw, ry, W - rx - rw, rh);
    ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2; ctx.strokeRect(rx, ry, rw, rh);
    // cropped preview
    const out = cropCanvas(src, crop);
    setCroppedUrl(canvasToDataUrl(out));
  }, [pageCanvas, crop]);

  const slider = (label: string, key: keyof CropRect, max = 1) => (
    <label className="block text-xs font-semibold">
      <span className="flex justify-between"><span>{label}</span><span className="text-slate-500">{Math.round(crop[key] * 100)}</span></span>
      <input type="range" className="w-full" min={0} max={max * 100} value={Math.round(crop[key] * 100)}
        onChange={(e) => {
          const v = Number(e.target.value) / 100;
          setCrop((c) => {
            const n = { ...c, [key]: v };
            if (key === 'x') n.w = Math.min(n.w, 1 - v);
            if (key === 'y') n.h = Math.min(n.h, 1 - v);
            if (key === 'w') n.x = Math.min(n.x, 1 - v);
            if (key === 'h') n.y = Math.min(n.y, 1 - v);
            return n;
          });
        }} />
    </label>
  );

  const printCrop = () => onPrintCrop?.(croppedUrl, name);

  return (
    <Modal onClose={onClose} label="PDF preview & crop">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="truncate text-lg font-bold">{name}</h2>
          <button className="btn-ghost !px-3" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        {error && <p className="text-sm text-red-700">{error}</p>}
        {busy ? <p className="flex justify-center py-10"><LoaderCircle className="animate-spin" /></p> : null}

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold text-slate-500">Page preview</p>
            <canvas ref={previewRef} className="mx-auto max-w-full rounded ring-1 ring-slate-300" />
            {numPages > 1 && (
              <div className="mt-2 flex items-center justify-center gap-2 text-sm">
                <button className="btn-ghost !px-3" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
                <span>Page {page} / {numPages}</span>
                <button className="btn-ghost !px-3" disabled={page >= numPages} onClick={() => setPage(page + 1)}>›</button>
                <input type="number" className="field w-16" min={1} max={numPages} value={page} onChange={(e) => setPage(Math.min(numPages, Math.max(1, Number(e.target.value) || 1)))} />
              </div>
            )}
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-500">Crop region (this page)</p>
            {slider('Left', 'x')}{slider('Top', 'y')}{slider('Width', 'w')}{slider('Height', 'h')}
            <button className="btn-ghost w-full text-sm" onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}>Reset crop</button>
            {croppedUrl && <img src={croppedUrl} alt="crop" className="mx-auto max-h-40 rounded ring-1 ring-slate-300" />}
          </div>
        </div>

        <button className="btn-primary w-full" disabled={!croppedUrl} onClick={printCrop}><Printer size={16} /> Print cropped</button>
      </div>
    </Modal>
  );
}
