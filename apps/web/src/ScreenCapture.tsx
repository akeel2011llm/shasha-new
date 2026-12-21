import {useEffect,useState} from 'react';
import type {Language} from '@shasha/shared';
import {captureStill} from './capture';

// Local capture preview only. Saving to the private library is not enabled here.
export function ScreenCapture({lang}:{lang:Language}){
 const [url,setUrl]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const t=lang==='ar'?{title:'التقاط الشاشة',hint:'اختر شاشة أو نافذة للالتقاط. المعاينة محلية فقط.',capture:'التقاط شاشة',download:'تنزيل الصورة',error:'تعذر التقاط الشاشة. تحقق من إذن المتصفح وحاول مرة أخرى.',close:'إغلاق المعاينة'}:{title:'Screen capture',hint:'Choose a screen or window. The preview stays on this device.',capture:'Capture screen',download:'Download image',error:'Could not capture the screen. Check browser permissions and try again.',close:'Close preview'};
 useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
 async function capture(){setError('');setBusy(true);try{const image=await captureStill();setUrl(URL.createObjectURL(image));}catch{setError(t.error);}finally{setBusy(false);}}
 return <section className="settings-card" style={{marginBlockStart:16}}><h2>{t.title}</h2><p className="muted">{t.hint}</p><button type="button" className="secondary" disabled={busy} onClick={()=>void capture()}>{t.capture}</button>{error&&<p role="alert">{error}</p>}{url&&<div><img src={url} alt={t.title} style={{display:'block',maxWidth:'100%',height:'auto',marginBlock:'12px'}}/><a className="secondary" href={url} download="shasha-capture.png">{t.download}</a><button type="button" className="quiet" onClick={()=>setUrl('')}>{t.close}</button></div>}</section>;
}
