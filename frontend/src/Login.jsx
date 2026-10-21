import { useEffect, useState } from 'react';
import { api } from './api';
import { NoticeDialog } from './Privacy';
import { useT } from './i18n';
// Modes: login | register | verify (email OTP) | forgot | reset | adminotp (administrators: second step, a code e-mailed after the password)
export default function Login({ onAuth, initialMode = 'login', onBack }) {
  const { t } = useT();
  const [mode, setMode] = useState(initialMode), [f, setF] = useState({ name: '', email: '', password: '', otp: '' }), [err, setErr] = useState(''), [info, setInfo] = useState(''), [busy, setBusy] = useState(false), [wait, setWait] = useState(0), [agree, setAgree] = useState(false), [notice, setNotice] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(w => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const go = (m, msg = '') => { setMode(m); setErr(''); setInfo(msg); };
  const run = async fn => { setErr(''); setInfo(''); setBusy(true); try { await fn(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const login = (creds = f) => run(async () => {
    try { const d = await api.post('/auth/login', { email: creds.email, password: creds.password }); if (d.otpRequired) { go('adminotp', d.message); setWait(d.retryAfter || 60); setF(x => ({ ...x, otp: '' })); } else onAuth(d); }
    catch (x) { if (x.code === 'EMAIL_NOT_VERIFIED') { go('verify', 'Please verify your email. We have sent you a new 6-digit code.'); setWait(60); } else throw x; }
  });
  const submit = e => {
    e.preventDefault();
    if (mode === 'login') return login();
    if (mode === 'register') return run(async () => { const d = await api.post('/auth/register', { name: f.name, email: f.email, password: f.password, consent: agree }); go('verify', d.message); setWait(d.retryAfter || 60); });
    if (mode === 'adminotp') return run(async () => onAuth(await api.post('/auth/login/verify', { email: f.email, otp: f.otp })));
    if (mode === 'verify') return run(async () => onAuth(await api.post('/auth/verify-email', { email: f.email, otp: f.otp })));
    if (mode === 'forgot') return run(async () => { const d = await api.post('/auth/forgot-password', { email: f.email }); go('reset', d.message); setWait(d.retryAfter || 60); });
    if (mode === 'reset') return run(async () => { const d = await api.post('/auth/reset-password', { email: f.email, otp: f.otp, password: f.password }); setF({ ...f, password: '', otp: '' }); go('login', d.message); });
  };
  const resend = () => mode === 'adminotp' ? run(async () => { const d = await api.post('/auth/login', { email: f.email, password: f.password }); setInfo(d.message || 'A new code was sent.'); setWait(d.retryAfter || 60); }) : run(async () => { const d = await api.post('/auth/resend-otp', { email: f.email, purpose: mode === 'reset' ? 'reset' : 'verify' }); setInfo(d.message); setWait(d.retryAfter || 60); });
  const titles = { login: 'Sign in to continue.', register: 'Create a citizen account.', verify: 'Enter the 6-digit code we e-mailed you.', forgot: 'Enter your email to receive a reset code.', reset: 'Enter the code and choose a new password.', adminotp: 'Administrator sign-in: enter the 6-digit code we e-mailed you.' };
  return (
    <div className="min-h-screen grid place-items-center p-4">
      <form onSubmit={submit} className="glass w-full max-w-sm space-y-3" noValidate>
        {onBack && <button type="button" onClick={onBack} className="text-sm text-slate-400 hover:text-slate-200">← {t('backToHome')}</button>}
        <h1 className="text-xl font-semibold">{t('landingTitle')}</h1>
        <p className="text-sm text-slate-400" aria-live="polite">{titles[mode]}</p>
        {mode === 'register' && <label className="block text-sm"><span className="sr-only">Full name</span><input className="inp" placeholder="Full name" autoComplete="name" value={f.name} onChange={set('name')} required /></label>}
        <label className="block text-sm"><span className="sr-only">Email</span><input className="inp" type="email" placeholder="Email" autoComplete="email" value={f.email} onChange={set('email')} required /></label>
        {(mode === 'verify' || mode === 'reset' || mode === 'adminotp') && <label className="block text-sm"><span className="sr-only">6-digit code</span><input className="inp tracking-widest" inputMode="numeric" maxLength={6} placeholder="6-digit code" autoComplete="one-time-code" value={f.otp} onChange={e => setF({ ...f, otp: e.target.value.replace(/\D/g, '') })} required /></label>}
        {mode !== 'verify' && mode !== 'forgot' && mode !== 'adminotp' && <label className="block text-sm"><span className="sr-only">Password</span><input className="inp" type="password" placeholder={mode === 'login' ? 'Password' : 'Password (8+ characters, a letter and a number)'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={set('password')} required /></label>}
        {mode === 'register' && <label className="flex gap-2 text-sm text-slate-300"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /><span>I have read the <button type="button" className="text-teal-300 underline" onClick={() => setNotice(true)}>privacy notice</button> and agree to my data being used as described.</span></label>}
        {info && <p className="text-sm text-teal-300" role="status">{info}</p>}
        {err && <p className="text-sm text-red-400" role="alert">{err}</p>}
        <button className="btn-p w-full" disabled={busy || (mode === 'register' && !agree)}>{busy ? 'Please wait…' : { login: 'Sign in', register: 'Create account', verify: 'Verify email', forgot: 'Send reset code', reset: 'Set new password', adminotp: 'Verify and sign in' }[mode]}</button>
        {(mode === 'verify' || mode === 'reset' || mode === 'adminotp') && <button type="button" className="text-sm text-teal-300 disabled:text-slate-500" disabled={wait > 0 || busy} onClick={resend}>{wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}</button>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {mode === 'login' && <><button type="button" className="text-teal-300" onClick={() => go('register')}>{t('newHere')}</button><button type="button" className="text-teal-300" onClick={() => go('forgot')}>Forgot password?</button></>}
          {mode !== 'login' && <button type="button" className="text-teal-300" onClick={() => go('login')}>{t('alreadyHaveAccount')}</button>}
        </div>
      </form>
      {notice && <NoticeDialog onClose={() => setNotice(false)} />}
    </div>
  );
}
