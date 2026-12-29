import { isAllowedUploadOrigin } from '../screenshot-upload/origin.ts';

export type DownloadDependencies = {
  identity: (token: string) => Promise<boolean>;
  resolve: (token: string, id: string, asset: string) => Promise<{ path: string | null; limited?: boolean }>;
  download: (path: string) => Promise<Blob | null>;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = 5 * 1024 * 1024;

async function readInput(req: Request): Promise<unknown> {
  if (!req.body) throw new Error('body');
  const reader = req.body.getReader();
  let text = '', count = 0;
  const decoder = new TextDecoder();
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    count += part.value.byteLength;
    if (count > 512) { await reader.cancel(); throw new Error('body'); }
    text += decoder.decode(part.value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

export function createDownloadHandler(deps: DownloadDependencies) {
  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('origin') ?? '';
    const headers: Record<string, string> = {
      'Cache-Control': 'private, no-store, max-age=0',
      'CDN-Cache-Control': 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store',
      'Surrogate-Control': 'no-store',
      'Vary': 'Origin, Authorization',
      'X-Content-Type-Options': 'nosniff',
    };
    const reply = (message: string, status: number) => new Response(message, { status, headers });
    if (!isAllowedUploadOrigin(origin)) return reply('Forbidden', 403);
    Object.assign(headers, {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return reply('Method not allowed', 405);
    const token = req.headers.get('authorization') ?? '';
    if (!/^Bearer \S+$/.test(token)) return reply('Unauthorized', 401);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply('Invalid request', 400);
    let input: unknown;
    try { input = await readInput(req); } catch { return reply('Invalid request', 400); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply('Invalid request', 400);
    const { id, asset } = input as { id?: unknown; asset?: unknown };
    if (typeof id !== 'string' || !uuid.test(id) || (asset !== 'image' && asset !== 'base')) return reply('Invalid request', 400);
    try {
      if (!await deps.identity(token)) return reply('Unauthorized', 401);
      const before = await deps.resolve(token, id, asset);
      if (before.limited) return reply('Too many downloads', 429);
      if (!before.path) return reply('Unavailable', 403);
      // Only accept the metadata-derived object path, never a caller-supplied
      // bucket/path/URL. Include immutable replacement versions and the private
      // base (also returned for layered 'image' compatibility).
      const parts = before.path.split('/');
      const basePart = parts.length >= 3 && parts.at(-1) === 'base';
      const core = basePart ? parts.slice(0, -1) : parts;
      if (!uuid.test(parts[0]) || parts[1] !== id || core.length < 2 || core.length > 3 ||
        (asset === 'base' && !basePart) || core.slice(2).some(part => !uuid.test(part))) {
        return reply('Unavailable', 503);
      }
      const bytes = await deps.download(before.path);
      if (!bytes || bytes.size < 1 || bytes.size > maxBytes) return reply('Unavailable', 503);
      // Revoke/suspend/expire/replace during an upstream fetch must fail closed.
      const after = await deps.resolve(token, id, asset);
      if (after.limited) return reply('Too many downloads', 429);
      if (!after.path || after.path !== before.path) return reply('Unavailable', 403);
      return new Response(bytes, { status: 200, headers: {
        ...headers,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="shasha-${id}${basePart ? '-base' : ''}.png"`,
      } });
    } catch { return reply('Unavailable', 503); }
  };
}
