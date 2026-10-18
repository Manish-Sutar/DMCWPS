import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
const when = d => (d ? new Date(d).toLocaleString() : '-');
const Kpi = ({ label, value, sub }) => <div className="bg-white/5 rounded-xl p-3"><div className="text-xs text-slate-400">{label}</div><div className="text-2xl font-semibold">{value}</div>{sub && <div className="text-xs text-slate-500">{sub}</div>}</div>;

// Appeals after a Poor rating: the admin upholds the closure or reopens the complaint (a decision note is required and is shown to the citizen).
export function Appeals({ onOpen }) {
  const [status, setStatus] = useState('Submitted'), [d, setD] = useState({ items: [], total: 0, open: 0 }), [err, setErr] = useState(''), [msg, setMsg] = useState('');
  const load = useCallback(() => api.get(`/admin/appeals?status=${status}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message)), [status]);
  useEffect(() => { load(); }, [load]);
  const decide = async (a, action) => {
    const note = window.prompt(action === 'reopen' ? 'Reopen this complaint. Reason (at least 10 characters, shown to the citizen):' : 'Uphold the closure. Decision note (at least 10 characters, shown to the citizen):', ''); if (note === null) return;
    setErr(''); setMsg(''); try { await api.post(`/complaints/${a.complaintId}/actions/${action === 'reopen' ? 'reopen' : 'uphold_appeal'}`, action === 'reopen' ? { reason: note } : { note }); setMsg(action === 'reopen' ? 'Complaint reopened; the appeal is marked Reopened.' : 'Closure upheld; the citizen has been told.'); load(); } catch (x) { setErr(x.message); }
  };
  return <div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><b className="text-sm">Appeals</b><span className="text-xs text-slate-400">{d.open} waiting for a decision</span>
    <select className="inp !w-auto ml-auto" value={status} onChange={e => setStatus(e.target.value)} aria-label="Appeal status">{['Submitted', 'Upheld', 'Reopened', ''].map(x => <option key={x} value={x}>{x || 'All'}</option>)}</select></div>
    <p className="text-xs text-slate-500">A citizen can appeal once, after a Poor rating (1 or 2 stars) on a closed complaint. You either <b>uphold</b> the closure or <b>reopen</b> the complaint (the clock restarts).</p>
    {msg && <p className="text-sm text-teal-300">{msg}</p>}{err && <p className="text-sm text-red-400">{err}</p>}
    <div className="overflow-x-auto"><table className="w-full text-sm min-w-[820px]"><thead className="text-left text-slate-400"><tr><th className="p-2">Complaint</th><th>Citizen</th><th>Rating</th><th>Reason</th><th>Status</th><th></th></tr></thead>
      <tbody>{d.items.map(a => <tr key={a.id} className="border-t border-white/10 align-top"><td className="p-2"><button className="text-teal-300 underline" onClick={() => onOpen && onOpen(String(a.complaintId))}>{a.referenceNo || 'open'}</button><div className="text-xs text-slate-500">{a.workType} · {a.complaintStatus}</div></td>
        <td>{a.citizen ? <>{a.citizen.name}<div className="text-xs text-slate-500">{a.citizen.email}</div></> : <span className="text-slate-500">account removed</span>}</td><td>{'★'.repeat(a.rating || 0)}</td><td className="max-w-[320px] whitespace-pre-wrap text-xs">{a.reason}<div className="text-slate-500 mt-1">{when(a.createdAt)}</div></td>
        <td>{a.status}{a.decisionNote && <div className="text-xs text-slate-500 max-w-[220px]">{a.decisionNote}</div>}</td>
        <td className="whitespace-nowrap space-x-1">{a.status === 'Submitted' && <><button className="btn-p" onClick={() => decide(a, 'reopen')}>Reopen</button><button className="btn" onClick={() => decide(a, 'uphold')}>Uphold closure</button></>}</td></tr>)}</tbody></table>
      {!d.items.length && <p className="text-sm text-slate-400 mt-2">No appeals.</p>}</div></div>;
}

// Average resolution time, on-time %, average rating, reopen rate per officer.
export function Performance() {
  const [days, setDays] = useState(90), [d, setD] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api.get('/admin/officer-performance?days=' + days).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message)); }, [days]);
  const tone = (v, good, bad, inv) => v == null ? '' : (inv ? v <= good : v >= good) ? 'text-green-400' : (inv ? v >= bad : v <= bad) ? 'text-red-400' : 'text-orange-300';
  return <div className="space-y-3"><div className="flex items-center gap-2"><b className="text-sm">Officer performance</b><select className="inp !w-auto ml-auto" value={days} onChange={e => setDays(+e.target.value)} aria-label="Period">{[30, 90, 180, 365].map(x => <option key={x} value={x}>Last {x} days</option>)}</select></div>
    {err && <p className="text-sm text-red-400">{err}</p>}
    <div className="overflow-x-auto"><table className="w-full text-sm min-w-[760px]"><thead className="text-left text-slate-400"><tr><th className="p-2">Officer</th><th>Resolved</th><th>Avg time to resolve</th><th>On time</th><th>Avg rating</th><th>Reopen rate</th></tr></thead>
      <tbody>{(d ? d.officers : []).map(o => <tr key={o.officerId} className="border-t border-white/10"><td className="p-2">{o.name}{o.department && <span className="text-xs text-slate-500"> · {o.department}</span>}</td><td>{o.resolved}</td><td>{o.avgResolutionHours == null ? '-' : `${o.avgResolutionHours} h`}</td>
        <td className={tone(o.onTimePct, 80, 50)}>{o.onTimePct == null ? '-' : `${o.onTimePct}%`}</td><td className={tone(o.avgRating, 4, 3)}>{o.avgRating == null ? '-' : `${o.avgRating} (${o.ratings})`}</td><td className={tone(o.reopenRatePct, 10, 25, true)}>{o.reopenRatePct}%</td></tr>)}</tbody></table>
      {d && !d.officers.length && <p className="text-sm text-slate-400 mt-2">No resolved complaints in this period.</p>}</div>
    {d && <p className="text-xs text-slate-500">{d.note} Rating and reopen figures describe the complaints, not a verdict on the person: judge them together with the volume and the type of work.</p>}</div>;
}

// Admin switch: require an after-photo before a complaint can be marked resolved.
export function ResolutionSetting() {
  const [v, setV] = useState(null), [msg, setMsg] = useState('');
  useEffect(() => { api.get('/admin/settings').then(x => setV(x.resolution)).catch(() => {}); }, []);
  if (!v) return null;
  const toggle = async on => { try { const r = await api.put('/admin/settings/resolution', { requireAfterPhoto: on }); setV(r.resolution); setMsg('Saved.'); } catch (e) { setMsg(e.message); } };
  return <div className="bg-white/5 rounded-xl p-3 space-y-1"><h3 className="text-sm font-semibold">Resolution rules</h3>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.requireAfterPhoto} onChange={e => toggle(e.target.checked)} /> Require an after-photo before a complaint can be marked resolved</label>
    <p className="text-xs text-slate-500">When on, nobody (admins included) can mark a complaint resolved without attaching a photo. Citizens then see before and after side by side.</p>{msg && <span className="text-xs text-teal-300">{msg}</span>}</div>;
}

// Every sign-in step of every account: who, when, from where, success or why it failed. Administrators only.
const REASON = { ok: 'signed in', otp_sent: 'password OK, code e-mailed', bad_password: 'wrong password', no_account: 'no such account', locked: 'account temporarily locked', inactive: 'account not active', unverified: 'e-mail not verified', otp_failed: 'wrong or expired code' };
export function LoginHistory() {
  const [f, setF] = useState({ success: '', role: '', q: '' }), [page, setPage] = useState(1), [d, setD] = useState({ items: [], pages: 1, total: 0 }), [err, setErr] = useState('');
  useEffect(() => { const qs = new URLSearchParams({ page, ...(f.success && { success: f.success }), ...(f.role && { role: f.role }), ...(f.q && { q: f.q }) }); api.get('/admin/login-history?' + qs).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message)); }, [f, page]);
  const set = k => e => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  return <div className="space-y-3"><div className="flex flex-wrap gap-2 items-center"><b className="text-sm">Login history</b>
    <input className="inp !w-48" placeholder="Search e-mail" aria-label="Search e-mail" value={f.q} onChange={set('q')} />
    <select className="inp !w-auto" value={f.success} onChange={set('success')} aria-label="Result"><option value="">All results</option><option value="true">Successful</option><option value="false">Failed</option></select>
    <select className="inp !w-auto" value={f.role} onChange={set('role')} aria-label="Role"><option value="">All roles</option><option value="admin">Administrators</option><option value="officer">Officers</option><option value="citizen">Citizens</option></select></div>
    {err && <p className="text-sm text-red-400">{err}</p>}
    <div className="overflow-x-auto"><table className="w-full text-sm min-w-[760px]"><thead className="text-left text-slate-400"><tr><th className="p-2">When</th><th>Account</th><th>Step</th><th>Result</th><th>IP address</th><th>Device</th></tr></thead>
      <tbody>{d.items.map(e => <tr key={e.id} className="border-t border-white/10"><td className="p-2 whitespace-nowrap">{when(e.at)}</td><td>{e.email}<div className="text-xs text-slate-500">{e.role || 'unknown'}</div></td><td>{e.stage === 'otp' ? 'code' : 'password'}</td>
        <td className={e.success ? 'text-green-400' : 'text-red-400'}>{e.success ? '✓' : '✗'} {REASON[e.reason] || e.reason}</td><td>{e.ip}</td><td className="text-xs text-slate-400 max-w-[260px] truncate" title={e.userAgent}>{e.userAgent}</td></tr>)}</tbody></table>
      {!d.items.length && <p className="text-sm text-slate-400 mt-2">No sign-ins recorded.</p>}</div>
    <div className="flex items-center justify-between text-sm"><button className="btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><span className="text-slate-400">Page {d.page || page} of {d.pages} · {d.total} entries · kept {d.retentionDays || 180} days</span><button className="btn" disabled={page >= d.pages} onClick={() => setPage(p => p + 1)}>Next</button></div></div>;
}

// ---------- Privacy & data: retention settings (with a dry run) and the personal-data breach register ----------
function Retention() {
  const [d, setD] = useState(null), [f, setF] = useState({}), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const load = useCallback(() => api.get('/admin/retention').then(x => { setD(x); setF(x.settings); setErr(''); }).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const save = async e => { e.preventDefault(); setMsg(''); setErr(''); try { const x = await api.put('/admin/retention', f); setD({ ...d, ...x }); setMsg('Saved. The sweep runs once a day.'); } catch (x) { setErr(x.message); } };
  const run = async () => { if (!window.confirm('Delete everything older than the limits now? This cannot be undone.')) return; setErr(''); try { const r = await api.post('/admin/retention/run', {}); setMsg(`Removed ${r.complaints} closed complaint(s), ${r.notifications} notification(s), ${r.emailLogs} e-mail log(s).`); load(); } catch (x) { setErr(x.message); } };
  if (!d) return <p className="text-slate-400 text-sm">{err || 'Loading…'}</p>;
  const F = ({ k, label, hint }) => <label className="text-sm block"><span className="text-slate-300">{label}</span><input className="inp mt-1" type="number" min="0" max="3650" value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} /><span className="text-xs text-slate-500">{hint}</span></label>;
  return <form onSubmit={save} className="bg-white/5 rounded-xl p-3 space-y-3"><h3 className="text-sm font-semibold">Retention: how long data is kept</h3>
    <div className="grid md:grid-cols-3 gap-3"><F k="closedComplaintsDays" label="Closed complaints (days)" hint="0 = keep as municipal records. Otherwise 30-3650." /><F k="notificationsDays" label="Notifications (days)" hint="30-3650" /><F k="emailLogDays" label="E-mail delivery logs (days)" hint="30-3650; waiting e-mails are never deleted" /></div>
    <p className="text-xs text-slate-400">If run now: <b>{d.preview.complaints}</b> closed complaint(s), <b>{d.preview.notifications}</b> notification(s) and <b>{d.preview.emailLogs}</b> e-mail log(s) would be deleted (with their photos). Sign-in records are removed automatically after {d.loginHistoryDays} days (LOGIN_HISTORY_DAYS).</p>
    <div className="flex gap-2"><button className="btn-p">Save</button><button type="button" className="btn text-red-300" onClick={run}>Run the sweep now</button></div>{msg && <p className="text-sm text-teal-300">{msg}</p>}{err && <p className="text-sm text-red-400">{err}</p>}</form>;
}
const hrs = h => (h == null ? 'done' : h < 0 ? `OVERDUE by ${Math.abs(h)} h` : `${h} h left`);
function Breaches() {
  const [d, setD] = useState({ steps: [], items: [] }), [f, setF] = useState({ title: '', description: '', affectedCount: '', awareAt: '' }), [err, setErr] = useState(''), [open, setOpen] = useState(false);
  const load = useCallback(() => api.get('/admin/breaches').then(setD).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); const id = setInterval(load, 60000); return () => clearInterval(id); }, [load]);
  const add = async e => { e.preventDefault(); setErr(''); try { await api.post('/admin/breaches', { ...f, awareAt: f.awareAt ? new Date(f.awareAt).toISOString() : undefined }); setF({ title: '', description: '', affectedCount: '', awareAt: '' }); setOpen(false); load(); } catch (x) { setErr(x.message); } };
  const tick = async (b, key, done) => { const note = done ? window.prompt('Note (reference number, who was told, when) - optional:', '') : ''; if (note === null) return; try { await api.patch(`/admin/breaches/${b.id}`, { step: key, done, note }); load(); } catch (x) { setErr(x.message); } };
  return <div className="bg-white/5 rounded-xl p-3 space-y-3"><div className="flex items-center gap-2"><h3 className="text-sm font-semibold">Personal-data breach register</h3><button className="btn ml-auto" onClick={() => setOpen(!open)}>Record an incident</button></div>
    <p className="text-xs text-slate-400">If personal data may have been exposed: contain it, then follow the checklist. Under India's DPDP Rules the Data Protection Board is told <b>without delay</b> and sent a detailed report within <b>72 hours</b>; affected people are told without delay; CERT-In expects a cyber-incident report within <b>6 hours</b>. This is a working checklist, not legal advice: confirm the duties with your legal adviser.</p>
    {open && <form onSubmit={add} className="grid md:grid-cols-2 gap-2"><input className="inp" placeholder="What happened (short title)" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required /><label className="text-xs text-slate-400">When did you become aware? (blank = now)<input className="inp" type="datetime-local" value={f.awareAt} onChange={e => setF({ ...f, awareAt: e.target.value })} /></label>
      <textarea className="inp md:col-span-2" rows={2} placeholder="What data, how it happened, what you know so far" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /><input className="inp" type="number" min="0" placeholder="People affected (estimate)" value={f.affectedCount} onChange={e => setF({ ...f, affectedCount: e.target.value })} /><button className="btn-p">Start the clocks</button></form>}
    {err && <p className="text-sm text-red-400">{err}</p>}
    {d.items.map(b => <div key={b.id} className={`rounded-xl border p-3 space-y-2 ${b.overdue.certIn || b.overdue.boardDetailed ? 'border-red-500/50 bg-red-500/5' : 'border-white/10'}`}>
      <div className="flex flex-wrap items-center gap-3"><b>{b.title}</b><span className="text-xs text-slate-400">aware {when(b.awareAt)} · {b.affectedCount ?? '?'} affected · {b.stepsDone}/{b.stepsTotal} steps</span>
        <span className={`text-xs rounded px-2 py-0.5 ${b.overdue.certIn ? 'bg-red-500/30 text-red-200' : 'bg-white/10'}`}>CERT-In 6 h: {hrs(b.hoursLeft.certIn)}</span><span className={`text-xs rounded px-2 py-0.5 ${b.overdue.boardDetailed ? 'bg-red-500/30 text-red-200' : 'bg-white/10'}`}>Board report 72 h: {hrs(b.hoursLeft.boardDetailed)}</span></div>
      {b.description && <p className="text-xs text-slate-300 whitespace-pre-wrap">{b.description}</p>}
      <ul className="space-y-1">{d.steps.map(s => { const st = b.steps[s.key] || {}; return <li key={s.key} className="text-sm flex gap-2 items-start"><input type="checkbox" className="mt-1" checked={!!st.done} onChange={e => tick(b, s.key, e.target.checked)} aria-label={s.h} /><span><b className={st.done ? 'line-through text-slate-500' : ''}>{s.h}</b><span className="block text-xs text-slate-400">{s.d}</span>{st.done && <span className="block text-xs text-teal-300">done {when(st.at)} by {st.by}{st.note ? ` · ${st.note}` : ''}</span>}</span></li>; })}</ul></div>)}
    {!d.items.length && <p className="text-sm text-slate-400">No incidents recorded.</p>}</div>;
}
export function PrivacyAdmin() { return <div className="space-y-4"><Retention /><Breaches /></div>; }

// Sends ONE test e-mail to the signed-in administrator's own address, to check the sending setup before go-live.
export function EmailTest() {
  const [r, setR] = useState(null), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); setR(null); try { const x = await api.post('/admin/email/test', {}); setR({ ok: true, text: `Test e-mail sent to ${x.to} via ${x.provider.label}. Check your inbox (and spam).` }); } catch (e) { setR({ ok: false, text: e.message }); } finally { setBusy(false); } };
  return <div className="bg-white/5 rounded-xl p-3 space-y-2"><h3 className="text-sm font-semibold">E-mail sending</h3><p className="text-xs text-slate-400">Sends one test message to your own administrator address. Needed for administrator sign-in codes and all notifications.</p>
    <button className="btn" disabled={busy} onClick={go}>{busy ? 'Sending…' : 'Send a test e-mail to me'}</button>{r && <p className={`text-sm ${r.ok ? 'text-teal-300' : 'text-red-400'}`}>{r.text}</p>}</div>;
}
