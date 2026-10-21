import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, LogOut, Settings } from 'lucide-react';
import { api, setTok, refreshSession, loadConfig, closeSocket } from './api';
import { LangContext, makeT, LANGS } from './i18n';
import Login from './Login';
import Landing from './Landing';
import { ConsentGate } from './Privacy';
import Citizen from './Citizen';
import Officer from './Officer';
import Bell from './Bell';
import Profile from './Profile';
export default function App() {
  const [authView, setAuthView] = useState('landing'); // landing | login | register, shown while signed out
  const [user, setUser] = useState(null), [ready, setReady] = useState(false), [lang, setLangState] = useState(() => localStorage.getItem('lang') || 'en'), [open, setOpen] = useState(() => new URLSearchParams(window.location.search).get('complaint')), [profile, setProfile] = useState(false);
  const t = useMemo(() => makeT(lang), [lang]);
  const setLang = useCallback(l => { setLangState(l); localStorage.setItem('lang', l); }, []);
  const auth = useCallback(d => { setTok(d.token); setUser(d.user); if (d.user.prefs && d.user.prefs.language) setLang(d.user.prefs.language); }, [setLang]);
  useEffect(() => { // restore the session from the refresh-token cookie (no token is kept in localStorage)
    loadConfig(); refreshSession().then(auth).catch(() => {}).finally(() => setReady(true));
    const gone = () => { closeSocket(); setUser(null); }; window.addEventListener('dmwps:expired', gone); return () => window.removeEventListener('dmwps:expired', gone);
  }, [auth]);
  const logout = async () => { try { await api.post('/auth/logout'); } catch { /* cookie is cleared server-side when reachable */ } setTok(null); closeSocket(); setUser(null); setOpen(null); window.history.replaceState(null, '', '/'); };
  if (!ready) return null;
  return (
    <LangContext.Provider value={{ lang, t, setLang }}>
      {!user ? (authView === 'landing'
        ? <Landing lang={lang} setLang={setLang} onSignIn={() => setAuthView('login')} onRegister={() => setAuthView('register')} />
        : <Login initialMode={authView} onAuth={auth} onBack={() => setAuthView('landing')} />)
      : user.needsConsent ? <ConsentGate onAccepted={setUser} onSignOut={logout} />   // privacy notice must be accepted (version-tracked) before using the portal
      : <>
      <div className="max-w-7xl mx-auto p-3 sm:p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between mb-4 sm:mb-5 gap-2 sm:gap-3">
          <div className="flex items-center gap-3"><Building2 className="text-teal-300" />
            <div><h1 className="font-semibold text-base sm:text-lg leading-tight">{t('landingTitle')}</h1><p className="text-xs text-slate-400 break-all">{user.name} · {user.role}</p></div></div>
          <div className="flex items-center gap-2 ml-auto">
            {user.role === 'citizen' && <Bell onOpen={id => setOpen(id)} />}
            <select className="inp !w-auto !py-1" value={lang} onChange={e => setLang(e.target.value)} aria-label={t('language')}>{Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button className="btn flex items-center gap-2" onClick={() => setProfile(true)} aria-label={t('settings')}><Settings size={14} /></button>
            <button className="btn flex items-center gap-2" onClick={logout} aria-label={t('signOut')}><LogOut size={14} /> <span className="hidden sm:inline">{t('signOut')}</span></button>
          </div>
        </header>
        {user.role === 'citizen' ? <Citizen openId={open} onOpened={() => { setOpen(null); window.history.replaceState(null, '', window.location.pathname); }} onOpen={setOpen} /> : <Officer user={user} />}
        {profile && <Profile user={user} onClose={() => setProfile(false)} onUser={u => setUser(u)} />}
      </div></>}
    </LangContext.Provider>
  );
}
