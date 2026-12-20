import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const key = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
export const turnstileSiteKey = String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
export const googleEnabled = import.meta.env.VITE_ENABLE_GOOGLE === 'true';
function validUrl(value: string): boolean {
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co') || (import.meta.env.DEV && u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname)); }
  catch { return false; }
}
function publicKey(value: string): boolean {
  if (value.startsWith('sb_publishable_')) return true;
  try { return JSON.parse(atob(value.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'; }
  catch { return false; }
}
export const configured = validUrl(url) && publicKey(key) && !!turnstileSiteKey && !turnstileSiteKey.startsWith('YOUR-');
export const supabase: SupabaseClient | null = configured ? createClient(url,key,{
  auth: { flowType:'pkce', autoRefreshToken:true, persistSession:true, detectSessionInUrl:true },
}) : null;
