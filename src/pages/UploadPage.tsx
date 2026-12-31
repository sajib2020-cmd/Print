import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Crop, CreditCard, FileText, LoaderCircle, Minus, Plus, Send, Sparkles, Trash2, TriangleAlert, UserSquare2 } from 'lucide-react';
import { LIMITS, SHOP } from '../config';
import { DEFAULT_SHOP_SETTINGS, formatToken, PAPER_SIZES, PASSPORT_BACKGROUNDS, PASSPORT_TRANSPARENT_BG, type ColorMode, type JobType, type NewPage, type PageEdit, type PageRole, type PaperSize, type ShopSettings } from '../types';
import { hasAlpha, loadImage, nextFrame, suggestQuad, toJpeg, toPng } from '../lib/imaging/canvas';
import { suggestPassport } from '../lib/imaging/face';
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
}

const TOKEN_KEY = 'sajib.lastToken';
const SIDES = [
  { role: 'front' as const, bn: 'সামনের অংশ', en: 'Front Side' },
  { role: 'back' as const, bn: 'পেছনের অংশ', en: 'Back Side' },
];

function savedToken(): number | null {
  try {
    const v = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
    return v?.day === dhakaDay() ? v.token : null;
  } catch { return null; }
}

async function prepare(file: File, job: JobType): Promise<Item> {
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
  const transparentUpload = job === 'passport_photo' && hasAlpha(source);
  const blob = transparentUpload ? await toPng(source) : await toJpeg(source);
  await nextFrame();
  const suggestion = job === 'passport_photo'
    ? await suggestPassport(source)          // face + head/shoulders + auto tilt
    : suggestQuad(source, job);
  const edit: PageEdit = {
    quad: suggestion.quad, rotation: 0,
    enhance: job === 'id_card' || job === 'passport_photo' || suggestion.detected,
    ...(job === 'passport_photo'
      ? {
          background: transparentUpload ? PASSPORT_TRANSPARENT_BG : PASSPORT_DEFAULT_BG,
          tilt: (suggestion as { tilt?: number }).tilt ?? 0,
          sourceRotation: 0,
        }
      : {}),
  };
  return { key: uuid(), name: file.name, blob, source, detected: suggestion.detected, edit, approved: job !== 'id_card' };
}

