/**
 * Client-side document / ID-card edge detection. No OpenCV download needed.
 *   1. shrink to ~500px and blur
 *   2. colour-aware Sobel gradient + non-maximum suppression
 *   3. orientation-weighted Hough transform to find straight lines
 *   4. build quadrilaterals from line pairs and score how well real edges support each side
 *   5. refine the winning sides with a least-squares line fit
 */
import type { Point, Quad } from '../../types';
import type { Pixels } from './pixels';
import { isConvex, orderCorners, quadArea } from './geometry';

export type DetectKind = 'id_card' | 'document' | 'passport_photo' | 'international_passport';

export interface Detection {
  quad: Quad;         // normalised
  confidence: number; // 0..1
}

const WORK_SIZE = 500;

function shrink(src: Pixels): { w: number; h: number; ch: Float32Array[] } {
  const scale = Math.min(1, WORK_SIZE / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * scale));
  const h = Math.max(8, Math.round(src.height * scale));
  const ch = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * src.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * src.width + sx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = y * w + x;
      ch[0][o] = r / n; ch[1][o] = g / n; ch[2][o] = b / n;
    }
  }
  return { w, h, ch };
}

function blur(a: Float32Array, w: number, h: number): Float32Array {
  const k = [1, 4, 6, 4, 1];
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -2; i <= 2; i++) s += k[i + 2] * a[y * w + Math.min(w - 1, Math.max(0, x + i))];
    tmp[y * w + x] = s / 16;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -2; i <= 2; i++) s += k[i + 2] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
    out[y * w + x] = s / 16;
  }
  return out;
}

interface EdgeMap { w: number; h: number; nx: Float32Array; ny: Float32Array; on: Uint8Array }

function edges(src: Pixels): EdgeMap {
  const { w, h, ch } = shrink(src);
  const soft = ch.map((c) => blur(c, w, h));
  const mag = new Float32Array(w * h), nx = new Float32Array(w * h), ny = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    for (const c of soft) {
      const gx = c[i - w + 1] + 2 * c[i + 1] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - 1] - c[i + w - 1];
      const gy = c[i + w - 1] + 2 * c[i + w] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - w] - c[i - w + 1];
      const m = Math.hypot(gx, gy);
      if (m > mag[i]) { mag[i] = m; nx[i] = gx / m; ny[i] = gy / m; }
    }
  }
  const thin = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    const m = mag[i];
    if (m < 14) continue;
    const dx = Math.round(nx[i]), dy = Math.round(ny[i]);
    if (m >= mag[i + dy * w + dx] && m > mag[i - dy * w - dx]) thin[i] = m;
  }
  const values = Array.from(thin).filter((v) => v > 0).sort((a, b) => a - b);
  // Keep faint card borders: the threshold follows the picture but is capped.
  const thr = Math.min(60, Math.max(16, values[Math.floor(values.length * 0.5)] ?? 16));
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) if (thin[i] >= thr) on[i] = 1;
  return { w, h, nx, ny, on };
}

interface Line { theta: number; rho: number; votes: number }

function hough(e: EdgeMap): Line[] {
  const T = 180, RES = 2;
  const diag = Math.ceil(Math.hypot(e.w, e.h));
  const R = Math.ceil((2 * diag) / RES) + 1;
  const acc = new Float32Array(T * R);
  const cos = Array.from({ length: T }, (_, t) => Math.cos((t * Math.PI) / T));
  const sin = Array.from({ length: T }, (_, t) => Math.sin((t * Math.PI) / T));
  for (let y = 0; y < e.h; y++) for (let x = 0; x < e.w; x++) {
    const i = y * e.w + x;
    if (!e.on[i]) continue;
    let angle = Math.atan2(e.ny[i], e.nx[i]);
    if (angle < 0) angle += Math.PI;
    const base = Math.round((angle * T) / Math.PI);
    for (let d = -5; d <= 5; d++) {
      const t = (base + d + T) % T;
      const r = Math.round((x * cos[t] + y * sin[t] + diag) / RES);
      acc[t * R + r] += 1;
    }
  }
  const minVotes = Math.min(e.w, e.h) * 0.1;
  const peaks: { t: number; r: number; v: number }[] = [];
  for (let t = 0; t < T; t++) for (let r = 1; r < R - 1; r++) {
    const v = acc[t * R + r] + 0.5 * (acc[t * R + r - 1] + acc[t * R + r + 1]);
    if (v >= minVotes) peaks.push({ t, r, v });
  }
  peaks.sort((a, b) => b.v - a.v);
  const lines: Line[] = [];
  for (const p of peaks) {
    const theta = (p.t * Math.PI) / T, rho = p.r * RES - diag;
    const duplicate = lines.some((l) => {
      let dt = Math.abs(l.theta - theta), lr = l.rho;
      if (dt > Math.PI / 2) { dt = Math.PI - dt; lr = -lr; }
      return dt < (8 * Math.PI) / 180 && Math.abs(lr - rho) < 10;
    });
    if (!duplicate) lines.push({ theta, rho, votes: p.v });
    if (lines.length >= 48) break;
  }
  return lines;
}

