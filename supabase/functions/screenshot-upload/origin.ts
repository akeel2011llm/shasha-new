const allowedOrigins = new Set([
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
  'https://shasha.akeel2011llm.workers.dev',
  'https://shasha.akeel2011.workers.dev',
  'https://shasha1.vercel.app',
  'https://shasha.gulfit.uk',
]);

// The Windows app bundles its UI and serves it from a loopback-only server on
// an ephemeral port. CORS only decides whether the browser client may read the
// response; the bearer session, approval RPC and quotas still guard the upload.
export function isAllowedUploadOrigin(origin: string): boolean {
  if (allowedOrigins.has(origin)) return true;
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(origin);
  if (!match) return false;
  const port = Number(match[1]);
  return port >= 1024 && port <= 65535;
}
