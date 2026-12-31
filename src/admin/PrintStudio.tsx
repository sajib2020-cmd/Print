import { cloneElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, CircleCheck, Crop, ExternalLink, FileText, LoaderCircle, Printer, RotateCcw, RotateCw } from 'lucide-react';
import type { Order, OrderPage, PageEdit, PaperSize, Rotation } from '../types';
import { PAPER_SIZES, PASSPORT_BACKGROUNDS, PASSPORT_TILT_LIMIT, PASSPORT_TRANSPARENT_BG } from '../types';
import type { Backend } from '../lib/backend';
import { loadImage, nextFrame, pixelsToCanvas, renderPage, toJpeg, toPng } from '../lib/imaging/canvas';
import { adjust, NEUTRAL, type Adjustments } from '../lib/imaging/enhance';
import type { Pixels } from '../lib/imaging/pixels';
import { rotatePixels } from '../lib/imaging/warp';
import { removeBackgroundToCanvas } from '../lib/imaging/bgremove';
import { PASSPORT_DEFAULT_BG } from '../lib/imaging/canvas';
import CornerEditor from '../components/CornerEditor';
import PassportCropper from '../components/PassportCropper';
import PdfCrop from '../components/PdfCrop';
import { PAPER, IdSheet, PhotoSheet, PassportSheet, jobLabel, type Rendered } from './Sheets';
import { downloadAllAndDelete, downloadOrder, downloadPage } from '../lib/download';

interface Props {
  order: Order;
  backend: Backend;
  printEnabled: boolean;
  onChanged: () => void;
  onDone: () => void;
}

type Output = Rendered & { rotatedUrl?: string };
const MM = 96 / 25.4;
const PASSPORT_PRESETS = [1, 4, 5, 8, 10, 15, 20, 24];

