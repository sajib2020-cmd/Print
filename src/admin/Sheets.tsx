/** A4 page layouts. All measurements are real millimetres so the printout is true to size. */
import type { Order } from '../types';

export interface Rendered { url: string; width: number; height: number }

export const A4 = { w: 210, h: 297 };
export const CARD = { w: 85.6, h: 54 };
const MARGIN = 8;

export interface LayoutOptions { cutBorder: boolean; gap: number; autoRotate: boolean }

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

export function IdSheet({ images, options }: { images: Rendered[]; options: LayoutOptions }) {
  const x = (A4.w - CARD.w) / 2;
  const top = 40;
  return (
    <div className="sheet">
      {images.map((img, i) => {
        // A card turned by 90° or 270° stands upright and keeps its true size.
        const portrait = img.height > img.width;
        const w = portrait ? CARD.h : CARD.w, h = portrait ? CARD.w : CARD.h;
        const before = images.slice(0, i).reduce((s, p) => s + (p.height > p.width ? CARD.w : CARD.h) + options.gap, 0);
        return <Placed key={i} img={img} x={portrait ? (A4.w - w) / 2 : x} y={top + before} w={w} h={h} border={options.cutBorder} round />;
      })}
    </div>
  );
}

export function PhotoSheet({ img, options }: { img: Rendered & { rotatedUrl?: string }; options: LayoutOptions }) {
  const rotate = options.autoRotate && img.width > img.height && Boolean(img.rotatedUrl);
  const iw = rotate ? img.height : img.width, ih = rotate ? img.width : img.height;
  const scale = Math.min((A4.w - 2 * MARGIN) / iw, (A4.h - 2 * MARGIN) / ih);
  const w = iw * scale, h = ih * scale;
  return (
    <div className="sheet">
      <Placed img={rotate ? { ...img, url: img.rotatedUrl! } : img} x={(A4.w - w) / 2} y={(A4.h - h) / 2} w={w} h={h} border={false} round={false} />
    </div>
  );
}

export const jobLabel = (o: Order) => (o.jobType === 'id_card' ? 'ID Card (Front + Back)' : `Document (${o.pages.length} file${o.pages.length > 1 ? 's' : ''})`);