function intersect(a: Line, b: Line): Point | null {
  const det = Math.cos(a.theta) * Math.sin(b.theta) - Math.sin(a.theta) * Math.cos(b.theta);
  if (Math.abs(det) < 0.2) return null;
  return {
    x: (a.rho * Math.sin(b.theta) - b.rho * Math.sin(a.theta)) / det,
    y: (b.rho * Math.cos(a.theta) - a.rho * Math.cos(b.theta)) / det,
  };
}

const angleBetween = (a: Line, b: Line) => {
  const d = Math.abs(a.theta - b.theta);
  return Math.min(d, Math.PI - d);
};

/** Fraction of a side that has a matching edge pixel right next to it. */
function sideSupport(e: EdgeMap, a: Point, b: Point): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1) return 0;
  const px = -(b.y - a.y) / len, py = (b.x - a.x) / len;
  const N = 60;
  let hit = 0;
  for (let k = 0; k < N; k++) {
    const t = 0.05 + (0.9 * k) / (N - 1); // skip the rounded card corners
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    for (let o = -2; o <= 2; o++) {
      const sx = Math.round(x + px * o), sy = Math.round(y + py * o);
      if (sx < 0 || sy < 0 || sx >= e.w || sy >= e.h) continue;
      const i = sy * e.w + sx;
      if (e.on[i] && Math.abs(e.nx[i] * px + e.ny[i] * py) > 0.85) { hit++; break; }
    }
  }
  return hit / N;
}

/** Total-least-squares fit of the edge pixels lying along one side. */
function fitSide(e: EdgeMap, a: Point, b: Point): Line | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const px = -(b.y - a.y) / len, py = (b.x - a.x) / len;
  const pts: Point[] = [];
  const N = Math.ceil(len);
  for (let k = 0; k <= N; k++) {
    const t = 0.05 + (0.9 * k) / N;
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    for (const o of [0, -1, 1, -2, 2, -3, 3]) {
      const sx = Math.round(x + px * o), sy = Math.round(y + py * o);
      if (sx < 0 || sy < 0 || sx >= e.w || sy >= e.h) continue;
      const i = sy * e.w + sx;
      if (e.on[i] && Math.abs(e.nx[i] * px + e.ny[i] * py) > 0.85) { pts.push({ x: sx, y: sy }); break; }
    }
  }
  if (pts.length < 8) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of pts) { xx += (p.x - mx) ** 2; xy += (p.x - mx) * (p.y - my); yy += (p.y - my) ** 2; }
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2; // normal of the principal axis
  return { theta, rho: mx * Math.cos(theta) + my * Math.sin(theta), votes: pts.length };
}

