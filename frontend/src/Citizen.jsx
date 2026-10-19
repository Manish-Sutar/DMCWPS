import { useCallback, useEffect, useState } from 'react';
import { MapPin, ImagePlus, Search, CheckCircle2 } from 'lucide-react';
import { api, Badge, Photo, useRealtime } from './api';
import { useT } from './i18n';
import MapView from './Map';
import Track from './Track';
const TYPES = ['Road Damage', 'Drainage Overflow', 'Water Supply Leak', 'Streetlight Failure', 'Garbage Overflow', 'Fallen Tree'];
const STATUSES = ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Info Requested', 'Completed', 'Closed', 'Rejected', 'Reopened', 'Merged', 'Withdrawn'];
const blank = { workType: TYPES[0], severity: 'Medium', description: '', address: '', latitude: 19.9975, longitude: 73.7898, emergencyRoute: false, trafficImpact: false, roadType: 'unknown' };
const MAX_MB = 5, OK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const EMAIL_TEXT = { pending: 'A confirmation e-mail is queued and will be sent shortly.', sent: 'A confirmation e-mail has been sent to your registered address.', failed: 'The confirmation e-mail could not be sent yet. We will keep retrying. Your complaint is safe.',
  not_configured: 'E-mail delivery is not set up on this server yet. Your complaint is registered and visible here.', off_by_preference: 'E-mail is switched off for this update.', portal_only: 'Notification is shown in the portal.' };
