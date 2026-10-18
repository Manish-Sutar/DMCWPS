import React from 'react';
// Reports browser errors to the server's error hook (POST /api/client-errors, rate-limited, no personal data) and shows a friendly page instead of a blank screen.
export const reportClientError = (e, extra = {}) => {
  try { const body = JSON.stringify({ name: (e && e.name) || 'Error', message: String((e && e.message) || e).slice(0, 300), stack: String((e && e.stack) || '').slice(0, 1500), page: location.pathname, ...extra });
    navigator.sendBeacon ? navigator.sendBeacon('/api/client-errors', new Blob([body], { type: 'application/json' })) : fetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }); } catch { /* reporting must never break the page */ }
};
window.addEventListener('error', ev => reportClientError(ev.error || new Error(ev.message)));
window.addEventListener('unhandledrejection', ev => reportClientError(ev.reason instanceof Error ? ev.reason : new Error(String(ev.reason))));
export default class ErrorBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { reportClientError(error, { where: 'react' }); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="min-h-screen grid place-items-center p-6"><div className="glass max-w-md text-center space-y-3"><h1 className="text-xl font-semibold">Something went wrong</h1><p className="text-sm text-slate-300">The page hit an unexpected problem. Your complaints are safe. The team has been told automatically.</p><button className="btn-p" onClick={() => location.reload()}>Reload the page</button></div></div>;
  }
}
