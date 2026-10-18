import { Photo } from './api';
const when = d => new Date(d).toLocaleString();
// Before and after, side by side (the citizen's photo and the officer's after-photo).
export function BeforeAfter({ before, after }) {
  if (!before || !after) return null;
  return <div className="grid grid-cols-2 gap-3" aria-label="Before and after">
    <figure className="space-y-1"><figcaption className="text-xs font-semibold text-slate-300">Before</figcaption><Photo url={before} big alt="Before the work" /></figure>
    <figure className="space-y-1"><figcaption className="text-xs font-semibold text-green-300">After</figcaption><Photo url={after} big alt="After the work" /></figure></div>;
}
// "Expected by <date>" and an Overdue badge. `c` is a citizen complaint (expectedBy / overdue) or a staff complaint (dueAt).
export function ExpectedBy({ c }) {
  const due = c.expectedBy || c.dueAt, closed = ['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn'].includes(c.status);
  if (!due || closed) return null;
  const overdue = c.overdue !== undefined ? c.overdue : (new Date(due) < new Date() && c.status !== 'Info Requested');
  return <span className="text-xs inline-flex items-center gap-2">Expected by <b className="text-slate-200">{when(due)}</b>{overdue && <span className="rounded px-1.5 py-0.5 bg-red-500/25 text-red-300 font-semibold">Overdue</span>}{c.status === 'Info Requested' && <span className="text-slate-500">(paused while we wait for you)</span>}</span>;
}
export const ESC_TEXT = { 1: 'Referred to a senior officer', 2: 'Escalated to the administrator' };
const APPEAL_TONE = { Submitted: 'bg-orange-500/10 border-orange-500/30 text-orange-200', Upheld: 'bg-white/5 border-white/15 text-slate-200', Reopened: 'bg-green-500/10 border-green-500/30 text-green-200' };
const APPEAL_TEXT = { Submitted: 'Appeal submitted: waiting for an administrator to review it', Upheld: 'Appeal decided: the closure was confirmed', Reopened: 'Appeal accepted: the complaint was reopened' };
// Appeal status, trackable by the citizen and shown to staff.
export function AppealCard({ appeal, staff = false }) {
  if (!appeal) return null;
  return <div className={`rounded-xl border p-3 text-sm space-y-1 ${APPEAL_TONE[appeal.status] || ''}`}><div className="font-semibold">{APPEAL_TEXT[appeal.status] || appeal.status}</div>
    <div className="text-xs opacity-80">Submitted {when(appeal.at || appeal.createdAt)}{appeal.decidedAt ? ` · decided ${when(appeal.decidedAt)}` : ''}</div>
    {appeal.reason && <div className="text-xs whitespace-pre-wrap">{staff ? "Citizen's reason" : 'Your reason'}: {appeal.reason}</div>}{appeal.decisionNote && <div className="text-xs whitespace-pre-wrap">Decision: {appeal.decisionNote}</div>}</div>;
}
