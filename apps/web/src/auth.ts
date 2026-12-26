import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const key = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
export const turnstileSiteKey = String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
// Desktop pilot supports email OTP only; OAuth needs a verified external
// browser PKCE callback before its button can be enabled.
export const googleEnabled = import.meta.env.VITE_ENABLE_GOOGLE === 'true' && !window.shashaDesktop;
function validUrl(value: string): boolean {
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co') || (import.meta.env.DEV && u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname)); }
  catch { return false; }
}
function publicKey(value: string): boolean {
  if (value.startsWith('sb_publishable_')) return true;
  try { return JSON.parse(atob(value.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'; }
  catch { return false; }
}
// Keep sign-in closed until SMTP, OTP templates and hosted CAPTCHA are configured.
export const configured = import.meta.env.VITE_AUTH_READY === 'true' && validUrl(url) && publicKey(key) && !!turnstileSiteKey && !turnstileSiteKey.startsWith('YOUR-');
export const supabase: SupabaseClient | null = configured ? createClient(url,key,{
  auth: { flowType:'pkce', autoRefreshToken:true, persistSession:true, detectSessionInUrl:!window.shashaDesktop,
    ...(window.shashaDesktop ? { storage: window.shashaDesktop.authStorage } : {}) },
}) : null;
