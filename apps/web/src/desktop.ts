import type { CaptureShortcuts } from './shortcuts';
import type { Language } from '@shasha/shared';
import { encodedLength, TEXT_MAX_BYTES, SCREENSHOT_MAX_BYTES } from './library';
import { supabase } from './auth';

export type DesktopStatus = {
  capture: boolean;
  bindings: CaptureShortcuts;
  shortcutError: 'shortcut-unavailable' | 'shortcut-settings-unavailable' | null;
  clipboard: boolean;
  error: string | null;
};
export type DesktopBridge = {
  version?: string;
  captureOnly?: boolean;
  setWorkspace: (owner: string | null, language: Language) => Promise<void>;
  chooseCapture: () => Promise<boolean>;
  requestClose: () => Promise<void>;
  saveLocalCapture: () => Promise<'saved' | 'cancelled' | 'unavailable'>;
  discardLocalCapture: () => Promise<void>;
  setCapture: (enabled: boolean, bindings: CaptureShortcuts) => Promise<boolean>;
  setClipboard: (enabled: boolean) => Promise<boolean>;
  getStatus: () => Promise<DesktopStatus | null>;
  onCapture: (callback: (bytes: Uint8Array) => void) => () => void;
  onClipboard: (callback: (text: string) => void) => () => void;
  onStatus: (callback: (status: DesktopStatus) => void) => () => void;
  authStorage: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
  };
};

declare global {
  interface Window { shashaDesktop?: DesktopBridge }
}

export const desktop = window.shashaDesktop;

// Return success only for a confirmed server save. No retries or disk queue:
// copied secrets must never linger locally after sign-out or a network failure.
export async function saveDesktopClipboard(text: string): Promise<boolean> {
  if (!supabase || !text || encodedLength(text) > TEXT_MAX_BYTES) return false;
  try {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return false;
    const id = crypto.randomUUID();
    const result = await supabase.rpc('save_clipboard', { item_id: id, item_content: text });
    return !result.error && result.data === id;
  } catch {
    return false;
  }
}

export function desktopCaptureBlob(bytes: Uint8Array): Blob | null {
  if (!bytes.byteLength || bytes.byteLength > SCREENSHOT_MAX_BYTES) return null;
  // Copy the image into a renderer-owned buffer. Keep the image only in memory
  // until the user saves it through the existing private screenshot upload.
  return new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
}