export default function Citizen({ openId, onOpened, onOpen }) {
  const { t } = useT();
  const [f, setF] = useState(blank), [list, setList] = useState({ items: [], total: 0, page: 1, pages: 1 }), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  const [similar, setSimilar] = useState({ items: [], radiusM: 200 }), [supportedList, setSupportedList] = useState([]), [supMsg, setSupMsg] = useState(''), [file, setFile] = useState(null), [preview, setPreview] = useState(null), [inputKey, setInputKey] = useState(0), [q, setQ] = useState(''), [fStatus, setFStatus] = useState(''), [page, setPage] = useState(1), [track, setTrack] = useState(null);
  const load = useCallback(() => api.get(`/complaints/mine?page=${page}&limit=8&q=${encodeURIComponent(q)}&status=${encodeURIComponent(fStatus)}`).then(d => { setList(d); setLoaded(true); }).catch(e => setMsg(m => (m && m.ok ? m : { err: e.message }))), [page, q, fStatus]);
  useEffect(() => { const id = setTimeout(load, q ? 250 : 0); return () => clearTimeout(id); }, [load, q]);                       // debounced search
  const { connected } = useRealtime({ 'complaint:update': () => load() }, load);                                          // live updates; polls every 10 s only if the socket is down
  useEffect(() => { if (openId) { setTrack(openId); onOpened && onOpened(); } }, [openId, onOpened]);
  useEffect(() => { if (!file) { setPreview(null); return; } const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u); }, [file]);
  // Is this problem already reported nearby? (same type, still open, ~200 m). Looked up after the citizen stops moving the pin / changing the type.
  useEffect(() => { const lat = +f.latitude, lng = +f.longitude; if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const id = setTimeout(() => api.get(`/complaints/nearby?lat=${lat}&lng=${lng}&workType=${encodeURIComponent(f.workType)}`).then(setSimilar).catch(() => setSimilar({ items: [], radiusM: 200 })), 600); return () => clearTimeout(id); }, [f.latitude, f.longitude, f.workType]);
  const loadSupported = useCallback(() => api.get('/complaints/supported').then(setSupportedList).catch(() => {}), []);
  useEffect(() => { loadSupported(); }, [loadSupported]);
  const addSupport = async x => { setSupMsg(''); try { await api.post('/complaints/support/' + x.id); setSupMsg(`Thank you. Your support was added to ${x.referenceNo}. You do not need to file a new complaint and you will be told when it is resolved.`); setSimilar(s => ({ ...s, items: s.items.map(i => (i.id === x.id ? { ...i, supported: true, supportCount: i.supportCount + 1 } : i)) })); loadSupported(); } catch (e) { setSupMsg(e.message); } };
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const locate = () => navigator.geolocation?.getCurrentPosition(p => setF({ ...f, latitude: +p.coords.latitude.toFixed(5), longitude: +p.coords.longitude.toFixed(5) }));
  const pickFile = e => {
    const x = e.target.files[0]; if (!x) return;
    if (!OK_TYPES.includes(x.type)) { setMsg({ err: 'Please choose a PNG, JPG or WebP image.' }); setInputKey(k => k + 1); return; }
    if (x.size > MAX_MB * 1024 * 1024) { setMsg({ err: `The image must be smaller than ${MAX_MB} MB.` }); setInputKey(k => k + 1); return; }
    setMsg(null); setFile(x);
  };
  const submit = async e => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const fd = new FormData(); Object.entries(f).forEach(([k, v]) => fd.append(k, String(v))); if (file) fd.append('image', file);
      const c = await api.postForm('/complaints', fd); setMsg({ ok: c }); setF(blank); setFile(null); setInputKey(k => k + 1); setPage(1); load();
    } catch (x) { setMsg({ err: x.message }); } finally { setBusy(false); }
  };
  const open = id => { setTrack(id); onOpen && onOpen(null); };
  return (
    <div className="grid lg:grid-cols-2 gap-5">
      <form onSubmit={submit} className="glass space-y-3">
        <h2 className="font-semibold">{t('report')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-sm text-slate-400">Problem type<select className="inp mt-1" value={f.workType} onChange={set('workType')}>{TYPES.map(x => <option key={x}>{x}</option>)}</select></label>
          <label className="text-sm text-slate-400">Severity<select className="inp mt-1" value={f.severity} onChange={set('severity')}>{['Low', 'Medium', 'High'].map(x => <option key={x}>{x}</option>)}</select></label>
        </div>
        <input className="inp" placeholder="Street or landmark" aria-label="Street or landmark" value={f.address} onChange={set('address')} />
        <textarea className="inp" rows={2} maxLength={1000} placeholder="What is wrong?" aria-label="Description" value={f.description} onChange={set('description')} />
        <div className="flex gap-2 items-center">
          <input className="inp" type="number" step="any" value={f.latitude} onChange={set('latitude')} aria-label="Latitude" />
          <input className="inp" type="number" step="any" value={f.longitude} onChange={set('longitude')} aria-label="Longitude" />
          <button type="button" className="btn flex items-center gap-1 whitespace-nowrap" onClick={locate}><MapPin size={14} /> Use mine</button>
        </div>
        <MapView height={220} picked={[+f.latitude, +f.longitude]} onPick={(latitude, longitude) => setF(p => ({ ...p, latitude, longitude }))} />
        <p className="text-xs text-slate-500">Tap the map to set the location.</p>
        {similar.items.length > 0 && <div className="rounded-xl border border-sky-400/40 bg-sky-400/10 p-3 space-y-2" role="region" aria-label="Already reported nearby">
          <div className="text-sm font-semibold">Already reported nearby?</div><p className="text-xs text-slate-300">These open complaints of the same type are within about {similar.radiusM} m. If one is your problem, add your support instead of filing again: the team sees that more people are affected and you are told when it is fixed.</p>
          {similar.items.map(x => <div key={x.id} className="bg-white/5 rounded-lg p-2 flex gap-3 items-center">{x.imageUrl && <Photo url={x.imageUrl} />}<div className="flex-1 min-w-0 text-sm"><b>{x.referenceNo}</b> · {x.status}<div className="text-xs text-slate-400 truncate">{x.address || 'No address'} · {x.distanceM} m away · {x.supportCount} supporter{x.supportCount === 1 ? '' : 's'} · reported {new Date(x.reportedAt).toLocaleDateString()}</div></div>
            {x.mine ? <span className="text-xs text-slate-400">Your complaint</span> : x.supported ? <span className="text-xs text-green-300">You support this</span> : <button type="button" className="btn-p whitespace-nowrap" onClick={() => addSupport(x)}>Add my support</button>}</div>)}
          {supMsg && <p className="text-xs text-teal-200" role="status">{supMsg}</p>}<p className="text-xs text-slate-400">Not the same problem? Just continue and submit your complaint below.</p></div>}
        <label className="text-sm text-slate-400 block">What kind of road is it? <span className="text-xs text-slate-500">(helps us judge how much traffic it affects)</span><select className="inp mt-1" value={f.roadType} onChange={set('roadType')}><option value="unknown">Not sure</option><option value="main">Main road / highway</option><option value="collector">Busy local road</option><option value="local">Quiet lane / residential street</option></select></label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={f.emergencyRoute} onChange={set('emergencyRoute')} /> It blocks an emergency route</label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={f.trafficImpact} onChange={set('trafficImpact')} /> It is slowing traffic</label>
        <div className="flex items-center gap-3">
          <label className="btn inline-flex items-center gap-2 cursor-pointer"><ImagePlus size={14} /> {file ? 'Change photo' : 'Add photo'}
            <input key={inputKey} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pickFile} /></label>
          {file && <button type="button" className="text-xs text-slate-400 underline" onClick={() => { setFile(null); setInputKey(k => k + 1); }}>Remove</button>}
        </div>
        {preview && <img src={preview} alt="Preview of the selected photo" className="h-28 rounded-lg" />}
        <div><button className="btn-p" disabled={busy}>{busy ? (file ? 'Uploading & registering…' : 'Registering…') : t('submit')}</button></div>
        {msg?.err && <p className="text-sm text-red-400" role="alert">{msg.err}</p>}
        {msg?.ok && <div className="text-sm bg-teal-400/10 border border-teal-400/30 rounded-lg p-3 space-y-1" role="status">
          <div className="flex items-center gap-2 font-semibold"><CheckCircle2 size={16} className="text-teal-300" /> Complaint registered successfully</div>
          <div>{t('reference')}: <b className="tracking-wide">{msg.ok.referenceNo}</b></div>
          <div>Priority <Badge level={msg.ok.prediction.priorityLevel} /> ({msg.ok.prediction.priorityScore}/100){msg.ok.imageUrl ? ' · photo attached' : ''}</div>
          <div className="text-xs text-slate-300">{EMAIL_TEXT[msg.ok.emailStatus] || EMAIL_TEXT.pending}</div>
          <div className="flex flex-wrap gap-1">{msg.ok.prediction.explanation?.map(x => <span key={x.feature} className="text-xs bg-white/10 rounded px-2 py-0.5">{x.label} +{x.impact}%</span>)}</div>
          <button type="button" className="text-teal-300 underline text-xs" onClick={() => open(msg.ok.id)}>Track this complaint</button></div>}
      </form>
      <div className="glass">
        <div className="flex items-center justify-between mb-3"><h2 className="font-semibold">{t('myComplaints')}</h2><span className={`text-xs ${connected ? 'text-green-400' : 'text-orange-300'}`}>{connected ? '● ' + t('live') : '○ ' + t('offlineMode')}</span></div>
        <div className="flex flex-wrap gap-2 mb-3">
          <div className="relative flex-1 min-w-[160px]"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input className="inp !pl-8" placeholder={t('search')} aria-label={t('search')} value={q} onChange={e => { setQ(e.target.value); setPage(1); }} /></div>
          <select className="inp !w-auto" value={fStatus} onChange={e => { setFStatus(e.target.value); setPage(1); }} aria-label={t('status')}><option value="">{t('allStatuses')}</option>{STATUSES.map(x => <option key={x}>{x}</option>)}</select></div>
        {loaded && !list.items.length && <p className="text-sm text-slate-400">{q || fStatus ? 'No complaints match your search.' : t('noComplaints')}</p>}
        <div className="space-y-2">{list.items.map(c => (
          <button key={c.id} onClick={() => open(c.id)} className="w-full text-left bg-white/5 hover:bg-white/10 rounded-xl p-3 flex gap-3 items-start">
            {c.imageUrl && <Photo url={c.imageUrl} />}
            <div className="flex-1 min-w-0">
              <div className="flex justify-between gap-2"><b className="truncate">{c.workType}</b><span className="text-xs bg-white/10 rounded px-2 py-0.5 whitespace-nowrap">{c.status}</span></div>
              <div className="text-xs text-slate-400 truncate">{c.referenceNo} · {c.address || 'No address'}</div>
              <div className="text-xs text-slate-500">{t('lastUpdated')}: {new Date(c.updatedAt).toLocaleString()}</div></div></button>))}</div>
        {list.pages > 1 && <div className="flex items-center justify-between mt-3 text-sm"><button className="btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('previous')}</button><span className="text-slate-400">{list.page} / {list.pages}</span><button className="btn" disabled={page >= list.pages} onClick={() => setPage(p => p + 1)}>{t('next')}</button></div>}
      </div>
      {supportedList.length > 0 && <div className="glass lg:col-span-2"><h2 className="font-semibold mb-2">Complaints I support</h2><div className="grid md:grid-cols-2 gap-2">{supportedList.map(x => <button key={x.id} onClick={() => open(x.id)} className="text-left bg-white/5 hover:bg-white/10 rounded-xl p-3"><div className="flex justify-between gap-2"><b className="truncate">{x.workType}</b><span className="text-xs bg-white/10 rounded px-2 py-0.5">{x.status}</span></div><div className="text-xs text-slate-400 truncate">{x.referenceNo} · {x.address || 'No address'}{x.viaMerge ? ' · your report was merged into this one' : ''}</div></button>)}</div></div>}
      {track && <Track id={track} onClose={() => setTrack(null)} onChanged={load} />}
    </div>
  );
}
