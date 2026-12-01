import { Component, lazy, Suspense, type ReactNode } from 'react';
import { CLOUD_ENABLED } from './config';
import UploadPage from './pages/UploadPage';

const AdminPage = lazy(() => import('./pages/AdminPage'));

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="p-8 text-center">
        <p className="mb-4 text-lg font-semibold">কিছু একটা সমস্যা হয়েছে / Something went wrong</p>
        <button className="btn-primary" onClick={() => location.reload()}>আবার চেষ্টা করুন / Reload</button>
      </div>
    );
  }
}

export default function App() {
  const isAdmin = location.pathname.replace(/\/+$/, '') === '/admin';
  return (
    <ErrorBoundary>
      {!CLOUD_ENABLED && (
        <div className="bg-amber-300 px-4 py-1.5 text-center text-xs font-semibold text-amber-950">
          DEMO MODE: files stay in this browser only. ডেমো মোড।
        </div>
      )}
      <Suspense fallback={<p className="p-8 text-center">লোড হচ্ছে… Loading…</p>}>
        {isAdmin ? <AdminPage /> : <UploadPage />}
      </Suspense>
    </ErrorBoundary>
  );
}
