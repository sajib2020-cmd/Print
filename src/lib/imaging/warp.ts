import type { Quad, Rotation } from '../../types';
import { distance, homography } from './geometry';
import { createPixels, type Pixels } from './pixels';
import type { DetectKind } from './detect';

export const ID_OUTPUT = { width: 1280, height: 807 }; // 85.6 x 54 mm at about 380 dpi
export const PASSPORT_OUTPUT = { width: 800, height: 1000 }; // 40 x 50 mm, 4:5, ~500 dpi
/** International passport ID-3 single page: 125 x 88 mm at ~500 dpi. */
export const PASSPORT_ID3_OUTPUT = { width: 2461, height: 1732 };
/** International passport open 2-page spread: 125 x 176 mm at ~500 dpi. */
export const PASSPORT_SPREAD_OUTPUT = { width: 2461, height: 3465 };
/** Joint passport photo: 50 x 40 mm (5:4 landscape) at ~500 dpi. */
export const JOINT_PHOTO_OUTPUT = { width: 984, height: 787 };
const MAX_DOC_SIDE = 2000;

/** Convert normalised corners to pixels and, for ID cards, make sure the long edge ends up horizontal. */
export function planWarp(src: { width: number; height: number }, quad: Quad, kind: DetectKind) {
  let q = quad.map((p) => ({ x: p.x * src.width, y: p.y * src.height })) as Quad;
  let w = (distance(q[0], q[1]) + distance(q[3], q[2])) / 2;
  let h = (distance(q[0], q[3]) + distance(q[1], q[2])) / 2;
  if (kind === 'id_card') {
    if (h > w * 1.05) q = [q[3], q[0], q[1], q[2]];
    return { quad: q, ...ID_OUTPUT };
  }
  if (kind === 'passport_photo') {
    return { quad: q, ...PASSPORT_OUTPUT };
  }
  if (kind === 'international_passport') {
    return { quad: q, ...PASSPORT_ID3_OUTPUT };
  }
  const ratio = Math.max(w, h) / Math.min(w, h);
  if (Math.abs(ratio - Math.SQRT2) / Math.SQRT2 < 0.07) {
    if (w > h) w = h * Math.SQRT2; else h = w * Math.SQRT2;
  }
  const s = Math.min(1, MAX_DOC_SIDE / Math.max(w, h));
  return { quad: q, width: Math.max(16, Math.round(w * s)), height: Math.max(16, Math.round(h * s)) };
}

/** Solid studio background + alpha compositing for passport photos. */
export function flatten(px: Pixels, bgColor: string): Pixels {
  const [br, bg, bb] = hexToRgb(bgColor);
  const out = createPixels(px.width, px.height);
  const s = px.data, d = out.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3] / 255;
    d[i] = Math.round(s[i] * a + br * (1 - a));
    d[i + 1] = Math.round(s[i + 1] * a + bg * (1 - a));
    d[i + 2] = Math.round(s[i + 2] * a + bb * (1 - a));
    d[i + 3] = 255;
  }
  return out;
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Perspective correction with bilinear sampling. */
export function warpPerspective(src: Pixels, quad: Quad, width: number, height: number): Pixels {
  const out = createPixels(width, height);
  const [a, b, c, d, e, f, g, h] = homography(width, height, quad);
  const sw = src.width, sh = src.height, sd = src.data, od = out.data;
  let o = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      const px = x + 0.5, py = y + 0.5;
      const den = g * px + h * py + 1;
      let u = (a * px + b * py + c) / den - 0.5;
      let v = (d * px + e * py + f) / den - 0.5;
      u = u < 0 ? 0 : u > sw - 1 ? sw - 1 : u;
      v = v < 0 ? 0 : v > sh - 1 ? sh - 1 : v;
      const x0 = u | 0, y0 = v | 0;
      const x1 = x0 < sw - 1 ? x0 + 1 : x0, y1 = y0 < sh - 1 ? y0 + 1 : y0;
      const fx = u - x0, fy = v - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = sd[i00 + k] + (sd[i10 + k] - sd[i00 + k]) * fx;
        const bot = sd[i01 + k] + (sd[i11 + k] - sd[i01 + k]) * fx;
        od[o + k] = top + (bot - top) * fy;
      }
      const atop = sd[i00 + 3] + (sd[i10 + 3] - sd[i00 + 3]) * fx;
      const abot = sd[i01 + 3] + (sd[i11 + 3] - sd[i01 + 3]) * fx;
      od[o + 3] = Math.round(atop + (abot - atop) * fy);
    }
  }
  return out;
}

