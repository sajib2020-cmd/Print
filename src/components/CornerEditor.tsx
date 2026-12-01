import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Check, Maximize, RotateCw, WandSparkles, X } from 'lucide-react';
import type { PageEdit, Point, Quad, Rotation } from '../types';
import { makeCanvas, suggestQuad } from '../lib/imaging/canvas';
import { fullQuad, isConvex, rotatePoint, unrotatePoint } from '../lib/imaging/geometry';
import type { DetectKind } from '../lib/imaging/detect';
import Modal from './Modal';

interface Props {
  source: HTMLCanvasElement;
  edit: PageEdit;
  kind: DetectKind;
  title: string;
  onSave: (edit: PageEdit) => void;
  onCancel: () => void;
}

const LOUPE = 120; // css px
const ZOOM = 3;
const NAMES = ['top left', 'top right', 'bottom right', 'bottom left'];

function rotatedCopy(src: HTMLCanvasElement, r: Rotation) {
  const swap = r === 90 || r === 270;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = c.getContext('2d')!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export default function CornerEditor({ source, edit, kind, title, onSave, onCancel }: Props) {
  // Corners are always stored relative to the unrotated photo; only the display rotates.
  const [quad, setQuad] = useState<Quad>(edit.quad);
  const [rotation, setRotation] = useState<Rotation>(edit.rotation);
  const [active, setActive] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const drag = useRef<{ index: number; dx: number; dy: number; pointer: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);

  const shown = useMemo(() => rotatedCopy(source, rotation), [source, rotation]);
  const pts = quad.map((p) => rotatePoint(p, rotation));
  const valid = isConvex(quad);

  useEffect(() => {
    const c = view.current!;
    c.width = shown.width; c.height = shown.height;
    c.getContext('2d')!.drawImage(shown, 0, 0);
  }, [shown]);

  useEffect(() => {
    if (active === null || !loupe.current) return;
    const c = loupe.current, ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    c.width = LOUPE * dpr; c.height = LOUPE * dpr;
    const p = pts[active];
    const displayScale = (stage.current?.clientWidth ?? shown.width) / shown.width;
    const sample = LOUPE / ZOOM / displayScale; // source pixels visible in the loupe
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(shown, p.x * shown.width - sample / 2, p.y * shown.height - sample / 2, sample, sample, 0, 0, c.width, c.height);
    // lines to the neighbouring corners, then a crosshair
    const k = c.width / sample;
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    for (const n of [pts[(active + 1) % 4], pts[(active + 3) % 4]]) {
      ctx.moveTo(c.width / 2, c.height / 2);
      ctx.lineTo(c.width / 2 + (n.x - p.x) * shown.width * k, c.height / 2 + (n.y - p.y) * shown.height * k);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = dpr;
    ctx.beginPath();
    ctx.moveTo(c.width / 2 - 10 * dpr, c.height / 2); ctx.lineTo(c.width / 2 + 10 * dpr, c.height / 2);
    ctx.moveTo(c.width / 2, c.height / 2 - 10 * dpr); ctx.lineTo(c.width / 2, c.height / 2 + 10 * dpr);
    ctx.stroke();
  });

  const toLocal = (e: ReactPointerEvent): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const moveCorner = (index: number, p: Point) => {
    const clamped = { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    setNote('');
    setQuad((q) => q.map((v, i) => (i === index ? unrotatePoint(clamped, rotation) : v)) as Quad);
  };

  const down = (index: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = toLocal(e);
    // Keep the offset so the corner does not jump under the finger.
    drag.current = { index, dx: pts[index].x - at.x, dy: pts[index].y - at.y, pointer: e.pointerId };
    setActive(index);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const at = toLocal(e);
    moveCorner(d.index, { x: at.x + d.dx, y: at.y + d.dy });
  };
  const up = (e: ReactPointerEvent) => {
    if (drag.current?.pointer !== e.pointerId) return;
    drag.current = null;
    setActive(null);
  };

  const autoDetect = () => {
    const s = suggestQuad(source, kind);
    setQuad(s.quad);
    setNote(s.detected ? '' : 'কোণা খুঁজে পাওয়া যায়নি, নিজে ঠিক করুন। Edges not found, please set them by hand.');
  };

  const aspect = shown.width / shown.height;
  const loupeLeft = active !== null && pts[active].x > 0.5;

  return (
    <Modal onClose={onCancel} label="Adjust corners">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-bold">{title}</h2>
          <p className="text-xs text-slate-600">৪টি কোণা টেনে ঠিক করুন · Drag the 4 corners</p>
        </div>
        <button className="btn-ghost !px-3" onClick={onCancel} aria-label="Cancel"><X size={18} /></button>
      </div>

      <div className="rounded-xl bg-slate-900 p-5">
        <div
          ref={stage}
          className="relative mx-auto touch-none select-none"
          style={{ aspectRatio: `${shown.width} / ${shown.height}`, width: `min(100%, calc(58vh * ${aspect}))` }}
        >
          <canvas ref={view} className="block h-full w-full" />
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none">
            <polygon
              points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={valid ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.25)'}
              stroke={valid ? '#34d399' : '#f87171'}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {pts.map((p, i) => (
            <button
              key={i}
              type="button"
              data-corner={i}
              aria-label={`${NAMES[i]} corner of crop (arrow keys move it)`}
              className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              onPointerDown={down(i)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.02 : 0.004;
                const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
                const d = delta[e.key];
                if (d) { e.preventDefault(); moveCorner(i, { x: p.x + d[0], y: p.y + d[1] }); }
              }}
            >
              <span className="h-6 w-6 rounded-full border-[3px] border-white bg-emerald-500/60 shadow-lg" />
            </button>
          ))}
          {active !== null && (
            <canvas
              ref={loupe}
              className="pointer-events-none absolute top-0 z-10 rounded-full border-4 border-white shadow-2xl"
              style={{ width: LOUPE, height: LOUPE, [loupeLeft ? 'left' : 'right']: 0 }}
            />
          )}
        </div>
      </div>

      {!valid && <p className="mt-2 text-sm font-semibold text-red-600">কোণাগুলো একটার উপর আরেকটা চলে গেছে। Corners are crossed.</p>}
      {note && <p className="mt-2 text-sm text-amber-700">{note}</p>}

      <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
        <button className="btn-ghost !px-2" onClick={autoDetect}><WandSparkles size={16} /> Auto</button>
        <button className="btn-ghost !px-2" onClick={() => { setQuad(fullQuad()); setNote(''); }}><Maximize size={16} /> পুরো ছবি</button>
        <button className="btn-ghost !px-2" onClick={() => setRotation(((rotation + 90) % 360) as Rotation)}><RotateCw size={16} /> 90°</button>
      </div>
      <button className="btn-primary mt-2 w-full" disabled={!valid} onClick={() => onSave({ ...edit, quad, rotation })}>
        <Check size={18} /> ঠিক আছে / Done
      </button>
    </Modal>
  );
}
