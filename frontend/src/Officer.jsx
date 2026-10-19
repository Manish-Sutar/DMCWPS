import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowDown, Search, Download, X } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { api, Badge, COLORS, Photo, SlaChip, slaInfo, useRealtime } from './api';
import MapView from './Map';
import ComplaintDetail from './ComplaintDetail';
import Admin from './Admin';
import PriorityBar from './PriorityBar';
const TYPES = ['Road Damage', 'Drainage Overflow', 'Water Supply Leak', 'Streetlight Failure', 'Garbage Overflow', 'Fallen Tree'];
const OPEN_STATUSES = ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Info Requested', 'Reopened'];
const POLL_MS = 10000;
const time = c => new Date(c.createdAt).getTime();
// Single source of truth for ordering: highest priorityScore first, ties -> newest first.
const sortByPriority = list => [...list].filter(c => c.prediction).sort((a, b) => (b.prediction.priorityScore - a.prediction.priorityScore) || (time(b) - time(a)));
const SORTS = { priority: ['Priority (high to low)', null], newest: ['Newest first', (a, b) => time(b) - time(a)], oldest: ['Oldest first', (a, b) => time(a) - time(b)],
  risk: ['Risk score', (a, b) => b.prediction.riskScore - a.prediction.riskScore] };
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // quote + neutralise spreadsheet formulas
function exportCsv(list) {
  const head = ['reference', 'id', 'type', 'status', 'priority_level', 'priority_score', 'risk_score', 'severity', 'address', 'latitude', 'longitude', 'reported_by', 'email', 'assigned_to', 'created', 'image_url'];
  const rows = list.map(c => [c.referenceNo, c._id, c.workType, c.status, c.prediction.priorityLevel, c.prediction.priorityScore, c.prediction.riskScore, c.severity, c.address, c.latitude, c.longitude,
    c.citizen?.name, c.citizen?.email, c.assignedTo?.name, new Date(c.createdAt).toISOString(), c.imageUrl]);
  const url = URL.createObjectURL(new Blob([[head, ...rows].map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `complaints-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const Kpi = ({ label, value, tone }) => <div className="glass !p-3"><div className="text-xs text-slate-400">{label}</div><div className="text-2xl font-semibold" style={tone ? { color: tone } : {}}>{value}</div></div>;

export default function Officer({ user }) {
  const [q, setQ] = useState([]), [tab, setTab] = useState('queue'), [err, setErr] = useState('');
  const [last, setLast] = useState(null), [note, setNote] = useState(''), [loaded, setLoaded] = useState(false);
  const [delta, setDelta] = useState({}), [selected, setSelected] = useState(null), [closed, setClosed] = useState({ items: [], total: 0, page: 1, pages: 1 }), [cPage, setCPage] = useState(1), [mine, setMine] = useState(null), [toasts, setToasts] = useState([]);
  const isAdmin = user?.role === 'admin';
  const [fLevel, setFLevel] = useState('All'), [fStatus, setFStatus] = useState('All'), [fType, setFType] = useState('All'), [fWho, setFWho] = useState('All'), [search, setSearch] = useState(''), [sortKey, setSortKey] = useState('priority');
  const ranks = useRef({}), deltaTimer = useRef(), inflight = useRef(false), lastPush = useRef(0), mounted = useRef(true), seen = useRef(null), mineIds = useRef(null);

  const toast = useCallback(t => { const id = Math.random().toString(36).slice(2); setToasts(x => [...x.slice(-2), { id, ...t }]); setTimeout(() => mounted.current && setToasts(x => x.filter(y => y.id !== id)), 9000); }, []);
  // Every fresh list (poll, SSE push or manual action) goes through here: sort, track rank changes, alert on new complaints, store.
  const apply = useCallback(list => {
    if (!mounted.current) return;
    const sorted = sortByPriority(list), d = {};
    sorted.forEach((c, i) => { const r = ranks.current[c._id]; if (r != null && r !== i) d[c._id] = r - i; });
    ranks.current = Object.fromEntries(sorted.map((c, i) => [c._id, i]));
    if (seen.current) sorted.filter(c => !seen.current.has(c._id) && c.description !== 'Auto-generated live report').slice(0, 3)
      .forEach(c => toast({ cid: c._id, text: `New ${c.prediction.priorityLevel} complaint: ${c.workType}`, level: c.prediction.priorityLevel }));
    const myNow = new Set(sorted.filter(c => c.assignedTo && String(c.assignedTo._id) === String(user?.id)).map(c => c._id));
    if (mineIds.current) sorted.filter(c => myNow.has(c._id) && !mineIds.current.has(c._id)).slice(0, 3).forEach(c => toast({ cid: c._id, text: `Assigned to you: ${c.workType} (${c.referenceNo || ''})`, level: c.prediction.priorityLevel }));
    mineIds.current = myNow;
    seen.current = new Set(sorted.map(c => c._id));
    setQ(sorted); setLoaded(true); setLast(new Date()); setErr('');
    if (Object.keys(d).length) { setDelta(d); clearTimeout(deltaTimer.current); deltaTimer.current = setTimeout(() => setDelta({}), 4000); }
  }, [toast, user]);
  const load = useCallback(() => api.get('/complaints/queue').then(apply).catch(e => { if (e.name !== 'AbortError' && mounted.current) setErr(e.message); }), [apply]);
  const loadClosed = useCallback(() => api.get(`/complaints/closed?page=${cPage}&limit=20`).then(x => mounted.current && setClosed(x)).catch(e => mounted.current && setErr(e.message)), [cPage]);
  const loadMine = useCallback(() => !isAdmin && api.get('/dashboard/my-stats').then(x => mounted.current && setMine(x)).catch(() => {}), [isAdmin]);

  // ---- 10-second polling: ONE interval, cleaned up on unmount, never overlapping requests ----
  useEffect(() => {
    mounted.current = true;
    const ctrl = new AbortController();
    const tick = async () => {
      if (inflight.current || document.hidden || Date.now() - lastPush.current < POLL_MS - 1500) return; // skip if a request is running, tab hidden, or SSE just delivered fresh data
      inflight.current = true;
      try { apply(await api.get('/complaints/queue', { signal: ctrl.signal })); }
      catch (e) { if (e.name !== 'AbortError' && mounted.current) setErr(e.message); }
      finally { inflight.current = false; }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { mounted.current = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); ctrl.abort(); clearTimeout(deltaTimer.current); };
  }, [apply]);
  useEffect(() => { // resolved history refreshes on the same 10 s rhythm, only while its tab is open
    if (tab !== 'history') return; loadClosed(); const id = setInterval(() => !document.hidden && loadClosed(), POLL_MS); return () => clearInterval(id);
  }, [tab, loadClosed]);
  useEffect(() => { loadMine(); const id = setInterval(() => !document.hidden && loadMine(), 30000); return () => clearInterval(id); }, [loadMine]);
  // Real-time over Socket.IO (staff room): the server only says "something changed"; the data itself always comes from the authorised REST endpoints.
  useRealtime({
    'queue:changed': () => { lastPush.current = Date.now(); load(); loadMine(); },
    'priority:update': () => { lastPush.current = Date.now(); load(); },   // the engine re-scored some complaints (every <=10 s)
    'escalation:alert': d => { toast({ cid: d.complaintId, text: d.message, level: 'High' }); load(); },
    'priority:critical': d => { toast({ cid: d.complaintId, text: d.message, level: 'Critical' }); load(); },
  }, load, 0); // the 10-second polling above already covers a dropped socket
  const needle = search.trim().toLowerCase();
  const filtered = q.filter(c => (fLevel === 'All' || c.prediction.priorityLevel === fLevel) && (fStatus === 'All' || c.status === fStatus) && (fType === 'All' || c.workType === fType)
    && (fWho === 'All' || (fWho === 'Unassigned' ? !c.assignedTo : String(c.assignedTo?._id) === String(user?.id)))
    && (!needle || [c.referenceNo, c._id, c.workType, c.address, c.description, c.citizen?.name, c.citizen?.email, c.assignedTo?.name].some(v => String(v || '').toLowerCase().includes(needle))));
  const shown = SORTS[sortKey][1] ? [...filtered].sort(SORTS[sortKey][1]) : filtered; // priority order is already applied in apply()
  const overdue = q.filter(c => slaInfo(c)?.overdue).length, unassigned = q.filter(c => !c.assignedTo).length;
  const avg = q.length ? Math.round(q.reduce((a, c) => a + c.prediction.priorityScore, 0) / q.length) : 0;
  const count = f => Object.entries(q.reduce((a, c) => (a[f(c)] = (a[f(c)] || 0) + 1, a), {}));
  const byType = count(c => c.workType).map(([name, n]) => ({ name, n }));
  const byLevel = count(c => c.prediction.priorityLevel).map(([name, value]) => ({ name, value }));
  const risk = [0, 20, 40, 60, 80].map(lo => ({ name: `${lo}-${lo + 20}`, n: q.filter(c => c.prediction.riskScore >= lo && c.prediction.riskScore < lo + 20 + (lo === 80 ? 1 : 0)).length }));
  const sel = 'inp !w-auto !py-1';
  const filtersOn = fLevel !== 'All' || fStatus !== 'All' || fType !== 'All' || fWho !== 'All' || needle;
  return (
    <div className="space-y-5">
      {mine && <div className="grid grid-cols-2 md:grid-cols-5 gap-3" aria-label="My workload">
        <Kpi label="Assigned to me" value={mine.assignedOpen} /><Kpi label="Waiting for my acknowledgement" value={mine.awaitingAcknowledgement} tone={mine.awaitingAcknowledgement ? COLORS.Medium : undefined} />
        <Kpi label="My overdue" value={mine.overdue} tone={mine.overdue ? COLORS.Critical : undefined} /><Kpi label="Resolved (30 days)" value={mine.resolvedLast30Days} /><Kpi label="Avg hours to resolve" value={mine.avgResolutionHours ?? '-'} /></div>}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Kpi label="Open complaints" value={q.length} /><Kpi label="Critical" value={q.filter(c => c.prediction.priorityLevel === 'Critical').length} tone={COLORS.Critical} />
        <Kpi label="High" value={q.filter(c => c.prediction.priorityLevel === 'High').length} tone={COLORS.High} /><Kpi label="Past SLA" value={overdue} tone={overdue ? COLORS.Critical : undefined} />
        <Kpi label="Unassigned" value={unassigned} tone={unassigned ? COLORS.Medium : undefined} /><Kpi label="Avg priority" value={avg} />
      </div>
      <PriorityBar isAdmin={isAdmin} last={last} note={note} onOpen={setSelected} />
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="tabbar">{[['queue', 'Queue'], ['map', 'Map'], ['analytics', 'Analytics'], ['history', 'Resolved'], ...(isAdmin ? [['admin', 'Administration']] : [])].map(([t, n]) => <button key={t} className={tab === t ? 'btn-p' : 'btn'} onClick={() => setTab(t)}>{n}</button>)}
        {(tab === 'queue' || tab === 'map') && <button className="btn flex items-center gap-2 ml-auto" disabled={!shown.length} onClick={() => exportCsv(shown)}><Download size={14} /> Export CSV ({shown.length})</button>}</div>

      {(tab === 'queue' || tab === 'map') && <div className="glass !py-3 flex flex-wrap gap-2 items-center text-sm text-slate-400">
        <div className="relative w-full sm:w-auto"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2" /><input className="inp !pl-8 sm:!w-56" placeholder="Search ID, type, address, name…" value={search} onChange={e => setSearch(e.target.value)} /></div>
        <select className={sel} value={fLevel} onChange={e => setFLevel(e.target.value)} aria-label="Priority">{['All', 'Critical', 'High', 'Medium', 'Low'].map(x => <option key={x} value={x}>{x === 'All' ? 'All priorities' : x}</option>)}</select>
        <select className={sel} value={fStatus} onChange={e => setFStatus(e.target.value)} aria-label="Status">{['All', ...OPEN_STATUSES].map(x => <option key={x} value={x}>{x === 'All' ? 'All statuses' : x}</option>)}</select>
        <select className={sel} value={fType} onChange={e => setFType(e.target.value)} aria-label="Type">{['All', ...TYPES].map(x => <option key={x} value={x}>{x === 'All' ? 'All types' : x}</option>)}</select>
        <select className={sel} value={fWho} onChange={e => setFWho(e.target.value)} aria-label="Assignment">{[['All', 'Everyone'], ['Mine', 'Assigned to me'], ['Unassigned', 'Unassigned']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
        {tab === 'queue' && <select className={sel} value={sortKey} onChange={e => setSortKey(e.target.value)} aria-label="Sort">{Object.entries(SORTS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select>}
        {filtersOn && <button className="btn flex items-center gap-1" onClick={() => { setFLevel('All'); setFStatus('All'); setFType('All'); setFWho('All'); setSearch(''); }}><X size={12} /> Clear</button>}
        <span className="text-xs">{shown.length} of {q.length} shown</span></div>}

      {tab === 'queue' && <div className="glass overflow-x-auto">
        <table className="rtable w-full text-sm">
          <thead className="text-left text-slate-400"><tr><th className="p-2">#</th><th>Photo</th><th>Complaint</th><th>Priority</th><th>Why it ranks here</th></tr></thead>
          <tbody>{shown.map((c, i) => { const p = c.prediction, d = delta[c._id]; return (
            <tr key={c._id} className="border-t border-white/10 transition-colors duration-700 cursor-pointer hover:bg-white/5" style={d ? { background: 'rgba(45,212,191,.12)' } : {}} onClick={() => setSelected(c._id)}>
              <td className="p-2 font-mono">{i + 1}{sortKey === 'priority' && d > 0 && <ArrowUp size={12} className="inline text-green-400 ml-1" />}{sortKey === 'priority' && d < 0 && <ArrowDown size={12} className="inline text-red-400 ml-1" />}</td>
              <td className="py-2 pr-2"><Photo url={c.imageUrl} alt={`${c.workType} photo`} /></td>
              <td className="rt-full"><b>{c.workType}</b> <span className="text-[11px] text-slate-500">{c.referenceNo}</span><div className="text-xs text-slate-400">{c.address || 'No address'} · {c.status}{c.escalated ? ' · escalated' : ''}</div>
                <div className="text-xs text-slate-500">{c.citizen?.name || 'Unknown'} · {new Date(c.createdAt).toLocaleString()}</div>
                <div className="flex flex-wrap gap-1 mt-1 items-center"><SlaChip c={c} />{c.assignedTo ? <span className="text-[11px] bg-violet-500/20 text-violet-300 rounded px-1.5 py-0.5">{c.assignedTo.name}</span> : <span className="text-[11px] text-slate-500">Unassigned</span>}</div></td>
              <td><Badge level={p.priorityLevel} /> <span className="ml-1">{Math.round(p.priorityScore)}</span>
                <div className="text-[11px] text-slate-400">Risk {Math.round(p.riskScore)}</div>
                <div className="h-1.5 w-24 bg-white/10 rounded mt-1"><div className="h-full rounded" style={{ width: p.riskScore + '%', background: COLORS[p.priorityLevel] }} /></div></td>
              <td className="rt-full">{(p.explanation || []).map(e => <span key={e.feature} className="inline-block text-xs bg-white/10 rounded px-2 py-0.5 mr-1 mb-1">{e.label} +{e.impact}%</span>)}</td>
            </tr>); })}</tbody></table>
        {!loaded && <p className="p-3 text-slate-400">Loading complaints…</p>}
        {loaded && !q.length && <p className="p-3 text-slate-400">The queue is empty.</p>}
        {loaded && q.length > 0 && !shown.length && <p className="p-3 text-slate-400">No complaints match the current filters.</p>}</div>}

      {tab === 'map' && <div className="glass"><MapView items={shown} height={typeof window !== 'undefined' && window.innerWidth < 640 ? 420 : 580} legend fitOnLoad selectedId={selected} onSelect={setSelected} />
        <p className="text-xs text-slate-400 mt-2">Pin size = priority score. Shaded circles mark Critical/High risk zones. Use the layer control (top right) for satellite view; click a pin, then “Open details”.</p></div>}

      {tab === 'analytics' && <div className="grid md:grid-cols-3 gap-5">
        <div className="glass"><h3 className="text-sm mb-2">Complaint types</h3><ResponsiveContainer height={220}><BarChart data={byType} layout="vertical"><XAxis type="number" allowDecimals={false} stroke="#94a3b8" /><YAxis type="category" dataKey="name" width={110} stroke="#94a3b8" tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="n" fill="#2dd4bf" /></BarChart></ResponsiveContainer></div>
        <div className="glass"><h3 className="text-sm mb-2">Priority distribution</h3><ResponsiveContainer height={220}><PieChart><Pie data={byLevel} dataKey="value" nameKey="name" outerRadius={80} label>{byLevel.map(x => <Cell key={x.name} fill={COLORS[x.name]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div>
        <div className="glass"><h3 className="text-sm mb-2">Risk score distribution</h3><ResponsiveContainer height={220}><BarChart data={risk}><XAxis dataKey="name" stroke="#94a3b8" /><YAxis allowDecimals={false} stroke="#94a3b8" /><Tooltip /><Bar dataKey="n" fill="#f97316" /></BarChart></ResponsiveContainer></div></div>}

      {tab === 'history' && <div className="glass overflow-x-auto"><h3 className="text-sm mb-2 text-slate-300">Completed, closed, rejected, merged and withdrawn complaints</h3>
        <table className="rtable w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2">Photo</th><th>Complaint</th><th>Outcome</th><th>Last priority</th><th>Updated</th></tr></thead>
          <tbody>{closed.items.map(c => <tr key={c._id} className="border-t border-white/10 cursor-pointer hover:bg-white/5" onClick={() => setSelected(c._id)}>
            <td className="py-2 p-2"><Photo url={c.imageUrl} /></td><td><b>{c.workType}</b> <span className="text-[11px] text-slate-500">{c.referenceNo}</span><div className="text-xs text-slate-400">{c.address || 'No address'} · {c.citizen?.name || 'Unknown'}</div></td>
            <td><span className={c.status === 'Rejected' ? 'text-red-400' : ['Merged', 'Withdrawn'].includes(c.status) ? 'text-slate-400' : 'text-green-400'}>{c.status}</span>{c.assignedTo && <div className="text-xs text-slate-400">{c.assignedTo.name}</div>}</td>
            <td><Badge level={c.prediction.priorityLevel} /> {Math.round(c.prediction.priorityScore)}</td><td className="text-xs text-slate-400">{new Date(c.updatedAt).toLocaleString()}</td></tr>)}</tbody></table>
        {!closed.items.length && <p className="p-3 text-slate-400">Nothing resolved yet.</p>}
        {closed.pages > 1 && <div className="flex items-center justify-between mt-3 text-sm"><button className="btn" disabled={cPage <= 1} onClick={() => setCPage(p => p - 1)}>Previous</button><span className="text-slate-400">{closed.page} / {closed.pages} ({closed.total})</span><button className="btn" disabled={cPage >= closed.pages} onClick={() => setCPage(p => p + 1)}>Next</button></div>}</div>}
      {tab === 'admin' && isAdmin && <Admin onOpen={setSelected} />}

      <div className="fixed bottom-3 left-3 right-3 sm:left-auto sm:right-4 sm:bottom-4 sm:w-80 z-[1200] space-y-2">{toasts.map(t => <button key={t.id} className="block w-full text-left bg-slate-800 border border-white/10 rounded-xl px-4 py-3 shadow-xl text-sm" style={{ borderLeft: `4px solid ${COLORS[t.level] || '#2dd4bf'}` }}
        onClick={() => { setSelected(t.cid); setToasts(x => x.filter(y => y.id !== t.id)); }}>{t.text}<div className="text-xs text-slate-400">Click to open</div></button>)}</div>
      {selected && <ComplaintDetail id={selected} refreshKey={last?.getTime()} user={user} onClose={() => setSelected(null)} onOpen={setSelected} onChanged={() => { load(); if (tab === 'history') loadClosed(); }} />}
    </div>
  );
}
