import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Crop, CreditCard, FileText, LoaderCircle, Minus, Plus, Send, Sparkles, Trash2, TriangleAlert, UserSquare2, User } from 'lucide-react';
import { LIMITS, SHOP } from '../config';
import { DEFAULT_SHOP_SETTINGS, formatToken, JOB_LABEL_BN, JOB_LABEL_EN, JOB_TYPES, PAPER_SIZES, PASSPORT_BACKGROUNDS, PASSPORT_TRANSPARENT_BG, type ColorMode, type JobType, type NewPage, type PageEdit, type PageRole, type PaperSize, type ShopSettings } from '../types';
import { hasAlpha, loadImage, nextFrame, suggestQuad, toJpeg, toPng } from '../lib/imaging/canvas';
import { suggestPassport, suggestId3 } from '../lib/imaging/face';
import { removeBackgroundToCanvas } from '../lib/imaging/bgremove';
import { PASSPORT_DEFAULT_BG } from '../lib/imaging/canvas';
import { getBackend } from '../lib/backend';
import { dhakaDay, uuid } from '../lib/id';
import UploadSlot from '../components/UploadSlot';
import CustomerNotice from '../components/CustomerNotice';
import PagePreview from '../components/PagePreview';
import CornerEditor from '../components/CornerEditor';
import PassportCropper from '../components/PassportCropper';

interface Item {
  key: string;
  name: string;
  blob: Blob;
  source: HTMLCanvasElement | null; // null for PDF
  edit: PageEdit | null;
  detected: boolean;
  approved: boolean;
  /** Per-photo copies (passport photos). Defaults to the order-wide copies. */
  copies?: number;
}

const TOKEN_KEY = 'sajib.lastToken';

function savedToken(): number | null {
  try {
    const v = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
    return v?.day === dhakaDay() ? v.token : null;
  } catch { return null; }
}

async function prepare(file: File, job: JobType, spread = false): Promise<Item> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    if (job !== 'document') throw new Error('আইডি কার্ড/পাসপোর্টের জন্য ছবি দিন। Please choose a photo.');
    if (file.size > LIMITS.maxPdfBytes) throw new Error('PDF ১৫ MB এর বেশি। PDF is larger than 15 MB.');
    const blob = new Blob([file], { type: 'application/pdf' });
    return { key: uuid(), name: file.name, blob, source: null, edit: null, detected: false, approved: true };
  }
  let source: HTMLCanvasElement;
  try {
    source = await loadImage(file);
  } catch {
    throw new Error('এই ফাইলটি খোলা যাচ্ছে না। This file type cannot be opened. Please use a JPG/PNG photo.');
  }
  // Keep alpha for passport PNGs (transparent upload / no-bg); JPEG for everything else.
  const transparentUpload = (job === 'passport_photo' || job === 'international_passport') && hasAlpha(source);
  const blob = transparentUpload ? await toPng(source) : await toJpeg(source);
  await nextFrame();
  const suggestion = job === 'passport_photo'
    ? await suggestPassport(source)
    : job === 'international_passport'
      ? await suggestId3(source, spread)
      : suggestQuad(source, job);
  const edit: PageEdit = {
    quad: suggestion.quad, rotation: 0,
    enhance: job === 'id_card' || job === 'passport_photo' || job === 'international_passport' || suggestion.detected,
    ...(job === 'passport_photo'
      ? {
          background: transparentUpload ? PASSPORT_TRANSPARENT_BG : PASSPORT_DEFAULT_BG,
          tilt: (suggestion as { tilt?: number }).tilt ?? 0,
          sourceRotation: 0,
        }
      : job === 'international_passport'
        ? { background: transparentUpload ? PASSPORT_TRANSPARENT_BG : '', tilt: (suggestion as { tilt?: number }).tilt ?? 0, sourceRotation: 0, spread }
        : {}),
  };
  return { key: uuid(), name: file.name, blob, source, detected: suggestion.detected, edit, approved: job !== 'id_card' };
}

