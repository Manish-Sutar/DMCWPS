import { useEffect, useRef, useState } from 'react';
import { X, Siren, Wrench, Navigation, ExternalLink, Copy, Check, Trash2, MessageSquarePlus, Clock, Ban, Mail } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { api, Badge, COLORS, Photo, SlaChip, idemKey } from './api';
import MapView from './Map';
import ReplyCard from './ReplyCard';
import WhyPriority from './WhyPriority';
import { BeforeAfter, ExpectedBy, ESC_TEXT, AppealCard } from './Phase2Parts';
const STAGES = ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'Completed', 'Closed'];
const DEPT = { 'Road Damage': 'Roads', 'Drainage Overflow': 'Drainage', 'Water Supply Leak': 'Water', 'Streetlight Failure': 'Electrical', 'Garbage Overflow': 'Sanitation', 'Fallen Tree': 'Parks' };
const DOT = { created: '#38bdf8', scored: '#64748b', priority: '#f97316', status: '#2dd4bf', assign: '#a78bfa', note: '#eab308', feedback: '#22c55e' };
// Every status change is one of these server-validated actions. "field" = text the server requires (and that the CITIZEN will see).
const FORMS = {
  start_review: { label: 'Start review' }, accept: { label: 'Complete review: accept' }, acknowledge: { label: 'Acknowledge assignment' }, start_work: { label: 'Start work' }, resume: { label: 'Resume work' }, close: { label: 'Close complaint' },
  assign: { label: 'Assign / reassign', special: 'assign' },
  reject: { label: 'Reject', field: 'reason', ph: 'Reason for rejection, shown to the citizen (at least 10 characters)', danger: true },
  progress: { label: 'Send progress update', field: 'note', ph: 'Progress note for the citizen (at least 5 characters)' },
  hold: { label: 'Put on hold', field: 'reason', ph: 'Reason for the delay, shown to the citizen (at least 10 characters)' },
  request_info: { label: 'Request information', field: 'message', ph: 'What do you need from the citizen? (at least 10 characters)' },
  escalate: { label: 'Escalate', field: 'reason', ph: 'Reason for escalation (at least 10 characters)' },
  resolve: { label: 'Mark resolved', field: 'summary', ph: 'Resolution summary, shown to the citizen (at least 10 characters)', file: true },
  reopen: { label: 'Reopen', field: 'reason', ph: 'Reason for reopening (at least 10 characters)' },
  merge: { label: 'Merge as a duplicate', special: 'merge' },
  uphold_appeal: { label: 'Uphold closure (appeal not accepted)', field: 'note', ph: 'Decision note, shown to the citizen (at least 10 characters)' },
};
const ORDER = ['start_review', 'accept', 'assign', 'acknowledge', 'start_work', 'progress', 'hold', 'resume', 'request_info', 'resolve', 'close', 'reopen', 'uphold_appeal', 'merge', 'escalate', 'reject'];
const EMAIL = { sent: 'e-mail sent', pending: 'e-mail queued', failed: 'e-mail failed', not_configured: 'e-mail not configured', off_by_preference: 'e-mail off (citizen preference)', portal_only: 'portal only', blocked: 'e-mail stopped by admin', skipped: 'e-mail not sent (demo or missing address)', cancelled: 'e-mail cancelled' };
const Stat = ({ label, value, sub }) => <div className="bg-white/5 rounded-xl p-3"><div className="text-xs text-slate-400">{label}</div><div className="text-xl font-semibold">{value}</div>{sub && <div className="text-xs text-slate-400">{sub}</div>}</div>;
const ago = t => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

