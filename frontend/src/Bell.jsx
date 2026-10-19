import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell as BellIcon, CheckCheck } from 'lucide-react';
import { api, useRealtime } from './api';
import { useT } from './i18n';
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(d).toLocaleDateString(); };
// Notification bell: unread badge, history, mark-as-read. Real-time over the socket; reconciles from the database on every (re)connect.
export default function Bell({ onOpen }) {
  const { t } = useT(), [open, setOpen] = useState(false), [items, setItems] = useState([]), [unread, setUnread] = useState(0), [page, setPage] = useState(1), [pages, setPages] = useState(1), [toast, setToast] = useState(null), box = useRef();
  const load = useCallback((p = 1) => api.get(`/notifications?page=${p}&limit=15`).then(d => { setItems(prev => (p === 1 ? d.items : [...prev, ...d.items.filter(n => !prev.some(x => x.id === n.id))])); setUnread(d.unread); setPage(d.page); setPages(d.pages); }).catch(() => {}), []);
  const { connected } = useRealtime({
    'notification:new': n => { // de-duplicated by notification id, so a replayed event can never show twice
      setItems(prev => (prev.some(x => x.id === n.id) ? prev : [{ id: n.id, complaintId: n.complaintId, eventId: n.eventId, referenceNo: n.referenceNo, type: n.type, title: n.title, body: n.body, createdAt: n.at, read: false }, ...prev]));
      setUnread(u => u + 1); setToast(n); setTimeout(() => setToast(x => (x && x.id === n.id ? null : x)), 7000);
    },
  }, () => load(1));
  useEffect(() => { load(1); }, [load]);
  useEffect(() => { const h = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const read = async n => { if (!n.read) { setItems(p => p.map(x => (x.id === n.id ? { ...x, read: true } : x))); setUnread(u => Math.max(0, u - 1)); api.post('/notifications/read', { ids: [n.id] }).catch(() => {}); } if (n.complaintId) { onOpen(n.complaintId); setOpen(false); } };
  const readAll = () => api.post('/notifications/read', { all: true }).then(() => { setItems(p => p.map(x => ({ ...x, read: true }))); setUnread(0); }).catch(() => {});
  return (
    <div className="relative" ref={box}>
      <button className="btn relative" onClick={() => setOpen(o => !o)} aria-label={`${t('notifications')}${unread ? `, ${unread} unread` : ''}`} aria-expanded={open}>
        <BellIcon size={16} />{unread > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-[11px] font-bold grid place-items-center">{unread > 99 ? '99+' : unread}</span>}</button>
      {open && <div className="fixed left-3 right-3 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[380px] max-h-[75vh] overflow-y-auto bg-slate-900 border border-white/10 rounded-xl shadow-2xl z-[900]">
        <div className="flex items-center justify-between px-3 py-2 border-b border-white/10"><b className="text-sm">{t('notifications')}</b>
          <span className="flex items-center gap-3 text-xs text-slate-400">{connected ? t('live') : t('offlineMode')}<button className="text-teal-300 flex items-center gap-1 disabled:text-slate-500" disabled={!unread} onClick={readAll}><CheckCheck size={12} /> {t('markAllRead')}</button></span></div>
        <ul className="max-h-96 overflow-y-auto">{items.map(n => <li key={n.id}><button className={`w-full text-left px-3 py-2.5 border-b border-white/5 hover:bg-white/5 ${n.read ? '' : 'bg-teal-400/10'}`} onClick={() => read(n)}>
          <div className="flex items-start gap-2">{!n.read && <span className="w-2 h-2 rounded-full bg-teal-300 mt-1.5 shrink-0" aria-label="unread" />}<div className="min-w-0"><div className="text-sm font-medium">{n.title}</div><div className="text-xs text-slate-300 line-clamp-2">{n.body}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{n.referenceNo} · {ago(n.createdAt)}</div></div></div></button></li>)}
          {!items.length && <li className="px-3 py-6 text-sm text-slate-400 text-center">{t('noNotifications')}</li>}</ul>
        {page < pages && <button className="w-full text-sm text-teal-300 py-2" onClick={() => load(page + 1)}>{t('next')}</button>}</div>}
      {toast && <button className="fixed bottom-3 left-3 right-3 sm:left-auto sm:right-4 sm:bottom-4 z-[1200] sm:max-w-sm text-left bg-slate-800 border border-teal-400/40 rounded-xl px-4 py-3 shadow-xl text-sm" onClick={() => { onOpen(toast.complaintId); setToast(null); }} role="status">
        <b>{toast.title}</b><div className="text-slate-300">{toast.body}</div><div className="text-xs text-slate-500 mt-1">{toast.referenceNo}</div></button>}
    </div>
  );
}
