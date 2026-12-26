import type { SupabaseClient } from '@supabase/supabase-js';

// Never fall back to direct Storage or signed URLs: those can bypass fresh
// authorization through a previously warmed CDN cache.
export async function downloadScreenshot(client: SupabaseClient, id: string, asset: 'image' | 'base' = 'image'): Promise<Blob> {
  const { data, error } = await client.functions.invoke('screenshot-download', { body: { id, asset } });
  if (error || !(data instanceof Blob) || data.size < 1 || data.size > 5 * 1024 * 1024) throw new Error('Download unavailable');
  return new Blob([data], { type: 'image/png' });
}
