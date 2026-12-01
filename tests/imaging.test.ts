import { readFileSync, writeFileSync } from 'node:fs';
import { detectDocument } from '../src/lib/imaging/detect';
import { orderCorners, rotatePoint, unrotatePoint, isConvex } from '../src/lib/imaging/geometry';
import { planWarp, warpPerspective, rotatePixels } from '../src/lib/imaging/warp';
import { autoEnhance, adjust, NEUTRAL } from '../src/lib/imaging/enhance';
import { createPixels } from '../src/lib/imaging/pixels';
import type { Rotation } from '../src/types';

const dir = process.argv[2];
const meta = JSON.parse(readFileSync(`${dir}/meta.json`, 'utf8'));
let failed = 0;
const check = (ok: boolean, msg: string) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); };

for (const [name, m] of Object.entries<any>(meta)) {
  const img = { data: new Uint8ClampedArray(readFileSync(`${dir}/${name}.rgba`)), width: m.w, height: m.h };
  const t = performance.now();
  const r = detectDocument(img, 'id_card');
  const ms = Math.round(performance.now() - t);
  if (!m.quad) { check(!r || r.confidence < 0.55, `${name}: no false detection (${r?.confidence.toFixed(2) ?? 'none'})`); continue; }
  if (!r) { check(false, `${name}: nothing detected`); continue; }
  const truth = orderCorners(m.quad.map(([x, y]: number[]) => ({ x, y })));
  const got = r.quad.map((p) => ({ x: p.x * m.w, y: p.y * m.h }));
  // corner order may differ for strongly rotated cards, so match nearest
  const err = Math.max(...truth.map((t2) => Math.min(...got.map((g) => Math.hypot(g.x - t2.x, g.y - t2.y)))));
  check(err < 22 && r.confidence >= 0.55, `${name}: worst corner error ${err.toFixed(1)}px of 1600, confidence ${r.confidence.toFixed(2)}, ${ms}ms`);
  const plan = planWarp(img, r.quad, 'id_card');
  const t2 = performance.now();
  const flat = autoEnhance(warpPerspective(img, plan.quad, plan.width, plan.height), 'id_card');
  console.log(`      warp+enhance ${Math.round(performance.now() - t2)}ms`);
  writeFileSync(`${dir}/${name}.out`, flat.data);
}

// geometry + pixel unit checks
for (const r of [0, 90, 180, 270] as Rotation[]) {
  const p = unrotatePoint(rotatePoint({ x: 0.2, y: 0.7 }, r), r);
  check(Math.abs(p.x - 0.2) < 1e-9 && Math.abs(p.y - 0.7) < 1e-9, `rotate/unrotate ${r}`);
}
const a = createPixels(3, 2); a.data.set([10, 20, 30, 255], 0);
const r90 = rotatePixels(a, 90);
check(r90.width === 2 && r90.height === 3 && r90.data[4] === 10, 'rotate 90 moves top-left to top-right');
check(rotatePixels(rotatePixels(a, 90), 270).data.join() === a.data.join(), 'rotate 90 then 270 is identity');
check(rotatePixels(rotatePixels(a, 180), 180).data.join() === a.data.join(), 'rotate 180 twice is identity');
check(!isConvex([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 1 }]), 'crossed corners rejected');
const g = adjust(a, { ...NEUTRAL, grayscale: true });
check(g.data[0] === g.data[1] && g.data[1] === g.data[2], 'grayscale output');
process.exit(failed ? 1 : 0);
