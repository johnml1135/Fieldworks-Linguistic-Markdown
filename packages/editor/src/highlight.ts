function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function span(cls: string, raw: string): string {
  if (raw.length === 0) return '';
  return `<span class="${cls}">${escapeHtml(raw)}</span>`;
}

function spanHtml(cls: string, innerHtml: string): string {
  if (innerHtml.length === 0) return '';
  return `<span class="${cls}">${innerHtml}</span>`;
}

function splitLinesPreservingCr(src: string): { line: string; cr: string }[] {
  return src.split('\n').map((raw) => {
    if (raw.endsWith('\r')) {
      return { line: raw.slice(0, -1), cr: '\r' };
    }
    return { line: raw, cr: '' };
  });
}

function highlightAttrBlock(raw: string): string {
  if (!raw.startsWith('{') || !raw.endsWith('}')) {
    return escapeHtml(raw);
  }
  const inner = raw.slice(1, -1);
  let out = span('fwmd-syn-punct', '{');
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === ' ' || inner[i] === '\t') {
      const s = i;
      while (i < inner.length && (inner[i] === ' ' || inner[i] === '\t')) i++;
      out += escapeHtml(inner.slice(s, i));
      continue;
    }
    const s = i;
    let inQuote: string | null = null;
    while (i < inner.length) {
      const ch = inner[i];
      if (inQuote) {
        if (ch === '\\' && i + 1 < inner.length) {
          i += 2;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        i++;
      } else {
        if (ch === ' ' || ch === '\t') break;
        if (ch === '"' || ch === "'") inQuote = ch;
        i++;
      }
    }
    const tok = inner.slice(s, i);
    if (/^guid=/i.test(tok)) {
      out += span('fwmd-syn-guid', tok);
    } else {
      out += span('fwmd-syn-attr', tok);
    }
  }
  out += span('fwmd-syn-punct', '}');
  return out;
}

function highlightAttrTail(tail: string): string {
  const m = /^([ \t]*)(\{[^}\r\n]*\})(.*)$/.exec(tail);
  if (!m) {
    const bare = /^([ \t]*)(\S+)(.*)$/.exec(tail);
    if (bare) {
      return escapeHtml(bare[1]) + span('fwmd-syn-attr', bare[2]) + escapeHtml(bare[3]);
    }
    return escapeHtml(tail);
  }
  return escapeHtml(m[1]) + highlightAttrBlock(m[2]) + escapeHtml(m[3]);
}

function highlightFlowMap(raw: string): string {
  let out = '';
  let i = 0;
  let expectingKey = true;

  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '{' || ch === '}' || ch === ',' || ch === ':') {
      out += span('fwmd-syn-punct', ch);
      if (ch === '{' || ch === ',') expectingKey = true;
      else if (ch === ':') expectingKey = false;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      const s = i;
      while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i++;
      out += escapeHtml(raw.slice(s, i));
      continue;
    }
    if (ch === '"' || ch === "'") {
      const s = i;
      const q = ch;
      i++;
      while (i < raw.length) {
        if (raw[i] === '\\' && i + 1 < raw.length) {
          i += 2;
          continue;
        }
        if (raw[i] === q) {
          i++;
          break;
        }
        i++;
      }
      out += span(expectingKey ? 'fwmd-syn-key' : 'fwmd-syn-val', raw.slice(s, i));
      continue;
    }
    const s = i;
    while (i < raw.length && !/[\s{},:]/.test(raw[i])) i++;
    out += span(expectingKey ? 'fwmd-syn-key' : 'fwmd-syn-val', raw.slice(s, i));
  }
  return out;
}

