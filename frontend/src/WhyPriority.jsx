import { CloudRain, Car, Clock, History } from 'lucide-react';
import { Badge, COLORS } from './api';
export const fmtAge = s => (s == null ? 'n/a' : s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const SRC = { live: 'live data', sim: 'SIMULATED', estimate: 'rush-hour estimate (no live traffic)', none: 'no rain data configured', pending: 'waiting for first forecast' };
const Box = ({ icon: I, label, value, sub, warn }) => <div className={`rounded-xl p-3 ${warn ? 'bg-orange-500/10 border border-orange-500/30' : 'bg-white/5'}`}><div className="text-xs text-slate-400 flex items-center gap-1">{I && <I size={12} />}{label}</div><div className="text-lg font-semibold">{value}</div>{sub && <div className="text-xs text-slate-400">{sub}</div>}</div>;
// "Why this priority": risk score, expected rain, traffic level, data age and the biggest contributing factors for ONE complaint.
export default function WhyPriority({ a, level }) {
  const w = a && a.priority; if (!w) return null;
  const max = Math.max(1, ...w.topFactors.map(f => Math.abs(f.points)));
  return (
    <section className="space-y-3" aria-label="Why this priority">
      <h3 className="text-sm font-semibold flex flex-wrap items-center gap-2">Why this priority <Badge level={level} />
        {w.simulated ? <span className="text-[11px] font-bold rounded px-2 py-0.5 bg-fuchsia-500/25 text-fuchsia-200">SIMULATED</span> : w.dataSource === 'live' ? <span className="text-[11px] rounded px-2 py-0.5 bg-teal-500/20 text-teal-200">live data</span> : null}
        {w.stale && <span className="text-[11px] rounded px-2 py-0.5 bg-orange-500/25 text-orange-200" title="The last value is being used because the data source or the ML service could not be reached">stale: last known value</span>}</h3>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Box label="Risk score (ML)" value={Math.round(w.riskScore)} sub={`out of 100${w.scoredBy === 'fallback' ? ' · fallback scoring' : ''}`} />
        <Box icon={CloudRain} label="Expected rain, next 24 h" value={w.expectedRainMm == null ? 'n/a' : `${Math.round(w.expectedRainMm)} mm`} sub={w.expectedRainMm == null ? '' : `${w.rainClass} · chance ${Math.round((w.rainProbability || 0) * 100)}% · ${SRC[w.rainSource] || w.rainSource || ''}`} />
        <Box icon={Car} label="Traffic at this spot" value={w.trafficLevel || 'n/a'} sub={w.trafficIndex == null ? '' : `${w.trafficIndex}/100 · ${SRC[w.trafficSource] || w.trafficSource || ''}`} />
        <Box icon={Clock} label="Data age" value={fmtAge(w.dataAgeSec)} sub={w.dataSource === 'simulator' ? 'simulated values' : w.stale ? 'stale: refresh failed' : 'refreshed every ~12 min'} warn={w.stale} />
        <Box label="Priority score" value={Math.round(w.score)} sub={`ML ${w.mlBase} ${w.rulesTotal >= 0 ? '+' : ''}${w.rulesTotal} rules`} />
      </div>
      <div>
        <div className="text-xs text-slate-400 mb-1">Top contributing factors (points added to the priority)</div>
        {w.topFactors.map(f => <div key={f.key} className="flex items-center gap-3 text-sm my-1">
          <span className="flex-1 min-w-0 text-slate-200">{f.label}{f.detail && <span className="text-xs text-slate-500"> · {f.detail}</span>}</span>
          <div className="w-16 sm:w-40 shrink-0 h-2 bg-white/10 rounded"><div className="h-full rounded" style={{ width: `${Math.max(4, Math.abs(f.points) / max * 100)}%`, background: f.points < 0 ? '#64748b' : COLORS[level] }} /></div>
          <span className="w-10 sm:w-12 shrink-0 text-right tabular-nums text-slate-300">{f.kind === 'ml' ? f.points : (f.points > 0 ? '+' : '') + f.points}</span></div>)}
        {!w.topFactors.length && <p className="text-xs text-slate-500">No factors recorded yet; the next scoring pass (within 10 seconds) will fill this in.</p>}
      </div>
      {w.changes.length > 0 && <div><div className="text-xs text-slate-400 mb-1 flex items-center gap-1"><History size={12} /> Recent meaningful changes</div>
        <ul className="text-xs text-slate-300 space-y-0.5">{[...w.changes].reverse().map((h, i) => <li key={i}>{new Date(h.at).toLocaleString()} · <b>{h.level}</b> ({Math.round(h.score)}) · {h.note}</li>)}</ul></div>}
    </section>
  );
}
