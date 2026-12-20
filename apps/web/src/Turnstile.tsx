import { useEffect, useRef } from 'react';
import type { Language } from '@shasha/shared';
type TurnstileApi = { render: (element: HTMLElement, options: Record<string, unknown>) => string; remove: (id:string)=>void };
declare global { interface Window { turnstile?: TurnstileApi } }
let scriptPromise: Promise<void> | null = null;
function load(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) scriptPromise = new Promise((resolve,reject)=>{
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => window.turnstile ? resolve() : reject(new Error('Captcha unavailable'));
    script.onerror = () => { script.remove(); scriptPromise = null; reject(new Error('Captcha unavailable')); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}
export function Turnstile({siteKey, lang, onToken, onError}: {siteKey:string; lang:Language; onToken:(token:string)=>void; onError:()=>void}) {
  const container = useRef<HTMLDivElement>(null);
  const callbacks = useRef({onToken,onError});
  callbacks.current = {onToken,onError};
  useEffect(()=>{
    let cancelled = false;
    let id:string|undefined;
    callbacks.current.onToken('');
    load().then(()=>{
      if (cancelled || !container.current || !window.turnstile) return;
      id = window.turnstile.render(container.current,{
        sitekey:siteKey, language:lang, theme:'light', size:'flexible',
        callback:(token:string)=>callbacks.current.onToken(token),
        'expired-callback':()=>callbacks.current.onToken(''),
        'error-callback':()=>{ callbacks.current.onToken(''); callbacks.current.onError(); },
      });
    }).catch(()=>{ if (!cancelled) callbacks.current.onError(); });
    return ()=>{cancelled=true; if(id!==undefined) window.turnstile?.remove(id);};
  },[siteKey,lang]);
  return <div className="captcha" ref={container}/>;
}
