// No request bodies, file contents or credentials are logged.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { createDownloadHandler } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL');
let anon: string | undefined, service: string | undefined;
try {
  anon = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default;
  service = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
} catch { /* Missing configuration fails closed. */ }
const userClient = (token: string) => {
  if (!url || !anon) throw new Error('configuration');
  return createClient(url, anon, { global: { headers: { Authorization: token } }, auth: { persistSession: false } });
};

const handler = createDownloadHandler({
  async identity(token) {
    const identity = await userClient(token).auth.getUser(token.slice(7));
    return !identity.error && !!identity.data.user;
  },
  async resolve(token, id, asset) {
    const result = await userClient(token).rpc('resolve_screenshot_download', { target: id, asset });
    if (result.error?.code === '54000') return { path: null, limited: true };
    if (result.error) throw new Error('authorization');
    return { path: typeof result.data === 'string' ? result.data : null };
  },
  async download(path) {
    if (!url || !service) throw new Error('configuration');
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const result = await admin.storage.from('shasha-media').download(path, { cacheNonce: crypto.randomUUID() });
    if (result.error) return null;
    return result.data;
  },
});
Deno.serve(handler);
