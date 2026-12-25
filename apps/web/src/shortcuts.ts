// Per-device keyboard shortcuts for capture actions inside the Shasha web app.
// Bindings use physical key codes and always include Alt (Option on macOS) so
// they do not collide with common browser or operating-system shortcuts.
// The optional Chrome/Edge extension registers its own capture-mode commands;
// those are listed in Account settings and can be changed in the browser's
// extension shortcut page.

export type CaptureShortcutAction = 'capture' | 'assisted';

export type ShortcutBinding = {
  code: string;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
};

export type CaptureShortcuts = Record<CaptureShortcutAction, ShortcutBinding>;
export type CaptureShortcutRequest = { id: number; action: CaptureShortcutAction };

export type ExtensionCaptureMode = 'visible' | 'area' | 'portrait' | 'landscape';

export const CAPTURE_SHORTCUT_ACTIONS: CaptureShortcutAction[] = ['capture', 'assisted'];
export const SHORTCUTS_KEY = 'shasha-capture-shortcuts';

export const DEFAULT_CAPTURE_SHORTCUTS: CaptureShortcuts = {
  capture: { code: 'KeyS', alt: true, ctrl: false, meta: false, shift: true },
  assisted: { code: 'KeyA', alt: true, ctrl: false, meta: false, shift: true },
};

// Keep in sync with `commands` in apps/extension/manifest.json. These are only
// displayed when the extension has not reported its live commands.
export const EXTENSION_CAPTURE_SHORTCUT_DEFAULTS: Record<ExtensionCaptureMode, string> = {
  visible: 'Alt+Shift+1',
  area: 'Alt+Shift+2',
  portrait: 'Alt+Shift+3',
  landscape: 'Alt+Shift+4',
};
export const EXTENSION_CAPTURE_MODES: ExtensionCaptureMode[] = ['visible', 'area', 'portrait', 'landscape'];

const KEY_PATTERN = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/;
const MODIFIER_CODES = new Set([
  'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

export type ShortcutRecordError = 'shortcutNeedsAlt' | 'shortcutKeyUnsupported';

export function isModifierCode(code: string): boolean {
  return MODIFIER_CODES.has(code);
}

export function isShortcutKey(code: string): boolean {
  return KEY_PATTERN.test(code);
}

export function normalizeShortcutBinding(value: unknown): ShortcutBinding | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.code !== 'string' || !isShortcutKey(raw.code)) return null;
  if (typeof raw.alt !== 'boolean' || typeof raw.ctrl !== 'boolean' || typeof raw.meta !== 'boolean' || typeof raw.shift !== 'boolean') return null;
  if (!raw.alt) return null;
  return { code: raw.code, alt: true, ctrl: raw.ctrl, meta: raw.meta, shift: raw.shift };
}

// Converts a keydown into a binding. Modifier-only presses return null so the
// recorder waits for the main key while the user is still holding Alt.
export function bindingFromKeyboardEvent(
  event: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): { binding: ShortcutBinding } | { error: ShortcutRecordError } | null {
  if (typeof event.code !== 'string' || isModifierCode(event.code)) return null;
  if (!isShortcutKey(event.code)) return { error: 'shortcutKeyUnsupported' };
  if (!event.altKey) return { error: 'shortcutNeedsAlt' };
  return { binding: { code: event.code, alt: true, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey } };
}

export function sameShortcut(a: ShortcutBinding, b: ShortcutBinding): boolean {
  return a.code === b.code && a.alt === b.alt && a.ctrl === b.ctrl && a.meta === b.meta && a.shift === b.shift;
}

export function matchesShortcut(
  event: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  binding: ShortcutBinding,
): boolean {
  return event.code === binding.code && event.altKey === binding.alt && event.ctrlKey === binding.ctrl
    && event.metaKey === binding.meta && event.shiftKey === binding.shift;
}

export function shortcutConflict(
  shortcuts: CaptureShortcuts,
  action: CaptureShortcutAction,
  binding: ShortcutBinding,
): CaptureShortcutAction | null {
  for (const other of CAPTURE_SHORTCUT_ACTIONS) {
    if (other !== action && sameShortcut(shortcuts[other], binding)) return other;
  }
  return null;
}

export function formatShortcut(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.ctrl) parts.push('Ctrl');
  if (binding.alt) parts.push('Alt');
  if (binding.shift) parts.push('Shift');
  if (binding.meta) parts.push('Meta');
  parts.push(
    binding.code.startsWith('Key') ? binding.code.slice(3)
      : binding.code.startsWith('Digit') ? binding.code.slice(5)
        : binding.code,
  );
  return parts.join('+');
}

export function readCaptureShortcuts(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): CaptureShortcuts {
  const result: CaptureShortcuts = { ...DEFAULT_CAPTURE_SHORTCUTS };
  try {
    const raw = storage?.getItem(SHORTCUTS_KEY);
    if (!raw) return result;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
    const record = parsed as Record<string, unknown>;
    for (const action of CAPTURE_SHORTCUT_ACTIONS) {
      const candidate = normalizeShortcutBinding(record[action]);
      if (!candidate) continue;
      const duplicate = CAPTURE_SHORTCUT_ACTIONS.some(other => other !== action && sameShortcut(result[other], candidate));
      if (!duplicate) result[action] = candidate;
    }
  } catch {
    // Blocked or malformed storage falls back to the defaults.
  }
  return result;
}

export function writeCaptureShortcuts(
  shortcuts: CaptureShortcuts,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): void {
  try {
    const clean: Partial<CaptureShortcuts> = {};
    for (const action of CAPTURE_SHORTCUT_ACTIONS) {
      const binding = normalizeShortcutBinding(shortcuts[action]);
      if (binding) clean[action] = binding;
    }
    storage?.setItem(SHORTCUTS_KEY, JSON.stringify(clean));
  } catch {
    // Private browsing or full storage: the in-memory setting still applies.
  }
}

// Sanitizes the shortcut map reported by the optional extension content script.
export function readExtensionShortcuts(value: unknown): Partial<Record<ExtensionCaptureMode, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const result: Partial<Record<ExtensionCaptureMode, string>> = {};
  for (const mode of EXTENSION_CAPTURE_MODES) {
    const raw = record[mode];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, 48);
    if (trimmed) result[mode] = trimmed;
  }
  return result;
}
