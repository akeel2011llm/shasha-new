import type { AccountStatus, Language } from '@shasha/shared';

export const DAY_MS = 86_400_000;
export const LIBRARY_POLL_MS = 15_000;
export const TEXT_MAX_BYTES = 65_536;
export const SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;

export type LibraryFilter = 'all' | 'mine' | 'incoming' | 'outgoing';
export type RetentionChoice = 'forever' | '1d' | '7d';
export type OwnedItem = { id: string; owner_id: string; created_at: string; expires_at: string | null };
export type TextItem = OwnedItem & { content: string };
export type TextMeta = Omit<TextItem, 'content'>;
export type ScreenshotItem = OwnedItem & { object_path: string };
export type ScreenshotPreview = ScreenshotItem & { url: string };
export type ShareRow = {
  item_id: string;
  recipient_email: string;
  recipient_status: AccountStatus;
  shared_at: string;
};

export const libraryFilters: LibraryFilter[] = ['all', 'mine', 'incoming', 'outgoing'];

export function retainedUntil(choice: RetentionChoice, now = Date.now()): string | null {
  if (choice === 'forever') return null;
  return new Date(now + (choice === '1d' ? DAY_MS : 7 * DAY_MS)).toISOString();
}

export function encodedLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function filterLibraryItems<T extends OwnedItem>(
  items: T[],
  filter: LibraryFilter,
  userId: string,
  sharedByMe: ReadonlySet<string>,
): T[] {
  if (filter === 'mine') return items.filter(item => item.owner_id === userId);
  if (filter === 'incoming') return items.filter(item => item.owner_id !== userId);
  if (filter === 'outgoing') return items.filter(item => item.owner_id === userId && sharedByMe.has(item.id));
  return items;
}

export function sharedByMe(shares: ShareRow[]): Set<string> {
  return new Set(shares.map(share => share.item_id));
}

export function sharesForItem(shares: ShareRow[], itemId: string): ShareRow[] {
  return shares.filter(share => share.item_id === itemId);
}

export function formatDate(value: string | number | Date, lang: Language, withTime = true): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(new Date(value));
}

export function summarizeDiff<T extends { id: string; owner_id: string; expires_at: string | null }>(
  cached: ReadonlyMap<string, T>,
  incoming: T[],
): { changed: T[]; removed: string[]; needsContent: string[]; added: number } {
  const incomingIds = new Set(incoming.map(item => item.id));
  const changed: T[] = [];
  const needsContent: string[] = [];
  for (const item of incoming) {
    const previous = cached.get(item.id);
    if (!previous) needsContent.push(item.id);
    else if (previous.owner_id !== item.owner_id || previous.expires_at !== item.expires_at) changed.push(item);
  }
  const removed = [...cached.keys()].filter(id => !incomingIds.has(id));
  return { changed, removed, needsContent, added: needsContent.length };
}
