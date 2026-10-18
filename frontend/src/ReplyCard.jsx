import { Photo } from './api';
// ONE card for a citizen's reply: author, time, text and photo thumbnails (click a thumbnail to enlarge).
// The same component is used in the citizen's timeline, the officer's timeline and the "preview before sending" step, so it always looks the same.
export default function ReplyCard({ author, at, text, images = [], preview = false }) {
  return (
    <div className={`rounded-xl border p-3 space-y-2 ${preview ? 'border-dashed border-teal-400/60 bg-teal-400/5' : 'border-white/10 bg-white/5'}`} role="group" aria-label={`Reply from ${author || 'the citizen'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="text-sm">{author || 'Citizen'}</b>
        <span className="text-xs text-slate-500">{preview ? 'Preview: not sent yet' : at ? new Date(at).toLocaleString() : ''}</span>
      </div>
      {text ? <p className="text-sm whitespace-pre-wrap break-words">{text}</p> : null}
      {images.length > 0 && <div className="flex gap-2 flex-wrap">{images.map((u, i) => <Photo key={u + i} url={u} alt={`Photo ${i + 1} of ${images.length}`} />)}</div>}
    </div>
  );
}
