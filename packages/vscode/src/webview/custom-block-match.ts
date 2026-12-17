const FENCE_OPEN_RE = /^ {0,3}(?:`{3,}|~{3,})([^\r\n]*)$/gm;

function extractLanguageFromInfo(rawInfo: string): string {
  const trimmed = rawInfo.trim();
  if (!trimmed) return '';
  if (!trimmed.startsWith('{')) {
    return (trimmed.split(/\s+/)[0] ?? '').toLowerCase();
  }
  const classMatch = /\.([A-Za-z0-9_-]+)/.exec(trimmed);
  return classMatch ? classMatch[1].toLowerCase() : '';
}

/**
 * Returns true if `text` contains at least one fenced code block whose language
 * matches any entry in `languages` (case-insensitive).
 */
export function hasMatchingCodeBlockFence(text: string, languages: ReadonlySet<string>): boolean {
  if (languages.size === 0) return false;
  FENCE_OPEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCE_OPEN_RE.exec(text)) !== null) {
    const lang = extractLanguageFromInfo(match[1]);
    if (lang && languages.has(lang)) {
      return true;
    }
  }
  return false;
}