export default function ComplaintDetail({ id, refreshKey, user, onClose, onChanged, onOpen }) {
  const isAdmin = user?.role === 'admin';
  const [d, setD] = useState(null), [err, setErr] = useState(''), [tick, setTick] = useState(0), [officers, setOfficers] = useState([]), [pick, setPick] = useState('');
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [form, setForm] = useState(null), [text, setText] = useState(''), [file, setFile] = useState(null), [dept, setDept] = useState(''), [mergeTarget, setMergeTarget] = useState('');
  const [confirmDel, setConfirmDel] = useState(false), [copied, setCopied] = useState(''), key = useRef(idemKey());
  useEffect(() => { let alive = true; api.get('/complaints/' + id).then(x => { if (alive) { setD(x); setErr(''); } }).catch(e => { if (alive) setErr(e.message); }); return () => { alive = false; }; }, [id, refreshKey, tick]);
  useEffect(() => { setForm(null); setConfirmDel(false); setMsg(''); setNote(''); setText(''); setFile(null); }, [id]);
  useEffect(() => { if (isAdmin) api.get('/work/officers').then(setOfficers).catch(() => {}); }, [isAdmin]);
  useEffect(() => { const h = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const c = d?.complaint, p = c?.prediction, a = d?.analysis, at = STAGES.indexOf(c?.status);
  const reload = () => { setTick(t => t + 1); onChanged && onChanged(); };
  const submit = async e => {
    e.preventDefault(); const F = FORMS[form]; setBusy(true); setMsg('');
    try {
      const fd = new FormData(); if (F.field) fd.append(F.field, text);
      if (form === 'assign') { if (pick) fd.append('officerId', pick); fd.append('department', dept || DEPT[c.workType] || ''); if (text) fd.append('reason', text); }
      if (form === 'merge') fd.append('targetId', mergeTarget);
      if (file && F.file) fd.append('image', file);
      await api.postForm(`/complaints/${id}/actions/${form}`, fd, { headers: { 'Idempotency-Key': key.current } });
      key.current = idemKey(); setForm(null); setText(''); setFile(null); setPick(''); setMergeTarget(''); reload();
    } catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const addNote = async () => { if (!note.trim()) return; setBusy(true); setMsg(''); try { await api.post(`/complaints/${id}/notes`, { text: note }); setNote(''); reload(); } catch (x) { setMsg(x.message); } finally { setBusy(false); } };
  const muteMail = async () => { setBusy(true); setMsg(''); try { await api.patch(`/admin/complaints/${id}/email-mute`, { muted: !c.emailMuted }); reload(); } catch (x) { setMsg(x.message); } finally { setBusy(false); } };
  const remove = async () => { setBusy(true); setMsg(''); try { await api.del('/complaints/' + id); onChanged && onChanged(); onClose(); } catch (x) { setMsg(x.message); setBusy(false); } };
  const copy = async (what, v) => { try { await navigator.clipboard.writeText(v); setCopied(what); setTimeout(() => setCopied(''), 1500); } catch { setMsg('Copy is not available in this browser'); } };
  const dest = c ? `${c.latitude},${c.longitude}` : '', mapItems = c ? [c, ...(d.nearby || [])] : [], trend = p && p.previousPriorityScore != null ? +(p.priorityScore - p.previousPriorityScore).toFixed(1) : 0;
  const acts = ORDER.filter(x => (d?.actions || []).includes(x));

  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 overflow-y-auto p-3 md:p-8" onClick={onClose} role="dialog" aria-modal="true">
      <div className="max-w-5xl mx-auto bg-slate-900 border border-white/10 rounded-2xl p-3 sm:p-5 space-y-5" onClick={e => e.stopPropagation()}>
        <div className="sm:hidden sticky top-0 z-10 -mx-3 -mt-3 mb-1 px-3 py-2 bg-slate-900/95 backdrop-blur border-b border-white/10 flex justify-end"><button className="btn" onClick={onClose}>Close ✕</button></div>
        {err && <div className="flex items-center justify-between gap-3"><p className="text-red-400" role="alert">{err}</p><button className="btn" onClick={onClose}>Close</button></div>}
        {!d && !err && <p className="text-slate-400">Loading complaint…</p>}
        {d && <>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold flex flex-wrap items-center gap-2">{c.workType} <Badge level={p.priorityLevel} /><span className="text-xs font-normal bg-white/10 rounded px-2 py-0.5">{c.status}</span>{c.escalated && <span className="text-xs font-normal bg-red-500/20 text-red-300 rounded px-2 py-0.5">{ESC_TEXT[c.escalationLevel] || 'Escalated'}</span>}{c.supportCount > 0 && <span className="text-xs font-normal bg-white/10 rounded px-2 py-0.5">+{c.supportCount} supporter{c.supportCount > 1 ? 's' : ''}</span>}<SlaChip c={c} /></h2>
              <p className="mt-0.5"><ExpectedBy c={c} /></p>
              <p className="text-xs text-slate-400">{c.address || 'No address'} · reported {new Date(c.createdAt).toLocaleString()} ({ago(c.createdAt)}) · updated {ago(c.updatedAt)}</p>
              <p className="text-xs text-slate-500 flex items-center gap-1">{c.referenceNo} · ID {c._id}<button className="hover:text-slate-200" onClick={() => copy('id', c.referenceNo || String(c._id))} aria-label="Copy reference number">{copied === 'id' ? <Check size={12} /> : <Copy size={12} />}</button></p></div>
            <button className="btn" onClick={onClose} aria-label="Close"><X size={16} /></button></div>

          <div className="grid md:grid-cols-2 gap-5">
            <div className="space-y-3"><Photo url={c.imageUrl} big alt={`${c.workType} complaint photo`} />
              {(c.attachments || []).length > 0 && <div><div className="text-xs text-slate-400 mb-1">Extra photos from the citizen</div><div className="flex gap-2 flex-wrap">{c.attachments.map((x, i) => <Photo key={i} url={x.url} alt="Citizen attachment" />)}</div></div>}
              {c.resolution?.summary && <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-3 text-sm space-y-2"><div className="font-semibold text-green-300">Resolution</div><p className="whitespace-pre-wrap">{c.resolution.summary}</p>{c.resolution.imageUrl && <Photo url={c.resolution.imageUrl} big alt="Resolution evidence" />}</div>}</div>
            <div className="space-y-3">
              <div><div className="text-xs text-slate-400">Description</div><p className="text-sm whitespace-pre-wrap">{c.description || 'No description provided.'}</p></div>
              <div className="flex flex-wrap gap-2 text-xs"><span className="bg-white/10 rounded px-2 py-0.5">Severity: {c.severity}</span>{c.emergencyRoute && <span className="bg-red-500/20 text-red-300 rounded px-2 py-0.5">Emergency route</span>}{c.trafficImpact && <span className="bg-orange-500/20 text-orange-300 rounded px-2 py-0.5">Slows traffic</span>}{c.reopenCount > 0 && <span className="bg-white/10 rounded px-2 py-0.5">Reopened {c.reopenCount}×</span>}</div>
              <div className="bg-white/5 rounded-xl p-3 text-sm space-y-1">
                <div><span className="text-slate-400">Reported by </span>{c.citizen?.name || 'Unknown'}{c.citizen?.email && <> · <a className="text-teal-300" href={`mailto:${c.citizen.email}`}>{c.citizen.email}</a></>}</div>
                <div><span className="text-slate-400">Assigned officer </span>{c.assignedTo ? <b>{c.assignedTo.name}{c.assignedDepartment ? ` (${c.assignedDepartment})` : ''}</b> : <span className="text-slate-500">Unassigned</span>}{c.assignedTo && !c.acknowledgedAt && c.status === 'Assigned' && <span className="text-xs text-orange-300"> · not yet acknowledged</span>}</div>
                {d.work && <div className="flex items-center gap-2"><Wrench size={14} className="text-slate-400" /> {d.work.team} · {d.work.department} · {d.work.status}</div>}</div>
              <div className="flex" aria-hidden="true">{STAGES.map((s, i) => <div key={s} className="flex-1 text-center text-[10px] relative pt-4" style={{ color: i <= at ? '#e2e8f0' : '#64748b' }}><span className="absolute top-1 left-0 right-0 h-0.5" style={{ background: i <= at ? '#2dd4bf' : '#334155' }} /><span className="absolute top-0 left-1/2 -ml-1.5 w-3 h-3 rounded-full" style={{ background: i <= at ? '#2dd4bf' : '#334155' }} /><span className="hidden sm:inline">{s}</span></div>)}</div>
          {at >= 0 && <p className="sm:hidden text-center text-xs text-slate-300 -mt-2">Stage {at + 1} of {STAGES.length}: <b>{STAGES[at]}</b></p>}
              {['On Hold', 'Info Requested', 'Reopened', 'Rejected'].includes(c.status) && <p className="text-sm text-orange-300 flex items-center gap-2"><Ban size={14} /> Current status: {c.status}</p>}
            </div></div>

          {acts.length > 0 && <div className="bg-white/5 rounded-xl p-3 space-y-3"><div className="text-xs text-slate-400">Actions (the citizen is notified in the portal and by e-mail where applicable)</div>
            <div className="flex flex-wrap gap-2">{acts.map(x => <button key={x} className={FORMS[x].danger ? 'btn text-red-300' : x === acts[0] ? 'btn-p' : 'btn'} disabled={busy} onClick={() => { setForm(x); setText(''); setFile(null); setMsg(''); }}>{FORMS[x].label}</button>)}</div>
            {form && <form onSubmit={submit} className="space-y-2 border-t border-white/10 pt-3"><div className="text-sm font-semibold">{FORMS[form].label}</div>
              {form === 'merge' && <div className="space-y-1"><select className="inp" value={mergeTarget} onChange={e => setMergeTarget(e.target.value)} required aria-label="Complaint to merge into"><option value="">Merge into which complaint?</option>{(d.nearby || []).filter(n => !['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn'].includes(n.status)).map(n => <option key={n._id} value={n._id}>{n.workType} · {n.status} · {n.address || 'No address'} · {n.distance} m</option>)}</select><p className="text-xs text-slate-400">This complaint is closed as a duplicate. Its reporter and every supporter move to the chosen complaint and are notified.</p></div>}
              {form === 'assign' && <div className="flex flex-wrap gap-2">{isAdmin ? <select className="inp !w-auto" value={pick} onChange={e => setPick(e.target.value)} aria-label="Officer"><option value="">Assign to myself</option>{officers.map(o => <option key={o._id} value={o._id}>{o.name}{o.department ? ` · ${o.department}` : ''}</option>)}</select> : <span className="text-sm text-slate-300">The complaint will be assigned to you.</span>}
                <input className="inp !w-auto" placeholder={`Department (${DEPT[c.workType] || ''})`} maxLength={80} value={dept} onChange={e => setDept(e.target.value)} aria-label="Department" /></div>}
              {(FORMS[form].field || form === 'assign') && <textarea className="inp" rows={3} maxLength={form === 'resolve' ? 1000 : 500} placeholder={form === 'assign' ? 'Note for the citizen (optional, e.g. reason for reassignment)' : FORMS[form].ph} value={text} onChange={e => setText(e.target.value)} required={!!FORMS[form].field} aria-label="Text" />}
              {FORMS[form].file && <label className="text-xs text-slate-400 block">Photo evidence (optional, shown to the citizen) <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => setFile(e.target.files[0] || null)} /></label>}
              <div className="flex gap-2"><button className={FORMS[form].danger ? 'btn-p !bg-red-500 !text-white' : 'btn-p'} disabled={busy || (form === 'merge' && !mergeTarget)}>{busy ? 'Saving…' : 'Confirm'}</button><button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button></div></form>}</div>}
          {['Completed', 'Closed'].includes(c.status) && isAdmin && <p className="text-xs text-slate-400">A {c.status.toLowerCase()} complaint cannot be rejected. If it truly must be, reopen it first (a reason is required and is audit-logged), then reject it.</p>}
          {msg && <p className="text-sm text-red-400" role="alert">{msg}</p>}

          <div className="grid md:grid-cols-3 gap-5">
            <div className="md:col-span-2 space-y-2"><MapView items={mapItems} focusId={String(c._id)} selectedId={c._id} height={300} legend onSelect={onOpen} />
              <div className="flex flex-wrap gap-2 text-sm">
                <a className="btn flex items-center gap-2" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${dest}`}><Navigation size={14} /> Directions</a>
                <a className="btn flex items-center gap-2" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${dest}`}><ExternalLink size={14} /> Open in Google Maps</a>
                <button className="btn flex items-center gap-2" onClick={() => copy('geo', dest)}>{copied === 'geo' ? <Check size={14} /> : <Copy size={14} />} {Number(c.latitude).toFixed(5)}, {Number(c.longitude).toFixed(5)}</button></div></div>
            <div><h3 className="text-sm font-semibold mb-2">Nearby complaints <span className="text-slate-400 font-normal">(within 500 m)</span></h3>
              {!d.nearby.length && <p className="text-xs text-slate-500">None nearby. This looks like an isolated report.</p>}
              {d.nearby.length > 0 && <p className="text-xs text-orange-300 mb-2">{d.nearby.length} other report{d.nearby.length > 1 ? 's' : ''} close by. Check for duplicates or a bigger problem.</p>}
              <div className="space-y-2">{d.nearby.map(n => <button key={n._id} className="w-full text-left bg-white/5 hover:bg-white/10 rounded-lg p-2 text-xs flex items-center gap-2" onClick={() => onOpen && onOpen(String(n._id))}><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: COLORS[n.prediction.priorityLevel] }} /><span className="flex-1 min-w-0"><b>{n.workType}</b> · {n.status}<div className="text-slate-400 truncate">{n.address || 'No address'}</div></span><span className="text-slate-400">{n.distance} m</span></button>)}</div></div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Priority now" value={Math.round(p.priorityScore)} sub={`${p.priorityLevel}${trend ? ` · ${trend > 0 ? '+' : ''}${trend} since last scoring` : ''}`} />
            <Stat label="Risk score" value={Math.round(p.riskScore)} sub={`out of 100${p.scoredBy === 'fallback' ? ' · fallback scoring' : ''}`} />
            <Stat label="Without live conditions" value={Math.round(a.baseline.priorityScore)} sub={a.baseline.priorityLevel} />
            <Stat label="Rain + traffic impact" value={(a.liveImpact >= 0 ? '+' : '') + a.liveImpact} sub={`${a.priority.simulated ? 'SIMULATED · ' : ''}${Math.round(a.priority.expectedRainMm || 0)} mm rain · traffic ${a.priority.trafficLevel || 'n/a'}`} /></div>
          {c.imageUrl && c.resolution && c.resolution.imageUrl && <section><h3 className="text-sm font-semibold mb-2">Before and after</h3><BeforeAfter before={c.imageUrl} after={c.resolution.imageUrl} /></section>}
          <AppealCard staff appeal={d.appeal} />
          {['Completed', 'Closed', 'Rejected', 'Withdrawn', 'Merged'].includes(c.status) && <button className="btn text-xs" onClick={() => api.download(`/complaints/${id}/closure.pdf`, `closure-${c.referenceNo || id}.pdf`).catch(x => setMsg(x.message))}>Closure note (PDF)</button>}
          <WhyPriority a={a} level={p.priorityLevel} />
          <div><h3 className="text-sm font-semibold mb-2">Model features <span className="text-xs font-normal text-slate-500">(machine-learning priority only guides ordering; it never decides a rejection)</span></h3>
            <div className="flex flex-wrap gap-1 mb-3">{(p.explanation || []).map(e => <span key={e.feature} className="text-xs bg-white/10 rounded px-2 py-0.5">{e.label} +{e.impact}%</span>)}</div>
            {a.factors.map(f => <div key={f.key} className="flex items-center gap-3 text-sm my-1.5"><span className="w-28 sm:w-40 shrink-0 text-slate-300">{f.label}</span><div className="flex-1 h-2 bg-white/10 rounded"><div className="h-full rounded" style={{ width: f.value + '%', background: COLORS[p.priorityLevel] }} /></div><span className="w-28 text-right text-slate-400">{f.value}/100 · {f.share}%</span></div>)}</div>
          {a.history.length > 1 && <div><h3 className="text-sm font-semibold mb-2">Priority over time <span className="text-slate-400 font-normal">(teal = priority, blue = rainfall)</span></h3>
            <ResponsiveContainer height={160}><LineChart data={a.history.map(h => ({ ...h, time: new Date(h.t).toLocaleTimeString() }))}><XAxis dataKey="time" stroke="#94a3b8" tick={{ fontSize: 10 }} /><YAxis domain={[0, 100]} stroke="#94a3b8" /><Tooltip /><Line dataKey="priority" stroke="#2dd4bf" dot={false} /><Line dataKey="rainfall" stroke="#60a5fa" dot={false} /></LineChart></ResponsiveContainer></div>}

          <div className="grid md:grid-cols-2 gap-5">
            <div><h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Mail size={14} /> What the citizen has been told</h3>
              <ol className="space-y-2 max-h-64 overflow-y-auto pr-1">{[...d.timeline].reverse().map(e => <li key={e.id} className="text-sm"><div><b>{e.title}</b> <span className="text-xs text-slate-500">· {new Date(e.at).toLocaleString()}</span></div>
                {e.reply ? <div className="mt-1"><ReplyCard author={e.reply.authorName} at={e.at} text={e.reply.text} images={e.reply.images} /></div> : e.reason && <div className="text-xs text-slate-300 whitespace-pre-wrap">{e.reason}</div>}<div className="text-[11px] text-slate-500">{EMAIL[e.email] || e.email}</div></li>)}{!d.timeline.length && <li className="text-xs text-slate-500">No events yet.</li>}</ol>
              <h3 className="text-sm font-semibold mt-4 mb-2">Recommended response</h3>
              {a.recommendation.escalate && <p className="text-sm text-red-300 flex items-center gap-2 mb-2"><Siren size={14} /> Escalate: critical or emergency route</p>}
              <p className="text-sm">Department: <b>{a.recommendation.department}</b> · Respond within <b>{a.recommendation.sla}</b></p>
              <ul className="list-disc ml-5 text-sm mt-2 space-y-1">{a.recommendation.actions.map(x => <li key={x}>{x}</li>)}</ul>
              {d.feedback.length > 0 && <p className="text-sm mt-3">Citizen feedback: {d.feedback.map(f => `${f.rating}/5 ${f.comment || ''}`).join('; ')}</p>}</div>
            <div><h3 className="text-sm font-semibold mb-2 flex items-center gap-2"><Clock size={14} /> Internal activity &amp; notes <span className="text-xs font-normal text-slate-500">(staff only, never shown to the citizen)</span></h3>
              <div className="flex gap-2 mb-3"><input className="inp" maxLength={500} placeholder="Add an internal note" value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => e.key === 'Enter' && addNote()} aria-label="Internal note" />
                <button className="btn-p flex items-center gap-1" disabled={busy || !note.trim()} onClick={addNote}><MessageSquarePlus size={14} /> Add</button></div>
              <ol className="space-y-2 max-h-64 overflow-y-auto pr-1">{[...(c.activity || [])].reverse().map((x, i) => <li key={i} className="flex gap-2 text-sm"><span className="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0" style={{ background: DOT[x.type] || '#64748b' }} /><div><div>{x.text}</div><div className="text-xs text-slate-500">{x.byName} · {new Date(x.at).toLocaleString()}</div></div></li>)}
                {!(c.activity || []).length && <li className="text-xs text-slate-500">No activity recorded yet.</li>}</ol></div>
          </div>

          {isAdmin && <div className="border-t border-white/10 pt-4 space-y-3"><div className="flex flex-wrap items-center gap-3"><button className="btn flex items-center gap-2" disabled={busy} onClick={muteMail}><Mail size={14} /> {c.emailMuted ? 'Allow e-mails for this complaint' : 'Stop e-mails for this complaint'}</button><span className="text-xs text-slate-400">{c.emailMuted ? 'E-mails are stopped. The citizen still sees updates in the portal.' : `E-mails go to ${c.citizen?.email || 'the citizen'}${c.citizen?.emailControl?.blocked ? ' (all e-mails to this citizen are stopped in Accounts)' : ''}.`}</span></div>
            {!confirmDel ? <button className="btn flex items-center gap-2 text-red-300" onClick={() => setConfirmDel(true)}><Trash2 size={14} /> Delete complaint (admin)</button>
              : <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 space-y-2"><p className="text-sm text-red-200">This permanently deletes the complaint, its timeline, notifications, work order, feedback and photos. It cannot be undone.</p>
                <div className="flex gap-2"><button className="btn-p !bg-red-500 !text-white" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Yes, delete permanently'}</button><button className="btn" onClick={() => setConfirmDel(false)}>Cancel</button></div></div>}</div>}
        </>}
      </div>
    </div>
  );
}
