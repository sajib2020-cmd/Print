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
 * Passport-photo A4 grid: `count` copies in clean horizontal rows, max 5 per row.
 *
 *   TOP  = 0mm            -> the sheet itself carries `margin-top: 0.25mm`
 *                            (see `.passport-sheet` in index.css + @page margin: 0),
 *                            so the first row starts exactly 0.25mm from the paper top.
 *   SIDE = 3mm            -> balanced left/right borders, safe from clipping.
 *   gap  = 1mm            -> compact spacing, clamped to fit 5 × 40mm in 210mm.
 * For a full row: 3 + 200 + (4 × 1) + 3 = 207mm, safely inside 210mm.
 */
export function PassportSheet({ img, count = 5, paper = 'A4', gap = 1, border = true, photo = PASSPORT }:
  { img: Rendered; count?: number; paper?: PaperSize; gap?: number; border?: boolean; photo?: { w: number; h: number } }) {
  const W = PAPER[paper].w, H = PAPER[paper].h;
  const n = Math.max(1, Math.floor(count));
  const pw = photo.w, ph = photo.h;

  const SIDE = 3; // symmetric left/right safe margin (mm)
  const TOP = 0;  // top offset is the sheet's 0.25mm margin, not internal padding
  const perRow = Math.min(5, n); // up to 5 photos per row

  // Clamp spacing so a full row always fits between the side margins.
  const maxCellGap = perRow > 1 ? (W - 2 * SIDE - perRow * pw) / (perRow - 1) : gap;
  const cellGap = Math.max(0, Math.min(gap, maxCellGap));

  const usedW = perRow * pw + (perRow - 1) * cellGap;
  const rows = Math.ceil(n / perRow);
  const usedH = rows * ph + (rows - 1) * cellGap;

  // Centred horizontally; starts at the top of the sheet (which is 0.25mm down).
  const offX = Math.max(SIDE, (W - usedW) / 2);
  const offY = Math.max(0, Math.min(TOP, (H - usedH) / 2));

  return (
    <div className="sheet passport-sheet" style={{ ...sheetStyle(paper), marginTop: '0.25mm' }}>
      {Array.from({ length: n }, (_, i) => {
        const col = i % perRow, row = Math.floor(i / perRow);
        return <Placed key={i} img={img}
          x={offX + col * (pw + cellGap)} y={offY + row * (ph + cellGap)}
          w={pw} h={ph} border={border} round={false} />;
      })}
    </div>
  );
}

export const jobLabel = (o: Order) =>
  o.jobType === 'id_card' ? 'ID Card (Front + Back)'
    : o.jobType === 'passport_photo' ? 'Passport Size Photo (40×50mm)'
      : `Document (${o.pages.length} file${o.pages.length > 1 ? 's' : ''})`;