export default function UploadPage() {
  const [job, setJob] = useState<JobType>('id_card');
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [spread, setSpread] = useState(false);
  const [sides, setSides] = useState<{ front: Item | null; back: Item | null }>({ front: null, back: null });
  const [docs, setDocs] = useState<Item[]>([]);
  const [passports, setPassports] = useState<Item[]>([]);
  const [intlPassports, setIntlPassports] = useState<Item[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [copies, setCopies] = useState(1);
  const [color, setColor] = useState<ColorMode>('color');
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [token, setToken] = useState<number | null>(null);
  const [previous, setPrevious] = useState(savedToken);
  const [removingBg, setRemovingBg] = useState<string | null>(null);
  const [bgStatus, setBgStatus] = useState('');
  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SHOP_SETTINGS);
  const orderId = useRef(uuid());
  const bgAbort = useRef<AbortController | null>(null);
  useEffect(() => () => bgAbort.current?.abort(), []);

  // Live shop notice under the header (Feature 5).
  useEffect(() => {
    let stop: (() => void) | undefined;
    getBackend().then((b) => {
      b.getShopSettings().then(setSettings).catch(() => {});
      stop = b.subscribeSettings(() => { b.getShopSettings().then(setSettings).catch(() => {}); });
    }).catch(() => {});
    return () => stop?.();
  }, []);

  const isPassport = job === 'passport_photo';
  const isIntl = job === 'international_passport';

  const entries: { role: PageRole; item: Item }[] = job === 'id_card'
    ? [{ role: 'front' as const, item: sides.front! }, { role: 'back' as const, item: sides.back! }].filter((e) => e.item)
    : isPassport
      ? passports.map((item) => ({ role: 'page' as const, item }))
      : isIntl
        ? intlPassports.map((item) => ({ role: 'page' as const, item }))
        : docs.map((item) => ({ role: 'page' as const, item }));

  const ready = job === 'id_card'
    ? Boolean(sides.front?.approved && sides.back?.approved)
    : isPassport
      ? passports.length > 0 && passports.every((p) => p.approved)
      : isIntl
        ? intlPassports.length > 0 && intlPassports.every((p) => p.approved)
        : docs.length > 0;

  // Warn before an accidental refresh throws the photos away.
  useEffect(() => {
    if (!entries.length || token !== null) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [entries.length, token]);

  /** Any change to the content makes it a new order, so a retry cannot return a stale one. */
  const changed = () => { orderId.current = uuid(); setError(''); };

  const patch = (key: string, p: Partial<Item>) => {
    changed();
    const updateItem = (it: Item) => (it.key === key ? { ...it, ...p } : it);
    setSides((s) => ({
      front: s.front ? updateItem(s.front) : null,
      back: s.back ? updateItem(s.back) : null,
    }));
    setPassports((d) => d.map(updateItem));
    setIntlPassports((d) => d.map(updateItem));
    setDocs((d) => d.map(updateItem));
  };

  const addFiles = async (files: File[], role: PageRole) => {
    changed();
    const problems: string[] = [];

    if (job === 'id_card') {
      // Single multi-select: 1st selected -> Front, 2nd selected -> Back.
      const incoming = files.slice(0, 2);
      for (const file of incoming) {
        setWorking(role);
        await nextFrame();
        try {
          const item = await prepare(file, job);
          const curFront = sides.front, curBack = sides.back;
          if (!curFront) setSides({ front: item, back: curBack });
          else if (!curBack) setSides({ front: curFront, back: item });
          else { // both filled: replace front with first, back with second
            setSides({ front: item, back: curBack });
          }
        } catch (e) {
          problems.push((e as Error).message);
        }
      }
    } else if (isPassport) {
      const room = LIMITS.maxPages - passports.length;
      if (files.length > room) problems.push(`সর্বোচ্চ ${LIMITS.maxPages}টি ছবি। Maximum ${LIMITS.maxPages} photos.`);
      for (const file of files.slice(0, room)) {
        setWorking('page');
        await nextFrame();
        try {
          const item = await prepare(file, job);
          setPassports((d) => [...d, item]);
        } catch (e) {
          problems.push((e as Error).message);
        }
      }
    } else if (isIntl) {
      const room = LIMITS.maxPages - intlPassports.length;
      if (files.length > room) problems.push(`সর্বোচ্চ ${LIMITS.maxPages}টি পাতা। Maximum ${LIMITS.maxPages} pages.`);
      for (const file of files.slice(0, room)) {
        setWorking('page');
        await nextFrame();
        try {
          const item = await prepare(file, job, spread);
          setIntlPassports((d) => [...d, item]);
        } catch (e) {
          problems.push((e as Error).message);
        }
      }
    } else {
      // document
      const room = LIMITS.maxPages - docs.length;
      if (files.length > room) problems.push(`সর্বোচ্চ ${LIMITS.maxPages}টি ফাইল। Maximum ${LIMITS.maxPages} files.`);
      for (const file of files.slice(0, room)) {
        setWorking('page');
        await nextFrame();
        try {
          const item = await prepare(file, job);
          setDocs((d) => [...d, item]);
        } catch (e) {
          problems.push((e as Error).message);
        }
      }
    }
    setWorking(null);
    setError(problems.join(' '));
  };

  // Passport: non-blocking AI background removal (worker + timeout + abort).
  const removeBg = async (key: string) => {
    const all: Item[] = [...passports, ...intlPassports];
    if (sides.front) all.push(sides.front);
    if (sides.back) all.push(sides.back);
    const item = all.find((i) => i.key === key);
    if (!item?.source || !item.edit) return;
    bgAbort.current?.abort();
    const ac = new AbortController();
    bgAbort.current = ac;
    setRemovingBg(key);
    setBgStatus('Starting background removal…');
    try {
      const { canvas, removed, alreadyTransparent } = await removeBackgroundToCanvas(item.source, {
        signal: ac.signal,
        onProgress: (label, percent) => setBgStatus(`${label} ${percent}%`),
        feather: item.edit?.feather ?? 4,
      });
      const blob = await toPng(canvas); // keep transparency; server stores PNG
      patch(key, { source: canvas, blob, edit: { ...item.edit, background: PASSPORT_TRANSPARENT_BG } });
      setBgStatus(alreadyTransparent ? 'Transparent PNG already detected.' : removed ? 'Background removed (transparent PNG).' : 'Could not remove background — original kept.');
    } catch (e) {
      setBgStatus('');
      setError('Background removal failed. You can keep the original photo. ' + (e as Error).message);
    } finally {
      if (bgAbort.current === ac) bgAbort.current = null;
      setRemovingBg(null);
    }
  };

  const setPassportBg = (key: string, color: string) => {
    const all: Item[] = [...passports, ...intlPassports];
    if (sides.front) all.push(sides.front);
    if (sides.back) all.push(sides.back);
    const item = all.find((i) => i.key === key);
    if (!item || !item.edit) return;
    patch(key, { edit: { ...item.edit, background: color } });
  };

  const setPassportCopies = (key: string, n: number) => {
    patch(key, { copies: Math.max(1, Math.min(LIMITS.maxCopies, n)) });
  };

  const send = async () => {
    setError('');
    setSending({ done: 0, total: entries.length });
    try {
      const backend = await getBackend();
      const pages: NewPage[] = entries.map(({ role, item }) => ({
        role,
        name: item.name.slice(0, 80),
        blob: item.blob,
        edit: item.edit,
        copies: item.copies,
      }));
      const t = await backend.submit(
        {
          id: orderId.current, customerName: name.trim(), phoneLast4: phone, jobType: job,
          paperSize, copies, colorMode: color, pages,
        },
        (done, total) => setSending({ done, total }),
      );
      try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ day: dhakaDay(), token: t })); } catch { /* private mode */ }
      setToken(t);
      window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      setError('পাঠানো যায়নি। ইন্টারনেট দেখে আবার চাপুন। Could not send. Check your internet and tap Send again. ' + ((e as Error).message ? `(${(e as Error).message})` : ''));
    } finally {
      setSending(null);
    }
  };

  const reset = () => {
    setSides({ front: null, back: null }); setDocs([]); setPassports([]); setIntlPassports([]);
    setName(''); setPhone(''); setCopies(1); setColor('color'); setPaperSize('A4'); setSpread(false);
    setPrevious(token); setToken(null); changed();
  };

  const header = (
    <header className="bg-emerald-800 px-4 py-4 text-center text-white">
      <h1 className="text-xl font-bold">{SHOP.nameBn}</h1>
      <p className="text-sm opacity-85">{SHOP.nameEn}</p>
    </header>
  );

  // Same shared renderer as the /admin Settings preview — identical wrapper + CSS.
  const notice = settings.noticeActive
    ? <CustomerNotice html={settings.notice} className="mx-4 mt-3" />
    : null;

  if (token !== null) {
    return (
      <div className="mx-auto min-h-screen max-w-md">
        {header}
        {notice}
        <main className="p-4">
          <div className="card py-10 text-center">
            <CircleCheck className="mx-auto text-emerald-600" size={64} />
            <h2 className="mt-3 text-xl font-bold">পাঠানো হয়েছে!</h2>
            <p className="text-slate-600">Sent to the counter PC</p>
            <p className="mt-6 text-sm font-semibold text-slate-500">আপনার টোকেন নম্বর / Your Queue Token</p>
            <p className="text-7xl font-bold text-emerald-700" data-testid="token">{formatToken(token)}</p>
            <p className="mt-4">কাউন্টারে এই নম্বরটি বলুন।<br /><span className="text-sm text-slate-600">Tell this number at the counter.</span></p>
          </div>
          <button className="btn-ghost mt-4 w-full" onClick={reset}>আরেকটি পাঠান / Send another</button>
        </main>
      </div>
    );
  }

  const itemCard = (item: Item, title: string, onRemove: () => void, kind: JobType) => (
    <div className="space-y-3">
      {item.source && item.edit ? (
        <>
          <PagePreview source={item.source} edit={item.edit} kind={kind} />
          {!item.detected && kind !== 'passport_photo' && kind !== 'international_passport' && (
            <p className="flex gap-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-800">
              <TriangleAlert size={18} className="shrink-0" />
              <span>কার্ডের কোণা নিজে ঠিক করুন। Edges were not found automatically, please adjust the corners.</span>
            </p>
          )}
          <label className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2">
            <span className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} /> পরিষ্কার স্ক্যান / Auto Enhance</span>
            <input type="checkbox" className="h-6 w-6 accent-emerald-700" checked={item.edit.enhance}
              onChange={(e) => patch(item.key, { edit: { ...item.edit!, enhance: e.target.checked } })} />
          </label>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button className="btn-ghost !px-2" onClick={() => setEditing(item.key)}><Crop size={16} /> কোণা ঠিক করুন<br />Adjust Corners</button>
            {kind === 'id_card' ? (
              <button className={item.approved ? 'btn bg-emerald-100 !px-2 text-emerald-800' : 'btn-primary !px-2'} onClick={() => patch(item.key, { approved: true })}>
                <CircleCheck size={16} /> {item.approved ? 'নেওয়া হয়েছে' : <>ঠিক আছে<br />Looks Good</>}
              </button>
            ) : (
              <button className="btn-danger !px-2" onClick={onRemove}><Trash2 size={16} /> বাদ দিন / Remove</button>
            )}
          </div>
          {kind === 'id_card' && (
            <button className="w-full py-1 text-sm text-slate-500 underline" onClick={onRemove}>আবার ছবি তুলুন / Retake {title}</button>
          )}
        </>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-100 p-3">
          <span className="flex min-w-0 items-center gap-2"><FileText className="shrink-0" /><span className="truncate">{item.name}</span></span>
          <button className="btn-danger !px-3" onClick={onRemove} aria-label="Remove"><Trash2 size={16} /></button>
        </div>
      )}
    </div>
  );

  const current = entries.find((e) => e.item.key === editing)?.item;
  const busy = working !== null || sending !== null || removingBg !== null;
  const spinner = (
    <p className="flex items-center justify-center gap-2 rounded-xl bg-emerald-50 py-6 font-semibold text-emerald-800">
      <LoaderCircle className="animate-spin" /> ছবি ঠিক করা হচ্ছে… Processing…
    </p>
  );

  return (
    <div className="mx-auto min-h-screen max-w-md pb-44">
      {header}
      {notice}
      <main className="space-y-4 p-4">
        {previous !== null && <p className="rounded-xl bg-emerald-100 p-2 text-center text-sm">আপনার আগের টোকেন / Your last token: <b>{formatToken(previous)}</b></p>}

        <fieldset disabled={busy} className="grid grid-cols-3 gap-2">
          <legend className="mb-2 font-bold">কী প্রিন্ট করবেন? / Job Type</legend>
          {JOB_TYPES.map((value) => {
            const Icon = value === 'id_card' ? CreditCard : value === 'document' ? FileText : value === 'passport_photo' ? UserSquare2 : User;
            return (
              <button key={value} type="button" aria-pressed={job === value} onClick={() => { setJob(value); changed(); }}
                className={`rounded-2xl border-2 p-3 text-center ${job === value ? 'border-emerald-700 bg-emerald-50' : 'border-slate-200 bg-white'}`}>
                <Icon className="mx-auto mb-1 text-emerald-700" />
                <span className="block text-xs font-semibold leading-tight">{JOB_LABEL_BN[value]}</span>
                <span className="block text-[10px] text-slate-500">{JOB_LABEL_EN[value]}</span>
              </button>
            );
          })}
        </fieldset>

        {job === 'id_card' ? (
          <>
            <p className="text-sm text-slate-600">টিপস: কার্ডটি গাঢ় রঙের জায়গায় রেখে, চার কোণা দেখা যায় এমনভাবে তুলুন।<br />Tip: place the card on a dark surface with all 4 corners visible.</p>
            <p className="text-sm text-slate-600">একটার ওপর আরেকটি ছবি বেছে নিন: ১ম ছবি = সামনের অংশ, ২য় ছবি = পেছনের অংশ।<br />Pick 2 photos: 1st = Front Side, 2nd = Back Side.</p>
            {working === 'front' || working === 'back' ? spinner : null}
            <section className="card space-y-4">
              <h2 className="mb-3 font-bold">১. সামনের অংশ <span className="text-sm font-normal text-slate-500">(Front Side)</span></h2>
              {sides.front ? itemCard(sides.front, 'Front', () => { changed(); setSides((v) => ({ ...v, front: null })); }, 'id_card')
                : <UploadSlot disabled={busy} multiple accept="image/*" onFiles={(f) => addFiles(f, 'front')} />}
            </section>
            <section className="card space-y-4 mt-3">
              <h2 className="mb-3 font-bold">২. পেছনের অংশ <span className="text-sm font-normal text-slate-500">(Back Side)</span></h2>
              {sides.back ? itemCard(sides.back, 'Back', () => { changed(); setSides((v) => ({ ...v, back: null })); }, 'id_card')
                : <UploadSlot disabled={busy} multiple accept="image/*" onFiles={(f) => addFiles(f, 'back')} />}
            </section>
          </>
        ) : isPassport ? (
          <section className="card space-y-4" data-testid="passport">
            <h2 className="font-bold">পাসপোর্ট সাইজ ছবি <span className="text-sm font-normal text-slate-500">(Passport 40×50mm · 4:5)</span></h2>
            <p className="text-sm text-slate-600">একাধিক ছবি একসাথে আপলোড করতে পারেন। প্রতিটির আলাদা কপি সেট করে নিবেন।<br />Upload multiple photos at once. Set copies per photo.</p>
            {working === 'page' ? spinner : null}
            {passports.length === 0 ? (
              <UploadSlot disabled={busy} multiple accept="image/*" onFiles={(f) => addFiles(f, 'page')} />
            ) : null}
            <div className="space-y-3">
              {passports.map((p, i) => (
                <div key={p.key} className="border border-slate-200 rounded-xl p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm">ছবি {i + 1}</span>
                    <button className="btn-danger !px-3" onClick={() => { changed(); setPassports((d) => d.filter((x) => x.key !== p.key)); }} aria-label="Remove"><Trash2 size={16} /></button>
                  </div>
                  {itemCard(p, '', () => { changed(); setPassports((d) => d.filter((x) => x.key !== p.key)); }, 'passport_photo')}
                  <div className="flex items-center gap-2 pt-2">
                    <span className="text-xs font-semibold text-slate-600">কপি / Copies</span>
                    <button className="btn-ghost !px-3" disabled={(p.copies ?? 1) <= 1} onClick={() => setPassportCopies(p.key, (p.copies ?? 1) - 1)}><Minus size={14} /></button>
                    <output className="w-8 text-center text-sm font-bold">{p.copies ?? 1}</output>
                    <button className="btn-ghost !px-3" disabled={(p.copies ?? 1) >= LIMITS.maxCopies} onClick={() => setPassportCopies(p.key, (p.copies ?? 1) + 1)}><Plus size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
            {passports.length < LIMITS.maxPages && (
              <UploadSlot disabled={busy} multiple accept="image/*" onFiles={(f) => addFiles(f, 'page')} />
            )}
          </section>
        ) : isIntl ? (
          <section className="card space-y-4" data-testid="international-passport">
            <h2 className="font-bold">ইন্টারন্যাশনাল পাসপোর্ট <span className="text-sm font-normal text-slate-500">(International Passport ID-3)</span></h2>
            <p className="text-sm text-slate-600">পাসপোর্টের একক পাতা (১২৫×৮৮মিম) বা ওপেন স্প্রেড (১২৫×১৭৬মিম)। স্বয়ংক্রিয় ক্রপ + কোণা ঠিক করুন।<br />Single page (125×88mm) or open spread (125×176mm). Auto-crop + corner adjust.</p>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={spread} onChange={(e) => { setSpread(e.target.checked); changed(); }} />
                ওপেন স্প্রেড (দ্বি-পাতা) / Open spread (2-page)
              </label>
            </div>
            {working === 'page' ? spinner : null}
            <div className="space-y-3">
              {intlPassports.map((p, i) => (
                <div key={p.key} className="border border-slate-200 rounded-xl p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm">পাতা {i + 1}</span>
                    <button className="btn-danger !px-3" onClick={() => { changed(); setIntlPassports((d) => d.filter((x) => x.key !== p.key)); }} aria-label="Remove"><Trash2 size={16} /></button>
                  </div>
                  {itemCard(p, '', () => { changed(); setIntlPassports((d) => d.filter((x) => x.key !== p.key)); }, 'international_passport')}
                </div>
              ))}
            </div>
            {intlPassports.length < LIMITS.maxPages && (
              <UploadSlot disabled={busy} multiple accept="image/*" onFiles={(f) => addFiles(f, 'page')} />
            )}
          </section>
        ) : (
          <section className="card space-y-4" data-testid="documents">
            <h2 className="font-bold">ফাইল / ছবি দিন <span className="text-sm text-slate-500">(Photos or PDF)</span></h2>
            {docs.map((d, i) => (
              <div key={d.key} className="border-b border-slate-200 pb-4">
                <p className="mb-2 text-sm font-semibold text-slate-600">#{i + 1}</p>
                {itemCard(d, '', () => { changed(); setDocs((v) => v.filter((x) => x.key !== d.key)); }, 'document')}
              </div>
            ))}
            {working === 'page' ? spinner : <UploadSlot multiple accept="image/*,application/pdf" disabled={busy} onFiles={(f) => addFiles(f, 'page')} />}

            {/* Multi-page paper size (Feature 3) */}
            <div className="space-y-2">
              <p className="text-sm font-semibold">কাগজের আকার / Paper size</p>
              <div className="grid grid-cols-3 gap-2">
                {PAPER_SIZES.map((s) => (
                  <button key={s} type="button" className={paperSize === s ? 'btn bg-slate-900 text-white !px-2' : 'btn-ghost !px-2'}
                    onClick={() => { setPaperSize(s); changed(); }}>{s}</button>
                ))}
              </div>
              <p className="text-xs text-slate-500">A4 210×297 · A5 148×210 · Legal 216×356 mm</p>
            </div>
          </section>
        )}

        <section className="card space-y-3">
          <div className="grid grid-cols-5 gap-3">
            <label className="col-span-3 text-sm font-semibold">নাম / Name <span className="font-normal text-slate-400">(ঐচ্ছিক)</span>
              <input className="field mt-1" value={name} maxLength={60} autoComplete="name" onChange={(e) => { setName(e.target.value); changed(); }} />
            </label>
            <label className="col-span-2 text-sm font-semibold">মোবাইল শেষ ৪ সংখ্যা
              <input className="field mt-1" value={phone} inputMode="numeric" maxLength={4} placeholder="1234"
                onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '').slice(0, 4)); changed(); }} />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-semibold">কপি / Copies</span>
            <div className="flex items-center gap-3">
              <button className="btn-ghost !px-3" aria-label="Fewer copies" disabled={copies <= 1} onClick={() => { setCopies(copies - 1); changed(); }}><Minus size={18} /></button>
              <output className="w-8 text-center text-xl font-bold">{copies}</output>
              <button className="btn-ghost !px-3" aria-label="More copies" disabled={copies >= LIMITS.maxCopies} onClick={() => { setCopies(copies + 1); changed(); }}><Plus size={18} /></button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {([['color', 'রঙিন / Color'], ['bw', 'সাদা-কালো / B&W']] as const).map(([v, label]) => (
              <button key={v} aria-pressed={color === v} onClick={() => { setColor(v); changed(); }}
                className={color === v ? 'btn bg-slate-900 text-white' : 'btn-ghost'}>{label}</button>
            ))}
          </div>
        </section>
        <p className="text-center text-xs text-slate-500">আপনার ফাইল শুধু প্রিন্টের জন্য ব্যবহার হবে এবং পরে মুছে ফেলা হবে।<br />Your files are used only for printing and are deleted afterwards.</p>
      </main>

      <footer className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-md">
          {removingBg && <p className="mb-2 text-xs font-semibold text-emerald-800" role="status">{bgStatus || 'Processing…'}</p>}
          {error && <p role="alert" className="mb-2 text-sm font-semibold text-red-700">{error}</p>}
          <button className="btn-primary w-full py-3 text-lg" disabled={!ready || busy} onClick={send}>
            {sending
              ? <><LoaderCircle className="animate-spin" /> পাঠানো হচ্ছে… {sending.done}/{sending.total}</>
              : <><Send size={20} /> প্রিন্টের জন্য পাঠান</>}
          </button>
          <p className="mt-1 text-center text-xs text-slate-500">
            {ready || sending ? 'Send to Counter PC' : job === 'id_card' ? 'দুই ছবি বেছে নিন এবং "ঠিক আছে" চাপুন · Select both photos and tap Looks Good' : 'অন্তত একটি ফাইল দিন · Add at least one file'}
          </p>
        </div>
      </footer>

      {current?.source && current.edit && (
        job === 'passport_photo'
          ? <PassportCropper source={current.source} edit={current.edit} title="Passport crop (locked 4:5)"
              onCancel={() => setEditing(null)}
              onSave={(edit) => { patch(current.key, { edit, detected: true, approved: true }); setEditing(null); }} />
          : job === 'international_passport'
            ? <CornerEditor source={current.source} edit={current.edit} kind='international_passport' title={`ইন্টারন্যাশনাল পাসপোর্ট ${spread ? 'স্প্রেড' : 'পাতা'}`}
                onCancel={() => setEditing(null)}
                onSave={(edit) => { patch(current.key, { edit, detected: true, approved: true }); setEditing(null); }} />
            : <CornerEditor source={current.source} edit={current.edit} kind={job} title="কোণা ঠিক করুন / Adjust Corners"
                onCancel={() => setEditing(null)}
                onSave={(edit) => { patch(current.key, { edit, detected: true, approved: job !== 'id_card' }); setEditing(null); }} />
      )}
    </div>
  );
}
