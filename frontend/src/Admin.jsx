import { useCallback, useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts';
import { Ban, Download, MailX, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from './api';
import { DataSources } from './PriorityBar';
import { Appeals, Performance, ResolutionSetting, LoginHistory, PrivacyAdmin, EmailTest } from './AdminPhase2';
const TABS = [['analytics', 'Analytics'], ['complaints', 'All complaints'], ['appeals', 'Appeals'], ['performance', 'Officer performance'], ['logins', 'Login history'], ['privacy', 'Privacy & data'], ['users', 'Accounts'], ['mail', 'E-mail control'], ['audit', 'Audit log'], ['system', 'System & settings']];
const Kpi = ({ label, value, sub }) => <div className="bg-white/5 rounded-xl p-3"><div className="text-xs text-slate-400">{label}</div><div className="text-2xl font-semibold">{value}</div>{sub && <div className="text-xs text-slate-500">{sub}</div>}</div>;
const Pager = ({ d, page, setPage }) => d.pages > 1 ? <div className="flex items-center justify-between mt-3 text-sm"><button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="text-slate-400">{d.page} / {d.pages} ({d.total})</span><button className="btn" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</button></div> : null;
const when = d => (d ? new Date(d).toLocaleString() : '-');
// Server-side paginated list with a debounced refetch
function useList(path, params) {
  const [d, setD] = useState({ items: [], total: 0, page: 1, pages: 1 }), [err, setErr] = useState(''), [page, setPage] = useState(1);
  const qs = new URLSearchParams({ ...params, page }).toString();
  const load = useCallback(() => api.get(`${path}?${qs}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message)), [path, qs]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => { setPage(1); }, [JSON.stringify(params)]);
  return { d, err, page, setPage, load };
}
function Analytics() {
  const [a, setA] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api.get('/admin/analytics').then(setA).catch(e => setErr(e.message)); }, []);
  if (err) return <p className="text-red-400">{err}</p>; if (!a) return <p className="text-slate-400">Loading analytics…</p>;
  return <div className="space-y-5">
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3"><Kpi label="Total complaints" value={a.total} /><Kpi label="Past SLA (open)" value={a.overdue} /><Kpi label="Escalated (open)" value={a.escalated} />
      <Kpi label="Avg hours to resolve" value={a.resolution.avgHours ?? '-'} sub={`${a.resolution.count} resolved`} /><Kpi label="Citizen rating" value={a.feedback.average ?? '-'} sub={`${a.feedback.count} ratings`} /></div>
    <div className="grid md:grid-cols-2 gap-5">
      <div className="bg-white/5 rounded-xl p-3"><h3 className="text-sm mb-2">Complaints per day (last 30 days)</h3><ResponsiveContainer height={200}><LineChart data={a.perDay}><XAxis dataKey="day" stroke="#94a3b8" tick={{ fontSize: 10 }} /><YAxis allowDecimals={false} stroke="#94a3b8" /><Tooltip /><Line dataKey="n" stroke="#2dd4bf" /></LineChart></ResponsiveContainer></div>
      <div className="bg-white/5 rounded-xl p-3"><h3 className="text-sm mb-2">By status</h3><ResponsiveContainer height={200}><BarChart data={a.byStatus} layout="vertical"><XAxis type="number" allowDecimals={false} stroke="#94a3b8" /><YAxis type="category" dataKey="name" width={100} stroke="#94a3b8" tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="n" fill="#2dd4bf" /></BarChart></ResponsiveContainer></div>
      <div className="bg-white/5 rounded-xl p-3"><h3 className="text-sm mb-2">Officer workload (open assignments)</h3>{a.workload.length ? <ResponsiveContainer height={200}><BarChart data={a.workload}><XAxis dataKey="officer" stroke="#94a3b8" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} stroke="#94a3b8" /><Tooltip /><Bar dataKey="open" fill="#f97316" /></BarChart></ResponsiveContainer> : <p className="text-sm text-slate-400">No open assignments.</p>}</div>
      <div className="bg-white/5 rounded-xl p-3"><h3 className="text-sm mb-2">Busiest areas <span className="text-xs text-slate-500">(complaints per 0.01° grid cell, about 1 km)</span></h3>
        {a.hotspots.map(h => <div key={h.lat + ',' + h.lng} className="flex justify-between text-sm py-1 border-b border-white/5"><span>{h.lat}, {h.lng}</span><b>{h.n}</b></div>)}{!a.hotspots.length && <p className="text-sm text-slate-400">No data yet.</p>}</div></div>
    <button className="btn flex items-center gap-2" onClick={() => api.download('/admin/report.csv', 'dmwps-report.csv').catch(e => setErr(e.message))}><Download size={14} /> Download CSV report</button></div>;
}
function Users() {
  const [q, setQ] = useState(''), [role, setRole] = useState(''), [status, setStatus] = useState(''), { d, err, page, setPage, load } = useList('/admin/users', { q, role, status }), [f, setF] = useState({ name: '', email: '', department: '' }), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const patch = (u, body) => api.patch('/admin/users/' + u.id, body).then(r => { if (r.retargeted) setMsg(`Address updated. ${r.retargeted} waiting e-mail(s) now go to the new address.`); load(); }).catch(x => setE2(x.message));
  const toggleMail = u => { if (u.emailBlocked) return patch(u, { emailBlocked: false }); const reason = window.prompt(`Stop ALL e-mails to ${u.name}? (portal notifications keep working)\nOptional reason:`, ''); if (reason !== null) patch(u, { emailBlocked: true, reason }); };
  const editEmail = u => { const v = window.prompt(`New e-mail address for ${u.name} (waiting e-mails will follow it):`, u.email); if (v && v.trim().toLowerCase() !== u.email) patch(u, { email: v.trim() }); };
  const resetCode = u => api.post(`/admin/users/${u.id}/send-reset-code`).then(r => setMsg(r.message)).catch(x => setE2(x.message));
  const del = async u => { if (!window.confirm(`Delete the account of ${u.name} (${u.email})? This cannot be undone.`)) return; setE2(''); try { await api.del('/admin/users/' + u.id); load(); } catch (x) { if (x.code === 'HAS_COMPLAINTS' && window.confirm('This citizen has complaints. Delete the account AND all of its complaints?')) { try { await api.del(`/admin/users/${u.id}?withComplaints=1`); load(); } catch (y) { setE2(y.message); } } else setE2(x.message); } };
  const create = async e => { e.preventDefault(); setMsg(''); setE2(''); try { const r = await api.post('/admin/users', f); setMsg(r.message); setF({ name: '', email: '', department: '' }); load(); } catch (x) { setE2(x.message); } };
  return <div className="space-y-4">
    <form onSubmit={create} className="bg-white/5 rounded-xl p-3 flex flex-wrap gap-2 items-end"><div className="text-sm font-semibold w-full">Create an officer account</div>
      <input className="inp !w-full sm:!w-48" placeholder="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required /><input className="inp !w-full sm:!w-56" type="email" placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} required />
      <input className="inp !w-full sm:!w-44" placeholder="Department" value={f.department} onChange={e => setF({ ...f, department: e.target.value })} /><button className="btn-p">Create</button>
      <p className="text-xs text-slate-500 w-full">The officer receives a code by e-mail and chooses a password using "Forgot password". Administrators cannot be created here.</p></form>
    {msg && <p className="text-sm text-teal-300">{msg}</p>}{(e2 || err) && <p className="text-sm text-red-400">{e2 || err}</p>}
    <div className="flex flex-wrap gap-2"><div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input className="inp !pl-8 !w-full sm:!w-56" placeholder="Search name or email" value={q} onChange={e => setQ(e.target.value)} /></div>
      <select className="inp !w-auto" value={role} onChange={e => setRole(e.target.value)} aria-label="Role"><option value="">All roles</option>{['citizen', 'officer', 'admin'].map(x => <option key={x}>{x}</option>)}</select>
      <select className="inp !w-auto" value={status} onChange={e => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['active', 'suspended', 'deactivated'].map(x => <option key={x}>{x}</option>)}</select></div>
    <div className="overflow-x-auto"><table className="rtable w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2">Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead>
      <tbody>{d.items.map(u => <tr key={u.id} className="border-t border-white/10"><td className="p-2">{u.name}{u.department && <span className="text-xs text-slate-500"> · {u.department}</span>}</td><td>{u.email}{!u.emailVerified && <span className="text-xs text-orange-300"> (unverified)</span>}{u.placeholderEmail && <span className="text-xs text-orange-300"> (demo address: no e-mail is sent)</span>}{u.emailBlocked && <div className="text-xs text-red-300">E-mails stopped{u.emailBlockReason ? ': ' + u.emailBlockReason : ''}</div>}</td><td>{u.role}</td>
        <td className={u.status === 'active' ? 'text-green-400' : 'text-red-400'}>{u.status}</td><td className="text-xs text-slate-400">{when(u.lastLoginAt)}</td>
        <td className="whitespace-nowrap space-x-1">{u.status === 'active' ? <button className="btn" onClick={() => window.confirm(`Suspend ${u.name}? They are signed out immediately.`) && patch(u, { status: 'suspended' })}>Suspend</button> : <button className="btn" onClick={() => patch(u, { status: 'active' })}>Activate</button>}
          <button className="btn" onClick={() => editEmail(u)}>Edit e-mail</button><button className={u.emailBlocked ? 'btn-p' : 'btn'} onClick={() => toggleMail(u)} title="Stop or allow all complaint e-mails to this person">{u.emailBlocked ? 'Allow e-mails' : 'Stop e-mails'}</button>
          <button className="btn" onClick={() => resetCode(u)}>Send reset code</button>{!u.emailVerified && <button className="btn-p" onClick={() => window.confirm(`Verify ${u.name}'s e-mail address without a code? Do this only if you are sure the address and the person are genuine.`) && patch(u, { emailVerified: true })} title="If this person registered but the verification e-mail never arrived, verify them manually so they can sign in">Verify user</button>}{u.role === 'officer' && <button className={u.senior ? 'btn-p' : 'btn'} onClick={() => patch(u, { senior: !u.senior })} title="Senior officers receive the first step of an escalation">{u.senior ? 'Senior officer ✓' : 'Make senior'}</button>}{u.role !== 'admin' && <button className="btn text-red-300" onClick={() => del(u)} aria-label="Delete account"><Trash2 size={13} /></button>}</td></tr>)}</tbody></table></div>
    <Pager d={d} page={page} setPage={setPage} /></div>;
}
function Mail() {
  const [status, setStatus] = useState(''), [q, setQ] = useState(''), { d, err, page, setPage, load } = useList('/admin/notifications', { status, q }), [e2, setE2] = useState(''), [ec, setEc] = useState(null);
  const loadEc = useCallback(() => api.get('/admin/email-settings').then(setEc).catch(x => setE2(x.message)), []);
  useEffect(() => { loadEc(); }, [loadEc]);
  useEffect(() => { const id = setInterval(() => { load(); loadEc(); }, 10000); return () => clearInterval(id); }, [load, loadEc]);
  const st = d.stats || {}, act = (p, label) => api.post(p).then(() => { load(); loadEc(); }).catch(x => setE2(x.message || label));
  const pause = async on => { const reason = on ? window.prompt('Pause ALL e-mails? Messages stay queued and are sent when you resume.\nOptional reason:', '') : ''; if (on && reason === null) return; try { setEc(await api.put('/admin/email-settings', { paused: on, reason })); load(); } catch (x) { setE2(x.message); } };
  const cancelAll = () => window.confirm('Cancel EVERY waiting e-mail (queued, failed, blocked)? Citizens keep their portal notifications.') && api.post('/admin/notifications/cancel', { all: true }).then(r => { setE2(''); load(); alert(`${r.cancelled} e-mail(s) cancelled`); }).catch(x => setE2(x.message));
  const color = s => s === 'sent' ? 'text-green-400' : ['failed', 'blocked'].includes(s) ? 'text-red-400' : ['cancelled', 'skipped'].includes(s) ? 'text-slate-400' : 'text-orange-300';
  return <div className="space-y-4">
    {ec && <div className={`rounded-xl p-3 flex flex-wrap items-center gap-3 border ${ec.paused ? 'bg-red-500/10 border-red-500/40' : 'bg-white/5 border-white/10'}`}>
      <MailX size={18} className={ec.paused ? 'text-red-300' : 'text-slate-400'} /><div className="flex-1 min-w-[220px]"><div className="text-sm font-semibold">{ec.paused ? 'ALL e-mails are PAUSED' : 'E-mails are flowing'}</div>
        <div className="text-xs text-slate-400">{ec.paused ? (ec.reason || 'No reason given') + ' · queued e-mails are kept and sent when you resume.' : 'Pause stops every complaint e-mail instantly. Portal notifications are never affected.'} · {ec.blockedUsers} citizen(s) blocked · {ec.mutedComplaints} complaint(s) muted</div></div>
      <button className={ec.paused ? 'btn-p' : 'btn'} onClick={() => pause(!ec.paused)}>{ec.paused ? 'Resume e-mails' : 'Pause all e-mails'}</button><button className="btn text-red-300" onClick={cancelAll}>Cancel all waiting</button></div>}
    <div className="grid grid-cols-2 md:grid-cols-6 gap-3"><Kpi label="Sent" value={st.sent || 0} /><Kpi label="Queued" value={(st.pending || 0) + (st.sending || 0)} sub={st.oldestPendingSeconds ? `oldest ${st.oldestPendingSeconds}s` : ''} /><Kpi label="Failed" value={st.failed || 0} /><Kpi label="Stopped" value={(st.blocked || 0) + (st.cancelled || 0)} sub="blocked / cancelled" />
      <Kpi label="Demo address" value={st.skipped || 0} sub="never sent" /><Kpi label="E-mail" value={st.enabled ? 'On' : 'Off'} sub={st.worker && st.worker.lastRunAt ? 'worker ' + new Date(st.worker.lastRunAt).toLocaleTimeString() : ''} /></div>
    {st.worker && st.worker.lastError && <p className="text-xs text-orange-300">Last send error: {st.worker.lastError}</p>}
    <p className="text-xs text-slate-500">"Sent" means the mail server accepted the message. Every e-mail goes to the citizen's CURRENT account address, checked again just before sending. Block one citizen in Accounts, or one complaint in the complaint window.</p>
    <div className="flex flex-wrap gap-2"><select className="inp !w-auto" value={status} onChange={e => setStatus(e.target.value)} aria-label="Status"><option value="">All</option>{['pending', 'sending', 'sent', 'failed', 'not_configured', 'blocked', 'skipped', 'cancelled'].map(x => <option key={x}>{x}</option>)}</select>
      <div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input className="inp !pl-8 !w-full sm:!w-56" placeholder="Filter by address" value={q} onChange={e => setQ(e.target.value)} /></div></div>
    {(err || e2) && <p className="text-sm text-red-400">{err || e2}</p>}
    <div className="overflow-x-auto"><table className="rtable w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2">When</th><th>Complaint</th><th>Type</th><th>To</th><th>Status</th><th>Attempts</th><th></th></tr></thead>
      <tbody>{d.items.map(m => <tr key={m.id} className="border-t border-white/10 align-top"><td className="p-2 text-xs">{when(m.createdAt)}</td><td>{m.referenceNo || '-'}</td><td>{m.type}</td><td>{m.to}</td>
        <td><span className={color(m.status)}>{m.status}</span>{(m.lastError || m.statusReason) && <div className="text-[11px] text-slate-500 max-w-[260px]">{m.statusReason || m.lastError}</div>}{m.status === 'pending' && m.attempts > 0 && <div className="text-[11px] text-slate-500">retry at {when(m.nextAttemptAt)}</div>}</td><td>{m.attempts}</td>
        <td className="whitespace-nowrap space-x-1">{['failed', 'not_configured', 'cancelled', 'skipped'].includes(m.status) && <button className="btn inline-flex items-center gap-1" onClick={() => act(`/admin/notifications/${m.id}/retry`)}><RefreshCw size={12} /> Retry</button>}
          {['pending', 'failed', 'not_configured', 'blocked'].includes(m.status) && <button className="btn inline-flex items-center gap-1 text-red-300" onClick={() => act(`/admin/notifications/${m.id}/cancel`)}><Ban size={12} /> Cancel</button>}</td></tr>)}</tbody></table></div>
    <Pager d={d} page={page} setPage={setPage} /></div>;
}
function Complaints({ onOpen }) {
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), { d, err, page, setPage, load } = useList('/admin/complaints', { q, status }), [sel, setSel] = useState({}), [reason, setReason] = useState(''), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [busy, setBusy] = useState(false);
  const ids = Object.keys(sel).filter(k => sel[k]);
  const run = async action => {
    if (!ids.length) return; setMsg(''); setE2('');
    if (action === 'reject' && reason.trim().length < 10) return setE2('Enter a rejection reason of at least 10 characters (the citizen is shown it).');
    if (!window.confirm(action === 'delete' ? `Permanently DELETE ${ids.length} complaint(s)? This cannot be undone.` : `${action === 'reject' ? 'Reject' : 'Close'} ${ids.length} complaint(s)? The citizens are notified.`)) return;
    setBusy(true); try { const r = await api.post('/admin/complaints/bulk', { ids, action, reason }); setMsg(`${r.done} done${r.failed.length ? `, ${r.failed.length} failed: ${r.failed[0].message}` : ''}.`); setSel({}); load(); } catch (x) { setE2(x.message); } finally { setBusy(false); }
  };
  const mute = async c => { try { await api.patch(`/admin/complaints/${c.id}/email-mute`, { muted: !c.emailMuted }); load(); } catch (x) { setE2(x.message); } };
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2"><div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input className="inp !pl-8 !w-full sm:!w-64" placeholder="Reference, type, address, citizen name or e-mail" value={q} onChange={e => setQ(e.target.value)} /></div>
      <select className="inp !w-auto" value={status} onChange={e => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option>{['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Info Requested', 'Completed', 'Closed', 'Rejected', 'Reopened', 'Merged', 'Withdrawn'].map(x => <option key={x}>{x}</option>)}</select></div>
    {ids.length > 0 && <div className="bg-white/5 rounded-xl p-3 flex flex-wrap gap-2 items-center"><b className="text-sm">{ids.length} selected</b><input className="inp !w-full sm:!w-72" placeholder="Reason (required for reject, shown to the citizen)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
      <button className="btn text-red-300" disabled={busy} onClick={() => run('reject')}>Reject</button><button className="btn" disabled={busy} onClick={() => run('close')}>Close</button><button className="btn text-red-300 flex items-center gap-1" disabled={busy} onClick={() => run('delete')}><Trash2 size={13} /> Delete</button></div>}
    {msg && <p className="text-sm text-teal-300">{msg}</p>}{(err || e2) && <p className="text-sm text-red-400">{err || e2}</p>}
    <p className="text-xs text-slate-500">An administrator can reject a complaint at any stage EXCEPT Completed, Closed or already Rejected. To reject a completed or closed complaint, open it, reopen it (a reason is required and is audit-logged), then reject it. Opening a row shows every action available.</p>
    <div className="overflow-x-auto"><table className="rtable w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2 w-8"><input type="checkbox" aria-label="Select all" checked={d.items.length > 0 && d.items.every(c => sel[c.id])} onChange={e => setSel(e.target.checked ? Object.fromEntries(d.items.map(c => [c.id, true])) : {})} /></th><th>Reference</th><th>Type / address</th><th>Citizen</th><th>Status</th><th>Created</th><th>E-mail</th></tr></thead>
      <tbody>{d.items.map(c => <tr key={c.id} className="border-t border-white/10 align-top"><td className="p-2"><input type="checkbox" aria-label={`Select ${c.referenceNo}`} checked={!!sel[c.id]} onChange={e => setSel({ ...sel, [c.id]: e.target.checked })} /></td>
        <td><button className="text-teal-300 underline" onClick={() => onOpen && onOpen(String(c.id))}>{c.referenceNo || 'open'}</button>{c.escalationLevel > 0 && <span className="text-xs text-red-300"> {c.escalationLevel === 2 ? 'with admin' : 'with senior'}</span>}{c.overdue && <span className="text-xs text-red-300"> overdue</span>}{c.appealStatus && <span className="text-xs text-orange-300"> appeal: {c.appealStatus}</span>}{c.supportCount > 0 && <span className="text-xs text-slate-400"> +{c.supportCount}</span>}{c.isDemo && <span className="text-xs text-orange-300"> demo</span>}</td><td>{c.workType}<div className="text-xs text-slate-500">{c.address}</div></td>
        <td>{c.citizen ? <>{c.citizen.name}<div className="text-xs text-slate-500">{c.citizen.email}</div></> : '-'}</td><td>{c.status}{c.assignedTo && <div className="text-xs text-slate-500">{c.assignedTo}</div>}</td><td className="text-xs">{when(c.createdAt)}</td>
        <td><button className={c.emailMuted || (c.citizen && c.citizen.emailBlocked) ? 'text-red-300 text-xs' : 'text-slate-400 text-xs'} onClick={() => mute(c)} title="Stop or allow e-mails for this complaint">{c.citizen && c.citizen.emailBlocked ? 'citizen blocked' : c.emailMuted ? 'stopped · allow' : 'on · stop'}</button></td></tr>)}</tbody></table></div>
    <Pager d={d} page={page} setPage={setPage} /></div>;
}
function Audit() {
  const [q, setQ] = useState(''), { d, err, page, setPage } = useList('/admin/audit', { q });
  return <div className="space-y-3"><div className="relative w-full sm:w-64"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input className="inp !pl-8" placeholder="Filter by reference number" value={q} onChange={e => setQ(e.target.value)} /></div>{err && <p className="text-sm text-red-400">{err}</p>}
    <div className="overflow-x-auto"><table className="rtable w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2">When</th><th>Complaint</th><th>By</th><th>Event</th></tr></thead>
      <tbody>{d.items.map((r, i) => <tr key={i} className="border-t border-white/10"><td className="p-2 text-xs whitespace-nowrap">{when(r.at)}</td><td>{r.referenceNo || '-'}<div className="text-xs text-slate-500">{r.workType}</div></td><td>{r.by}</td><td>{r.text}</td></tr>)}</tbody></table></div><Pager d={d} page={page} setPage={setPage} /></div>;
}
// Public health check (needs no login and no database): shows a red banner when MongoDB is unreachable.
function DbBanner() {
  const [h, setH] = useState(null);
  useEffect(() => { let alive = true; const f = () => fetch('/api/health').then(r => r.json()).then(x => alive && setH(x)).catch(() => alive && setH({ ok: false, database: 'server unreachable' })); f(); const id = setInterval(f, 10000); return () => { alive = false; clearInterval(id); }; }, []);
  if (!h || h.ok) return null;
  return <div className="rounded-xl border border-red-500/50 bg-red-500/10 p-3 text-sm space-y-1" role="alert"><b className="text-red-200">{h.database === 'server unreachable' ? 'The server cannot be reached.' : 'The database (MongoDB) is unreachable.'}</b>
    <p className="text-slate-300">{h.databaseDownSince ? `Down since ${new Date(h.databaseDownSince).toLocaleString()}. ` : ''}E-mail sending, live priority updates and the sweeper are paused and resume by themselves when the connection returns. Nothing is lost.</p>
    <p className="text-xs text-slate-400">Check: is the Atlas cluster paused or deleted? DNS or VPN blocking the <code>mongodb+srv</code> lookup? Try a non-SRV connection string, or switch DNS to 1.1.1.1 / 8.8.8.8 for a test. Details: docs/TROUBLESHOOTING.md, "Database unreachable".</p></div>;
}
function System() {
  const [h, setH] = useState(null), [s, setS] = useState(null), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const load = useCallback(() => { api.get('/admin/health').then(setH).catch(e => setErr(e.message)); api.get('/admin/settings').then(x => setS(x.sla)).catch(() => {}); }, []);
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, [load]);
  const [demo, setDemo] = useState(null);
  useEffect(() => { api.get('/admin/demo-data').then(setDemo).catch(() => {}); }, []);
  const purge = async () => { if (!window.confirm('Permanently delete the demo accounts and every demo / simulated complaint? Real accounts and real complaints are not touched.')) return; setMsg(''); setErr(''); try { const r = await api.post('/admin/demo-data/purge', { confirm: true }); setMsg(`Removed ${r.accounts} demo account(s) and ${r.complaints} demo complaint(s).`); setDemo(await api.get('/admin/demo-data')); } catch (x) { setErr(x.message); } };
  const save = async e => { e.preventDefault(); setMsg(''); setErr(''); try { await api.put('/admin/settings/sla', s); setMsg('Service-level targets saved.'); } catch (x) { setErr(x.message); } };
  if (!h) return <div className="space-y-3"><DbBanner /><p className="text-slate-400">{err || 'Loading…'}</p></div>;
  return <div className="space-y-5"><DbBanner /><div className="grid grid-cols-2 md:grid-cols-4 gap-3">
    <Kpi label="Database" value={h.database} sub={h.databaseState && h.databaseState.jobsSkipped ? `${h.databaseState.jobsSkipped} job runs skipped while down` : ''} /><Kpi label="ML service" value={h.ml.available === null ? 'checking' : h.ml.available ? 'online' : 'fallback'} sub={h.ml.available === false ? h.ml.lastError : ''} />
    <Kpi label="E-mail" value={h.email.configured ? 'configured' : 'not configured'} sub={`${h.email.pending || 0} queued · ${h.email.failed || 0} failed`} /><Kpi label="Live sockets" value={h.sockets} />
    <Kpi label="Events awaiting delivery" value={h.eventsWaitingForDelivery} /><Kpi label="Uptime (min)" value={Math.round(h.uptimeSeconds / 60)} /><Kpi label="Priority data" value={h.priority.dataSource === 'live' ? 'LIVE' : 'SIMULATED'} sub={h.priority.lastTickAt ? `last pass ${new Date(h.priority.lastTickAt).toLocaleTimeString()} · ${h.priority.totalRescored} re-scored` : ''} /><Kpi label="Node" value={h.node} /></div>
    <div className="bg-white/5 rounded-xl p-3"><h3 className="text-sm font-semibold mb-2">Background jobs</h3>{Object.entries(h.jobs).map(([k, j]) => <div key={k} className="flex justify-between text-sm py-1 border-b border-white/5"><span>{k}</span><span className="text-slate-400">{j.runs} runs · last {j.lastRunAt ? new Date(j.lastRunAt).toLocaleTimeString() : 'never'}{j.lastError && <span className="text-red-400"> · {j.lastError}</span>}</span></div>)}{!Object.keys(h.jobs).length && <p className="text-sm text-slate-400">Jobs are disabled.</p>}</div>
    {demo && <div className="bg-white/5 rounded-xl p-3 space-y-2"><h3 className="text-sm font-semibold">Demo data</h3>
      <p className="text-sm text-slate-300">{demo.complaints || demo.accounts ? `${demo.accounts} demo account(s) and ${demo.complaints} demo / simulated complaint(s) found.` : 'No demo accounts or demo complaints exist. Everything in the portal is real.'}</p>
      {(demo.complaints > 0 || demo.accounts > 0) && <button className="btn text-red-300 flex items-center gap-2" onClick={purge}><Trash2 size={14} /> Remove all demo data</button>}</div>}
    <DataSources />
    <ResolutionSetting />
    <EmailTest />
    {msg && !s && <p className="text-sm text-teal-300">{msg}</p>}{err && !s && <p className="text-sm text-red-400">{err}</p>}
    {s && <form onSubmit={save} className="bg-white/5 rounded-xl p-3 space-y-2"><h3 className="text-sm font-semibold">Service-level targets (hours to respond, by priority)</h3>
      <div className="flex flex-wrap gap-3">{['Critical', 'High', 'Medium', 'Low'].map(k => <label key={k} className="text-sm text-slate-400">{k}<input className="inp mt-1 !w-full sm:!w-28" type="number" min="1" max="2160" value={s[k]} onChange={e => setS({ ...s, [k]: e.target.value })} /></label>)}</div>
      <p className="text-xs text-slate-500">Complaints past their target are escalated automatically (if enabled in the server settings) and shown as overdue.</p><button className="btn-p">Save targets</button>{msg && <span className="text-sm text-teal-300 ml-3">{msg}</span>}{err && <span className="text-sm text-red-400 ml-3">{err}</span>}</form>}</div>;
}
export default function Admin({ onOpen }) {
  const [tab, setTab] = useState('analytics');
  return <div className="glass space-y-4"><div className="tabbar">{TABS.map(([k, n]) => <button key={k} className={tab === k ? 'btn-p' : 'btn'} onClick={() => setTab(k)}>{n}</button>)}</div>
    {tab === 'analytics' && <Analytics />}{tab === 'complaints' && <Complaints onOpen={onOpen} />}{tab === 'appeals' && <Appeals onOpen={onOpen} />}{tab === 'performance' && <Performance />}{tab === 'logins' && <LoginHistory />}{tab === 'privacy' && <PrivacyAdmin />}{tab === 'users' && <Users />}{tab === 'mail' && <Mail />}{tab === 'audit' && <Audit />}{tab === 'system' && <System />}</div>;
}
