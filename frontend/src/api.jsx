import { useEffect, useRef, useState } from 'react';
import { ImageOff, X } from 'lucide-react';
import { io } from 'socket.io-client';

// ---- session: the short-lived access token lives in memory only; the refresh token is an httpOnly cookie managed by the server ----
let token = null;
export const tok = () => token;
export const setTok = t => { token = t; };
let refreshing = null;
export function refreshSession() {
  if (!refreshing) refreshing = fetch('/api/auth/refresh', { method: 'POST' }).then(async r => { if (!r.ok) throw new Error('expired'); const d = await r.json(); token = d.token; return d; }).finally(() => { refreshing = null; });
  return refreshing;
}
async function send(path, method, body, opts) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData; // multipart: let the browser set the boundary
  const headers = { ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(opts.headers || {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  try { return await fetch('/api' + path, { method, headers, signal: opts.signal, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Cannot reach the server. Check your connection and that the backend is running.'); }
}
async function req(path, method = 'GET', body, opts = {}) {
  let res = await send(path, method, body, opts);
  if (res.status === 401 && !path.startsWith('/auth/')) { // access token expired: refresh once, then repeat the request
    try { await refreshSession(); res = await send(path, method, body, opts); }
    catch { token = null; window.dispatchEvent(new Event('dmwps:expired')); throw new Error('Session expired. Please sign in again.'); }
  }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(d.message || `Request failed (${res.status})`), { status: res.status, code: d.code, data: d });
  return d;
}
export const api = {
  get: (p, o) => req(p, 'GET', undefined, o), post: (p, b, o) => req(p, 'POST', b, o), patch: (p, b) => req(p, 'PATCH', b), put: (p, b) => req(p, 'PUT', b),
  postForm: (p, fd, o) => req(p, 'POST', fd, o), del: p => req(p, 'DELETE'),
  async download(path, filename) { // authenticated file download (the Authorization header cannot be sent by a plain link)
    let res = await send(path, 'GET', undefined, {}); if (res.status === 401) { await refreshSession(); res = await send(path, 'GET', undefined, {}); }
    if (!res.ok) throw new Error('Download failed'); const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: filename }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
// one random key per user action: if the browser retries the request the server does not apply it twice
export const idemKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

// ---- server configuration (SLA targets, poll interval, policy) ----
export const CONFIG = { pollMs: 10000, policy: { allowResubmission: true, appealsEnabled: false, reopenWindowDays: 14 } };
export const loadConfig = () => fetch('/api/config').then(r => r.json()).then(c => { Object.assign(CONFIG, { pollMs: c.pollMs || 10000, policy: c.policy || CONFIG.policy }); if (c.sla) Object.assign(SLA_HOURS, c.sla); return c; }).catch(() => CONFIG);

// ---- real-time: Socket.IO with automatic reconnection. The server decides which rooms the user may join. ----
let sock = null;
export function getSocket() {
  if (!sock) {
    sock = io({ autoConnect: false, auth: cb => cb({ token }), reconnectionDelayMax: 10000 });
    sock.on('disconnect', reason => { if (reason === 'io server disconnect') refreshSession().catch(() => {}).finally(() => sock && sock.connect()); }); // the server drops sockets when their token expires; socket.io does not reconnect those on its own
    sock.on('connect_error', async err => { if (err && err.message === 'unauthorized') { try { await refreshSession(); } catch { /* session over */ } } }); // next automatic retry uses the fresh token
  }
  return sock;
}
export const closeSocket = () => { if (sock) { sock.disconnect(); sock = null; } };
/* useRealtime(events, onSync, pollMs): subscribes to socket events; calls onSync() on every (re)connect to reconcile with the database,
   and polls every pollMs (0 = never) ONLY while the socket is down, so updates still arrive if real-time delivery is unavailable. Returns { connected }. */
export function useRealtime(events, onSync, pollMs = CONFIG.pollMs) {
  const ev = useRef(events), sync = useRef(onSync), [connected, setConnected] = useState(false);
  ev.current = events; sync.current = onSync;
  useEffect(() => {
    const s = getSocket(), handlers = Object.keys(ev.current || {}).map(k => [k, (...a) => ev.current[k] && ev.current[k](...a)]);
    const up = () => { setConnected(true); sync.current && sync.current(); }, down = () => setConnected(false);
    s.on('connect', up); s.on('disconnect', down); handlers.forEach(([k, f]) => s.on(k, f));
    if (!s.connected) s.connect(); else setConnected(true);
    return () => { s.off('connect', up); s.off('disconnect', down); handlers.forEach(([k, f]) => s.off(k, f)); };
  }, []);
  useEffect(() => { if (connected || !pollMs) return; const id = setInterval(() => !document.hidden && sync.current && sync.current(), pollMs); return () => clearInterval(id); }, [connected, pollMs]);
  return { connected };
}

export const COLORS = { Critical: '#ef4444', High: '#f97316', Medium: '#eab308', Low: '#22c55e' };
export const Badge = ({ level }) => <span className="px-2 py-0.5 rounded-full text-xs font-bold text-slate-900" style={{ background: COLORS[level] }}>{level}</span>;

// Cloudinary serves resized copies when transformations are inserted into the URL (other hosts are used as-is).
export const thumbUrl = (u, w = 160, h = 120) => u && u.includes('res.cloudinary.com') && u.includes('/image/upload/')
  ? u.replace('/image/upload/', `/image/upload/c_fill,w_${w},h_${h},q_auto,f_auto/`) : u;

// Complaint photo: thumbnail (or large preview with big) that opens a full-size viewer; handles loading, errors and "no photo".
export function Photo({ url, big = false, alt = 'Complaint photo' }) {
  const [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false), [open, setOpen] = useState(false);
  useEffect(() => { setLoaded(false); setFailed(false); }, [url]);
  useEffect(() => { if (!open) return; const h = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }; window.addEventListener('keydown', h, true); return () => window.removeEventListener('keydown', h, true); }, [open]);
  const box = big ? 'w-full h-56 md:h-64' : 'w-20 h-14';
  if (!url || failed) return (
    <div className={`${box} rounded-lg bg-white/5 grid place-items-center text-slate-400 text-[11px] text-center`} title={failed ? 'The image could not be loaded' : undefined}>
      <span className="flex flex-col items-center gap-1"><ImageOff size={big ? 18 : 14} />{failed ? 'Image unavailable' : 'No photo'}</span></div>);
  return (<>
    <button type="button" className={`${box} rounded-lg overflow-hidden relative bg-white/5 block`} onClick={e => { e.stopPropagation(); setOpen(true); }} aria-label="View photo full size">
      {!loaded && <span className="absolute inset-0 grid place-items-center text-[11px] text-slate-400 animate-pulse">Loading…</span>}
      <img src={thumbUrl(url, big ? 640 : 160, big ? 400 : 112)} alt={alt} loading="lazy" className={`w-full h-full object-cover transition-opacity ${loaded ? 'opacity-100' : 'opacity-0'}`}
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
    </button>
    {open && <div className="fixed inset-0 z-[1100] bg-black/85 grid place-items-center p-4" onClick={e => { e.stopPropagation(); setOpen(false); }}>
      <button className="btn absolute top-4 right-4" aria-label="Close photo"><X size={16} /></button>
      <img src={url} alt={alt} className="max-w-full max-h-[90vh] rounded-xl object-contain" onClick={e => e.stopPropagation()} />
    </div>}
  </>);
}

// ---- SLA: same targets the backend recommends (analysis.js). Clock starts when the complaint was reported. ----
export const SLA_HOURS = { Critical: 4, High: 24, Medium: 72, Low: 168 };
export const fmtDur = ms => { const m = Math.round(Math.abs(ms) / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`; };
export function slaInfo(c) {   // uses the stored expected-by date (dueAt) when there is one; older complaints fall back to createdAt + target
  if (!c?.prediction || ['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn', 'Info Requested'].includes(c.status)) return null;
  const left = (c.dueAt ? new Date(c.dueAt).getTime() : new Date(c.createdAt).getTime() + (SLA_HOURS[c.prediction.priorityLevel] || 72) * 3600000) - Date.now();
  return { overdue: left < 0, text: left < 0 ? `Overdue ${fmtDur(left)}` : `Due in ${fmtDur(left)}`, soon: left >= 0 && left < 3600000 };
}
export const SlaChip = ({ c }) => { const s = slaInfo(c); return s ? <span className={`text-[11px] rounded px-1.5 py-0.5 ${s.overdue ? 'bg-red-500/25 text-red-300' : s.soon ? 'bg-orange-500/25 text-orange-300' : 'bg-white/10 text-slate-300'}`}>{s.text}</span> : null; };
