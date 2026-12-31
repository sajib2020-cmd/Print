/**
 * Passport cropper: LOCKED 4:5 (40mm×50mm) aspect ratio.
 * Adjustments: vertical headroom (up/down), zoom, straightening tilt
 * (-25°..+25°, 0.5° steps), ±90° orientation fixes, studio background,
 * transparent PNG, and edge feathering for smooth hair/shoulders.
 * The shape can never be distorted.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, LoaderCircle, RotateCcw, RotateCw, Sparkles, X } from 'lucide-react';
import type { PageEdit, Quad, Rotation } from '../types';
import { PASSPORT_BACKGROUNDS, PASSPORT_TILT_LIMIT, PASSPORT_TRANSPARENT_BG } from '../types';
import Modal from './Modal';
import { PASSPORT_DEFAULT_BG, pixelsToCanvas, renderPage, rotateCanvas } from '../lib/imaging/canvas';
import { suggestPassport } from '../lib/imaging/face';

interface Props {
  source: HTMLCanvasElement;
  edit: PageEdit;
  title?: string;
  onSave: (edit: PageEdit) => void;
  onCancel: () => void;
}

const TARGET = 4 / 5; // w/h

/** Build a locked 4:5 rectangle quad (normalised 0..1), horizontally centred, shifted by `dy`, `zoom`ed. */
export function passportQuad(srcW: number, srcH: number, dy: number, zoom: number): Quad {
  let ch = 0.92 / Math.max(zoom, 0.5);
  let cw = (ch * srcH * TARGET) / srcW;
  const fit = Math.min(1 / cw, 1 / ch, 1);
  cw *= fit; ch *= fit;
  if (cw > 0.98) { cw = 0.98; ch = (cw * srcW) / (TARGET * srcH); }
  if (ch > 0.98) { ch = 0.98; cw = (ch * srcH * TARGET) / srcW; }
  const left = Math.max(0, Math.min((1 - cw) / 2, 1 - cw));
  const topMax = 1 - ch;
  const top = Math.max(0, Math.min(topMax, (1 - ch) * 0.5 + dy));
  return [
    { x: left, y: top },
    { x: left + cw, y: top },
    { x: left + cw, y: top + ch },
    { x: left, y: top + ch },
  ];
}

/** Convert a saved quad back into the editor's dy/zoom controls. */
function paramsFromQuad(quad: Quad): { dy: number; zoom: number } {
  const ys = quad.map((p) => p.y);
  const ch = Math.min(0.98, Math.max(0.02, Math.max(...ys) - Math.min(...ys)));
  const top = Math.min(...ys);
  const zoom = Math.max(0.5, Math.min(2.5, 0.92 / ch));
  const fitted = 0.92 / zoom;
  return { dy: Math.max(-0.5, Math.min(0.5, top - (1 - fitted) / 2)), zoom };
}

