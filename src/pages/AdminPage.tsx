import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bell, BellOff, CreditCard, FileText, Inbox, Lock, LogOut, QrCode, Settings } from 'lucide-react';
import { ADMIN_PIN, RETENTION_HOURS, SHOP } from '../config';
import { DEFAULT_SHOP_SETTINGS, formatToken, type Order, type ShopSettings } from '../types';
import { getBackend, type Backend } from '../lib/backend';
import { playChime, unlockAudio } from '../lib/chime';
import PrintStudio from '../admin/PrintStudio';
import QrPosterModal from '../admin/QrPosterModal';
import { jobLabel } from '../admin/Sheets';
import CustomerNotice from '../components/CustomerNotice';

const UNLOCK_KEY = 'sajib.unlocked';
const session = {
  get: () => { try { return sessionStorage.getItem(UNLOCK_KEY) === '1'; } catch { return false; } },
  set: (v: boolean) => { try { v ? sessionStorage.setItem(UNLOCK_KEY, '1') : sessionStorage.removeItem(UNLOCK_KEY); } catch { /* ignore */ } },
};

function Gate({ title, children, onSubmit }: { title: string; children: ReactNode; onSubmit: (e: FormEvent) => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={onSubmit} className="card w-full max-w-sm space-y-3 p-6 text-center">
        <Lock className="mx-auto text-emerald-700" size={36} />
        <h1 className="text-lg font-bold">{SHOP.nameEn}</h1>
        <p className="text-sm text-slate-600">{title}</p>
        {children}
      </form>
    </div>
  );
}

export default function AdminPage() {
  const [unlocked, setUnlocked] = useState(session.get);
  const [pin, setPin] = useState('');
  const [gateError, setGateError] = useState('');
  const [backend, setBackend] = useState<Backend | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!unlocked) return;
    getBackend()
      .then(async (b) => { setBackend(b); setSignedIn(await b.isSignedIn()); })
      .catch(() => setGateError('Could not connect. Reload the page.'));
  }, [unlocked]);

  if (!unlocked) {
    return (
      <Gate title="Shopkeeper PIN" onSubmit={(e) => {
        e.preventDefault();
        if (pin !== ADMIN_PIN) { setGateError('Wrong PIN'); setPin(''); return; }
        void unlockAudio();
        session.set(true); setGateError(''); setUnlocked(true);
      }}>
        <input autoFocus aria-label="PIN" type="password" inputMode="numeric" autoComplete="off" className="field text-center text-2xl tracking-widest" value={pin} onChange={(e) => setPin(e.target.value)} />
        {gateError && <p role="alert" className="text-sm font-semibold text-red-700">{gateError}</p>}
        <button className="btn-primary w-full">Open Dashboard</button>
      </Gate>
    );
  }

  if (!backend || signedIn === null) return <p className="p-8 text-center">{gateError || 'Connecting…'}</p>;

  if (!signedIn) {
    return (
      <Gate title="Sign in once with the shop admin account" onSubmit={async (e) => {
        e.preventDefault();
        setGateError('');
        try { await backend.signIn(email.trim(), password); setPassword(''); setSignedIn(true); }
        catch (err) { setGateError((err as Error).message); }
      }}>
        <input className="field" type="email" required placeholder="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="field" type="password" required placeholder="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {gateError && <p role="alert" className="text-sm font-semibold text-red-700">{gateError}</p>}
        <button className="btn-primary w-full">Sign in</button>
      </Gate>
    );
  }

  return (
    <Dashboard backend={backend}
      onLock={() => { session.set(false); setUnlocked(false); setPin(''); }}
      onSignOut={async () => { await backend.signOut(); setSignedIn(false); }} />
  );
}

