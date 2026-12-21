import {useCallback,useEffect,useRef,useState} from 'react';
import type {Language} from '@shasha/shared';
import {supabase} from './auth';
import {captureStill} from './capture';

type Screenshot={id:string;owner_id:string;object_path:string;created_at:string;expires_at:string|null};
type Preview=Screenshot&{url:string};
const ready=import.meta.env.VITE_SCREENSHOT_READY==='true';
const labels={
 en:{title:'Screenshots',capture:'Capture screen',save:'Save screenshot',cancel:'Cancel',loading:'Please wait…',unavailable:'Cloud screenshot storage is not enabled yet.',empty:'No saved screenshots.',refresh:'Refresh',error:'Unable to complete the request. Please try again.',oversize:'Image exceeds the 5 MB limit.',recipient:'Recipient email',share:'Share',revoke:'Revoke',done:'Sharing updated.',retention:'Retention',forever:'Until deleted',day:'One day',week:'Seven days',expires:'Expires',delete:'Delete',confirm:'Delete this screenshot? This cannot be undone.',deletePending:'Deletion requested. Cleanup may take a few minutes.',shared:'Shared with you'},
 ar:{title:'لقطات الشاشة',capture:'التقاط شاشة',save:'حفظ لقطة الشاشة',cancel:'إلغاء',loading:'يرجى الانتظار…',unavailable:'حفظ لقطات الشاشة في السحابة غير مفعّل بعد.',empty:'لا توجد لقطات محفوظة.',refresh:'تحديث',error:'تعذر إكمال الطلب. حاول مرة أخرى.',oversize:'حجم الصورة يتجاوز 5 ميغابايت.',recipient:'البريد الإلكتروني للمستلم',share:'مشاركة',revoke:'إلغاء المشاركة',done:'تم تحديث المشاركة.',retention:'مدة الحفظ',forever:'حتى الحذف',day:'يوم واحد',week:'سبعة أيام',expires:'تنتهي في',delete:'حذف',confirm:'هل تريد حذف لقطة الشاشة؟ لا يمكن التراجع عن الحذف.',deletePending:'تم طلب الحذف. قد تستغرق الإزالة بضع دقائق.',shared:'مشاركة معك'}
};

