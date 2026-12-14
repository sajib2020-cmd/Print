/**
 * Passport cropper: LOCKED 4:5 (40mm×50mm) aspect ratio.
 * Only vertical positioning (up/down headroom) + zoom are adjustable; shape can never be distorted.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { PageEdit, Quad } from '../types';
import Modal from './Modal';
import { PASSPORT_DEFAULT_BG } from '../lib/imaging/canvas';
import { PASSPORT_BACKGROUNDS } from '../types';

interface Props {
  source: HTMLCanvasElement;
  edit: PageEdit;
  title?: string;
  onSave: (edit: PageEdit) => void;
  onCancel: () => void;
}

const TARGET = 4 / 5; // w/h

/** Build a locked 4:5 rectangle quad (normalised 0..1), centered horizontally, `dy` shifted, `zoom`ed. */
export function passportQuad(srcW: number, srcH: number, dy: number, zoom: number): Quad {
  const imgAspect = srcW / srcH;
  // crop height as fraction of image, then width to force 4:5 in pixel space
  let ch = 0.92 / Math.max(zoom, 0.5); // base crop height fraction
  let cw = (ch * srcH * TARGET) / srcW; // width fraction to make pixel ratio 4:5
  // keep crop inside image; adjust so both fit
  const fit = Math.min(1 / cw, 1 / ch, 1);
  cw *= fit; ch *= fit;
  // re-fit width after clamping width
  if (cw > 0.98) { cw = 0.98; ch = (cw * srcW) / (TARGET * srcH); }
  if (ch > 0.98) { ch = 0.98; cw = (ch * srcH * TARGET) / srcW; }
  const left = Math.max(0, Math.min((1 - cw) / 2, 1 - cw));
  // vertical shift `dy` in fractions; clamp so crop stays inside
  const topMax = 1 - ch;
  const baseTop = Math.max(0, (1 - ch) * 0.5 - (imgAspect >= TARGET ? 0 : 0));
  const top = Math.max(0, Math.min(topMax, baseTop + dy));
  return [
    { x: left, y: top },
    { x: left + cw, y: top },
    { x: left + cw, y: top + ch },
    { x: left, y: top + ch },
  ];
}

export default function PassportCropper({ source, edit, title = 'Passport crop', onSave, onCancel }: Props) {
  const [dy, setDy] = useState(0); // vertical shift, fraction
  const [zoom, setZoom] = useState(1); // >1 zoom in
  const [background, setBackground] = useState(edit.background ?? PASSPORT_DEFAULT_BG);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const quad = useMemo(() => passportQuad(source.width, source.height, dy, zoom), [source.width, source.height, dy, zoom]);

  // live preview
  const draw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const W = 200, H = 250;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
    const sx = quad[0].x * source.width, sy = quad[0].y * source.height;
    const sw = (quad[1].x - quad[0].x) * source.width, sh = (quad[3].y - quad[0].y) * source.height;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, W, H);
  };
  useEffect(() => { draw(); });

  return (
    <Modal onClose={onCancel} label={title}>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="btn-ghost !px-3" onClick={onCancel} aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-xs text-slate-500">Locked 4:5 (40×50mm). Adjust <b>up/down</b> for headroom + <b>zoom</b>; shape never distorts.</p>

        <canvas ref={canvasRef} className="mx-auto rounded-lg ring-1 ring-slate-300" style={{ width: 200, height: 250 }} />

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

        {/* keep background removal + color picker intact */}
        <p className="text-xs font-semibold text-slate-500">Background / পটভূমি</p>
        <div className="grid grid-cols-5 gap-2">
          {PASSPORT_BACKGROUNDS.map((b) => (
            <button key={b.id} title={b.name} aria-label={b.name} onClick={() => setBackground(b.color)}
              className="h-9 rounded-lg border-2 border-slate-300" style={{ background: b.color }} />
          ))}
          <label className="h-9 cursor-pointer overflow-hidden rounded-lg border-2 border-slate-300" title="Custom color">
            <input type="color" className="h-full w-full cursor-pointer" value={background} onChange={(e) => setBackground(e.target.value)} />
          </label>
        </div>

        <button className="btn-primary mt-2 w-full" onClick={() => onSave({ ...edit, quad, rotation: 0, background })}>
          <Check size={18} /> ঠিক আছে / Done
        </button>
      </div>
    </Modal>
  );
}