function Dashboard({ backend, onLock, onSignOut }: { backend: Backend; onLock: () => void; onSignOut: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [online, setOnline] = useState(true);
  const [sound, setSound] = useState(true);
  const [audioReady, setAudioReady] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const known = useRef<Set<string> | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const list = await backend.listOrders();
      if (id !== request.current) return; // a newer request is on its way
      const arrived = known.current ? list.filter((o) => !known.current!.has(o.id)) : [];
      known.current = new Set([...(known.current ?? []), ...list.map((o) => o.id)]);
      if (arrived.length) {
        setFresh((f) => new Set([...f, ...arrived.map((o) => o.id)]));
        if (soundRef.current) playChime();
      }
      setOrders(list);
      setOnline(true);
    } catch (e) {
      console.error(e);
      setOnline(false);
    }
  }, [backend]);

  useEffect(() => {
    void refresh();
    const stop = backend.subscribe(() => void refresh());
    const wake = () => void refresh();
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { stop(); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [backend, refresh]);

  // Privacy sweep: on opening, then hourly.
  useEffect(() => {
    const sweep = () => backend.purgeOlderThan(RETENTION_HOURS).then(refresh).catch((e) => console.warn('Cleanup failed', e));
    void sweep();
    const t = setInterval(sweep, 3600_000);
    return () => clearInterval(t);
  }, [backend, refresh]);

  // Sound permission: any click or key press on the page enables it.
  useEffect(() => {
    const unlock = () => void unlockAudio().then(setAudioReady);
    unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);

  useEffect(() => {
    document.title = `${fresh.size ? `(${fresh.size}) ` : ''}Print Queue | ${SHOP.nameEn}`;
  }, [fresh]);

  const open = (o: Order) => {
    setSelected(o);
    setFresh((f) => { const n = new Set(f); n.delete(o.id); return n; });
  };
  // The open order disappeared (deleted on another screen or auto-purged).
  const gone = selected && !orders.some((o) => o.id === selected.id);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-emerald-800 px-4 py-3 text-white">
        <div>
          <h1 className="text-lg font-bold">{SHOP.nameBn}</h1>
          <p className="text-xs opacity-85">
            <span className={`mr-1 inline-block h-2 w-2 rounded-full ${online ? 'bg-lime-300' : 'bg-red-400'}`} />
            {online ? (backend.mode === 'demo' ? 'Demo queue' : 'Live') : 'Connection problem, retrying…'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn bg-white/15" onClick={() => { void unlockAudio().then((ok) => { setAudioReady(ok); if (!sound) playChime(); }); setSound(!sound); }}>
            {sound ? <Bell size={18} /> : <BellOff size={18} />} {sound ? (audioReady ? 'Sound on' : 'Click to enable sound') : 'Sound off'}
          </button>
          {/* Feature 2: jump to the customer upload view */}
          <a className="btn bg-white text-emerald-900" href="/upload" title="Open customer upload">Customer</a>
          <a className="btn bg-white/15" href="/upload" target="_blank" rel="noopener noreferrer" title="Open customer upload in a new tab">Customer ↗</a>
          <button className="btn bg-white text-emerald-900" onClick={() => setShowQr(true)}><QrCode size={18} /> Counter QR</button>
          <button className="btn bg-white/15" onClick={() => setShowSettings(true)}><Settings size={18} /> Settings</button>
          <button className="btn bg-white/15" onClick={onLock}><Lock size={18} /> Lock</button>
          {backend.mode === 'cloud' && <button className="btn bg-white/15" onClick={onSignOut}><LogOut size={18} /> Sign out</button>}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        <nav aria-label="Queue" className="w-full shrink-0 space-y-2 overflow-y-auto border-b border-slate-200 bg-slate-50 p-3 md:w-[19rem] md:border-b-0 md:border-r">
          <h2 className="font-bold">Queue ({orders.length})</h2>
          {orders.length === 0 && <p className="card text-center text-slate-500"><Inbox className="mx-auto mb-2" />Waiting for customers…</p>}
          {orders.map((o) => (
            <button key={o.id} data-testid="order" onClick={() => open(o)}
              className={`w-full rounded-2xl border-2 bg-white p-3 text-left ${selected?.id === o.id ? 'border-emerald-700' : fresh.has(o.id) ? 'border-amber-400 bg-amber-50' : 'border-transparent'}`}>
              <span className="flex items-center justify-between">
                <span className="text-2xl font-bold text-emerald-700">{formatToken(o.token)}</span>
                <span className="text-xs text-slate-500">
                  {fresh.has(o.id) && <b className="mr-2 rounded bg-amber-400 px-1.5 py-0.5 text-amber-950">NEW</b>}
                  {new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </span>
              <span className="block truncate font-semibold">{o.customerName || 'No name'}{o.phoneLast4 && ` · …${o.phoneLast4}`}</span>
              <span className="flex items-center gap-1.5 text-sm text-slate-600">
                {o.jobType === 'id_card' ? <CreditCard size={15} /> : <FileText size={15} />}{jobLabel(o)}
              </span>
              <span className="mt-1 flex gap-2 text-xs font-bold">
                <span className="rounded bg-slate-100 px-2 py-0.5">× {o.copies}</span>
                <span className={`rounded px-2 py-0.5 ${o.colorMode === 'bw' ? 'bg-slate-800 text-white' : 'bg-sky-100 text-sky-900'}`}>{o.colorMode === 'bw' ? 'B&W' : 'Color'}</span>
              </span>
            </button>
          ))}
        </nav>

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {selected && !gone
            ? <PrintStudio key={selected.id} order={selected} backend={backend} printEnabled={!showQr}
                onChanged={() => void refresh()} onDone={() => { setSelected(null); void refresh(); }} />
            : <p className="card py-20 text-center text-slate-500">Select an order to open the A4 Print Studio.</p>}
        </main>
      </div>

      {showQr && <QrPosterModal onClose={() => setShowQr(false)} />}
      {showSettings && <SettingsPanel backend={backend} onClose={() => setShowSettings(false)} />}
    </div>
  );
}

/** Shopkeeper settings: live customer notice + serial-token controls (Features 4 & 5). */
function SettingsPanel({ backend, onClose }: { backend: Backend; onClose: () => void }) {
  const [s, setS] = useState<ShopSettings>(DEFAULT_SHOP_SETTINGS);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { backend.getShopSettings().then(setS).catch((e) => setMsg((e as Error).message)); }, [backend]);

  const save = async () => {
    setBusy(true); setMsg('');
    try { await backend.saveShopSettings(s); setMsg('Saved.'); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  };

  const reset = async (dailyOnly: boolean) => {
    if (!window.confirm(`Reset serial token counter to #001${dailyOnly ? ' (today only)' : ''}? Existing orders are not changed.`)) return;
    setBusy(true); setMsg('');
    try { await backend.resetTokens(dailyOnly); setMsg('Token counter reset to #001.'); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="card w-full max-w-md space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Settings / সেটিংস</h2>
          <button className="btn-ghost !px-3" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <label className="block text-sm font-semibold">Customer Notice / বিজ্ঞপ্তি <span className="font-normal text-slate-400">(HTML allowed)</span>
          <textarea className="field mt-1 min-h-24 font-mono text-xs" maxLength={2000} value={s.notice}
            placeholder="জরুরি প্রিন্টের জন্য কাউন্টারে টোকেন নম্বর বলুন — or <b>HTML</b>, <span style=&quot;color:#D32F2F&quot;>colors</span>, <ul><li>lists</li></ul>, <a href=&quot;https://...&quot;>links</a>, <br>"
            onChange={(e) => setS({ ...s, notice: e.target.value })} />
        </label>
        {/* Live preview — EXACT same renderer/wrapper/CSS as /upload */}
        {s.notice.trim() && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Live preview</p>
            <CustomerNotice html={s.notice} />
          </div>
        )}
        <label className="flex items-center justify-between gap-2 text-sm font-semibold">Show notice under customer header / দেখান
          <input type="checkbox" className="h-6 w-6 accent-emerald-700" checked={s.noticeActive}
            onChange={(e) => setS({ ...s, noticeActive: e.target.checked })} />
        </label>
        <button className="btn-primary w-full" disabled={busy} onClick={save}>Save settings</button>

        <div className="border-t border-slate-200 pt-3 space-y-2">
          <p className="text-sm font-semibold">Serial token numbering</p>
          <label className="flex items-center justify-between gap-2 text-sm font-semibold">Reset daily (start at #001 each day)
            <input type="checkbox" className="h-6 w-6 accent-emerald-700" checked={s.dailyTokenReset}
              onChange={(e) => setS({ ...s, dailyTokenReset: e.target.checked })} />
          </label>
          <p className="text-xs text-slate-500">Tokens are strict sequential #001, #002, #003… via an atomic Supabase counter. Save above to apply the daily-reset flag.</p>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-ghost" disabled={busy} onClick={() => reset(true)}>Reset today</button>
            <button className="btn-danger" disabled={busy} onClick={() => reset(false)}>Reset counter to #001</button>
          </div>
        </div>

        {msg && <p className="text-sm text-slate-600">{msg}</p>}
      </div>
    </div>
  );
}
