export const DEFAULT_APP_URL = 'https://shasha.akeel2011.workers.dev/';

// Keep these origins in sync with manifest.json host_permissions and
// content_scripts.matches. The extension never receives Supabase credentials;
// captures are handed to the already signed-in Shasha tab.
export const ALLOWED_ORIGINS = [
  'https://shasha.akeel2011.workers.dev',
  'https://shasha1.vercel.app',
  'https://shasha.gulfit.uk',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
  'http://localhost:5173',
];

export function normalizeAppUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!ALLOWED_ORIGINS.includes(url.origin)) return null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}
