/** Paper sheets. All measurements are real millimetres so the printout is true to size. */
import type { CSSProperties } from 'react';
import type { Order, PaperSize } from '../types';

export interface Rendered { url: string; width: number; height: number }

/** Paper sizes in millimetres. A4 210x297, A5 148x210, Legal 216x356. */
export const PAPER: Record<PaperSize, { w: number; h: number; label: string }> = {
  A4: { w: 210, h: 297, label: 'A4 (210×297)' },
  A5: { w: 148, h: 210, label: 'A5 (148×210)' },
  Legal: { w: 216, h: 356, label: 'Legal (216×356)' },
};

/** Kept for compatibility; A4 dimensions. */
export const A4 = { w: PAPER.A4.w, h: PAPER.A4.h };
export const CARD = { w: 85.6, h: 54 };
/** Bangladesh passport photo, 40×50 mm. */
export const PASSPORT = { w: 40, h: 50 };
const MARGIN = 8;

export interface LayoutOptions { cutBorder: boolean; gap: number; autoRotate: boolean }

const sheetStyle = (paper: PaperSize): CSSProperties => ({ width: `${PAPER[paper].w}mm`, height: `${PAPER[paper].h}mm` });

function Placed({ img, x, y, w, h, border, round }: { img: Rendered; x: number; y: number; w: number; h: number; border: boolean; round: boolean }) {
  const box = { left: `${x}mm`, top: `${y}mm`, width: `${w}mm`, height: `${h}mm` };
  const radius = round ? '3.18mm' : 0;
  return (
    <>
      <img src={img.url} alt="" style={{ ...box, borderRadius: radius }} />
      {border && <div className="cut-border" style={{ ...box, borderRadius: radius, boxSizing: 'border-box' }} />}
    </>
  );
}

export function IdSheet({ images, options, paper = 'A4' }: { images: Rendered[]; options: LayoutOptions; paper?: PaperSize }) {
  const W = PAPER[paper].w, H = PAPER[paper].h;
  const x = (W - CARD.w) / 2;
  const top = Math.min(40, (H - CARD.h - CARD.h - options.gap) / 2);
  return (
    <div className="sheet" style={sheetStyle(paper)}>
      {images.map((img, i) => {
        // A card turned by 90° or 270° stands upright and keeps its true size.
        const portrait = img.height > img.width;
        const w = portrait ? CARD.h : CARD.w, h = portrait ? CARD.w : CARD.h;
        const before = images.slice(0, i).reduce((s, p) => s + (p.height > p.width ? CARD.w : CARD.h) + options.gap, 0);
        return <Placed key={i} img={img} x={portrait ? (W - w) / 2 : x} y={top + before} w={w} h={h} border={options.cutBorder} round />;
      })}
    </div>
  );
}

export function PhotoSheet({ img, options, paper = 'A4' }: { img: Rendered & { rotatedUrl?: string }; options: LayoutOptions; paper?: PaperSize }) {
  const W = PAPER[paper].w, H = PAPER[paper].h;
  const rotate = options.autoRotate && img.width > img.height && Boolean(img.rotatedUrl);
  const iw = rotate ? img.height : img.width, ih = rotate ? img.width : img.height;
  const scale = Math.min((W - 2 * MARGIN) / iw, (H - 2 * MARGIN) / ih);
  const w = iw * scale, h = ih * scale;
  return (
    <div className="sheet" style={sheetStyle(paper)}>
      <Placed img={rotate ? { ...img, url: img.rotatedUrl! } : img} x={(W - w) / 2} y={(H - h) / 2} w={w} h={h} border={false} round={false} />
    </div>
  );
}

/**
 * Passport-photo A4 grid — STRICT left-aligned rows, up to 5 per row.
 * Uses a real flex container (`justify-content: flex-start; align-items: flex-start;
 * flex-wrap: wrap`) so 1, 2, 3, 4 or 5 photos always start from the left edge
 * and extra photos wrap into the next left-aligned row.
 *
 *   SIDE      = 3mm        -> left/right safe borders (safe from clipping).
 *   topMargin = 0.25..2mm  -> live slider value applied as padding-top INSIDE
 *                             the sheet (box-sizing: border-box), so the page
 *                             stays exactly 210 × 297mm with @page margin: 0.
 *   gap       = 1mm        -> compact spacing, clamped to fit 5 × 40mm in 210mm.
 */
export function PassportSheet({
  img, count = 5, paper = 'A4', gap = 1, border = true,
  topMargin = 0.25, photo = PASSPORT,
}: {
  img: Rendered; count?: number; paper?: PaperSize; gap?: number;
  border?: boolean; topMargin?: number; photo?: { w: number; h: number };
}) {
  const W = PAPER[paper].w;
  const n = Math.max(1, Math.floor(count));
  const pw = photo.w, ph = photo.h;

  const SIDE = 3;
  const PER_ROW = 5; // fixed 5-column grid -> left-aligned packing for any count
  const top = Math.max(0.25, Math.min(2, topMargin));
  const maxCellGap = (W - 2 * SIDE - PER_ROW * pw) / (PER_ROW - 1); // 1mm for A4
  const cellGap = Math.max(0, Math.min(gap, maxCellGap));

  return (
    <div
      className="sheet passport-sheet"
      style={{
        ...sheetStyle(paper),
        paddingTop: `${top}mm`,
        paddingLeft: `${SIDE}mm`,
        paddingRight: `${SIDE}mm`,
      }}
    >
      <div className="passport-grid" style={{ columnGap: `${cellGap}mm`, rowGap: `${cellGap}mm` }}>
        {Array.from({ length: n }, (_, i) => (
          <div key={i} className="passport-cell" style={{ width: `${pw}mm`, height: `${ph}mm` }}>
            <img src={img.url} alt="" />
            {border && <div className="cut-border" style={{ inset: 0, borderRadius: 0, boxSizing: 'border-box' }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

export const jobLabel = (o: Order) =>
  o.jobType === 'id_card' ? 'ID Card (Front + Back)'
    : o.jobType === 'passport_photo' ? 'Passport Size Photo (40×50mm)'
      : `Document (${o.pages.length} file${o.pages.length > 1 ? 's' : ''})`;
