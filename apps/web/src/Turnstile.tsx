import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  const [size,setSize]=useState<'flexible'|'compact'|null>(null);
  const callbacks = useRef({onToken,onError});
  callbacks.current = {onToken,onError};
  useLayoutEffect(()=>{
    const element=container.current;
    if(!element)return;
    // Cloudflare's flexible widget has a 300px minimum. Use its supported compact
    // mode instead of clipping a challenge on narrow displays.
    const measure=()=>setSize(element.clientWidth<300?'compact':'flexible');
    measure();
    if(typeof ResizeObserver==='undefined'){
      window.addEventListener('resize',measure);
      return()=>window.removeEventListener('resize',measure);
    }
    const observer=new ResizeObserver(measure);
    observer.observe(element);
    return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(size===null)return;
    let cancelled = false;
    let id:string|undefined;
    callbacks.current.onToken('');
    load().then(()=>{
      if (cancelled || !container.current || !window.turnstile) return;
      id = window.turnstile.render(container.current,{
        sitekey:siteKey, language:lang, theme:'light', size,
        callback:(token:string)=>callbacks.current.onToken(token),
        'expired-callback':()=>callbacks.current.onToken(''),
        'error-callback':()=>{ callbacks.current.onToken(''); callbacks.current.onError(); },
      });
    }).catch(()=>{ if (!cancelled) callbacks.current.onError(); });
    return ()=>{cancelled=true; if(id!==undefined) window.turnstile?.remove(id);};
  },[siteKey,lang,size]);
  return <div className="captcha" ref={container}/>;
}
