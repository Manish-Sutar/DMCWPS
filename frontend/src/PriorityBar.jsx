import { useCallback, useEffect, useState } from 'react';
import { CloudRain, Car, RefreshCw, Siren } from 'lucide-react';
import { api, useRealtime } from './api';
import { fmtAge } from './WhyPriority';

// Priority engine status for ALL staff; data-source switch + what-if sliders for the ADMIN. Simulator values are always labelled SIMULATED.
export default function PriorityBar({ isAdmin, last, note, onOpen }) {
  const [p, setP] = useState(null), [rain, setRain] = useState(0), [traf, setTraf] = useState(0), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [alerts, setAlerts] = useState([]);
  const load = useCallback(() => api.get('/dashboard/priority').then(x => { setP(x); setRain(r => (x.simulated ? x.sim.rainMm : r)); setTraf(t => (x.simulated ? x.sim.trafficIndex : t)); setErr(''); }).catch(e => setErr(e.message)), []);
  const loadAlerts = useCallback(() => api.get('/dashboard/alerts').then(setAlerts).catch(() => {}), []);
  useEffect(() => { load(); loadAlerts(); }, [load, loadAlerts]);
  useRealtime({ 'priority:update': () => load(), 'priority:critical': () => loadAlerts() }, load, 0);
  const run = async fn => { setBusy(true); setErr(''); try { setP(await fn()); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const setSource = ds => run(() => api.put('/dashboard/priority-settings', { dataSource: ds }));
  const setDrift = d => run(() => api.put('/dashboard/priority-settings', { drift: d }));
  const apply = (r = rain, t = traf) => run(() => api.post('/dashboard/update-conditions', { rainMm: r, trafficIndex: t }));
  const unread = alerts.filter(a => !a.read);
  const sim = p && p.simulated;
  return (
    <div className="space-y-3">
      <div className={`glass !py-3 flex flex-wrap items-center gap-3 text-sm ${sim ? '!border-fuchsia-500/40' : ''}`}>
        {p ? <span className={`text-[11px] font-bold rounded px-2 py-0.5 ${sim ? 'bg-fuchsia-500/25 text-fuchsia-200' : 'bg-teal-500/20 text-teal-200'}`}>{sim ? 'SIMULATED' : 'LIVE DATA'}</span> : null}
        <span className="text-slate-300">{p ? (sim ? `Priorities use simulated rain (${p.sim.rainMm} mm) and traffic (${p.sim.trafficIndex}/100)` : `Rain: ${p.providers.weather} · Traffic: ${p.providers.traffic} · refreshed about every ${p.ttlMinutes} min`) : 'Loading priority engine…'}</span>
        <span className="text-xs text-slate-500 ml-auto">{p && p.engine.lastTickAt ? `Re-scored ${fmtAge(Math.round((Date.now() - new Date(p.engine.lastTickAt)) / 1000))} ago (${p.engine.lastRescored} changed inputs) · every ${p.engine.tickMs / 1000}s` : ''}{last ? ` · list updated ${last.toLocaleTimeString()}` : ''}{note && <b className="text-teal-300"> · {note}</b>}</span>
        {p && p.engine.mlDown && <span className="text-[11px] rounded px-2 py-0.5 bg-orange-500/25 text-orange-200">ML service down: showing last known scores</span>}
      </div>
      {unread.length > 0 && <div className="glass !py-2 !border-red-500/40 flex flex-wrap items-center gap-2 text-sm"><Siren size={15} className="text-red-300" /><b className="text-red-200">{unread.length} Critical alert{unread.length > 1 ? 's' : ''}</b>
        {unread.slice(0, 3).map(a => <button key={a.id} className="btn !py-0.5" onClick={() => onOpen && onOpen(String(a.complaintId))}>{a.referenceNo || 'open'}</button>)}
        <button className="btn !py-0.5 ml-auto" onClick={() => api.post('/dashboard/alerts/read').then(loadAlerts)}>Mark all read</button></div>}
      {isAdmin && p && <div className="glass space-y-3">
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-slate-300 mr-2">Data source</span>
          <button className={sim ? 'btn-p' : 'btn'} disabled={busy} onClick={() => !sim && setSource('simulator')}>Simulator</button>
          <button className={!sim ? 'btn-p' : 'btn'} disabled={busy} onClick={() => sim && setSource('live')}>Live data</button>
          <button className="btn flex items-center gap-2 ml-auto" disabled={busy} onClick={() => run(() => api.post('/dashboard/recalculate').then(r => r))}><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Re-score now</button></div>
        {sim ? <div className="flex flex-wrap gap-6 items-end">
          <label className="text-sm text-slate-300 flex-1 min-w-[200px]"><span className="flex items-center gap-2 mb-1"><CloudRain size={15} /> What-if rain: {rain} mm in 24 h <span className="text-fuchsia-300 text-[11px]">SIMULATED</span></span><input type="range" min="0" max="60" value={rain} onChange={e => setRain(+e.target.value)} className="w-full accent-fuchsia-400" /></label>
          <label className="text-sm text-slate-300 flex-1 min-w-[200px]"><span className="flex items-center gap-2 mb-1"><Car size={15} /> What-if traffic: {traf}/100 <span className="text-fuchsia-300 text-[11px]">SIMULATED</span></span><input type="range" min="0" max="100" value={traf} onChange={e => setTraf(+e.target.value)} className="w-full accent-fuchsia-400" /></label>
          <button className="btn-p" disabled={busy} onClick={() => apply()}>Apply what-if</button><button className="btn" disabled={busy} onClick={() => { setRain(0); setTraf(0); apply(0, 0); }}>Reset</button>
          <label className="text-sm text-slate-300 flex items-center gap-2"><input type="checkbox" checked={!!p.sim.drift} onChange={e => setDrift(e.target.checked)} /> Auto-drift (storms and rush hour come and go)</label></div>
          : <p className="text-xs text-slate-400">Live mode: rain forecast and traffic come from the weather / traffic services (cached per ~3 km map cell). Sliders are hidden because live data is never overwritten by hand. If a service is unreachable the last known value is kept and shown as stale.</p>}
        <p className="text-xs text-slate-500">The simulator only changes scores. It never creates complaints, changes a status or sends e-mail. Both modes re-score every {p.engine.tickMs / 1000} seconds.</p>
      </div>}
      {err && <p className="text-sm text-red-400" role="alert">{err}</p>}
    </div>
  );
}

// Admin "System" tab: what the cache currently holds per map cell, provider health and API budget (free-tier guard).
export function DataSources() {
  const [d, setD] = useState(null), [err, setErr] = useState('');
  useEffect(() => { const f = () => api.get('/dashboard/data-sources').then(setD).catch(e => setErr(e.message)); f(); const id = setInterval(f, 30000); return () => clearInterval(id); }, []);
  if (err) return <p className="text-sm text-red-400">{err}</p>; if (!d) return null;
  const P = ({ k, x }) => <div className="bg-white/5 rounded-xl p-3 text-sm"><div className="font-semibold">{k}: {x.name}</div>
    <div className="text-xs text-slate-400">{x.configured ? (x.up === false ? <span className="text-orange-300">unreachable since {new Date(x.since).toLocaleTimeString()}: {x.lastError}</span> : x.up ? 'working' : 'waiting for first call') : 'no key set'} · calls today {x.callsToday}/{x.dailyBudget}{x.skippedForBudget ? <span className="text-orange-300"> · {x.skippedForBudget} skipped (daily budget)</span> : ''}</div></div>;
  return <div className="bg-white/5 rounded-xl p-3 space-y-3"><h3 className="text-sm font-semibold">Weather and traffic data (live mode)</h3>
    {d.warnings.map(w => <p key={w} className="text-xs text-orange-300">{w}</p>)}
    <div className="grid md:grid-cols-2 gap-3"><P k="Rain forecast" x={d.providers.weather} /><P k="Traffic" x={d.providers.traffic} /></div>
    <div className="overflow-x-auto"><table className="w-full text-xs min-w-[520px]"><thead className="text-left text-slate-400"><tr><th className="p-1">Map cell (~3 km)</th><th>Rain next 24 h</th><th>Traffic</th></tr></thead>
      <tbody>{d.cells.map(c => <tr key={c.key} className="border-t border-white/10"><td className="p-1">{c.lat}, {c.lng}</td>
        <td>{c.rain ? <>{c.rain.mm} mm · {Math.round(c.rain.prob * 100)}% · {fmtAge(c.rain.ageSec)} old{c.rain.stale && <span className="text-orange-300"> · stale</span>}</> : <span className="text-slate-500">none</span>}</td>
        <td>{c.traffic ? <>{c.traffic.index}/100 · {fmtAge(c.traffic.ageSec)} old{c.traffic.stale && <span className="text-orange-300"> · stale</span>}</> : <span className="text-slate-500">{c.noTrafficCoverage ? 'no coverage: estimate used' : 'estimate used'}</span>}</td></tr>)}</tbody></table>
      {!d.cells.length && <p className="text-xs text-slate-500 mt-1">No cells yet. Cells appear when live mode is on and there are open complaints.</p>}</div>
    <p className="text-xs text-slate-500">Each cell is fetched about every {d.ttlMinutes} minutes; complaints in the same cell share the result.</p></div>;
}
