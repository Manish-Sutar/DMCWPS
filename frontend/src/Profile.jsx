import { useState } from 'react';
import { PrivacyPanel } from './Privacy';
import { X } from 'lucide-react';
import { api, setTok } from './api';
import { useT, LANGS } from './i18n';
// Profile + security settings: name, language, optional e-mail updates, password change.
export default function Profile({ user, onClose, onUser }) {
  const { t, setLang } = useT(), [name, setName] = useState(user.name), [prefs, setPrefs] = useState(user.prefs || { emailOptionalUpdates: true, language: 'en' });
  const [ne, setNe] = useState(''), [epw, setEpw] = useState(''), [eotp, setEotp] = useState(''), [sentTo, setSentTo] = useState('');
  const [cur, setCur] = useState(''), [nw, setNw] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const run = fn => async e => { e.preventDefault(); setBusy(true); setErr(''); setMsg(''); try { await fn(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const save = run(async () => { const u = await api.patch('/auth/me', { name, prefs }); onUser(u); setLang(prefs.language); setMsg('Saved.'); });
  const askCode = run(async () => { const r = await api.post('/auth/change-email', { newEmail: ne, password: epw }); setSentTo(ne.trim().toLowerCase()); setMsg(r.message); });
  const confirmMail = run(async () => { const r = await api.post('/auth/change-email/confirm', { newEmail: sentTo, otp: eotp }); onUser(r.user); setSentTo(''); setNe(''); setEpw(''); setEotp(''); setMsg('E-mail address updated. All notifications now go to ' + r.user.email + '.'); });
  const pw = run(async () => { const d = await api.post('/auth/change-password', { currentPassword: cur, newPassword: nw }); setTok(d.token); setCur(''); setNw(''); setMsg('Password changed. Your other devices were signed out.'); });
  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 grid place-items-center p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={t('settings')}>
      <div className="w-full max-w-md bg-slate-900 border border-white/10 rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between"><h2 className="font-semibold">{t('settings')}</h2><button className="btn" onClick={onClose} aria-label={t('close')}><X size={16} /></button></div>
        <form onSubmit={save} className="space-y-3">
          <label className="block text-sm text-slate-400">Name<input className="inp mt-1" value={name} onChange={e => setName(e.target.value)} maxLength={80} /></label>
          <label className="block text-sm text-slate-400">{t('language')}<select className="inp mt-1" value={prefs.language} onChange={e => setPrefs({ ...prefs, language: e.target.value })}>{Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {user.role === 'citizen' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={prefs.emailOptionalUpdates} onChange={e => setPrefs({ ...prefs, emailOptionalUpdates: e.target.checked })} /> {t('optionalEmails')}</label>}
          {user.role === 'citizen' && <p className="text-xs text-slate-500">Important e-mails (registration, rejection, assignment, information requests, resolution, closure, reopening) are always sent.</p>}
          <button className="btn-p" disabled={busy}>Save</button>
        </form>
        <div className="space-y-3 border-t border-white/10 pt-4"><h3 className="text-sm font-semibold">E-mail address</h3>
          <p className="text-sm text-slate-300">Notifications are sent to <b>{user.email}</b>.</p>
          {!sentTo ? <form onSubmit={askCode} className="space-y-2"><input className="inp" type="email" placeholder="New e-mail address" autoComplete="email" value={ne} onChange={e => setNe(e.target.value)} required />
            <input className="inp" type="password" placeholder="Your password" autoComplete="current-password" value={epw} onChange={e => setEpw(e.target.value)} required /><button className="btn" disabled={busy}>Send a code to the new address</button></form>
            : <form onSubmit={confirmMail} className="space-y-2"><input className="inp" inputMode="numeric" maxLength={6} placeholder={`6-digit code sent to ${sentTo}`} value={eotp} onChange={e => setEotp(e.target.value)} required />
              <div className="flex gap-2"><button className="btn-p" disabled={busy}>Confirm new address</button><button type="button" className="btn" onClick={() => { setSentTo(''); setEotp(''); }}>Back</button></div></form>}</div>
        <form onSubmit={pw} className="space-y-3 border-t border-white/10 pt-4"><h3 className="text-sm font-semibold">Change password</h3>
          <input className="inp" type="password" placeholder="Current password" autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required />
          <input className="inp" type="password" placeholder="New password (8+ characters, a letter and a number)" autoComplete="new-password" value={nw} onChange={e => setNw(e.target.value)} required />
          <button className="btn" disabled={busy}>Change password</button></form>
        <PrivacyPanel user={user} onDeleted={() => window.location.reload()} />
        {msg && <p className="text-sm text-teal-300" role="status">{msg}</p>}{err && <p className="text-sm text-red-400" role="alert">{err}</p>}
      </div>
    </div>
  );
}