export default function PrintStudio({ order, backend, printEnabled, onChanged, onDone }: Props) {
  const [pages, setPages] = useState<OrderPage[]>(order.pages);
  const [sources, setSources] = useState<Record<string, HTMLCanvasElement>>({});
  const [pdfs, setPdfs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [pdfCrop, setPdfCrop] = useState<{ url: string; name: string } | null>(null);
  const [pdfCropPrint, setPdfCropPrint] = useState('');
  const [adj, setAdj] = useState<Adjustments>({ ...NEUTRAL, grayscale: order.colorMode === 'bw' });
  const [swapped, setSwapped] = useState(false);
  const [cutBorder, setCutBorder] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);
  const [gap, setGap] = useState(order.jobType === 'passport_photo' ? 1 : 12);
  const [withCopies, setWithCopies] = useState(true);
  const [outputs, setOutputs] = useState<Record<string, Output>>({});
  const [rendering, setRendering] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [removingBg, setRemovingBg] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [scale, setScale] = useState(0.6);
  const [paper, setPaper] = useState<PaperSize>(order.paperSize ?? 'A4');
  const [passportCount, setPassportCount] = useState(order.copies > 1 ? order.copies : 5);
  const [passportTop, setPassportTop] = useState(0.25); // mm, live 0.25..2 slider
  const [bgStatus, setBgStatus] = useState('');
  const bgAbort = useRef<AbortController | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const printRoot = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, { key: string; pixels: Pixels }>());
  const urls = useRef(new Set<string>());
  const shownUrls = useRef<string[]>([]);

  const paperMm = PAPER[paper];
  const isPassport = order.jobType === 'passport_photo';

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

  useEffect(() => () => {
    bgAbort.current?.abort();
    urls.current.forEach(URL.revokeObjectURL);
  }, []);

  const imagePages = useMemo(() => pages.filter((p) => p.edit), [pages]);
  const loaded = imagePages.every((p) => sources[p.path]);
  const passportPage = isPassport ? imagePages[0] : undefined;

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
          const keepAlpha = order.jobType === 'passport_photo' && p.edit?.background === PASSPORT_TRANSPARENT_BG;
          const url = URL.createObjectURL(keepAlpha ? await toPng(pixelsToCanvas(done)) : await toJpeg(pixelsToCanvas(done), 0.95));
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

  // Keep the on-screen preview inside whatever width the PC screen gives us.
  // The real 210×297mm (or A5/Legal) canvas is never altered; only scale changes.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => {
      const physicalPx = paperMm.w * MM;
      setScale(Math.min(1, Math.max(0.25, (el.clientWidth - 8) / physicalPx)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paperMm.w]);

  const options = { cutBorder, gap, autoRotate };
  const sheets: ReactElement[] = [];
  const ready = !rendering && imagePages.length > 0 && imagePages.every((p) => outputs[p.path]);
  if (imagePages.every((p) => outputs[p.path]) && imagePages.length) {
    if (order.jobType === 'id_card') {
      const list = [...imagePages].sort((a, b) => Number(a.role === 'back') - Number(b.role === 'back'));
      if (swapped) list.reverse();
      sheets.push(<IdSheet key="id" images={list.map((p) => outputs[p.path])} options={options} paper={paper} />);
    } else if (isPassport) {
      const img = outputs[imagePages[0].path];
      sheets.push(<PassportSheet key="passport" img={img} count={withCopies ? passportCount : 1} paper={paper} gap={gap} border={cutBorder} topMargin={passportTop} />);
    } else {
      for (const p of imagePages) sheets.push(<PhotoSheet key={p.path} img={outputs[p.path]} options={options} paper={paper} />);
    }
  }
  const times = isPassport ? 1 : (withCopies ? order.copies : 1); // passport count is built into PassportSheet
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

  const setBackground = async (path: string, color: string) => {
    const page = pages.find((p) => p.path === path);
    if (!page?.edit) return;
    await saveEdit(path, { ...page.edit, background: color });
  };

  // Admin straightening controls — same values the customer editor writes.
  const setTilt = async (deg: number) => {
    if (!passportPage?.edit) return;
    await saveEdit(passportPage.path, { ...passportPage.edit, tilt: deg });
  };
  const rotate90 = async (delta: -90 | 90) => {
    if (!passportPage?.edit) return;
    const cur = passportPage.edit.sourceRotation ?? 0;
    const next = ((((cur + delta) % 360) + 360) % 360) as Rotation;
    await saveEdit(passportPage.path, { ...passportPage.edit, sourceRotation: next });
  };
  const resetTilt = async () => {
    if (!passportPage?.edit) return;
    await saveEdit(passportPage.path, { ...passportPage.edit, tilt: 0, sourceRotation: 0 });
  };

  const removeBg = async (path: string) => {
    const page = pages.find((p) => p.path === path);
    if (!page?.edit || !sources[path]) return;
    bgAbort.current?.abort();
    const ac = new AbortController();
    bgAbort.current = ac;
    setRemovingBg(path);
    setBgStatus('Starting background removal…');
    try {
      const { canvas, removed, alreadyTransparent } = await removeBackgroundToCanvas(sources[path], {
        signal: ac.signal,
        onProgress: (label, percent) => setBgStatus(`${label} ${percent}%`),
      });
      // Invalidate render cache so the transparent cutout is actually used.
      cache.current.delete(path);
      setSources((s) => ({ ...s, [path]: canvas }));
      await saveEdit(path, { ...page.edit, background: PASSPORT_TRANSPARENT_BG });
      setBgStatus(alreadyTransparent ? 'Transparent PNG already detected.' : removed ? 'Background removed (transparent PNG).' : 'Could not remove background — original kept.');
    } catch (e) {
      setBgStatus('');
      setError('Background removal failed. ' + (e as Error).message);
    } finally {
      if (bgAbort.current === ac) bgAbort.current = null;
      setRemovingBg(null);
    }
  };

  const changePaper = async (size: PaperSize) => {
    setPaper(size);
    try { await backend.updatePaperSize(order.id, size); onChanged(); }
    catch { setError('Paper size applied here but could not be saved.'); }
  };

  const done = async () => {
    if (!window.confirm(`Delete token #${order.token} and its files permanently?\nPrint first if you have not already.\n\nTip: use "Save to PC / Download" first to archive files locally.`)) return;
    setDeleting(true);
    setError('');
    try { await backend.deleteOrder(order); onDone(); }
    catch (e) { console.error(e); setError('Delete failed, files may still exist. Please try again.'); setDeleting(false); }
  };

  const saveToPc = async () => {
    setSaving(true); setError('');
    try { await downloadOrder(backend, order); }
    catch (e) { console.error(e); setError('Download failed. Check your connection.'); }
    finally { setSaving(false); }
  };

  const saveOne = async (index: number) => {
    try { await downloadPage(backend, order, order.pages[index], index); }
    catch { setError('Download failed.'); }
  };

  /** Download everything to the local PC first, then delete from the server. */
  const downloadAllAndDeleteNow = async () => {
    if (!window.confirm(`Save all files to your PC, then DELETE token #${order.token} and its files from the server?`)) return;
    setSaving(true); setError('');
    try { await downloadAllAndDelete(backend, order); onDone(); }
    catch (e) { console.error(e); setError('Download-or-delete failed. Order kept on server; try again.'); setSaving(false); }
  };

  const printCroppedPdf = (dataUrl: string) => {
    setPdfCropPrint(dataUrl);
    setPdfCrop(null);
    document.body.classList.add('printing-pdf');
    const cleanup = () => { document.body.classList.remove('printing-pdf'); setPdfCropPrint(''); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    // let React paint, then print just the cropped image
    setTimeout(() => window.print(), 150);
  };

  const slider = (label: string, key: 'brightness' | 'contrast' | 'sharpness' | 'saturation', min: number) => (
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
  const pageCount = isPassport ? passportCount : (sheets.length * times || 0);

  return (
    <div className="studio-shell">
      {/* dynamic @page so physical print size matches the chosen paper */}
      <style>{`@page { size: ${paperMm.w}mm ${paperMm.h}mm; margin: 0; }`}</style>

      {/* Anchored A4 preview pane (independent scroll; never pulled off-screen by controls) */}
      <div ref={frame} className="studio-preview-pane min-w-0">
        {Object.keys(pdfs).length > 0 && (
          <div className="card space-y-2">
            <p className="text-sm text-slate-600">PDF preview + crop + print, or print full PDF from the browser's viewer.</p>
            {pages.filter((p) => !p.edit).map((p) => (
              <div key={p.path} className="space-y-2">
                <a className="btn-ghost w-full justify-between" href={pdfs[p.path]} target="_blank" rel="noopener">
                  <span className="flex min-w-0 items-center gap-2"><FileText size={18} /><span className="truncate">{p.name}</span></span>
                  <ExternalLink size={16} />
                </a>
                <button className="btn-primary w-full text-sm" onClick={() => setPdfCrop({ url: pdfs[p.path], name: p.name })}>Preview / Crop / Print PDF</button>
              </div>
            ))}
          </div>
        )}
        {imagePages.length > 0 && sheets.length === 0 && !error && (
          <p className="card flex items-center justify-center gap-2 py-16"><LoaderCircle className="animate-spin" /> Preparing sheet…</p>
        )}
        {/* Fluid, responsive shell. The inner sheet stays exactly 210mm × 297mm
            and is only CSS-scaled for the screen; @media print uses the raw
            .print-root sheets, so the printed page keeps true physical size. */}
        <div className="sheet-preview-stack">
          {sheets.map((s, i) => (
            <div
              key={i}
              data-testid="a4-preview"
              className="sheet-preview"
              style={{ width: paperMm.w * MM * scale, maxWidth: '100%', aspectRatio: `${paperMm.w} / ${paperMm.h}` }}
            >
              <div
                className="sheet-preview-content"
                style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: `${paperMm.w}mm`, height: `${paperMm.h}mm` }}
              >
                {s}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Independent scrolling controls / actions pane */}
      <aside className="studio-controls-pane space-y-3">
        <div className="card">
          <p className="text-3xl font-bold text-emerald-700">#{String(order.token).padStart(3, '0')}</p>
          <p className="font-semibold">{order.customerName || 'No name'}{order.phoneLast4 && ` · …${order.phoneLast4}`}</p>
          <p className="text-sm text-slate-600">{jobLabel(order)}</p>
          <p className="text-sm font-bold">{order.copies} cop{order.copies > 1 ? 'ies' : 'y'} · {order.colorMode === 'bw' ? 'Black & White' : 'Color'}</p>
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p>}

        {/* Multi-page paper size (Feature 3) */}
        <div className="card space-y-2">
          <p className="text-sm font-semibold">Paper size / কাগজের আকার</p>
          <div className="grid grid-cols-3 gap-2">
            {PAPER_SIZES.map((s) => (
              <button key={s} className={paper === s ? 'btn bg-slate-900 text-white !px-2' : 'btn-ghost !px-2'} onClick={() => changePaper(s)}>{s}</button>
            ))}
          </div>
          <p className="text-xs text-slate-500">{paperMm.label} · print Paper: {paper}, Scale 100%, Margins None</p>
        </div>

        {imagePages.length > 0 && (
          <>
            <button className="btn-primary w-full py-3 text-lg" disabled={!ready || !printEnabled} onClick={print}>
              {rendering ? <LoaderCircle className="animate-spin" size={20} /> : <Printer size={20} />}
              Print {pageCount || ''} {paper} page{pageCount > 1 ? 's' : ''}
            </button>
            <p className="text-xs text-slate-500">In the print window keep Paper: {paper}, Scale: 100%, Margins: None{withCopies && order.copies > 1 ? ', Copies: 1' : ''}.</p>

            <div className="card space-y-2">
              {slider('Brightness', 'brightness', -100)}
              {slider('Contrast', 'contrast', -100)}
              {slider('Saturation', 'saturation', -100)}
              {slider('Sharpness', 'sharpness', 0)}
              {check('Grayscale (B&W)', adj.grayscale, (v) => setAdj({ ...adj, grayscale: v }))}
              <button className="btn-ghost w-full text-sm" onClick={() => setAdj({ ...NEUTRAL, grayscale: order.colorMode === 'bw' })}><RotateCcw size={15} /> Reset</button>
            </div>

            {/* Passport extras (Feature 2) */}
            {isPassport && imagePages[0]?.edit && (
              <div className="card space-y-3">
                <p className="text-sm font-semibold">Background / পটভূমি (Transparent = PNG)</p>
                <div className="grid grid-cols-6 gap-2">
                  {PASSPORT_BACKGROUNDS.map((b) => (
                    <button key={b.id} title={b.name} aria-label={b.name} onClick={() => setBackground(imagePages[0].path, b.color)}
                      className={`h-9 rounded-lg border-2 ${imagePages[0].edit?.background === b.color ? 'border-emerald-700' : 'border-slate-300'} ${b.color === PASSPORT_TRANSPARENT_BG ? 'bg-checker' : ''}`}
                      style={b.color === PASSPORT_TRANSPARENT_BG ? undefined : { background: b.color }} />
                  ))}
                  <label className="h-9 w-full cursor-pointer overflow-hidden rounded-lg border-2 border-slate-300" title="Custom color">
                    <input type="color" className="h-full w-full cursor-pointer"
                      value={/^#[0-9a-f]{6}$/i.test(imagePages[0].edit?.background ?? '') ? imagePages[0].edit!.background! : '#FFFFFF'}
                      onChange={(e) => setBackground(imagePages[0].path, e.target.value)} />
                  </label>
                </div>
                <button className="btn-ghost w-full text-sm" disabled={removingBg === imagePages[0].path} onClick={() => removeBg(imagePages[0].path)}>
                  {removingBg === imagePages[0].path ? <LoaderCircle className="animate-spin" size={15} /> : null} Remove background (AI)
                </button>
                {bgStatus && <p className="text-center text-xs font-semibold text-emerald-800" role="status">{bgStatus}</p>}

                {/* Straightening / কঙ্কুনি — same values as the customer's cropper */}
                <div className="border-t border-slate-200 pt-3 space-y-2">
                  <p className="text-sm font-semibold">Straighten / কঙ্কুনি tilt</p>
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Angle</span><span className="tabular-nums text-slate-500">{(imagePages[0].edit?.tilt ?? 0).toFixed(1)}°</span></span>
                    <input type="range" className="w-full" min={-PASSPORT_TILT_LIMIT} max={PASSPORT_TILT_LIMIT} step={0.5}
                      value={imagePages[0].edit?.tilt ?? 0} onChange={(e) => void setTilt(Number(e.target.value))} />
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button className="btn-ghost !px-2 text-sm" onClick={() => void rotate90(-90)}><RotateCcw size={15} /> −90°</button>
                    <button className="btn-ghost !px-2 text-sm" onClick={() => void rotate90(90)}><RotateCw size={15} /> +90°</button>
                    <button className="btn-ghost !px-2 text-sm" onClick={() => void resetTilt()}>Reset tilt</button>
                  </div>
                </div>
              </div>
            )}

            <div className="card space-y-3">
              {/* Passport A4 grid count (Feature 2) */}
              {isPassport ? (
                <>
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Photos per sheet</span><span className="text-slate-500">{withCopies ? passportCount : 1}</span></span>
                    <input type="range" className="w-full" min={1} max={40} value={passportCount} onChange={(e) => setPassportCount(Number(e.target.value))} />
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {PASSPORT_PRESETS.map((n) => (
                      <button key={n} className={passportCount === n ? 'btn bg-slate-900 text-white !px-2' : 'btn-ghost !px-2'} onClick={() => setPassportCount(n)}>{n}</button>
                    ))}
                  </div>
                  {check('Include copies', withCopies, setWithCopies)}
                  {check('Cut border', cutBorder, setCutBorder)}
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Space between photos</span><span className="text-slate-500">{gap} mm</span></span>
                    <input type="range" className="w-full" min={0} max={4} step={0.5} value={gap} onChange={(e) => setGap(Number(e.target.value))} />
                  </label>
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Top margin</span><span className="tabular-nums text-slate-500">{passportTop.toFixed(2)} mm</span></span>
                    <input type="range" className="w-full" min={0.25} max={2} step={0.05}
                      value={passportTop} onChange={(e) => setPassportTop(Number(e.target.value))} />
                  </label>
                </>
              ) : (
                <>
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
                </>
              )}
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

        {/* 1. Save to local PC before server cleanup (Feature 1) */}
        <div className="card space-y-2">
          <p className="text-sm font-semibold">Save to PC / ডাউনলোড</p>
          <button className="btn-primary w-full" disabled={saving} onClick={saveToPc}>
            {saving ? <LoaderCircle className="animate-spin" size={16} /> : null} Save to PC / Download
          </button>
          {order.pages.length > 0 && (
            <div className="space-y-1">
              {order.pages.map((p, i) => (
                <button key={p.path} className="btn-ghost w-full justify-between text-xs" onClick={() => saveOne(i)}>
                  <span className="flex min-w-0 items-center gap-1"><FileText size={13} /><span className="truncate">{p.name}</span></span>
                  <span>{p.role === 'front' ? 'Front' : p.role === 'back' ? 'Back' : 'Doc'}</span>
                </button>
              ))}
            </div>
          )}
          <button className="btn-ghost w-full text-sm" disabled={saving} onClick={downloadAllAndDeleteNow}>Download All &amp; Delete</button>
        </div>

        <button className="btn-danger w-full" disabled={deleting} onClick={done}>
          {deleting ? <LoaderCircle className="animate-spin" size={18} /> : <CircleCheck size={18} />} Mark Done &amp; Delete Files
        </button>
      </aside>

      {printEnabled && createPortal(<div ref={printRoot} className="print-root">{printSheets}</div>, document.body)}

      {/* separate root so printing a cropped PDF prints ONLY it */}
      {createPortal(
        <div className="print-root pdf-print-root" style={{ display: pdfCropPrint ? undefined : 'none' }}>
          {pdfCropPrint && (
            <div className="sheet" style={{ width: `${paperMm.w}mm`, height: `${paperMm.h}mm`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <img src={pdfCropPrint} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            </div>
          )}
        </div>, document.body)}

      {/* Passport locked 4:5 cropper (Feature 3) */}
      {editingPage?.edit && sources[editingPage.path] && (
        order.jobType === 'passport_photo'
          ? <PassportCropper source={sources[editingPage.path]} edit={editingPage.edit} title="Passport crop (locked 4:5)"
              onCancel={() => setEditing(null)} onSave={(e) => saveEdit(editingPage.path, e)} />
          : <CornerEditor source={sources[editingPage.path]} edit={editingPage.edit} kind={order.jobType} title={`Re-crop #${String(order.token).padStart(3, '0')} ${editingPage.role}`}
              onCancel={() => setEditing(null)} onSave={(e) => saveEdit(editingPage.path, e)} />
      )}

      {pdfCrop && <PdfCrop url={pdfCrop.url} name={pdfCrop.name} onClose={() => setPdfCrop(null)} onPrintCrop={printCroppedPdf} />}

      {/* clear a printed crop afterwards */}
      {pdfCropPrint && !pdfCrop && <button className="btn-ghost" onClick={() => setPdfCropPrint('')} style={{ display: 'none' }}>clear</button>}
    </div>
  );
}