export function rotatePixels(src: Pixels, r: Rotation): Pixels {
  if (r === 0) return src;
  const W = src.width, H = src.height;
  const out = r === 180 ? createPixels(W, H) : createPixels(H, W);
  const s = new Uint32Array(src.data.buffer, src.data.byteOffset, W * H);
  const d = new Uint32Array(out.data.buffer);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = r === 90 ? x * H + (H - 1 - y) : r === 180 ? (H - 1 - y) * W + (W - 1 - x) : (W - 1 - x) * H + y;
    d[i] = s[y * W + x];
  }
  return out;
}

/**
 * Zoom factor needed when a WxH image is rotated by `deg` degrees so that the
 * output rectangle is completely covered (no empty corner triangles).
 * Derived from the bounding box of the rotated rectangle.
 */
export function tiltScale(w: number, h: number, deg: number): number {
  const r = Math.abs(deg) * Math.PI / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return Math.max(c + (h / w) * s, c + (w / h) * s);
}

/**
 * Straighten by an arbitrary angle while auto-zooming into the image so every
 * empty corner is filled from existing pixels (no black/white wedges).
 * Output keeps the exact same WxH — essential for the 4:5 passport canvas.
 */
export function rotateByAngle(src: Pixels, deg: number): Pixels {
  if (!deg) return src;
  const w = src.width, h = src.height;
  const out = createPixels(w, h);
  const rad = deg * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const zoom = tiltScale(w, h, deg);
  const cx = w / 2, cy = h / 2;
  const s = src.data, d = out.data;
  let o = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    // Inverse rotation of the zoomed image; maps output -> source.
    let u = (dx * cos + dy * sin) / zoom + cx - 0.5;
    let v = (-dx * sin + dy * cos) / zoom + cy - 0.5;
    u = u < 0 ? 0 : u > w - 1 ? w - 1 : u;
    v = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
    const x0 = u | 0, y0 = v | 0;
    const x1 = x0 < w - 1 ? x0 + 1 : x0, y1 = y0 < h - 1 ? y0 + 1 : y0;
    const fx = u - x0, fy = v - y0;
    const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
    for (let k = 0; k < 4; k++) {
      const top = s[i00 + k] + (s[i10 + k] - s[i00 + k]) * fx;
      const bot = s[i01 + k] + (s[i11 + k] - s[i01 + k]) * fx;
      d[o + k] = top + (bot - top) * fy;
    }
  }
  return out;
}

/**
 * Soften the alpha channel only (hair / shoulder edges) so a transparent
 * cutout blends naturally onto a new background. RGB is left untouched.
 * `px` is the blur radius in pixels; 0 returns the source unchanged.
 */
export function featherAlpha(src: Pixels, px: number): Pixels {
  if (!px || px <= 0) return src;
  const { width: w, height: h, data: s } = src;
  const k = Math.max(1, Math.round(px));
  const out = createPixels(w, h);
  const d = out.data;
  d.set(s); // copy RGB from source; we only rewrite alpha
  // Horizontal box blur on alpha.
  const hBlur = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let i = -k; i <= k; i++) {
      const xx = Math.min(w - 1, Math.max(0, x + i));
      sum += s[(y * w + xx) * 4 + 3]; n++;
    }
    hBlur[y * w + x] = sum / n;
  }
  // Vertical box blur on alpha, write back.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let i = -k; i <= k; i++) {
      const yy = Math.min(h - 1, Math.max(0, y + i));
      sum += hBlur[yy * w + x]; n++;
    }
    d[(y * w + x) * 4 + 3] = Math.round(sum / n);
  }
  return out;
}
