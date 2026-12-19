import type { EditorHover } from '@fwmd/editor';

export interface HoverMarkdownLike {
  value: string;
  supportHtml?: boolean;
  isTrusted?: boolean | { readonly enabledCommands?: readonly string[] };
}

export interface HoverLike {
  range?: { start: unknown; end: unknown };
  contents: readonly (string | HoverMarkdownLike)[];
}

export interface ExtractedHover {
  hover: EditorHover | null;
  allowedCommands: Set<string>;
}

function decodeBasicHtmlEntities(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_m, k: string) => {
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    return "'";
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractCommandUris(
  text: string,
  enabledCommands: readonly string[] | null,
  out: Set<string>,
): void {
  const patterns = [
    /href\s*=\s*"(command:[^"]+)"/gi,
    /href\s*=\s*'(command:[^']+)'/gi,
    /\]\(\s*(command:[^)\s]+)\s*\)/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const uri = decodeBasicHtmlEntities(m[1].trim());
      if (!uri.toLowerCase().startsWith('command:')) continue;
      if (enabledCommands) {
        const cmdId = uri.slice('command:'.length).split(/[?#]/)[0].replace(/^\//, '');
        if (!enabledCommands.includes(cmdId)) continue;
      }
      out.add(uri);
    }
  }
}

function stripCommandLinks(text: string): string {
  return text
    .replace(/href\s*=\s*"command:[^"]*"/gi, '')
    .replace(/href\s*=\s*'command:[^']*'/gi, '')
    .replace(/\[([^\]]+)\]\(\s*command:[^)\s]+\s*\)/gi, '$1');
}

export function extractHoverInfo(
  hovers: readonly HoverLike[],
  offsetAt: (pos: unknown) => number,
): ExtractedHover {
  const parts: { text: string; supportHtml: boolean; trusted: boolean }[] = [];
  const allowedCommands = new Set<string>();
  let range: { from: number; to: number } | undefined;

  for (const h of hovers) {
    if (!range && h.range) {
      range = {
        from: offsetAt(h.range.start),
        to: offsetAt(h.range.end),
      };
    }
    for (const content of h.contents) {
      if (typeof content === 'string') {
        const trimmed = content.trim();
        if (trimmed) {
          parts.push({ text: trimmed, supportHtml: false, trusted: false });
        }
        continue;
      }
      if (content && typeof content === 'object' && 'value' in content) {
        const trimmed = String(content.value).trim();
        if (!trimmed) continue;
        const supportHtml = Boolean(content.supportHtml);
        const rawTrusted = content.isTrusted;
        const isTrusted =
          rawTrusted === true ||
          (typeof rawTrusted === 'object' &&
            rawTrusted !== null &&
            Array.isArray(rawTrusted.enabledCommands));
        const enabledCommands =
          typeof rawTrusted === 'object' &&
          rawTrusted !== null &&
          Array.isArray(rawTrusted.enabledCommands)
            ? rawTrusted.enabledCommands
            : null;
        if (isTrusted) {
          extractCommandUris(trimmed, enabledCommands, allowedCommands);
        }
        parts.push({
          text: isTrusted ? trimmed : stripCommandLinks(trimmed),
          supportHtml,
          trusted: isTrusted,
        });
      }
    }
  }

  if (parts.length === 0) {
    return { hover: null, allowedCommands };
  }

  const isHtml = parts.some((p) => p.supportHtml);
  const trusted = parts.some((p) => p.trusted);
  const contents = isHtml
    ? parts
        .map((p) =>
          p.supportHtml ? p.text : `<div>${escapeHtml(p.text).replace(/\n/g, '<br>')}</div>`,
        )
        .join('\n')
    : parts.map((p) => p.text).join('\n\n');

  const hover: EditorHover = {
    contents,
    ...(range ? { range } : {}),
    ...(isHtml ? { isHtml: true } : {}),
    ...(trusted ? { trusted: true } : {}),
  };

  return { hover, allowedCommands };
}
