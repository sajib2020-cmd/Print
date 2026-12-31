import { cloneElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, CircleCheck, Crop, ExternalLink, FileText, LoaderCircle, Printer, RotateCcw, RotateCw, StretchHorizontal, Image as ImageIcon, Maximize } from 'lucide-react';
import { LIMITS } from '../config';
import type { Order, OrderPage, PageEdit, PaperSize, Rotation } from '../types';
import { PAPER_SIZES, PASSPORT_BACKGROUNDS, PASSPORT_TILT_LIMIT, PASSPORT_TRANSPARENT_BG } from '../types';
import type { Backend } from '../lib/backend';
import { loadImage, nextFrame, pixelsToCanvas, renderPage, toJpeg, toPng, mergeJointPhoto } from '../lib/imaging/canvas';
import { adjust, NEUTRAL, type Adjustments } from '../lib/imaging/enhance';
import type { Pixels } from '../lib/imaging/pixels';
import { rotatePixels } from '../lib/imaging/warp';
import { removeBackgroundToCanvas } from '../lib/imaging/bgremove';
import { PASSPORT_DEFAULT_BG } from '../lib/imaging/canvas';
import CornerEditor from '../components/CornerEditor';
import PassportCropper, { passportQuad } from '../components/PassportCropper';
import PdfCrop from '../components/PdfCrop';
import { PAPER, IdSheet, PhotoSheet, PassportSheet, InternationalPassportSheet, JointPhotoSheet, jobLabel, type Rendered } from './Sheets';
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
  const [passportTop, setPassportTop] = useState(0.25); // mm
  const [passportLeft, setPassportLeft] = useState(2); // mm
  const [bgStatus, setBgStatus] = useState('');
  const bgAbort = useRef<AbortController | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const printRoot = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, { key: string; pixels: Pixels }>());
  const urls = useRef(new Set<string>());
  const shownUrls = useRef<string[]>([]);

  // Joint photo mode state
  const [jointMode, setJointMode] = useState(false);
  const [jointLeftKey, setJointLeftKey] = useState<string>('');
  const [jointRightKey, setJointRightKey] = useState<string>('');
  const [jointZoomL, setJointZoomL] = useState(1);
  const [jointDyL, setJointDyL] = useState(0);
  const [jointZoomR, setJointZoomR] = useState(1);
  const [jointDyR, setJointDyR] = useState(0);
  const [jointGap, setJointGap] = useState(0);

  const paperMm = PAPER[paper];
  const isPassport = order.jobType === 'passport_photo';
  const isIntl = order.jobType === 'international_passport';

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
  }, [order.id, backend]);

  useEffect(() => () => {
    bgAbort.current?.abort();
    urls.current.forEach(URL.revokeObjectURL);
  }, []);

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
        // Render each image page once (cached by edit key).
        const basePixels: Record<string, Pixels> = {};
        for (const p of imagePages) {
          await nextFrame();
          if (!alive) return;
          const key = JSON.stringify(p.edit);
          let base = cache.current.get(p.path);
          if (!base || base.key !== key) {
            base = { key, pixels: renderPage(sources[p.path], p.edit!, order.jobType) };
            cache.current.set(p.path, base);
          }
          basePixels[p.path] = base.pixels;
        }

        if (isPassport && jointMode && jointLeftKey && jointRightKey && jointLeftKey !== jointRightKey) {
          const lPage = imagePages.find((p) => p.path === jointLeftKey);
          const rPage = imagePages.find((p) => p.path === jointRightKey);
          if (lPage && rPage && sources[jointLeftKey] && sources[jointRightKey]) {
            // Recompute the crop quad from joint zoom/dy controls (override saved quad).
            const lQuad = passportQuad(sources[jointLeftKey].width, sources[jointLeftKey].height, jointDyL, jointZoomL);
            const rQuad = passportQuad(sources[jointRightKey].width, sources[jointRightKey].height, jointDyR, jointZoomR);
            const lSrc = renderPage(sources[jointLeftKey], { ...lPage.edit, quad: lQuad } as PageEdit, 'passport_photo');
            const rSrc = renderPage(sources[jointRightKey], { ...rPage.edit, quad: rQuad } as PageEdit, 'passport_photo');
            const merged = await mergeJointPhoto(
              { pixels: lSrc, dy: 0, zoom: 1 },
              { pixels: rSrc, dy: 0, zoom: 1 },
              lPage.edit?.background ?? PASSPORT_DEFAULT_BG,
            );
            const mergedAdjusted = adjust(merged, adj);
            const url = URL.createObjectURL(await toPng(pixelsToCanvas(mergedAdjusted)));
            urls.current.add(url);
            next[jointLeftPathKey()] = { url, width: mergedAdjusted.width, height: mergedAdjusted.height };
          }
        } else {
          for (const p of imagePages) {
            await nextFrame();
            if (!alive) return;
            const done = adjust(basePixels[p.path], adj);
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
  }, [loaded, imagePages, sources, adj, order.jobType, jointMode, jointLeftKey, jointRightKey, jointZoomL, jointDyL, jointZoomR, jointDyR, jointGap]);

  // Release old image URLs after the new ones are on screen.
  useEffect(() => {
    const now = Object.values(outputs).flatMap((o) => [o.url, o.rotatedUrl ?? '']).filter(Boolean);
    const old = shownUrls.current.filter((u) => !now.includes(u));
    shownUrls.current = now;
    setTimeout(() => old.forEach((u) => { URL.revokeObjectURL(u); urls.current.delete(u); }), 1500);
  }, [outputs]);

  // Keep the on-screen preview inside whatever width the PC screen gives us.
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

  const jointLeftPathKey = () => `joint:${jointLeftKey}`;

  const options = { cutBorder, gap, autoRotate };
  const sheets: ReactElement[] = [];
  const ready = !rendering && imagePages.length > 0 && imagePages.every((p) => outputs[p.path]);
  if (imagePages.every((p) => outputs[p.path]) && imagePages.length) {
    if (order.jobType === 'id_card') {
      const list = [...imagePages].sort((a, b) => Number(a.role === 'back') - Number(a.role === 'back'));
      if (swapped) list.reverse();
      sheets.push(<IdSheet key="id" images={list.map((p) => outputs[p.path])} options={options} paper={paper} />);
    } else if (isIntl) {
      const img = outputs[imagePages[0].path];
      sheets.push(<InternationalPassportSheet key="intl" img={img} options={options} paper={paper} spread={imagePages[0].edit?.spread ?? false} />);
    } else if (isPassport && jointMode) {
      const img = outputs[jointLeftPathKey()];
      if (img) sheets.push(<JointPhotoSheet key="joint" img={img} options={options} paper={paper} />);
    } else if (isPassport) {
      // Build photos array with per-photo copies.
      const photos: Rendered[] = imagePages.flatMap((p) => {
        const c = Math.max(1, Math.floor(p.copies ?? order.copies));
        return Array.from({ length: c }, () => outputs[p.path]);
      });
      sheets.push(<PassportSheet key="passport" photos={photos} paper={paper} gap={gap} border={cutBorder} topMargin={passportTop} leftMargin={passportLeft} />);
    } else {
      for (const p of imagePages) sheets.push(<PhotoSheet key={p.path} img={outputs[p.path]} options={options} paper={paper} />);
    }
  }
  const times = isPassport ? 1 : (withCopies ? order.copies : 1);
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

  const setPassportCopies = async (path: string, n: number) => {
    const page = pages.find((p) => p.path === path);
    if (!page) return;
    const next = pages.map((p) => (p.path === path ? { ...p, copies: Math.max(1, Math.min(LIMITS.maxCopies, n)) } : p));
    setPages(next);
    try { await backend.updatePages(order.id, next); onChanged(); }
    catch { setError('Copies applied here but could not be saved to the server.'); }
  };

  // Admin straightening controls — same values the customer editor writes.
  const setTilt = async (deg: number) => {
    if (!imagePages[0]?.edit) return;
    await saveEdit(imagePages[0].path, { ...imagePages[0].edit, tilt: deg });
  };
  const rotate90 = async (delta: -90 | 90) => {
    if (!imagePages[0]?.edit) return;
    const cur = imagePages[0].edit.sourceRotation ?? 0;
    const next = ((((cur + delta) % 360) + 360) % 360) as Rotation;
    await saveEdit(imagePages[0].path, { ...imagePages[0].edit, sourceRotation: next });
  };
  const resetTilt = async () => {
    if (!imagePages[0]?.edit) return;
    await saveEdit(imagePages[0].path, { ...imagePages[0].edit, tilt: 0, sourceRotation: 0 });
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
        feather: page.edit?.feather ?? 4,
      });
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
  const pageCount = isPassport && !jointMode ? imagePages.reduce((s, p) => s + (p.copies ?? order.copies), 0) : (sheets.length * times || 0);

  return (
    <div className="studio-shell">
      <style>{`@page { size: ${paperMm.w}mm ${paperMm.h}mm; margin: 0; }`}</style>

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
        <div className="sheet-preview-stack">
          {sheets.map((s, i) => (
            <div
              key={i}
              data-testid="a4-preview"
              className="sheet-preview"
              style={{ width: paperMm.w * MM * scale, maxWidth: '100%', aspectRatio: `${paperMm.w} / ${paperMm.h}` }}
            >
              <div className="sheet-preview-content" style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: `${paperMm.w}mm`, height: `${paperMm.h}mm` }}>
                {s}
              </div>
            </div>
          ))}
        </div>
      </div>

      <aside className="studio-controls-pane space-y-3">
        <div className="card">
          <p className="text-3xl font-bold text-emerald-700">#{String(order.token).padStart(3, '0')}</p>
          <p className="font-semibold">{order.customerName || 'No name'}{order.phoneLast4 && ` · …${order.phoneLast4}`}</p>
          <p className="text-sm text-slate-600">{jobLabel(order)}</p>
          <p className="text-sm font-bold">{order.copies} cop{order.copies > 1 ? 'ies' : 'y'} · {order.colorMode === 'bw' ? 'Black & White' : 'Color'}</p>
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p>}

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

            {/* Passport extras */}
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

                {/* Straightening */}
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

                {/* Joint photo mode */}
                <div className="border-t border-slate-200 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                      <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={jointMode} onChange={(e) => setJointMode(e.target.checked)} />
                      Joint Photo (যৌথ ছবি) — 2 people → 1 photo (50×40mm)
                    </label>
                    <button className="btn-ghost !px-2 text-sm" disabled={imagePages.length < 2 || jointMode} onClick={() => setJointMode(false)}>Exit joint</button>
                  </div>
                  {jointMode && imagePages.length >= 2 && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block text-sm font-semibold">Left person</label>
                        <select className="w-full field text-xs" value={jointLeftKey} onChange={(e) => setJointLeftKey(e.target.value)}>
                          {imagePages.map((p) => (
                            <option key={p.path} value={p.path}>{p.role === 'page' ? `Photo ${imagePages.indexOf(p) + 1}` : p.role}</option>
                          ))}
                        </select>
                        <label className="block text-sm font-semibold">Right person</label>
                        <select className="w-full field text-xs" value={jointRightKey} onChange={(e) => setJointRightKey(e.target.value)}>
                          {imagePages.map((p) => (
                            <option key={p.path} value={p.path}>{p.role === 'page' ? `Photo ${imagePages.indexOf(p) + 1}` : p.role}</option>
                          ))}
                        </select>
                      </div>
                      <button className="btn-ghost w-full text-sm" disabled={jointLeftKey === jointRightKey} onClick={() => {
                        const tmp = jointLeftKey; setJointLeftKey(jointRightKey); setJointRightKey(tmp);
                      }}><StretchHorizontal size={14} /> Swap Left / Right</button>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-semibold text-slate-600">Left zoom</label>
                          <input type="range" className="w-full" min={50} max={250} value={jointZoomL} onChange={(e) => setJointZoomL(Number(e.target.value))} />
                          <label className="block text-xs font-semibold text-slate-600">Left up/down</label>
                          <input type="range" className="w-full" min={-50} max={50} value={jointDyL * 100} onChange={(e) => setJointDyL(Number(e.target.value) / 100)} />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-semibold text-slate-600">Right zoom</label>
                          <input type="range" className="w-full" min={50} max={250} value={jointZoomR} onChange={(e) => setJointZoomR(Number(e.target.value))} />
                          <label className="block text-xs font-semibold text-slate-600">Right up/down</label>
                          <input type="range" className="w-full" min={-50} max={50} value={jointDyR * 100} onChange={(e) => setJointDyR(Number(e.target.value) / 100)} />
                        </div>
                      </div>
                      <label className="block text-sm font-semibold">
                        <span className="flex justify-between"><span>Gap / overlap</span><span className="tabular-nums text-slate-500">{jointGap} mm</span></span>
                        <input type="range" className="w-full" min={-10} max={10} step={0.5} value={jointGap} onChange={(e) => setJointGap(Number(e.target.value))} />
                      </label>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="card space-y-3">
              {isPassport && !jointMode ? (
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
                  <label className="block text-sm font-semibold">
                    <span className="flex justify-between"><span>Left margin</span><span className="tabular-nums text-slate-500">{passportLeft.toFixed(2)} mm</span></span>
                    <input type="range" className="w-full" min={0.25} max={15} step={0.25}
                      value={passportLeft} onChange={(e) => setPassportLeft(Number(e.target.value))} />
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
                {imagePages.map((p, i) => {
                  const copies = isPassport ? (p.copies ?? order.copies) : 1;
                  return (
                    <div key={p.path} className="flex gap-2">
                      <button className="btn-ghost flex-1 text-sm" disabled={!sources[p.path]} onClick={() => setEditing(p.path)}>
                        <Crop size={15} />{' '}
                        {isPassport ? `Re-crop Photo ${i + 1}` : p.role === 'page' ? `Re-crop #${i + 1}` : `Re-crop ${p.role}`}
                      </button>
                      <button
                        className={`btn text-sm ${p.edit!.enhance ? 'bg-emerald-100 text-emerald-900' : 'border border-slate-300 bg-white'}`}
                        aria-pressed={p.edit!.enhance}
                        onClick={() => saveEdit(p.path, { ...p.edit!, enhance: !p.edit!.enhance })}
                      >
                        Enhance
                      </button>
                      {isPassport && (
                        <>
                          <span className="text-[10px] text-slate-500 ml-1">×{copies}</span>
                          <button className="btn-ghost !px-2 text-[10px]" disabled={copies <= 1} onClick={() => setPassportCopies(p.path, copies - 1)}>−</button>
                          <button className="btn-ghost !px-2 text-[10px]" disabled={copies >= LIMITS.maxCopies} onClick={() => setPassportCopies(p.path, copies + 1)}>+</button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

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

      {createPortal(
        <div className="print-root pdf-print-root" style={{ display: pdfCropPrint ? undefined : 'none' }}>
          {pdfCropPrint && (
            <div className="sheet" style={{ width: `${paperMm.w}mm`, height: `${paperMm.h}mm`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <img src={pdfCropPrint} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            </div>
          )}
        </div>, document.body)}

      {editingPage?.edit && sources[editingPage.path] && (
        order.jobType === 'passport_photo'
          ? <PassportCropper source={sources[editingPage.path]} edit={editingPage.edit} title="Passport crop (locked 4:5)"
              onCancel={() => setEditing(null)} onSave={(e) => saveEdit(editingPage.path, e)} />
          : <CornerEditor source={sources[editingPage.path]} edit={editingPage.edit} kind={order.jobType} title={`Re-crop #${String(order.token).padStart(3, '0')} ${editingPage.role}`}
              onCancel={() => setEditing(null)} onSave={(e) => saveEdit(editingPage.path, e)} />
      )}

      {pdfCrop && <PdfCrop url={pdfCrop.url} name={pdfCrop.name} onClose={() => setPdfCrop(null)} onPrintCrop={printCroppedPdf} />}

      {pdfCropPrint && !pdfCrop && <button className="btn-ghost" onClick={() => setPdfCropPrint('')} style={{ display: 'none' }}>clear</button>}
    </div>
  );
}
