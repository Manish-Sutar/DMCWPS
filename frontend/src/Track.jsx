import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, CheckCircle2, Mail, MailWarning, Clock, Star } from 'lucide-react';
import { api, Badge, Photo, idemKey, useRealtime } from './api';
import { useT } from './i18n';
import ReplyCard from './ReplyCard';
import { BeforeAfter, ExpectedBy, ESC_TEXT, AppealCard } from './Phase2Parts';
const MAX_PHOTOS = 3, MAX_MB = 5, OK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DOT = { registered: '#38bdf8', review_started: '#a78bfa', review_completed: '#a78bfa', rejected: '#ef4444', assigned: '#2dd4bf', reassigned: '#2dd4bf', assignment_acknowledged: '#2dd4bf', work_started: '#22c55e', progress_update: '#22c55e', on_hold: '#eab308', resumed: '#22c55e',
  info_requested: '#f97316', info_provided: '#38bdf8', escalated: '#ef4444', resolved: '#22c55e', closed: '#64748b', reopened: '#f97316', feedback_received: '#64748b', withdrawn: '#64748b', merged: '#a78bfa', duplicate_merged: '#a78bfa', appeal_submitted: '#f97316', appeal_upheld: '#64748b' };
const STAGES = ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'Completed', 'Closed'];
const when = d => new Date(d).toLocaleString();
function EmailChip({ state, t }) {
  const m = { sent: [t('emailSent'), 'text-green-300', Mail], pending: [t('emailPending'), 'text-slate-300', Clock], failed: [t('emailFailed'), 'text-red-300', MailWarning], not_configured: [t('emailNotConfigured'), 'text-orange-300', MailWarning], off_by_preference: [t('emailOff'), 'text-slate-500', Mail], portal_only: [t('portalOnly'), 'text-slate-500', CheckCircle2] }[state] || [state, 'text-slate-400', Mail];
  const I = m[2]; return <span className={`inline-flex items-center gap-1 text-[11px] ${m[1]}`}><I size={11} /> {m[0]}</span>;
}
// Citizen complaint tracking: permanent timeline (from the database), live updates, and the actions the server says are allowed.
export default function Track({ id, onClose, onChanged }) {
  const { t } = useT(), [d, setD] = useState(null), [err, setErr] = useState(''), [form, setForm] = useState(null), [text, setText] = useState(''), [files, setFiles] = useState([]), [preview, setPreview] = useState(false), [rating, setRating] = useState(0), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const key = useRef(idemKey()), urls = useMemo(() => files.map(f => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach(u => URL.revokeObjectURL(u)), [urls]);
  const pick = list => {   // up to 3 photos, jpeg/png/webp, 5 MB each; checked here for a friendly message and again on the server
    const next = [...files, ...Array.from(list)]; if (next.length > MAX_PHOTOS) return setMsg(`You can attach up to ${MAX_PHOTOS} photos.`);
    const bad = next.find(f => !OK_TYPES.includes(f.type) || f.size > MAX_MB * 1048576); if (bad) return setMsg(`${bad.name}: only JPEG, PNG or WebP photos up to ${MAX_MB} MB are accepted.`); setMsg(''); setFiles(next);
  };
  const closeForm = () => { setForm(null); setPreview(false); setFiles([]); setText(''); };
  // Own complaint first; if it is one the citizen SUPPORTS, show the limited view (status + milestones, nothing about the reporter).
  const load = useCallback(() => api.get('/complaints/mine/' + id).then(x => { setD(x); setErr(''); }).catch(e => api.get('/complaints/supported/' + id).then(x => { setD({ limited: true, complaint: { ...x.complaint, description: 'You added your support to this report. You will be told when it is resolved.', imageUrl: null, actions: [], assignment: null, resolution: null, expectedBy: x.complaint.expectedBy, supportCount: 0 }, timeline: x.timeline.map(t => ({ ...t, summary: '', nextSteps: [], email: 'portal_only' })), feedback: null, appeal: null }); setErr(''); }).catch(() => setErr(e.message))), [id]);
  useEffect(() => { setD(null); load(); }, [load]);
  useEffect(() => { const h = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  const { connected } = useRealtime({ 'complaint:update': e => { if (e.complaintId === id) load(); } }, load);   // reconnect or fallback poll -> reload from the database
  const send = async (action, body) => {
    setBusy(true); setMsg('');
    try { const fd = new FormData(); Object.entries(body).forEach(([k, v]) => fd.append(k, v)); if (action === 'provide_info') files.forEach(f => fd.append('images', f));
      await api.postForm(`/complaints/mine/${id}/actions/${action}`, fd, { headers: { 'Idempotency-Key': key.current } }); key.current = idemKey();
      setForm(null); setPreview(false); setText(''); setFiles([]); setRating(0); await load(); onChanged && onChanged(); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const c = d && d.complaint, at = c ? STAGES.indexOf(c.status) : -1, acts = (c && c.actions) || [];
  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 overflow-y-auto p-3 md:p-8" onClick={onClose} role="dialog" aria-modal="true" aria-label={t('timeline')}>
      <div className="max-w-3xl mx-auto bg-slate-900 border border-white/10 rounded-2xl p-3 sm:p-5 space-y-5" onClick={e => e.stopPropagation()}>
        <div className="sm:hidden sticky top-0 z-10 -mx-3 -mt-3 mb-1 px-3 py-2 bg-slate-900/95 backdrop-blur border-b border-white/10 flex justify-end"><button className="btn" onClick={onClose}>Close ✕</button></div>
        {err && <div className="flex justify-between gap-3"><p className="text-red-400" role="alert">{err}</p><button className="btn" onClick={onClose}>{t('close')}</button></div>}
        {!d && !err && <p className="text-slate-400">Loading…</p>}
        {c && <>
          <div className="flex items-start justify-between gap-3">
            <div><h2 className="text-lg font-semibold flex flex-wrap items-center gap-2">{c.workType} <span className="text-xs font-normal bg-white/10 rounded px-2 py-0.5">{c.status}</span>{c.escalated && <span className="text-xs bg-red-500/20 text-red-300 rounded px-2 py-0.5">{ESC_TEXT[c.escalationLevel] || 'Escalated'}</span>}{c.supportCount > 0 && <span className="text-xs bg-white/10 rounded px-2 py-0.5">{c.supportCount} more {c.supportCount === 1 ? 'person' : 'people'} reported this too</span>}</h2>
              <p className="text-xs text-slate-400">{t('reference')}: <b className="text-slate-200">{c.referenceNo || '-'}</b> · {c.address || 'No address'}</p>
              <p className="mt-0.5"><ExpectedBy c={c} /></p>
              <p className="text-xs text-slate-500">{t('lastUpdated')}: {when(c.updatedAt)} · {connected ? t('live') : t('offlineMode')}</p></div>
            <button className="btn" onClick={onClose} aria-label={t('close')}><X size={16} /></button></div>
          <div className="flex" aria-hidden="true">{STAGES.map((s, i) => <div key={s} className="flex-1 text-center text-[10px] relative pt-4" style={{ color: i <= at ? '#e2e8f0' : '#64748b' }}>
            <span className="absolute top-1 left-0 right-0 h-0.5" style={{ background: i <= at ? '#2dd4bf' : '#334155' }} /><span className="absolute top-0 left-1/2 -ml-1.5 w-3 h-3 rounded-full" style={{ background: i <= at ? '#2dd4bf' : '#334155' }} /><span className="hidden sm:inline">{s}</span></div>)}</div>
          {at >= 0 && <p className="sm:hidden text-center text-xs text-slate-300 -mt-2">Stage {at + 1} of {STAGES.length}: <b>{STAGES[at]}</b></p>}
          {c.status === 'Rejected' && <p className="text-sm text-red-300">This complaint was rejected. The reason is shown in the timeline below.</p>}
          {c.status === 'Withdrawn' && <p className="text-sm text-slate-300">You withdrew this complaint. No further work will be done on it.</p>}
          {c.status === 'Merged' && <p className="text-sm text-violet-300">This report was a duplicate and was merged into another complaint. You are now a supporter of it and will be told when it is resolved.</p>}
          <div className="grid sm:grid-cols-2 gap-3">
            {c.imageUrl && !(c.resolution && c.resolution.imageUrl) && <Photo url={c.imageUrl} big alt="Your photo" />}
            <div className="space-y-2 text-sm">
              <p className="whitespace-pre-wrap">{c.description || 'No description.'}</p>
              {c.priorityLevel && <p><Badge level={c.priorityLevel} /></p>}
              {c.assignment && <div className="bg-white/5 rounded-xl p-3"><div className="text-xs text-slate-400">{t('assignedTo')}</div><div><b>{c.assignment.officerName || 'A municipal officer'}</b>{c.assignment.department && <> · {c.assignment.department} {t('department').toLowerCase()}</>}</div>
                {c.assignment.assignedAt && <div className="text-xs text-slate-500">{when(c.assignment.assignedAt)}{c.assignment.acknowledged ? ' · acknowledged' : ''}</div>}</div>}
            </div></div>
          {c.resolution && <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-3 space-y-2"><div className="text-sm font-semibold text-green-300">{t('resolution')}</div><p className="text-sm whitespace-pre-wrap">{c.resolution.summary}</p>
            {c.resolution.imageUrl && (c.imageUrl ? <BeforeAfter before={c.imageUrl} after={c.resolution.imageUrl} /> : <Photo url={c.resolution.imageUrl} big alt="Resolution evidence" />)}</div>}
          <AppealCard appeal={d.appeal} />
          {d.infoRequest && <div className="bg-orange-500/10 border border-orange-500/30 rounded-xl p-3 text-sm"><b>We need information from you:</b><p className="mt-1 whitespace-pre-wrap">{d.infoRequest.message}</p></div>}

          {acts.length > 0 && <div className="flex flex-wrap gap-2">
            {acts.includes('provide_info') && <button className="btn-p" onClick={() => setForm('provide_info')}>{t('provideInfo')}</button>}
            {acts.includes('reopen') && <button className="btn" onClick={() => setForm('reopen')}>{t('reopen')}</button>}
            {acts.includes('feedback') && !d.feedback && <button className="btn" onClick={() => setForm('feedback')}>{t('rateService')}</button>}
            {acts.includes('appeal') && <button className="btn" onClick={() => setForm('appeal')}>Appeal this closure</button>}
            {acts.includes('withdraw') && <button className="btn text-red-300" onClick={() => setForm('withdraw')}>Withdraw complaint</button>}</div>}
          {!d.limited && <div className="flex flex-wrap gap-2"><button className="btn text-xs" onClick={() => api.download(`/complaints/mine/${id}/slip.pdf`, `acknowledgment-${c.referenceNo || id}.pdf`).catch(e => setMsg(e.message))}>Download acknowledgment slip (PDF)</button>
            {['Completed', 'Closed', 'Rejected', 'Withdrawn', 'Merged'].includes(c.status) && <button className="btn text-xs" onClick={() => api.download(`/complaints/mine/${id}/closure.pdf`, `closure-${c.referenceNo || id}.pdf`).catch(e => setMsg(e.message))}>Download closure note (PDF)</button>}</div>}
          {d.feedback && <p className="text-sm text-slate-300">Your rating: {'★'.repeat(d.feedback.rating)}{'☆'.repeat(5 - d.feedback.rating)} {d.feedback.comment}</p>}
          {form && <form className="bg-white/5 rounded-xl p-3 space-y-2" onSubmit={e => { e.preventDefault(); if (form === 'provide_info' && !preview) return setPreview(true); form === 'feedback' ? send('feedback', { rating, comment: text }) : send(form, ['reopen', 'withdraw', 'appeal'].includes(form) ? { reason: text } : { text }); }}>
            {form === 'feedback' ? <div className="flex gap-1" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRating(n)}><Star size={26} className={n <= rating ? 'fill-yellow-400 text-yellow-400' : 'text-slate-500'} /></button>)}</div> : null}
            {form === 'provide_info' && preview ? <>
              <p className="text-xs text-slate-400">This is how your reply will look to the team. Check it, then send.</p>
              <ReplyCard preview author={c.citizenName || 'You'} text={text} images={urls} />
              <div className="flex gap-2"><button className="btn-p" disabled={busy}>{busy ? '…' : t('send')}</button><button type="button" className="btn" disabled={busy} onClick={() => setPreview(false)}>Edit</button></div></> : <>
              <textarea className="inp" rows={3} maxLength={form === 'provide_info' ? 1000 : 500} placeholder={form === 'withdraw' ? 'Why are you withdrawing this complaint? (at least 10 characters)' : form === 'appeal' ? 'Why are you appealing? What is still wrong? (at least 10 characters)' : form === 'reopen' ? 'Why should this complaint be reopened? (at least 10 characters)' : form === 'feedback' ? 'Comments (optional)' : 'Your reply'} value={text} onChange={e => setText(e.target.value)} required={form !== 'feedback'} aria-label="Message" />
              {form === 'provide_info' && <div className="space-y-2"><label className="text-xs text-slate-400 block">Photos (optional, up to {MAX_PHOTOS}) <input type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={files.length >= MAX_PHOTOS} onChange={e => { pick(e.target.files); e.target.value = ''; }} /></label>
                {files.length > 0 && <div className="flex gap-2 flex-wrap">{files.map((f, i) => <div key={urls[i]} className="relative"><Photo url={urls[i]} alt={f.name} /><button type="button" className="absolute -top-1 -right-1 bg-slate-800 rounded-full p-0.5" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={12} /></button></div>)}</div>}</div>}
              <div className="flex gap-2"><button className="btn-p" disabled={busy || (form === 'feedback' && !rating)}>{busy ? '…' : form === 'provide_info' ? 'Preview' : t('send')}</button><button type="button" className="btn" onClick={closeForm}>{t('close')}</button></div></>}</form>}
          {msg && <p className="text-sm text-red-400" role="alert">{msg}</p>}

          <div><h3 className="text-sm font-semibold mb-3">{t('timeline')}</h3>
            <ol className="space-y-4 border-l border-white/10 ml-1.5 pl-5">{[...d.timeline].reverse().map(e => <li key={e.id} className="relative">
              <span className="absolute -left-[27px] top-1 w-3 h-3 rounded-full" style={{ background: DOT[e.type] || '#64748b' }} />
              <div className="flex flex-wrap items-baseline gap-x-3"><b className="text-sm">{e.title}</b><span className="text-xs text-slate-500">{when(e.at)}</span></div>
              {e.fromStatus && e.toStatus && e.fromStatus !== e.toStatus && <div className="text-xs text-slate-400">{e.fromStatus} → {e.toStatus}</div>}
              {e.reply ? <div className="mt-1"><ReplyCard author={e.reply.authorName} at={e.at} text={e.reply.text} images={e.reply.images} /></div> : <p className="text-sm text-slate-200 mt-0.5">{e.summary}</p>}
              {e.reason && <div className="mt-1 text-sm bg-white/5 border-l-4 border-teal-400/60 rounded px-3 py-2"><div className="text-xs text-slate-400">{t('reason')}</div><div className="whitespace-pre-wrap">{e.reason}</div></div>}
              {e.note && <div className="mt-1 text-sm bg-white/5 border-l-4 border-green-400/60 rounded px-3 py-2 whitespace-pre-wrap">{e.note}</div>}
              {e.assignment && <div className="text-xs text-slate-400 mt-1">{e.assignment.department}{e.assignment.officerName ? ` · ${e.assignment.officerName}` : ''}</div>}
              {e.resolution && e.resolution.imageUrl && <div className="mt-2 max-w-xs"><Photo url={e.resolution.imageUrl} alt="Resolution evidence" big /></div>}
              {e.nextSteps.length > 0 && <div className="mt-1 text-xs text-slate-400"><span className="font-semibold">{t('nextSteps')}: </span>{e.nextSteps.join(' ')}</div>}
              <div className="mt-1"><EmailChip state={e.email} t={t} /></div></li>)}</ol>
            {!d.timeline.length && <p className="text-sm text-slate-400">No events yet.</p>}</div>
        </>}
      </div>
    </div>
  );
}