export default function UploadPage() {
  const [job, setJob] = useState<JobType>('id_card');
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [sides, setSides] = useState<{ front: Item | null; back: Item | null }>({ front: null, back: null });
  const [docs, setDocs] = useState<Item[]>([]);
  const [passport, setPassport] = useState<Item | null>(null);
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
  const [removingBg, setRemovingBg] = useState(false);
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

  const entries: { role: PageRole; item: Item }[] = job === 'id_card'
    ? SIDES.flatMap((s) => (sides[s.role] ? [{ role: s.role, item: sides[s.role]! }] : []))
    : job === 'passport_photo'
      ? (passport ? [{ role: 'page' as const, item: passport }] : [])
      : docs.map((item) => ({ role: 'page' as const, item }));
  const ready = job === 'id_card' ? Boolean(sides.front?.approved && sides.back?.approved)
    : job === 'passport_photo' ? Boolean(passport?.approved)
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
    const apply = (it: Item | null) => (it && it.key === key ? { ...it, ...p } : it);
    setSides((s) => ({ front: apply(s.front), back: apply(s.back) }));
    setDocs((d) => d.map((it) => apply(it)!));
    setPassport((it) => apply(it));
  };

  const addFiles = async (files: File[], role: PageRole) => {
    changed();
    const room = role === 'page' && job !== 'passport_photo' ? LIMITS.maxPages - docs.length : 1;
    const problems: string[] = [];
    if (files.length > room) problems.push(`সর্বোচ্চ ${LIMITS.maxPages}টি ফাইল। Maximum ${LIMITS.maxPages} files.`);
    for (const file of files.slice(0, room)) {
      setWorking(role);
      await nextFrame();
      try {
        const item = await prepare(file, job);
        if (job === 'passport_photo') setPassport(item);
        else if (role === 'page') setDocs((d) => [...d, item]);
        else setSides((s) => ({ ...s, [role]: item }));
      } catch (e) {
        problems.push((e as Error).message);
      }
    }
    setWorking(null);
    setError(problems.join(' '));
  };

  // Passport: non-blocking AI background removal (worker + timeout + abort).
  const removeBg = async () => {
    if (!passport?.source || !passport.edit) return;
    bgAbort.current?.abort();
    const ac = new AbortController();
    bgAbort.current = ac;
    setRemovingBg(true);
    setBgStatus('Starting background removal…');
    try {
      const { canvas, removed, alreadyTransparent } = await removeBackgroundToCanvas(passport.source, {
        signal: ac.signal,
        onProgress: (label, percent) => setBgStatus(`${label} ${percent}%`),
      });
      const blob = await toPng(canvas); // keep transparency; server stores PNG
      setPassport({
        ...passport, source: canvas, blob,
        edit: { ...passport.edit, background: PASSPORT_TRANSPARENT_BG },
      });
      changed();
      setBgStatus(alreadyTransparent ? 'Transparent PNG already detected.' : removed ? 'Background removed (transparent PNG).' : 'Could not remove background — original kept.');
    } catch (e) {
      setBgStatus('');
      setError('Background removal failed. You can keep the original photo. ' + (e as Error).message);
    } finally {
      if (bgAbort.current === ac) bgAbort.current = null;
      setRemovingBg(false);
    }
  };

  const setPassportBg = (color: string) => {
    if (!passport?.edit) return;
    patch(passport.key, { edit: { ...passport.edit, background: color } });
  };

  const send = async () => {
    setError('');
    setSending({ done: 0, total: entries.length });
    try {
      const backend = await getBackend();
      const pages: NewPage[] = entries.map(({ role, item }) => ({ role, name: item.name.slice(0, 80), blob: item.blob, edit: item.edit }));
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
    setSides({ front: null, back: null }); setDocs([]); setPassport(null); setName(''); setPhone(''); setCopies(1); setColor('color'); setPaperSize('A4');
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

  const itemCard = (item: Item, title: string, onRemove: () => void) => (
    <div className="space-y-3">
      {item.source && item.edit ? (
        <>
          <PagePreview source={item.source} edit={item.edit} kind={job} />
          {!item.detected && job !== 'passport_photo' && (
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
            {job === 'id_card' ? (
              <button className={item.approved ? 'btn bg-emerald-100 !px-2 text-emerald-800' : 'btn-primary !px-2'} onClick={() => patch(item.key, { approved: true })}>
                <CircleCheck size={16} /> {item.approved ? 'নেওয়া হয়েছে' : <>ঠিক আছে<br />Looks Good</>}
              </button>
            ) : (
              <button className="btn-danger !px-2" onClick={onRemove}><Trash2 size={16} /> বাদ দিন / Remove</button>
            )}
          </div>
          {job === 'id_card' && (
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
  const busy = working !== null || sending !== null || removingBg;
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
          {([
            ['id_card', CreditCard, 'আইডি কার্ড / NID', 'Front & Back'],
            ['document', FileText, 'ডকুমেন্ট / ছবি', 'Document / Photo'],
            ['passport_photo', UserSquare2, 'পাসপোর্ট সাইজ ছবি', 'Passport Photo'],
          ] as const).map(([value, Icon, bn, en]) => (
            <button key={value} type="button" aria-pressed={job === value} onClick={() => { setJob(value); changed(); }}
              className={`rounded-2xl border-2 p-3 text-center ${job === value ? 'border-emerald-700 bg-emerald-50' : 'border-slate-200 bg-white'}`}>
              <Icon className="mx-auto mb-1 text-emerald-700" />
              <span className="block text-xs font-semibold leading-tight">{bn}</span>
              <span className="block text-[10px] text-slate-500">{en}</span>
            </button>
          ))}
        </fieldset>

        {job === 'id_card' ? (
          <>
            <p className="text-sm text-slate-600">টিপস: কার্ডটি গাঢ় রঙের জায়গায় রেখে, চার কোণা দেখা যায় এমনভাবে তুলুন।<br />Tip: place the card on a dark surface with all 4 corners visible.</p>
            {SIDES.map((s, n) => (
              <section key={s.role} className="card" data-testid={`side-${s.role}`}>
                <h2 className="mb-3 font-bold">{n + 1}. {s.bn} <span className="text-sm font-normal text-slate-500">({s.en})</span></h2>
                {working === s.role ? spinner : sides[s.role]
                  ? itemCard(sides[s.role]!, s.en, () => { changed(); setSides((v) => ({ ...v, [s.role]: null })); })
                  : <UploadSlot disabled={busy} onFiles={(f) => addFiles(f, s.role)} />}
              </section>
            ))}
          </>
        ) : job === 'passport_photo' ? (
          <section className="card space-y-4" data-testid="passport">
            <h2 className="font-bold">পাসপোর্ট সাইজ ছবি <span className="text-sm font-normal text-slate-500">(Passport 40×50mm · 4:5)</span></h2>
            <p className="text-sm text-slate-600">মুখ ও কাঁধ দেখা যায়, মাথার উপরে জায়গা রেখে সোজা তাকান। স্বয়ংক্রিয় 4:5 ক্রপ + পটভূমি বদল।</p>
            {working === 'page' ? spinner : passport
              ? (
                <>
                  {itemCard(passport, '', () => { changed(); setPassport(null); })}
                  {/* Passport background removal + color (Feature 2) */}
                  <div className="space-y-2 rounded-xl bg-slate-50 p-3">
                    <button className="btn-primary w-full" disabled={removingBg} onClick={removeBg}>
                      {removingBg ? <LoaderCircle className="animate-spin" size={16} /> : <Sparkles size={16} />} Remove background (AI) / পটভূমি মুছুন
                    </button>
                    {bgStatus && <p className="text-center text-xs font-semibold text-emerald-800" role="status">{bgStatus}</p>}
                    <p className="text-xs font-semibold text-slate-500">Studio background / পটভূমির রঙ (Transparent = PNG)</p>
                    <div className="grid grid-cols-6 gap-2">
                      {PASSPORT_BACKGROUNDS.map((b) => (
                        <button key={b.id} title={b.name} aria-label={b.name} onClick={() => setPassportBg(b.color)}
                          className={`h-9 rounded-lg border-2 ${passport.edit?.background === b.color ? 'border-emerald-700' : 'border-slate-300'} ${b.color === PASSPORT_TRANSPARENT_BG ? 'bg-checker' : ''}`}
                          style={b.color === PASSPORT_TRANSPARENT_BG ? undefined : { background: b.color }} />
                      ))}
                      <label className="h-9 cursor-pointer overflow-hidden rounded-lg border-2 border-slate-300" title="Custom color">
                        <input type="color" className="h-full w-full cursor-pointer"
                          value={/^#[0-9a-f]{6}$/i.test(passport.edit?.background ?? '') ? passport.edit!.background! : '#FFFFFF'}
                          onChange={(e) => setPassportBg(e.target.value)} />
                      </label>
                    </div>
                  </div>
                </>
              )
              : <UploadSlot disabled={busy} onFiles={(f) => addFiles(f, 'page')} />}
          </section>
        ) : (
          <section className="card space-y-4" data-testid="documents">
            <h2 className="font-bold">ফাইল / ছবি দিন <span className="text-sm text-slate-500">(Photos or PDF)</span></h2>
            {docs.map((d, i) => (
              <div key={d.key} className="border-b border-slate-200 pb-4">
                <p className="mb-2 text-sm font-semibold text-slate-600">#{i + 1}</p>
                {itemCard(d, '', () => { changed(); setDocs((v) => v.filter((x) => x.key !== d.key)); })}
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
          {error && <p role="alert" className="mb-2 text-sm font-semibold text-red-700">{error}</p>}
          <button className="btn-primary w-full py-3 text-lg" disabled={!ready || busy} onClick={send}>
            {sending
              ? <><LoaderCircle className="animate-spin" /> পাঠানো হচ্ছে… {sending.done}/{sending.total}</>
              : <><Send size={20} /> প্রিন্টের জন্য পাঠান</>}
          </button>
          <p className="mt-1 text-center text-xs text-slate-500">
            {ready || sending ? 'Send to Counter PC' : job === 'id_card' ? 'দুই পাশের ছবি দিয়ে "ঠিক আছে" চাপুন · Add both sides and tap Looks Good' : 'অন্তত একটি ফাইল দিন · Add at least one file'}
          </p>
        </div>
      </footer>

      {current?.source && current.edit && (
        job === 'passport_photo'
          ? <PassportCropper source={current.source} edit={current.edit} title="Passport crop (locked 4:5)"
              onCancel={() => setEditing(null)}
              onSave={(edit) => { patch(current.key, { edit, detected: true, approved: true }); setEditing(null); }} />
          : <CornerEditor source={current.source} edit={current.edit} kind={job} title="কোণা ঠিক করুন / Adjust Corners"
              onCancel={() => setEditing(null)}
              onSave={(edit) => { patch(current.key, { edit, detected: true, approved: job !== 'id_card' }); setEditing(null); }} />
      )}
    </div>
  );
}