export default function PassportCropper({ source, edit, title = 'Passport crop', onSave, onCancel }: Props) {
  const initial = useMemo(() => paramsFromQuad(edit.quad), [edit.quad]);
  const [dy, setDy] = useState(initial.dy);
  const [zoom, setZoom] = useState(initial.zoom);
  const [tilt, setTilt] = useState(Math.max(-PASSPORT_TILT_LIMIT, Math.min(PASSPORT_TILT_LIMIT, edit.tilt ?? 0)));
  const [sourceRotation, setSourceRotation] = useState<Rotation>(edit.sourceRotation ?? 0);
  const [background, setBackground] = useState(edit.background ?? PASSPORT_DEFAULT_BG);
  const [feather, setFeather] = useState(edit.feather ?? 0);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const firstOrientation = useRef(true);

  const rotSource = useMemo(() => rotateCanvas(source, sourceRotation), [source, sourceRotation]);
  const quad = useMemo(() => passportQuad(rotSource.width, rotSource.height, dy, zoom), [rotSource.width, rotSource.height, dy, zoom]);

  // Live preview uses the EXACT final render pipeline (crop -> tilt -> flatten).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const c = canvasRef.current;
      if (!c) return;
      try {
        const out = pixelsToCanvas(renderPage(rotSource, {
          quad, rotation: 0, enhance: false, background, tilt, feather,
        }, 'passport_photo'));
        if (cancelled) return;
        c.width = 200; c.height = 250;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, 200, 250);
        if (background !== PASSPORT_TRANSPARENT_BG) {
          ctx.fillStyle = background; ctx.fillRect(0, 0, 200, 250);
        }
        ctx.drawImage(out, 0, 0, 200, 250);
      } catch {
        // keep the last good preview
      }
    })();
    return () => { cancelled = true; };
  }, [rotSource, quad, background, tilt, feather]);

  // After a ±90° orientation fix, re-run auto framing/tilt on the rotated source.
  useEffect(() => {
    if (firstOrientation.current) { firstOrientation.current = false; return; }
    let cancelled = false;
    void (async () => {
      setBusy(true);
      try {
        const s = await suggestPassport(rotSource);
        if (cancelled) return;
        const p = paramsFromQuad(s.quad);
        setDy(p.dy); setZoom(p.zoom); setTilt(s.tilt);
      } catch {
        // keep current manual values
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => { cancelled = true; };
  }, [rotSource]);

  const auto = async () => {
    setBusy(true);
    try {
      const s = await suggestPassport(rotSource);
      const p = paramsFromQuad(s.quad);
      setDy(p.dy); setZoom(p.zoom); setTilt(s.tilt);
    } catch {
      // no detector available: manual controls stay usable
    } finally {
      setBusy(false);
    }
  };

  const rotate90 = (delta: -90 | 90) => {
    setSourceRotation((((sourceRotation + delta) % 360) + 360) % 360 as Rotation);
    setDy(0); setZoom(1);
  };

  const resetTilt = () => { setTilt(0); setSourceRotation(0); };

  return (
    <Modal onClose={onCancel} label={title}>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="btn-ghost !px-3" onClick={onCancel} aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-xs text-slate-500">
          Locked 4:5 (40×50mm). Auto face-crop + কঙ্কুনি straightening; up/down for headroom, zoom for size. Shape never distorts.
        </p>

        <div className={`relative mx-auto w-fit ${background === PASSPORT_TRANSPARENT_BG ? 'bg-checker' : ''}`}>
          <canvas ref={canvasRef} className="rounded-lg ring-1 ring-slate-300" style={{ width: 200, height: 250 }} />
          {busy && <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-white/60"><LoaderCircle className="animate-spin" /></div>}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button className="btn-ghost !px-2 text-sm" onClick={() => void auto()}><Sparkles size={15} /> Auto</button>
          <button className="btn-ghost !px-2 text-sm" onClick={() => rotate90(-90)}><RotateCcw size={15} /> −90°</button>
          <button className="btn-ghost !px-2 text-sm" onClick={() => rotate90(90)}><RotateCw size={15} /> +90°</button>
        </div>

        <label className="block text-sm font-semibold">
          <span className="flex justify-between"><span>Straighten / কঙ্কুনি tilt</span><span className="tabular-nums text-slate-500">{tilt.toFixed(1)}°</span></span>
          <input type="range" className="w-full" min={-PASSPORT_TILT_LIMIT} max={PASSPORT_TILT_LIMIT} step={0.5} value={tilt}
            onChange={(e) => setTilt(Number(e.target.value))} />
        </label>
        <button className="btn-ghost w-full text-sm" onClick={resetTilt}><RotateCcw size={15} /> Reset tilt</button>

        <label className="block text-sm font-semibold">
          <span className="flex justify-between"><span>Up / Down (headroom)</span><span className="tabular-nums text-slate-500">{Math.round(dy * 100)}</span></span>
          <input type="range" className="w-full" min={-50} max={50} value={Math.round(dy * 100)}
            onChange={(e) => setDy(Number(e.target.value) / 100)} />
        </label>
        <label className="block text-sm font-semibold">
          <span className="flex justify-between"><span>Zoom</span><span className="tabular-nums text-slate-500">{zoom.toFixed(2)}×</span></span>
          <input type="range" className="w-full" min={50} max={250} value={Math.round(zoom * 100)}
            onChange={(e) => setZoom(Number(e.target.value) / 100)} />
        </label>
        <label className="block text-sm font-semibold">
          <span className="flex justify-between"><span>Edge feather / কিনারা মসৃণ</span><span className="tabular-nums text-slate-500">{feather} px</span></span>
          <input type="range" className="w-full" min={0} max={12} step={1} value={feather}
            onChange={(e) => setFeather(Number(e.target.value))} />
        </label>

        <p className="text-xs font-semibold text-slate-500">Background / পটভূমি (Transparent = PNG)</p>
        <div className="grid grid-cols-6 gap-2">
          {PASSPORT_BACKGROUNDS.map((b) => (
            <button key={b.id} title={b.name} aria-label={b.name} onClick={() => setBackground(b.color)}
              className={`h-9 rounded-lg border-2 ${background === b.color ? 'border-emerald-700' : 'border-slate-300'} ${b.color === PASSPORT_TRANSPARENT_BG ? 'bg-checker' : ''}`}
              style={b.color === PASSPORT_TRANSPARENT_BG ? undefined : { background: b.color }} />
          ))}
          <label className="h-9 cursor-pointer overflow-hidden rounded-lg border-2 border-slate-300" title="Custom color">
            <input type="color" className="h-full w-full cursor-pointer"
              value={/^#[0-9a-f]{6}$/i.test(background) ? background : '#FFFFFF'}
              onChange={(e) => setBackground(e.target.value)} />
          </label>
        </div>

        <button className="btn-primary mt-2 w-full" onClick={() => onSave({ ...edit, quad, rotation: 0, tilt, sourceRotation, background, feather })}>
          <Check size={18} /> ঠিক আছে / Done
        </button>
      </div>
    </Modal>
  );
}
