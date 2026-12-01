import { cloneElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, CircleCheck, Crop, ExternalLink, FileText, LoaderCircle, Printer, RotateCcw } from 'lucide-react';
import type { Order, OrderPage, PageEdit } from '../types';
import type { Backend } from '../lib/backend';
import { loadImage, nextFrame, pixelsToCanvas, renderPage, toJpeg } from '../lib/imaging/canvas';
import { adjust, NEUTRAL, type Adjustments } from '../lib/imaging/enhance';
import type { Pixels } from '../lib/imaging/pixels';
import { rotatePixels } from '../lib/imaging/warp';
import CornerEditor from '../components/CornerEditor';
import { A4, IdSheet, PhotoSheet, jobLabel, type Rendered } from './Sheets';

interface Props {
  order: Order;
  backend: Backend;
  printEnabled: boolean;
  onChanged: () => void;
  onDone: () => void;
}

type Output = Rendered & { rotatedUrl?: string };
const MM = 96 / 25.4;

export default function PrintStudio({ order, backend, printEnabled, onChanged, onDone }: Props) {
  const [pages, setPages] = useState<OrderPage[]>(order.pages);
  const [sources, setSources] = useState<Record<string, HTMLCanvasElement>>({});
  const [pdfs, setPdfs] = useState<Record<string, string>>({});
  const [adj, setAdj] = useState<Adjustments>({ ...NEUTRAL, grayscale: order.colorMode === 'bw' });
  const [swapped, setSwapped] = useState(false);
  const [cutBorder, setCutBorder] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);
  const [gap, setGap] = useState(12);
  const [withCopies, setWithCopies] = useState(true);
  const [outputs, setOutputs] = useState<Record<string, Output>>({});
  const [rendering, setRendering] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [scale, setScale] = useState(0.6);
  const frame = useRef<HTMLDivElement>(null);
  const printRoot = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, { key: string; pixels: Pixels }>());
  const urls = useRef(new Set<string>());
  const shownUrls = useRef<string[]>([]);

  // Download the customer's files once per order.
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    (async () => {
      try {
        for (const p of order.pages) {
          const blob = await backend.getFile(p.path);
          if (!alive) return;
          if (p.edit) {
            const c = await loadImage(blob);
            if (alive) setSources((s) => ({ ...s, [p.path]: c }));
          } else {
            const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
            made.push(url);
            setPdfs((s) => ({ ...s, [p.path]: url }));
          }
        }
      } catch (e) {
        console.error(e);
        if (alive) setError('Could not load the customer files. Check the connection and open the order again.');
      }
    })();
    return () => { alive = false; made.forEach(URL.revokeObjectURL); };
  }, [order.id, backend]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { urls.current.forEach(URL.revokeObjectURL); }, []);

  const imagePages = useMemo(() => pages.filter((p) => p.edit), [pages]);
  const loaded = imagePages.every((p) => sources[p.path]);

  // Re-render whenever crop or sliders change (debounced while a slider is moving).
  useEffect(() => {
    if (!loaded) { setRendering(true); return; }
    let alive = true;
    setRendering(true);
    const timer = setTimeout(async () => {
      try {
        const next: Record<string, Output> = {};
        for (const p of imagePages) {
          await nextFrame();
          if (!alive) return;
          const key = JSON.stringify(p.edit);
          let base = cache.current.get(p.path);
          if (!base || base.key !== key) {
            base = { key, pixels: renderPage(sources[p.path], p.edit!, order.jobType) };
            cache.current.set(p.path, base);
          }
          const done = adjust(base.pixels, adj);
          const url = URL.createObjectURL(await toJpeg(pixelsToCanvas(done), 0.95));
          urls.current.add(url);
          next[p.path] = { url, width: done.width, height: done.height };
          if (order.jobType === 'document' && done.width > done.height) {
            const r = URL.createObjectURL(await toJpeg(pixelsToCanvas(rotatePixels(done, 90)), 0.95));
            urls.current.add(r);
            next[p.path].rotatedUrl = r;
          }
        }
        if (!alive) return;
        setOutputs(next);
        setRendering(false);
      } catch (e) {
        console.error(e);
        if (alive) setError('Could not process this image. Try "Re-crop".');
      }
    }, 120);
    return () => { alive = false; clearTimeout(timer); };
  }, [loaded, imagePages, sources, adj, order.jobType]);

  // Release old image URLs after the new ones are on screen.
  useEffect(() => {
    const now = Object.values(outputs).flatMap((o) => [o.url, o.rotatedUrl ?? '']).filter(Boolean);
    const old = shownUrls.current.filter((u) => !now.includes(u));
    shownUrls.current = now;
    setTimeout(() => old.forEach((u) => { URL.revokeObjectURL(u); urls.current.delete(u); }), 1500);
  }, [outputs]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / (A4.w * MM)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const options = { cutBorder, gap, autoRotate };
  const sheets: ReactElement[] = [];
  const ready = !rendering && imagePages.length > 0 && imagePages.every((p) => outputs[p.path]);
  if (imagePages.every((p) => outputs[p.path]) && imagePages.length) {
    if (order.jobType === 'id_card') {
      const list = [...imagePages].sort((a, b) => Number(a.role === 'back') - Number(b.role === 'back'));
      if (swapped) list.reverse();
      sheets.push(<IdSheet key="id" images={list.map((p) => outputs[p.path])} options={options} />);
    } else {
      for (const p of imagePages) sheets.push(<PhotoSheet key={p.path} img={outputs[p.path]} options={options} />);
    }
  }
  const times = withCopies ? order.copies : 1;
  // Sheets must stay direct siblings, otherwise the CSS page breaks do not apply.
  const printSheets = Array.from({ length: times }, (_, c) => sheets.map((s, i) => cloneElement(s, { key: `${c}-${i}` }))).flat();

  const print = useCallback(async () => {
    const imgs = Array.from(printRoot.current?.querySelectorAll('img') ?? []);
    await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
    window.print();
  }, []);

  const saveEdit = async (path: string, edit: PageEdit) => {
    const next = pages.map((p) => (p.path === path ? { ...p, edit } : p));
    setPages(next);
    setEditing(null);
    try { await backend.updatePages(order.id, next); onChanged(); }
    catch { setError('The new crop is applied here but could not be saved to the server.'); }
  };

  const done = async () => {
    if (!window.confirm(`Delete token #${order.token} and its files permanently?\nPrint first if you have not already.`)) return;
    setDeleting(true);
    setError('');
    try { await backend.deleteOrder(order); onDone(); }
    catch (e) { console.error(e); setError('Delete failed, files may still exist. Please try again.'); setDeleting(false); }
  };

  const slider = (label: string, key: 'brightness' | 'contrast' | 'sharpness', min: number) => (
    <label className="block text-sm font-semibold">
      <span className="flex justify-between"><span>{label}</span><span className="tabular-nums text-slate-500">{adj[key]}</span></span>
      <input type="range" className="w-full" min={min} max={100} value={adj[key]} onChange={(e) => setAdj({ ...adj, [key]: Number(e.target.value) })} />
    </label>
  );

  const check = (label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-2 text-sm font-semibold">{label}
      <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={value} onChange={(e) => set(e.target.checked)} />
    </label>
  );

  const editingPage = pages.find((p) => p.path === editing);

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[1fr_20rem]">
      <div ref={frame} className="min-w-0 space-y-4">
        {Object.keys(pdfs).length > 0 && (
          <div className="card space-y-2">
            <p className="text-sm text-slate-600">PDF files print from the browser's PDF viewer (open, then Ctrl+P).</p>
            {pages.filter((p) => !p.edit).map((p) => (
              <a key={p.path} className="btn-ghost w-full justify-between" href={pdfs[p.path]} target="_blank" rel="noopener">
                <span className="flex min-w-0 items-center gap-2"><FileText size={18} /><span className="truncate">{p.name}</span></span>
                <ExternalLink size={16} />
              </a>
            ))}
          </div>
        )}
        {imagePages.length > 0 && sheets.length === 0 && !error && (
          <p className="card flex items-center justify-center gap-2 py-16"><LoaderCircle className="animate-spin" /> Preparing A4 sheet…</p>
        )}
        {sheets.map((s, i) => (
          <div key={i} data-testid="a4-preview" className="mx-auto overflow-hidden shadow-xl ring-1 ring-slate-300"
            style={{ width: A4.w * MM * scale, height: A4.h * MM * scale }}>
            <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: `${A4.w}mm` }}>{s}</div>
          </div>
        ))}
      </div>

      <aside className="order-first space-y-3 xl:sticky xl:top-4 xl:order-none">
        <div className="card">
          <p className="text-3xl font-bold text-emerald-700">#{order.token}</p>
          <p className="font-semibold">{order.customerName || 'No name'}{order.phoneLast4 && ` · …${order.phoneLast4}`}</p>
          <p className="text-sm text-slate-600">{jobLabel(order)}</p>
          <p className="text-sm font-bold">{order.copies} cop{order.copies > 1 ? 'ies' : 'y'} · {order.colorMode === 'bw' ? 'Black & White' : 'Color'}</p>
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p>}

        {imagePages.length > 0 && (
          <>
            <button className="btn-primary w-full py-3 text-lg" disabled={!ready || !printEnabled} onClick={print}>
              {rendering ? <LoaderCircle className="animate-spin" size={20} /> : <Printer size={20} />}
              Print {sheets.length * times || ''} A4 page{sheets.length * times > 1 ? 's' : ''}
            </button>
            <p className="text-xs text-slate-500">In the print window keep Paper: A4, Scale: 100%, Margins: None{withCopies && order.copies > 1 ? ', Copies: 1' : ''}.</p>

            <div className="card space-y-2">
              {slider('Brightness', 'brightness', -100)}
              {slider('Contrast', 'contrast', -100)}
              {slider('Sharpness', 'sharpness', 0)}
              {check('Grayscale (B&W)', adj.grayscale, (v) => setAdj({ ...adj, grayscale: v }))}
              <button className="btn-ghost w-full text-sm" onClick={() => setAdj({ ...NEUTRAL, grayscale: order.colorMode === 'bw' })}><RotateCcw size={15} /> Reset</button>
            </div>

            <div className="card space-y-3">
              {order.copies > 1 && check(`Include all ${order.copies} copies`, withCopies, setWithCopies)}
              {order.jobType === 'id_card' ? (
                <>
                  <button className="btn-ghost w-full" aria-pressed={swapped} onClick={() => setSwapped(!swapped)}><ArrowLeftRight size={17} /> Swap Front / Back</button>
                  {check('Cut border', cutBorder, setCutBorder)}
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Space between cards</span><span className="text-slate-500">{gap} mm</span></span>
                    <input type="range" className="w-full" min={4} max={40} value={gap} onChange={(e) => setGap(Number(e.target.value))} />
                  </label>
                </>
              ) : check('Turn wide photos to fill the page', autoRotate, setAutoRotate)}
              <div className="space-y-2">
                {imagePages.map((p, i) => (
                  <div key={p.path} className="flex gap-2">
                    <button className="btn-ghost flex-1 text-sm" disabled={!sources[p.path]} onClick={() => setEditing(p.path)}>
                      <Crop size={15} /> Re-crop {p.role === 'page' ? `#${i + 1}` : p.role}
                    </button>
                    <button className={`btn text-sm ${p.edit!.enhance ? 'bg-emerald-100 text-emerald-900' : 'border border-slate-300 bg-white'}`}
                      aria-pressed={p.edit!.enhance} onClick={() => saveEdit(p.path, { ...p.edit!, enhance: !p.edit!.enhance })}>Enhance</button>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        <button className="btn-danger w-full" disabled={deleting} onClick={done}>
          {deleting ? <LoaderCircle className="animate-spin" size={18} /> : <CircleCheck size={18} />} Mark Done &amp; Delete Files
        </button>
      </aside>

      {printEnabled && createPortal(<div ref={printRoot} className="print-root">{printSheets}</div>, document.body)}

      {editingPage?.edit && sources[editingPage.path] && (
        <CornerEditor source={sources[editingPage.path]} edit={editingPage.edit} kind={order.jobType} title={`Re-crop #${order.token} ${editingPage.role}`}
          onCancel={() => setEditing(null)} onSave={(e) => saveEdit(editingPage.path, e)} />
      )}
    </div>
  );
}