export function detectDocument(src: Pixels, kind: DetectKind): Detection | null {
  const e = edges(src);
  const lines = hough(e);
  const { w, h } = e;
  const minSep = Math.min(w, h) * 0.15;

  const pairs: [number, number][] = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    if (angleBetween(lines[i], lines[j]) > (50 * Math.PI) / 180) continue;
    const flip = Math.abs(lines[i].theta - lines[j].theta) > Math.PI / 2;
    if (Math.abs(lines[i].rho - (flip ? -lines[j].rho : lines[j].rho)) < minSep) continue;
    pairs.push([i, j]);
  }

  const target = kind === 'id_card' ? 85.6 / 54 : kind === 'passport_photo' ? 4 / 5 : kind === 'international_passport' ? 125 / 88 : Math.SQRT2;
  const spread = kind === 'id_card' ? 0.4 : kind === 'passport_photo' ? 0.4 : 0.6;
  let best: { quad: Quad; score: number; conf: number } | null = null;
  const cache = new Map<string, number>();
  const support = (a: Point, b: Point) => {
    const key = `${Math.round(a.x)},${Math.round(a.y)},${Math.round(b.x)},${Math.round(b.y)}`;
    let v = cache.get(key);
    if (v === undefined) { v = sideSupport(e, a, b); cache.set(key, v); }
    return v;
  };

  for (let p = 0; p < pairs.length; p++) for (let q = p + 1; q < pairs.length; q++) {
    const [a, b] = pairs[p], [c, d] = pairs[q];
    if (angleBetween(lines[a], lines[c]) < (40 * Math.PI) / 180) continue;
    const pts = [
      intersect(lines[a], lines[c]), intersect(lines[c], lines[b]),
      intersect(lines[b], lines[d]), intersect(lines[d], lines[a]),
    ];
    if (pts.some((pt) => !pt || pt.x < -0.02 * w || pt.x > 1.02 * w || pt.y < -0.02 * h || pt.y > 1.02 * h)) continue;
    const quad = orderCorners(pts as Point[]);
    if (!isConvex(quad)) continue;
    const area = quadArea(quad) / (w * h);
    if (area < 0.1 || area > 0.98) continue;

    let angleOk = true;
    for (let i = 0; i < 4; i++) {
      const o = quad[i], u = quad[(i + 3) % 4], v = quad[(i + 1) % 4];
      const cosA = ((u.x - o.x) * (v.x - o.x) + (u.y - o.y) * (v.y - o.y)) /
        (Math.hypot(u.x - o.x, u.y - o.y) * Math.hypot(v.x - o.x, v.y - o.y));
      if (Math.abs(cosA) > 0.6) { angleOk = false; break; } // keep 53°..127°
    }
    if (!angleOk) continue;

    const s = [0, 1, 2, 3].map((i) => support(quad[i], quad[(i + 1) % 4]));
    const min = Math.min(...s);
    if (min < 0.3) continue;
    const mean = (s[0] + s[1] + s[2] + s[3]) / 4;
    if (mean < 0.5) continue;

    const wid = (Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y) + Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y)) / 2;
    const hei = (Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y) + Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y)) / 2;
    const ratio = Math.max(wid, hei) / Math.min(wid, hei);
    const shape = 0.45 + 0.55 * Math.exp(-(((ratio - target) / spread) ** 2));
    const score = mean ** 3 * min ** 0.5 * area ** 0.45 * shape;
    if (!best || score > best.score) best = { quad, score, conf: mean * 0.7 + min * 0.3 };
  }

  if (!best) return null;

  // Sub-pixel refinement of the winning rectangle.
  const q = best.quad;
  const sides = [0, 1, 2, 3].map((i) => fitSide(e, q[i], q[(i + 1) % 4]));
  const refined = q.map((corner, i) => {
    const l1 = sides[(i + 3) % 4], l2 = sides[i];
    const hit = l1 && l2 ? intersect(l1, l2) : null;
    return hit && Math.hypot(hit.x - corner.x, hit.y - corner.y) < 8 ? hit : corner;
  });
  const quad = refined.map((pt) => ({
    x: Math.min(1, Math.max(0, (pt.x + 0.5) / w)),
    y: Math.min(1, Math.max(0, (pt.y + 0.5) / h)),
  })) as Quad;

  return { quad, confidence: best.conf };
}

/**
 * Estimate photo skew ("কঙ্কুনি") from the strongest near-horizontal/vertical
 * edges. Returns a small signed angle in degrees, or 0 when there is nothing
 * reliable to measure (natural backgrounds, faces only, etc.).
 */
export function detectTiltDegrees(src: Pixels): number {
  const e = edges(src);
  const lines = hough(e);
  if (!lines.length) return 0;
  const minVotes = Math.min(e.w, e.h) * 0.12;
  let sum = 0, weight = 0;
  for (const line of lines) {
    if (line.votes < minVotes) continue;
    // Line direction is the normal + 90°, folded into [-90°, 90°).
    let dir = line.theta + Math.PI / 2;
    while (dir >= Math.PI / 2) dir -= Math.PI;
    while (dir < -Math.PI / 2) dir += Math.PI;
    // Deviation from the nearest axis (horizontal or vertical).
    const dev = Math.abs(dir) <= Math.PI / 4
      ? dir
      : dir - (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    sum += dev * line.votes;
    weight += line.votes;
  }
  if (!weight) return 0;
  const deg = (sum / weight) * 180 / Math.PI;
  return Math.max(-25, Math.min(25, Math.round(deg * 2) / 2));
}
