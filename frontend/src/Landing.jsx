import { Building2, MapPin, Clock, ShieldCheck, ArrowRight } from 'lucide-react';
import { LANGS, useT } from './i18n';
import { NoticeDialog } from './Privacy';
import { useState } from 'react';
// Public landing page (no login needed): explains the portal in English/Hindi/Marathi and leads into Sign in / Create account.
// Entrance animation is transform+opacity only (cheap on phones) and is switched off automatically for prefers-reduced-motion (see index.css ".reveal").
const delay = ms => ({ '--reveal-delay': `${ms}ms` });
export default function Landing({ lang, setLang, onSignIn, onRegister }) {
  const { t } = useT();
  const [notice, setNotice] = useState(false);
  const STEPS = [t('landingStep1'), t('landingStep2'), t('landingStep3'), t('landingStep4')];
  return (
    <div className="min-h-screen px-4 py-6 sm:py-12">
      <div className="max-w-3xl mx-auto space-y-6 sm:space-y-8">
        <div className="reveal flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-teal-300"><Building2 /><span className="font-semibold text-sm">DMWPS</span></div>
          <div className="flex gap-1" role="group" aria-label={t('language')}>{Object.entries(LANGS).map(([k, v]) => <button key={k} onClick={() => setLang(k)} className={`tap text-sm rounded-lg px-2.5 py-1.5 border ${lang === k ? 'bg-teal-400 text-slate-900 border-teal-400' : 'border-white/15 text-slate-300 active:bg-white/10'}`}>{v}</button>)}</div>
        </div>

        <header className="reveal text-center space-y-3 pt-1 sm:pt-2" style={delay(60)}>
          <h1 className="text-2xl sm:text-3xl font-bold leading-snug">{t('landingTitle')}</h1>
          <p className="text-slate-300 text-base sm:text-lg leading-relaxed">{t('landingTagline')}</p>
          <div className="flex flex-col sm:flex-row justify-center gap-3 pt-2">
            <button onClick={onSignIn} className="btn-p px-6 py-3 text-base">{t('signIn')}</button>
            <button onClick={onRegister} className="btn px-6 py-3 text-base flex items-center justify-center gap-2">{t('createAccount')} <ArrowRight size={16} /></button>
          </div>
        </header>

        <section className="reveal glass space-y-2" style={delay(120)}><h2 className="font-semibold text-lg">{t('landingWhatH')}</h2><p className="text-sm text-slate-300 leading-relaxed">{t('landingWhatP')}</p></section>

        <section className="reveal glass space-y-3" style={delay(180)}>
          <h2 className="font-semibold text-lg">{t('landingStepsH')}</h2>
          <ol className="space-y-3">{STEPS.map((s, i) => <li key={i} className="flex gap-3 items-start"><span className="shrink-0 w-7 h-7 rounded-full bg-teal-400/20 text-teal-300 font-bold grid place-items-center text-sm">{i + 1}</span><span className="text-sm text-slate-200 pt-0.5 leading-relaxed">{s}</span></li>)}</ol>
        </section>

        <section className="grid sm:grid-cols-2 gap-4">
          <div className="reveal glass space-y-2" style={delay(240)}><div className="flex items-center gap-2 text-teal-300"><MapPin size={18} /><h3 className="font-semibold">{t('landingWhyH')}</h3></div><p className="text-sm text-slate-300 leading-relaxed">{t('landingWhyP')}</p></div>
          <div className="reveal glass space-y-2" style={delay(300)}><div className="flex items-center gap-2 text-teal-300"><ShieldCheck size={18} /><h3 className="font-semibold">{t('aboutThisPortal')}</h3></div><p className="text-sm text-slate-300 leading-relaxed">{t('landingPrivacyP')} <button type="button" className="underline text-teal-300" onClick={() => setNotice(true)}>{t('aboutThisPortal')}</button></p></div>
        </section>

        <div className="reveal flex items-center justify-center gap-2 text-xs text-slate-400 pt-1" style={delay(340)}><Clock size={14} /><span>{t('landingTagline')}</span></div>
        <div className="reveal flex flex-col sm:flex-row justify-center gap-3 pb-8" style={delay(380)}>
          <button onClick={onSignIn} className="btn-p px-6 py-3 text-base">{t('signIn')}</button>
          <button onClick={onRegister} className="btn px-6 py-3 text-base">{t('createAccount')}</button>
        </div>
      </div>
      {notice && <NoticeDialog onClose={() => setNotice(false)} />}
    </div>
  );
}
