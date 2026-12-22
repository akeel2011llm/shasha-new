import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { type AccountStatus, type Language, type Profile, statuses, nextStatuses, normalizeEmail, validEmail, validOtp, otpRequestFailure, OTP_RESEND_DELAY_MS } from '@shasha/shared';
import { copy, type CopyKey } from './i18n';
import { configured, googleEnabled, supabase, turnstileSiteKey } from './auth';
import { Turnstile } from './Turnstile';
import { ClipboardLibrary } from './ClipboardLibrary';
type T = (key:CopyKey)=>string;
type InstallPrompt = Event & { prompt:()=>Promise<void>; userChoice:Promise<{outcome:string}> };
function Brand({t}:{t:T}) {return <div className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/></span><span>shasha<span className="brand-dot">.</span><small>{t('title')}</small></span></div>;}
function Header({lang,t,onLang,session,logout,install,onInstall}:{lang:Language;t:T;onLang:()=>void;session:Session|null;logout:()=>void;install:InstallPrompt|null;onInstall:()=>void}) {
  return <header className="topbar"><Brand t={t}/><div className="top-actions">{install&&<button className="quiet" onClick={onInstall}>{t('install')}</button>}<button className="quiet language" onClick={onLang} lang={lang==='ar'?'en':'ar'}>{t('lang')}</button>{session&&<button className="quiet" onClick={logout}>{t('signOut')}</button>}</div></header>;
}
function Notice({children,kind='info'}:{children:React.ReactNode;kind?:'info'|'error'|'success'}){return <div className={`notice ${kind}`} role={kind==='error'?'alert':'status'}>{children}</div>;}
function SignIn({lang,t,online}:{lang:Language;t:T;online:boolean}) {
  const [email,setEmail]=useState('');
  const [sentTo,setSentTo]=useState('');
  const [otp,setOtp]=useState('');
  const [token,setToken]=useState('');
  const [challengeVersion,setChallengeVersion]=useState(0);
  const [error,setError]=useState<CopyKey|null>(null);
  const [busy,setBusy]=useState(false);
  const [resendAt,setResendAt]=useState(0);
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const id=window.setInterval(()=>setNow(Date.now()),1000); return()=>window.clearInterval(id);},[]);
  async function send(e?:FormEvent){
    e?.preventDefault();
    const address=normalizeEmail(sentTo||email);
    if(!supabase||!online||!validEmail(address)||!token||busy||Date.now()<resendAt)return;
    setBusy(true);setError(null);
    try{
      const result=await supabase.auth.signInWithOtp({email:address,options:{shouldCreateUser:true,captchaToken:token}});
      if(result.error)throw result.error;
      setSentTo(address);setOtp('');setResendAt(Date.now()+OTP_RESEND_DELAY_MS);
    }catch(cause){
      const failure=otpRequestFailure(cause);setError(failure);
      if(failure==='rateLimited')setResendAt(Date.now()+OTP_RESEND_DELAY_MS);
    }
    finally{setToken('');setChallengeVersion(v=>v+1);setBusy(false);}
  }
  async function verify(e:FormEvent){
    e.preventDefault();if(!supabase||!online||!validOtp(otp)||busy)return;
    setBusy(true);setError(null);
    try{const result=await supabase.auth.verifyOtp({email:sentTo,token:otp,type:'email'});if(result.error)throw result.error;}
    catch{setError('verifyError');}finally{setBusy(false);}
  }
  async function google(){
    if(!supabase||busy||!online||!googleEnabled)return;
    setBusy(true);setError(null);
    try{const result=await supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:window.location.origin+'/'}});if(result.error)throw result.error;}
    catch{setError('oauthError');setBusy(false);}
  }
  const disabled=!configured||!online||busy;
  return <main className="signin-shell">
    <section className="intro-panel" aria-labelledby="main-title">
      <div className="intro-content"><div className="secure-label"><span className="shield-icon" aria-hidden="true"/> {t('secure')}</div><h1 id="main-title">{t('tagline')}</h1><p>{t('intro')}</p></div>
      <div className="capture-visual" aria-hidden="true"><div className="visual-window"><div className="window-dots"><i/><i/><i/></div><div className="window-content"><div className="mountain"/><div className="lens"/><div className="selection"><i/><i/><i/><i/></div></div><div className="window-label"><span className="tiny-icon capture-icon"/>{t('screen')}</div></div><div className="clip-card"><span className="tiny-icon paper-icon"/><div><strong>{t('clip')}</strong><span className="fake-line"/><span className="fake-line short"/></div></div></div>
      <div className="device-row"><span className="device monitor"/><span className="device-link"/><span className="device laptop"/><span className="device-link"/><span className="device phone"/><span>{t('devices')}</span></div>
    </section>
    <section className="auth-panel" aria-labelledby="auth-title"><div className="auth-content">
      <div className="auth-heading"><div className="auth-mark"><span className="brand-mark" aria-hidden="true"><i/><i/></span></div><h2 id="auth-title">{sentTo?t('codeTitle'):t('welcome')}</h2><p>{sentTo?<>{t('codeHint')} <b dir="ltr">{sentTo}</b></>:t('signInHint')}</p></div>
      {!configured&&<Notice><strong>{t('setupTitle')}</strong><br/>{t('setupHint')}</Notice>}
      {!online&&<Notice kind="error">{t('offline')}</Notice>}{error&&<Notice kind="error">{t(error)}</Notice>}
      {sentTo?<form onSubmit={verify} className="auth-form"><label htmlFor="otp">{t('code')}</label><input id="otp" className="otp" dir="ltr" type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={e=>setOtp(e.target.value.replace(/[^0-9]/g,'').slice(0,6))} disabled={disabled}/><button className="primary" disabled={disabled||!validOtp(otp)}>{busy?t('loading'):t('verify')}</button></form>:<form onSubmit={send} className="auth-form"><label htmlFor="email">{t('email')}</label><input id="email" dir="ltr" type="email" autoComplete="email" placeholder="name@example.com" maxLength={254} required value={email} onChange={e=>setEmail(e.target.value)} disabled={disabled}/>{configured&&<><p className="captcha-hint">{t('challenge')}</p><Turnstile key={challengeVersion} siteKey={turnstileSiteKey} lang={lang} onToken={setToken} onError={()=>setError('challengeFailed')}/></>}<button className="primary" disabled={disabled||!validEmail(normalizeEmail(email))||!token||now<resendAt}>{busy?t('loading'):t('send')}</button></form>}
      {!sentTo&&configured&&<div className="otp-actions"><button className="text-button" disabled={disabled||!validEmail(normalizeEmail(email))} onClick={()=>{setSentTo(normalizeEmail(email));setOtp('');setError(null);setToken('');setChallengeVersion(v=>v+1);}}>{t('existingCode')}</button>{now<resendAt&&<span className="muted">{t('resend')} ({Math.ceil((resendAt-now)/1000)}s)</span>}</div>}
      {sentTo&&<div className="otp-actions"><button className="text-button" onClick={()=>{setSentTo('');setOtp('');setError(null);setToken('');setChallengeVersion(v=>v+1);}} disabled={busy}>{t('changeEmail')}</button>{now<resendAt?<span className="muted">{t('resend')} ({Math.ceil((resendAt-now)/1000)}s)</span>:<><Turnstile key={challengeVersion} siteKey={turnstileSiteKey} lang={lang} onToken={setToken} onError={()=>setError('challengeFailed')}/><button className="text-button" disabled={disabled||!token} onClick={()=>void send()}>{t('resend')}</button></>}</div>}
      {!sentTo&&googleEnabled&&<><div className="divider"/><button className="secondary" disabled={disabled} onClick={()=>void google()}><span className="google-letter" aria-hidden="true">G</span>{t('google')}</button></>}
      <p className="privacy-note"><span className="shield-icon" aria-hidden="true"/> {t('secure')}</p>
    </div></section>
  </main>;
}
function Pending({profile,verified,t,reload}:{profile:Profile;verified:boolean;t:T;reload:()=>void}) {
 const status=profile.status;
 const key:CopyKey=status==='approved'&&!verified?'unverified':status;
 const hint:CopyKey=status==='approved'&&!verified?'unverifiedHint':status==='pending'?'pendingHint':status==='rejected'?'rejectedHint':status==='suspended'?'suspendedHint':'removedHint';
 return <main className="center-shell"><section className="status-card"><span className="status-icon" aria-hidden="true">{status==='pending'?'⏳':'🔒'}</span><h1>{t(key)}</h1><p>{t(hint)}</p><p className="identity" dir="ltr">{profile.email}</p><button className="primary" onClick={reload}>{t('refresh')}</button><p className="muted">{t('noPermissions')}</p></section></main>;
}
function Admin({t,lang,self,onInvalid}:{t:T;lang:Language;self:Profile;onInvalid:()=>void}) {
 const [list,setList]=useState<Profile[]>([]);const [busy,setBusy]=useState(true);const [error,setError]=useState<CopyKey|null>(null);
 const [query,setQuery]=useState('');const [filter,setFilter]=useState<AccountStatus|'all'>('all');const [decision,setDecision]=useState<{profile:Profile;status:AccountStatus}|null>(null);
 const load=useCallback(async()=>{
   if(!supabase)return;setBusy(true);setError(null);
   try{const guard=await supabase.rpc('is_active_admin');if(guard.error||guard.data!==true){onInvalid();return;}
     const result=await supabase.from('profiles').select('id,email,status,role,created_at,updated_at').neq('id',self.id).order('created_at',{ascending:false}).limit(500);
     if(result.error)throw result.error;setList(result.data as Profile[]);
   }catch{setError('listError');}finally{setBusy(false);}
 },[self.id,onInvalid]);
 useEffect(()=>{void load();},[load]);
 async function apply(){
   if(!supabase||!decision)return;setBusy(true);setError(null);
   try{const result=await supabase.rpc('set_account_status',{target_id:decision.profile.id,new_status:decision.status});if(result.error)throw result.error;setDecision(null);await load();}
   catch{setError('updateError');setDecision(null);}finally{setBusy(false);}
 }
 const action=(status:AccountStatus,old:AccountStatus):CopyKey=>status==='approved'?(old==='suspended'?'reactivate':'approve'):status==='rejected'?'reject':status==='suspended'?'suspend':'remove';
 const visible=list.filter(p=>(filter==='all'||p.status===filter)&&(!query||p.email?.toLowerCase().includes(query.toLowerCase())));
 return <section><div className="section-heading"><div><h1>{t('adminTitle')}</h1><p>{t('adminHint')}</p></div><button className="secondary small" onClick={()=>void load()} disabled={busy}>{t('refresh')}</button></div>
 <div className="metrics"><div><span>{t('users')}</span><strong>{busy?'…':list.length}</strong></div><div><span>{t('pendingRequests')}</span><strong>{busy?'…':list.filter(p=>p.status==='pending').length}</strong></div></div>
 <div className="table-card"><div className="filter-row"><label className="sr-only" htmlFor="search">{t('search')}</label><input id="search" placeholder={t('search')} value={query} onChange={e=>setQuery(e.target.value)}/><label className="sr-only" htmlFor="filter">{t('status')}</label><select id="filter" value={filter} onChange={e=>setFilter(e.target.value as AccountStatus|'all')}><option value="all">{t('allStatuses')}</option>{statuses.map(s=><option key={s} value={s}>{t(s)}</option>)}</select></div>
 {error&&<Notice kind="error">{t(error)}</Notice>}
 {busy?<p className="empty-text">{t('loading')}</p>:visible.length===0?<p className="empty-text">{t('noUsers')}</p>:<div className="table-scroll"><table className="admin-users-table" role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">{t('user')}</th><th scope="col" role="columnheader">{t('status')}</th><th scope="col" role="columnheader">{t('registered')}</th><th scope="col" role="columnheader">{t('actions')}</th></tr></thead><tbody role="rowgroup">{visible.map(p=><tr key={p.id} role="row">
   <td className="user-cell" role="cell"><span className="mobile-cell-label" aria-hidden="true">{t('user')}</span><bdi className="user-email" dir="ltr">{p.email||p.id}</bdi></td>
   <td role="cell"><span className="mobile-cell-label" aria-hidden="true">{t('status')}</span><span className={`pill ${p.status}`}>{t(p.status)}</span></td>
   <td role="cell"><span className="mobile-cell-label" aria-hidden="true">{t('registered')}</span>{new Intl.DateTimeFormat(lang,{dateStyle:'medium'}).format(new Date(p.created_at))}</td>
   <td className="action-cell" role="cell"><span className="mobile-cell-label" aria-hidden="true">{t('actions')}</span><div className="row-actions">{nextStatuses(p).map(s=><button key={s} className={`small ${s==='removed'?'danger':'secondary'}`} onClick={()=>setDecision({profile:p,status:s})}>{t(action(s,p.status))}</button>)}</div></td>
 </tr>)}</tbody></table></div>}</div>
 {decision&&<div className="modal-backdrop" onClick={()=>!busy&&setDecision(null)}><section role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="modal" onClick={e=>e.stopPropagation()}><h2 id="confirm-title">{t('confirmTitle')}</h2><p dir="ltr">{decision.profile.email}</p><p>{t(decision.status)}. {t('confirmHint')}</p><div className="modal-actions"><button className="secondary" onClick={()=>setDecision(null)} disabled={busy}>{t('cancel')}</button><button className={decision.status==='removed'?'danger':'primary'} onClick={()=>void apply()} disabled={busy}>{busy?t('loading'):t('confirm')}</button></div></section></div>}
 </section>;
}
function Workspace({profile,t,lang,reload}:{profile:Profile;t:T;lang:Language;reload:()=>void}) {
 const [tab,setTab]=useState<'library'|'account'|'admin'>(profile.role==='admin'?'admin':'library');
 return <main className="workspace-shell"><aside className="sidebar"><div className="account-block"><span className="avatar">{profile.email?.[0]?.toUpperCase()||'S'}</span><div><strong>{t('workspace')}</strong><small dir="ltr">{profile.email}</small></div></div><nav aria-label={t('workspace')}><button className={tab==='library'?'nav-tab active':'nav-tab'} onClick={()=>setTab('library')}>{t('library')}</button><button className={tab==='account'?'nav-tab active':'nav-tab'} onClick={()=>setTab('account')}>{t('accountSettings')}</button>{profile.role==='admin'&&<button className={tab==='admin'?'nav-tab active':'nav-tab'} onClick={()=>setTab('admin')}>{t('admin')}</button>}</nav></aside><div className="workspace-content">
 {tab==='admin'&&profile.role==='admin'?<Admin t={t} lang={lang} self={profile} onInvalid={reload}/>:tab==='account'?<section><div className="section-heading"><div><h1>{t('accountSettings')}</h1><p dir="ltr">{profile.email}</p></div></div><div className="settings-card"><div><span>{t('status')}</span><span className="pill approved">{t('approved')}</span></div><div><span>{t('role')}</span><strong>{t(profile.role==='admin'?'adminRole':'userRole')}</strong></div><div><span>{t('authMethod')}</span><strong>{t('emailMethod')}</strong></div><div><span>{t('googleMethod')}</span><strong>{t(googleEnabled?'enabled':'disabled')}</strong></div><div><span>{t('sms')}</span><strong>{t('disabled')}</strong></div></div></section>:<ClipboardLibrary lang={lang} userId={profile.id}/>}
 </div></main>;
}
export function App(){
 const [lang,setLang]=useState<Language>(()=>localStorage.getItem('shasha-lang')==='ar'?'ar':'en');
 const t=copy(lang);
 const [online,setOnline]=useState(navigator.onLine);
 const [session,setSession]=useState<Session|null>(null);
 const [boot,setBoot]=useState(configured);
 const [profile,setProfile]=useState<Profile|null>(null);
 const [approved,setApproved]=useState(false);
 const [checking,setChecking]=useState(false);
 const [error,setError]=useState<CopyKey|null>(null);
 const [revision,setRevision]=useState(0);
 const [install,setInstall]=useState<InstallPrompt|null>(null);
 const reload=useCallback(()=>setRevision(r=>r+1),[]);
 useEffect(()=>{document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';localStorage.setItem('shasha-lang',lang);},[lang]);
 useEffect(()=>{
  const change=()=>setOnline(navigator.onLine);window.addEventListener('online',change);window.addEventListener('offline',change);
  const event=(e:Event)=>{e.preventDefault();setInstall(e as InstallPrompt);};const installed=()=>setInstall(null);
  window.addEventListener('beforeinstallprompt',event);window.addEventListener('appinstalled',installed);
  return()=>{window.removeEventListener('online',change);window.removeEventListener('offline',change);window.removeEventListener('beforeinstallprompt',event);window.removeEventListener('appinstalled',installed);};
 },[]);
 useEffect(()=>{
  if(!supabase){setBoot(false);return;}
  let alive=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,next)=>{if(alive){setSession(next);setBoot(false);if(!next){setProfile(null);setApproved(false);}}});
  supabase.auth.getSession().then(({data,error})=>{if(alive){if(error)setError('accountError');setSession(data.session);setBoot(false);}}).catch(()=>{if(alive){setError('accountError');setBoot(false);}});
  return()=>{alive=false;subscription.unsubscribe();};
 },[]);
 const userId=session?.user.id;
 useEffect(()=>{
  if(!userId||!supabase){setProfile(null);setApproved(false);setChecking(false);return;}
  let alive=true;const client=supabase;
  setProfile(null);setApproved(false);setChecking(true);setError(null);
  async function check(){
   try{
    const [p,a]=await Promise.all([client.from('profiles').select('id,email,status,role,created_at,updated_at').eq('id',userId).single(),client.rpc('is_approved')]);
    if(p.error||a.error)throw new Error('Account check failed');if(alive){setProfile(p.data as Profile);setApproved(a.data===true);setError(null);}
   }catch{if(alive){setApproved(false);setProfile(null);setError('refreshError');}}finally{if(alive)setChecking(false);}
  }
  void check();const id=window.setInterval(check,30000);const focus=()=>void check();window.addEventListener('focus',focus);
  return()=>{alive=false;window.clearInterval(id);window.removeEventListener('focus',focus);};
 },[userId,revision]);
 async function logout(){
  if(!supabase)return;try{const result=await supabase.auth.signOut({scope:'local'});if(result.error)throw result.error;setSession(null);setApproved(false);setProfile(null);setError(null);}catch{setError('signOutError');setApproved(false);setProfile(null);}
 }
 function installApp(){
  if(!install)return;
  const prompt=install;
  setInstall(null);
  void prompt.prompt().catch(()=>{/* The browser may no longer allow this prompt. */});
 }
 return <div className="app"><Header lang={lang} t={t} onLang={()=>setLang(v=>v==='en'?'ar':'en')} session={session} logout={()=>void logout()} install={install} onInstall={installApp}/>
 {boot?<main className="center-shell"><p role="status">{t('checking')}</p></main>:!session?<SignIn lang={lang} t={t} online={online}/>:checking||!profile?<main className="center-shell"><section className="status-card">{error?<><Notice kind="error">{t(error)}</Notice><button className="primary" onClick={reload}>{t('refresh')}</button></>:<p role="status">{t('checking')}</p>}</section></main>:!approved||profile.status!=='approved'?<Pending profile={profile} verified={approved} t={t} reload={reload}/>:<Workspace key={profile.id} profile={profile} t={t} lang={lang} reload={reload}/>}
 <footer className="footer"><span>Shasha · {new Date().getFullYear()}</span><span>{t('appStatus')}</span></footer></div>;
}
