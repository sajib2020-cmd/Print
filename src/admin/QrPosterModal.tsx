import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { CLOUD_ENABLED, PUBLIC_UPLOAD_URL, SHOP } from '../config';
import { qrPath } from '../lib/qr';
import Modal from '../components/Modal';

function Poster({ url }: { url: string }) {
  const qr = qrPath(url);
  return (
    <div className="sheet" style={{ textAlign: 'center', padding: '18mm 15mm', boxSizing: 'border-box' }}>
      <div style={{ border: '1.2mm solid #065f46', borderRadius: '8mm', height: '100%', padding: '12mm 8mm', boxSizing: 'border-box' }}>
        <div style={{ fontSize: '27pt', fontWeight: 700, color: '#065f46', lineHeight: 1.35 }}>{SHOP.nameBn}</div>
        <div style={{ fontSize: '17pt', fontWeight: 600 }}>{SHOP.nameEn}</div>
        <div style={{ fontSize: '23pt', fontWeight: 700, marginTop: '9mm' }}>মোবাইলে স্ক্যান করুন</div>
        <div style={{ fontSize: '14pt' }}>Scan with your phone camera to send files for printing</div>
        <svg viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" style={{ width: '112mm', height: '112mm', margin: '5mm auto', display: 'block' }}>
          <rect width={qr.size} height={qr.size} fill="#fff" />
          <path d={qr.d} fill="#000" />
        </svg>
        <div style={{ fontSize: '15pt', lineHeight: 1.7 }}>
          ১. QR কোড স্ক্যান করুন &nbsp; ২. ছবি তুলুন &nbsp; ৩. পাঠান<br />
          <b>টোকেন নম্বর কাউন্টারে বলুন</b>
        </div>
        <div style={{ fontSize: '11pt', marginTop: '6mm', wordBreak: 'break-all' }}>{url}</div>
        {SHOP.phone && <div style={{ fontSize: '14pt', fontWeight: 700, marginTop: '2mm' }}>{SHOP.phone}</div>}
      </div>
    </div>
  );
}

export default function QrPosterModal({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState(PUBLIC_UPLOAD_URL || `${location.origin}/upload`);
  const problem = useMemo(() => {
    try { new URL(url); qrPath(url); } catch { return 'Enter a full web address (shorter than about 200 characters), e.g. https://your-site.vercel.app/upload'; }
    return '';
  }, [url]);
  const local = /\/\/(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.)/.test(url);

  return (
    <>
      <Modal onClose={onClose} label="Counter QR poster">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">Counter QR Poster</h2>
          <button className="btn-ghost !px-3" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <label className="text-sm font-semibold">Upload page address
          <input className="field mt-1" value={url} onChange={(e) => setUrl(e.target.value.trim())} />
        </label>
        {problem && <p className="mt-2 text-sm text-red-700">{problem}</p>}
        {!problem && (local || !CLOUD_ENABLED) && (
          <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-800">
            Do not laminate this yet. {local ? 'This address only works on your own network. ' : ''}{!CLOUD_ENABLED ? 'Demo mode: uploads from a phone will not reach this PC.' : ''}
          </p>
        )}
        {!problem && (
          <div className="mx-auto mt-3 overflow-hidden ring-1 ring-slate-300" data-testid="poster-preview" style={{ width: 318, height: 449 }}>
            <div style={{ transform: 'scale(0.4)', transformOrigin: 'top left', width: '210mm' }}><Poster url={url} /></div>
          </div>
        )}
        <button className="btn-primary mt-3 w-full" disabled={Boolean(problem)} onClick={() => window.print()}><Printer size={18} /> Print poster (A4)</button>
      </Modal>
      {!problem && createPortal(<div className="print-root"><Poster url={url} /></div>, document.body)}
    </>
  );
}
