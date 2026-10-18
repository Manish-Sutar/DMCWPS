import { useEffect, useState } from 'react';
import { X, Download, Trash2 } from 'lucide-react';
import { api } from './api';
// The privacy notice (served by the backend so the municipal body's name and contact are filled in), shown as a dialog.
export function NoticeDialog({ onClose }) {
  const [n, setN] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api.get('/privacy-notice').then(setN).catch(e => setErr(e.message)); }, []);
  return <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Privacy notice"><div className="glass max-w-2xl w-full max-h-[85vh] overflow-y-auto space-y-3">
    <div className="flex justify-between items-center"><h2 className="font-semibold text-lg">{n ? n.title : 'Privacy Notice'}</h2><button className="btn" onClick={onClose} aria-label="Close"><X size={14} /></button></div>
    {err && <p className="text-red-400 text-sm">{err}</p>}{!n && !err && <p className="text-slate-400 text-sm">Loading…</p>}
    {n && n.sections.map(s => <section key={s.h}><h3 className="text-sm font-semibold text-teal-300">{s.h}</h3>{s.p.map((t, i) => <p key={i} className="text-sm text-slate-200 mt-1">{t}</p>)}</section>)}
    {n && <p className="text-xs text-slate-500">Version {n.version}</p>}</div></div>;
}
// Existing citizens (and anyone who has not accepted the current version) must read and accept before using the portal.
export function ConsentGate({ onAccepted, onSignOut }) {
  const [read, setRead] = useState(false), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const accept = async () => { setBusy(true); setErr(''); try { const d = await api.post('/auth/consent', { accept: true }); onAccepted(d.user); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return <div className="fixed inset-0 z-40 bg-slate-950/95 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Privacy consent"><div className="glass max-w-md w-full space-y-3">
    <h2 className="font-semibold text-lg">Before you continue</h2><p className="text-sm text-slate-300">Please read how this portal uses your personal data. You can download or delete your data at any time from Settings.</p>
    <button className="btn" onClick={() => setOpen(true)}>Read the privacy notice</button>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={read} onChange={e => setRead(e.target.checked)} /> I have read the privacy notice and I agree to my data being used as described.</label>
    {err && <p className="text-sm text-red-400" role="alert">{err}</p>}
    <div className="flex gap-2"><button className="btn-p" disabled={!read || busy} onClick={accept}>{busy ? '…' : 'Agree and continue'}</button><button className="btn" onClick={onSignOut}>Sign out</button></div>
    {open && <NoticeDialog onClose={() => setOpen(false)} />}</div></div>;
}
// Settings > Privacy: notice, download my data, delete my account.
export function PrivacyPanel({ user, onDeleted }) {
  const [open, setOpen] = useState(false), [del, setDel] = useState(false), [pw, setPw] = useState(''), [confirm, setConfirm] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const [logins, setLogins] = useState(null);
  const showLogins = async () => { if (logins) return setLogins(null); try { setLogins(await api.get('/auth/login-history')); } catch (e) { setErr(e.message); } };
  const download = async () => { setErr(''); setMsg(''); try { await api.download('/auth/my-data', 'my-data.json'); setMsg('Your data was downloaded.'); } catch (e) { setErr(e.message); } };
  const remove = async e => { e.preventDefault(); setBusy(true); setErr(''); try { await api.post('/auth/delete-account', { password: pw, confirm }); onDeleted(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return <div className="space-y-3 border-t border-white/10 pt-4"><h3 className="text-sm font-semibold">Privacy</h3>
    <div className="flex flex-wrap gap-2"><button type="button" className="btn" onClick={() => setOpen(true)}>Privacy notice</button><button type="button" className="btn flex items-center gap-2" onClick={download}><Download size={14} /> Download my data</button>
      <button type="button" className="btn" onClick={showLogins}>{logins ? 'Hide recent sign-ins' : 'My recent sign-ins'}</button>
      {user.role === 'citizen' && <button type="button" className="btn flex items-center gap-2 text-red-300" onClick={() => setDel(!del)}><Trash2 size={14} /> Delete my account</button>}</div>
    {logins && <div className="text-xs space-y-1"><p className="text-slate-400">If you do not recognise a sign-in, change your password now.</p>{logins.length === 0 && <p className="text-slate-500">Nothing recorded yet.</p>}{logins.map(l => <div key={l.id} className="flex justify-between gap-2 bg-white/5 rounded px-2 py-1"><span>{new Date(l.at).toLocaleString()} · {l.success ? 'signed in' : 'failed'}{l.stage === 'otp' ? ' (code)' : ''}</span><span className="text-slate-400 truncate">{l.ip} · {String(l.userAgent || '').slice(0, 40)}</span></div>)}</div>}
    {user.consent && <p className="text-xs text-slate-500">You accepted the privacy notice (version {user.consent.version}) on {new Date(user.consent.at).toLocaleDateString()}.</p>}
    {del && <form onSubmit={remove} className="space-y-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3"><p className="text-sm">This permanently removes your account, notifications, replies and photos. Complaints you filed stay only as anonymous municipal work records, and open ones keep being handled. This cannot be undone.</p>
      <input className="inp" type="password" placeholder="Your password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /><input className="inp" placeholder='Type DELETE to confirm' value={confirm} onChange={e => setConfirm(e.target.value)} required />
      <button className="btn-p !bg-red-500 !text-white" disabled={busy || confirm !== 'DELETE'}>{busy ? '…' : 'Delete my account permanently'}</button></form>}
    {msg && <p className="text-sm text-teal-300" role="status">{msg}</p>}{err && <p className="text-sm text-red-400" role="alert">{err}</p>}{open && <NoticeDialog onClose={() => setOpen(false)} />}</div>;
}
