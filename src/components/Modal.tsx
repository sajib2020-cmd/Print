import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export default function Modal({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2" role="dialog" aria-modal="true" aria-label={label}>
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-3 shadow-2xl">{children}</div>
    </div>,
    document.body,
  );
}
