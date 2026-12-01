import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bell, BellOff, CreditCard, FileText, Inbox, Lock, LogOut, QrCode } from 'lucide-react';
import { ADMIN_PIN, RETENTION_HOURS, SHOP } from '../config';
import type { Order } from '../types';
import { getBackend, type Backend } from '../lib/backend';
import { playChime, unlockAudio } from '../lib/chime';
import PrintStudio from '../admin/PrintStudio';
import QrPosterModal from '../admin/QrPosterModal';
import { jobLabel } from '../admin/Sheets';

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
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-emerald-800 px-4 py-3 text-white">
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
          <button className="btn bg-white text-emerald-900" onClick={() => setShowQr(true)}><QrCode size={18} /> Counter QR</button>
          <button className="btn bg-white/15" onClick={onLock}><Lock size={18} /> Lock</button>
          {backend.mode === 'cloud' && <button className="btn bg-white/15" onClick={onSignOut}><LogOut size={18} /> Sign out</button>}
        </div>
      </header>

      <div className="grid items-start gap-4 p-4 md:grid-cols-[19rem_1fr]">
        <nav aria-label="Queue" className="space-y-2">
          <h2 className="font-bold">Queue ({orders.length})</h2>
          {orders.length === 0 && <p className="card text-center text-slate-500"><Inbox className="mx-auto mb-2" />Waiting for customers…</p>}
          {orders.map((o) => (
            <button key={o.id} data-testid="order" onClick={() => open(o)}
              className={`w-full rounded-2xl border-2 bg-white p-3 text-left ${selected?.id === o.id ? 'border-emerald-700' : fresh.has(o.id) ? 'border-amber-400 bg-amber-50' : 'border-transparent'}`}>
              <span className="flex items-center justify-between">
                <span className="text-2xl font-bold text-emerald-700">#{o.token}</span>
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

        <main className="min-w-0">
          {selected && !gone
            ? <PrintStudio key={selected.id} order={selected} backend={backend} printEnabled={!showQr}
                onChanged={() => void refresh()} onDone={() => { setSelected(null); void refresh(); }} />
            : <p className="card py-20 text-center text-slate-500">Select an order to open the A4 Print Studio.</p>}
        </main>
      </div>

      {showQr && <QrPosterModal onClose={() => setShowQr(false)} />}
    </div>
  );
}