function highlightYamlLine(line: string): string {
  const fenceMatch = /^(\uFEFF?)(---|\.\.\.)([ \t]*)$/.exec(line);
  if (fenceMatch) {
    return (
      escapeHtml(fenceMatch[1]) +
      span('fwmd-syn-fence', fenceMatch[2]) +
      escapeHtml(fenceMatch[3])
    );
  }
  const commentOnly = /^([ \t]*)(#.*)$/.exec(line);
  if (commentOnly) {
    return escapeHtml(commentOnly[1]) + span('fwmd-syn-comment', commentOnly[2]);
  }
  const kv = /^([ \t]*)([^:\r\n]+?)(:[ \t]*)(.*)$/.exec(line);
  if (kv) {
    const [, indent, key, colon, rest] = kv;
    let valHtml = '';
    if (rest.length > 0) {
      if (rest.startsWith('{')) {
        const [body, comment] = splitYamlUnquotedComment(rest);
        const endBrace = body.lastIndexOf('}');
        if (endBrace >= 0) {
          valHtml =
            highlightFlowMap(body.slice(0, endBrace + 1)) +
            highlightYamlTailComment(body.slice(endBrace + 1) + comment);
        } else {
          valHtml =
            highlightFlowMap(body) +
            (comment ? span('fwmd-syn-comment', comment) : '');
        }
      } else {
        valHtml = highlightYamlScalarWithComment(rest);
      }
    }
    return (
      escapeHtml(indent) +
      span('fwmd-syn-key', key) +
      span('fwmd-syn-punct', colon) +
      valHtml
    );
  }
  return escapeHtml(line);
}

function highlightYamlTailComment(tail: string): string {
  const m = /^([ \t]*)(#.*)$/.exec(tail);
  if (!m) return escapeHtml(tail);
  return escapeHtml(m[1]) + span('fwmd-syn-comment', m[2]);
}

function splitYamlUnquotedComment(val: string): [string, string] {
  let inQuote: string | null = null;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (inQuote) {
      if (ch === '\\' && i + 1 < val.length) {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = null;
    } else {
      if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '#' && (i === 0 || val[i - 1] === ' ' || val[i - 1] === '\t')) {
        return [val.slice(0, i), val.slice(i)];
      }
    }
  }
  return [val, ''];
}

function highlightYamlScalarWithComment(val: string): string {
  const [body, comment] = splitYamlUnquotedComment(val);
  return comment
    ? span('fwmd-syn-val', body) + span('fwmd-syn-comment', comment)
    : span('fwmd-syn-val', val);
}

export function highlightYaml(src: string): string {
  return splitLinesPreservingCr(src)
    .map(({ line, cr }) => highlightYamlLine(line) + cr)
    .join('\n');
}

function findClosingBackticks(text: string, openEnd: number, runLen: number): number {
  let i = openEnd;
  while (i < text.length) {
    if (text[i] === '`') {
      const s = i;
      while (i < text.length && text[i] === '`') i++;
      if (i - s === runLen) return i;
    } else {
      i++;
    }
  }
  return -1;
}

function findMatchingBracket(text: string, openIdx: number): number {
  let depth = 1;
  let i = openIdx + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const s = i;
      while (i < text.length && text[i] === '`') i++;
      const close = findClosingBackticks(text, i, i - s);
      if (close >= 0) i = close;
      continue;
    }
    if (ch === '[') {
      depth++;
      i++;
      continue;
    }
    if (ch === ']') {
      depth--;
      if (depth === 0) return i;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 1;
  let i = openIdx + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth--;
      if (depth === 0) return i;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

function findClosingDelimiter(text: string, from: number, delim: string): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (text[i] === '`') {
      const s = i;
      while (i < text.length && text[i] === '`') i++;
      const close = findClosingBackticks(text, i, i - s);
      if (close >= 0) i = close;
      continue;
    }
    if (text.startsWith(delim, i)) {
      if (delim === '*' && text[i + 1] === '*') {
        // skip double stars when looking for single italic *
        i += 2;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

function highlightInline(text: string, depth = 0): string {
  if (depth > 8) return escapeHtml(text);
  let out = '';
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < text.length) {
      out += escapeHtml(text.slice(i, i + 2));
      i += 2;
      continue;
    }

    if (ch === '`') {
      const s = i;
      while (i < text.length && text[i] === '`') i++;
      const close = findClosingBackticks(text, i, i - s);
      if (close >= 0) {
        out += span('fwmd-syn-code', text.slice(s, close));
        i = close;
      } else {
        out += escapeHtml(text.slice(s, i));
      }
      continue;
    }

    if (ch === '[') {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket > i) {
        const inner = text.slice(i + 1, closeBracket);
        const after = text[closeBracket + 1];
        if (after === '(') {
          const closeParen = findMatchingParen(text, closeBracket + 1);
          if (closeParen > closeBracket + 1) {
            const url = text.slice(closeBracket + 2, closeParen);
            let linkHtml =
              span('fwmd-syn-punct', '[') +
              highlightInline(inner, depth + 1) +
              span('fwmd-syn-punct', '](') +
              span('fwmd-syn-url', url) +
              span('fwmd-syn-punct', ')');
            let endIdx = closeParen + 1;
            if (text[endIdx] === '{') {
              const closeBrace = text.indexOf('}', endIdx + 1);
              if (closeBrace > endIdx) {
                linkHtml += highlightAttrBlock(text.slice(endIdx, closeBrace + 1));
                endIdx = closeBrace + 1;
              }
            }
            out += linkHtml;
            i = endIdx;
            continue;
          }
        } else if (after === '{') {
          const closeBrace = text.indexOf('}', closeBracket + 2);
          if (closeBrace > closeBracket + 1) {
            const attrBlock = text.slice(closeBracket + 1, closeBrace + 1);
            out +=
              span('fwmd-syn-punct', '[') +
              spanHtml('fwmd-syn-ws', highlightInline(inner, depth + 1)) +
              span('fwmd-syn-punct', ']') +
              highlightAttrBlock(attrBlock);
            i = closeBrace + 1;
            continue;
          }
        }
      }
    }

    if (ch === '*' && text[i + 1] === '*') {
      const close = findClosingDelimiter(text, i + 2, '**');
      if (close > i + 2) {
        out += span('fwmd-syn-strong', text.slice(i, close + 2));
        i = close + 2;
        continue;
      }
    }

    if (ch === '*' && text[i + 1] !== '*') {
      const close = findClosingDelimiter(text, i + 1, '*');
      if (close > i + 1) {
        out += span('fwmd-syn-em', text.slice(i, close + 1));
        i = close + 1;
        continue;
      }
    }

    if (ch === '~' && text[i + 1] === '~') {
      const close = findClosingDelimiter(text, i + 2, '~~');
      if (close > i + 2) {
        out += span('fwmd-syn-strike', text.slice(i, close + 2));
        i = close + 2;
        continue;
      }
    }

    out += escapeHtml(ch);
    i++;
  }

  return out;
}

function highlightGlossLine(line: string): string {
  const tierMatch = /^(\\[A-Za-z]{2}(?:-\S*)?)([ \t]+.*)?$/.exec(line);
  if (tierMatch) {
    return span('fwmd-syn-tier', tierMatch[1]) + escapeHtml(tierMatch[2] ?? '');
  }
  return escapeHtml(line);
}

export function highlightGlossBody(src: string): string {
  return splitLinesPreservingCr(src)
    .map(({ line, cr }) => highlightGlossLine(line) + cr)
    .join('\n');
}

function classifyFenceKind(info: string): 'gloss' | 'motif' | 'other' {
  const trimmed = info.trim();
  if (/\{\s*[^}]*\.gloss\b|^gloss(?:\s|$)/i.test(trimmed)) return 'gloss';
  if (/^(?:\{\s*[^}]*\.)?motif-/i.test(trimmed)) return 'motif';
  return 'other';
}

export function highlightFwmd(src: string): string {
  const lines = splitLinesPreservingCr(src);
  const out: string[] = [];

  // Detect optional YAML front matter at top of document (including optional UTF-8 BOM)
  let yamlEndLine = -1;
  if (lines.length >= 2 && /^\uFEFF?---[ \t]*$/.test(lines[0].line)) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j].line)) {
        yamlEndLine = j;
        break;
      }
    }
  }

  let fence: { char: string; len: number; kind: 'gloss' | 'motif' | 'other' } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const { line, cr } = lines[i];

    if (i <= yamlEndLine) {
      out.push(highlightYamlLine(line) + cr);
      continue;
    }

    if (fence) {
      const closeMatch = /^( {0,3})(`+|~+)([ \t]*)$/.exec(line);
      if (
        closeMatch &&
        closeMatch[2][0] === fence.char &&
        closeMatch[2].length >= fence.len
      ) {
        out.push(
          escapeHtml(closeMatch[1]) +
            span('fwmd-syn-fence', closeMatch[2]) +
            escapeHtml(closeMatch[3]) +
            cr,
        );
        fence = null;
        continue;
      }

      if (fence.kind === 'gloss') {
        out.push(highlightGlossLine(line) + cr);
      } else if (fence.kind === 'motif') {
        const kvMatch = /^([ \t]*)([A-Za-z0-9_-]+)(:[ \t]*)(.*)$/.exec(line);
        if (kvMatch) {
          out.push(
            escapeHtml(kvMatch[1]) +
              span('fwmd-syn-key', kvMatch[2]) +
              span('fwmd-syn-punct', kvMatch[3]) +
              escapeHtml(kvMatch[4]) +
              cr,
          );
        } else if (/^[ \t]*#/.test(line)) {
          out.push(span('fwmd-syn-comment', line) + cr);
        } else {
          out.push(escapeHtml(line) + cr);
        }
      } else {
        out.push(escapeHtml(line) + cr);
      }
      continue;
    }

    const fenceOpen = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceOpen) {
      const fc = fenceOpen[2][0];
      const info = fenceOpen[3];
      if (fc === '~' || !info.includes('`')) {
        fence = { char: fc, len: fenceOpen[2].length, kind: classifyFenceKind(info) };
        out.push(
          escapeHtml(fenceOpen[1]) +
            span('fwmd-syn-fence', fenceOpen[2]) +
            highlightAttrTail(info) +
            cr,
        );
        continue;
      }
    }

    const divMatch = /^([ \t]*)(:{3,})(.*)$/.exec(line);
    if (divMatch) {
      out.push(
        escapeHtml(divMatch[1]) +
          span('fwmd-syn-div', divMatch[2]) +
          highlightAttrTail(divMatch[3]) +
          cr,
      );
      continue;
    }

    const headingMatch = /^( {0,3})(#{1,6})([ \t]+)(.*)$/.exec(line);
    if (headingMatch) {
      out.push(
        escapeHtml(headingMatch[1]) +
          spanHtml(
            'fwmd-syn-heading',
            escapeHtml(headingMatch[2] + headingMatch[3]) + highlightInline(headingMatch[4]),
          ) +
          cr,
      );
      continue;
    }

    if (/^( {0,3})([-*_])(?:[ \t]*\2){2,}[ \t]*$/.test(line)) {
      out.push(span('fwmd-syn-punct', line) + cr);
      continue;
    }

    // Consume blockquote / list prefixes, then highlight inline content
    let rest = line;
    let prefixHtml = '';

    const quoteMatch = /^((?:[ \t]*>[ \t]?)+)/.exec(rest);
    if (quoteMatch) {
      prefixHtml += span('fwmd-syn-punct', quoteMatch[1]);
      rest = rest.slice(quoteMatch[1].length);
    }

    const listMatch = /^([ \t]*(?:[-+*]|\d+[.)])[ \t]+)/.exec(rest);
    if (listMatch) {
      prefixHtml += span('fwmd-syn-punct', listMatch[1]);
      rest = rest.slice(listMatch[1].length);
    }

    out.push(prefixHtml + highlightInline(rest) + cr);
  }

  return out.join('\n');
}
