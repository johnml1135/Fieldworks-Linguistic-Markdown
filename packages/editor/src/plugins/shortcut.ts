export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const info = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
  return /Mac|iPhone|iPad/i.test(info);
}

/** Formats ProseMirror `Mod+...` shortcuts as `⌘+...` on macOS and `Ctrl+...` elsewhere. */
export function formatShortcut(shortcut: string): string {
  const mod = isMacPlatform() ? '⌘' : 'Ctrl';
  return shortcut.replace(/\bMod\b/g, mod);
}