export function ScreenshotLibrary({lang,userId}:{lang:Language;userId:string}){
 const t=labels[lang], [list,setList]=useState<Preview[]>([]),[preview,setPreview]=useState<{blob:Blob;url:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const current=useRef<Preview[]>([]),sequence=useRef(0),mounted=useRef(true),pendingId=useRef<string|null>(null);
 const load=useCallback(async()=>{
  if(!ready||!supabase)return;const version=++sequence.current;
  try{
   const rows=await supabase.from('screenshot_items').select('id,owner_id,object_path,created_at,expires_at').order('created_at',{ascending:false}).limit(100);
   if(rows.error)throw rows.error;
   const outcomes=await Promise.allSettled((rows.data as Screenshot[]).map(async row=>{const data=await supabase!.storage.from('shasha-media').download(row.object_path);if(data.error||!data.data)throw new Error('Download unavailable');return {...row,url:URL.createObjectURL(data.data)};}));
   const images=outcomes.filter((v):v is PromiseFulfilledResult<Preview>=>v.status==='fulfilled').map(v=>v.value);
   if(outcomes.some(v=>v.status==='rejected')){images.forEach(x=>URL.revokeObjectURL(x.url));throw new Error('Download unavailable');}
   if(!mounted.current||version!==sequence.current){images.forEach(x=>URL.revokeObjectURL(x.url));return;}
   current.current.forEach(x=>URL.revokeObjectURL(x.url));current.current=images;setList(images);setError('');
  }catch{if(mounted.current&&version===sequence.current){current.current.forEach(x=>URL.revokeObjectURL(x.url));current.current=[];setList([]);setError(labels[lang].error);}}
 },[lang]);
 useEffect(()=>{mounted.current=true;void load();const timer=window.setInterval(()=>void load(),15000);const focus=()=>void load();window.addEventListener('focus',focus);return()=>{mounted.current=false;sequence.current++;window.clearInterval(timer);window.removeEventListener('focus',focus);current.current.forEach(x=>URL.revokeObjectURL(x.url));current.current=[];};},[load]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
 async function capture(){setBusy(true);setError('');try{const blob=await captureStill();if(blob.size>5*1024*1024)throw new Error('oversize');pendingId.current=crypto.randomUUID();setPreview({blob,url:URL.createObjectURL(blob)});}catch(e){setError(e instanceof Error&&e.message==='oversize'?t.oversize:t.error);}finally{setBusy(false);}}
 async function save(){if(!ready||!supabase||!preview||!pendingId.current)return;setBusy(true);setError('');try{const result=await supabase.functions.invoke('screenshot-upload',{body:preview.blob,headers:{'x-item-id':pendingId.current,'Content-Type':'application/octet-stream'}});if(result.error||result.data?.id!==pendingId.current)throw new Error('Upload failed');pendingId.current=null;setPreview(null);await load();}catch{setError(t.error);}finally{setBusy(false);}}
 async function remove(id:string){if(!supabase||!window.confirm(t.confirm))return;setBusy(true);setError('');try{const r=await supabase.rpc('mark_screenshot_deleting',{target:id});if(r.error||r.data!==true)throw new Error('Delete failed');setNotice(t.deletePending);await load();}catch{setError(t.error);}finally{setBusy(false);}}
 return <section className="settings-card" style={{marginBlockStart:16}}><div className="section-heading"><h2>{t.title}</h2>{ready&&<button className="secondary small" onClick={()=>void load()}>{t.refresh}</button>}</div>{!ready?<p>{t.unavailable}</p>:<><button className="secondary" disabled={busy} onClick={()=>void capture()}>{t.capture}</button>{preview&&<div><img alt={t.title} src={preview.url} style={{display:'block',maxWidth:'100%',height:'auto',marginBlock:12}}/><button className="primary" disabled={busy} onClick={()=>void save()}>{t.save}</button><button className="quiet" onClick={()=>{pendingId.current=null;setPreview(null);}}>{t.cancel}</button></div>}{busy&&<p role="status">{t.loading}</p>}{!list.length&&!busy&&!error&&<p>{t.empty}</p>}{list.map(item=><article key={item.id} style={{marginBlockStart:18,borderTop:'1px solid #dce3ef',paddingBlockStart:12}}><img src={item.url} alt={t.title} style={{maxWidth:'100%',height:'auto'}}/><p className="muted">{new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'}).format(new Date(item.created_at))}{item.owner_id!==userId&&` · ${t.shared}`}</p>{item.owner_id===userId&&<><ScreenshotControls item={item} lang={lang} onChanged={()=>void load()}/><button className="danger small" disabled={busy} onClick={()=>void remove(item.id)}>{t.delete}</button></>}</article>)}</>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</section>;
}

function ScreenshotControls({item,lang,onChanged}:{item:Screenshot;lang:Language;onChanged:()=>void}){
 const t=labels[lang], [email,setEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function share(enable:boolean){if(!supabase||!email.trim())return;setBusy(true);setMessage('');try{const r=await supabase.rpc('manage_screenshot_share',{target:item.id,recipient_email:email.trim(),enable_share:enable});if(r.error||r.data!==true)throw new Error('Share failed');setMessage(t.done);}catch{setMessage(t.error);}finally{setBusy(false);}}
 async function expiry(value:string){if(!supabase)return;setBusy(true);setMessage('');try{const date=value==='forever'?null:new Date(Date.now()+Number(value)*86400000).toISOString();const r=await supabase.rpc('set_screenshot_expiry',{target:item.id,expiry:date});if(r.error||r.data!==true)throw new Error('Expiry failed');onChanged();}catch{setMessage(t.error);}finally{setBusy(false);}}
 return <div><label htmlFor={'image-recipient-'+item.id}>{t.recipient}</label><input id={'image-recipient-'+item.id} type="email" dir="ltr" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/><button className="secondary small" disabled={busy||!email.trim()} onClick={()=>void share(true)}>{t.share}</button><button className="secondary small" disabled={busy||!email.trim()} onClick={()=>void share(false)}>{t.revoke}</button><label htmlFor={'image-expiry-'+item.id}>{t.retention}</label><select id={'image-expiry-'+item.id} disabled={busy} value={item.expires_at?'custom':'forever'} onChange={e=>void expiry(e.target.value)}><option value="forever">{t.forever}</option>{item.expires_at&&<option value="custom" disabled>{t.expires}: {new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'}).format(new Date(item.expires_at))}</option>}<option value="1">{t.day}</option><option value="7">{t.week}</option></select>{message&&<p role="status">{message}</p>}</div>;
}
