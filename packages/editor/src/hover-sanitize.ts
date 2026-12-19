import type { EditorHover } from './host.js';

const ALLOWED_TAGS = new Set([
  'div',
  'span',
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'code',
  'pre',
  'small',
  'sup',
  'sub',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'hr',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

const DROP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'img',
  'textarea',
  'input',
  'select',
  'button',
  'form',
  'meta',
  'link',
  'base',
  'template',
  'noscript',
]);

const TABLE_CELL_OR_GROUP_TAGS = new Set(['th', 'td', 'tr', 'table']);

const SAFE_COLOR_VALUE_RE =
  /^(?:var\(--(?:vscode|fwmd)-[a-zA-Z0-9-]+\)|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}(?:\s*,\s*\d{1,3}){2}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}(?:deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-zA-Z]{3,20})$/;

const VOID_TAGS = new Set(['br', 'hr', 'img', 'meta', 'link', 'base', 'input']);

function sanitizeHref(raw: string, trusted: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return null;
  const scheme = trimmed.slice(0, colonIdx).toLowerCase();
  if (scheme === 'https' || scheme === 'http' || scheme === 'mailto') {
    return trimmed;
  }
  if (scheme === 'command' && trusted) {
    return trimmed;
  }
  return null;
}

function sanitizeStyle(raw: string): string | null {
  if (!raw || /[{}\\]|\/\*/.test(raw)) {
    return null;
  }
  const kept: string[] = [];
  for (const decl of raw.split(';')) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    if (prop !== 'color' && prop !== 'background-color') continue;
    const val = trimmed.slice(colon + 1).trim();
    if (SAFE_COLOR_VALUE_RE.test(val)) {
      kept.push(`${prop}:${val}`);
    }
  }
  return kept.length > 0 ? kept.join(';') : null;
}

function applySafeAttributes(
  target: HTMLElement,
  tag: string,
  attrs: Iterable<[string, string]>,
  trusted: boolean,
  onCommand?: (uri: string) => void,
): void {
  for (const [rawName, rawVal] of attrs) {
    const name = rawName.toLowerCase();
    if (name.startsWith('on')) continue;
    if (name === 'title') {
      target.setAttribute('title', rawVal);
      continue;
    }
    if (name === 'style') {
      const safeStyle = sanitizeStyle(rawVal);
      if (safeStyle) {
        target.setAttribute('style', safeStyle);
      }
      continue;
    }
    if (TABLE_CELL_OR_GROUP_TAGS.has(tag)) {
      if (name === 'align' && /^(?:left|center|right|justify)$/i.test(rawVal.trim())) {
        target.setAttribute('align', rawVal.trim().toLowerCase());
        continue;
      }
      if ((name === 'colspan' || name === 'rowspan') && /^\d{1,3}$/.test(rawVal.trim())) {
        target.setAttribute(name, rawVal.trim());
        continue;
      }
    }
    if (tag === 'a' && name === 'href') {
      const safeHref = sanitizeHref(rawVal, trusted);
      if (!safeHref) continue;
      target.setAttribute('href', safeHref);
      if (safeHref.toLowerCase().startsWith('command:')) {
        target.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onCommand?.(safeHref);
        });
      } else {
        target.setAttribute('target', '_blank');
        target.setAttribute('rel', 'noopener noreferrer');
      }
    }
  }
}

function sanitizeDomNode(
  source: Node,
  doc: Document,
  trusted: boolean,
  onCommand?: (uri: string) => void,
): Node | null {
  if (source.nodeType === 3 /* TEXT_NODE */) {
    return doc.createTextNode(source.nodeValue ?? '');
  }
  if (source.nodeType !== 1 /* ELEMENT_NODE */) {
    return null;
  }
  const el = source as Element;
  const tag = el.tagName.toLowerCase();
  if (DROP_SUBTREE_TAGS.has(tag)) {
    return null;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    const frag = doc.createDocumentFragment();
    for (let child = el.firstChild; child; child = child.nextSibling) {
      const clean = sanitizeDomNode(child, doc, trusted, onCommand);
      if (clean) frag.appendChild(clean);
    }
    return frag;
  }

  const out = doc.createElement(tag);
  const attrPairs: [string, string][] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    attrPairs.push([a.name, a.value]);
  }
  applySafeAttributes(out, tag, attrPairs, trusted, onCommand);

  for (let child = el.firstChild; child; child = child.nextSibling) {
    const clean = sanitizeDomNode(child, doc, trusted, onCommand);
    if (clean) out.appendChild(clean);
  }
  return out;
}

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|#39|apos|#x([0-9a-fA-F]+)|#(\d+));/g,
    (full, name: string, hex?: string, dec?: string) => {
      if (name === 'amp') return '&';
      if (name === 'lt') return '<';
      if (name === 'gt') return '>';
      if (name === 'quot') return '"';
      if (name === '#39' || name === 'apos') return "'";
      if (hex) {
        const cp = Number.parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
      }
      if (dec) {
        const cp = Number.parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
      }
      return full;
    },
  );
}

function parseRawAttrs(raw: string): [string, string][] {
  const attrs: [string, string][] = [];
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs.push([m[1], decodeHtmlEntities(val)]);
  }
  return attrs;
}

/**
 * Fallback pure-TS HTML fragment sanitizer for headless environments without DOMParser
 * (e.g. Node unit tests with a minimal fake Document).
 */
function renderHtmlFallback(
  html: string,
  doc: Document,
  trusted: boolean,
  onCommand?: (uri: string) => void,
): DocumentFragment {
  const root = doc.createDocumentFragment();
  const stack: { tag: string; node: Node; dropped: boolean }[] = [
    { tag: '#root', node: root, dropped: false },
  ];

  const appendText = (txt: string) => {
    const top = stack[stack.length - 1];
    if (top.dropped || !txt) return;
    top.node.appendChild(doc.createTextNode(decodeHtmlEntities(txt)));
  };

  let idx = 0;
  while (idx < html.length) {
    const lt = html.indexOf('<', idx);
    if (lt < 0) {
      appendText(html.slice(idx));
      break;
    }
    if (lt > idx) {
      appendText(html.slice(idx, lt));
    }

    if (html.startsWith('<!--', lt)) {
      const closeComment = html.indexOf('-->', lt + 4);
      idx = closeComment >= 0 ? closeComment + 3 : html.length;
      continue;
    }

    const gt = html.indexOf('>', lt + 1);
    if (gt < 0) {
      appendText(html.slice(lt));
      break;
    }

    const inside = html.slice(lt + 1, gt).trim();
    idx = gt + 1;
    if (!inside) continue;

    if (inside.startsWith('/')) {
      const closeTag = inside.slice(1).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith('/');
    const body = selfClosing ? inside.slice(0, -1).trim() : inside;
    const spaceMatch = /^([a-zA-Z][a-zA-Z0-9-]*)(?:\s+([\s\S]*))?$/.exec(body);
    if (!spaceMatch) continue;

    const tag = spaceMatch[1].toLowerCase();
    const rawAttrs = spaceMatch[2] ?? '';
    const parent = stack[stack.length - 1];

    if (parent.dropped || DROP_SUBTREE_TAGS.has(tag)) {
      if (!selfClosing && !VOID_TAGS.has(tag)) {
        stack.push({ tag, node: parent.node, dropped: true });
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      if (!selfClosing && !VOID_TAGS.has(tag)) {
        stack.push({ tag, node: parent.node, dropped: false });
      }
      continue;
    }

    const el = doc.createElement(tag);
    applySafeAttributes(el, tag, parseRawAttrs(rawAttrs), trusted, onCommand);
    parent.node.appendChild(el);
    if (!selfClosing && !VOID_TAGS.has(tag)) {
      stack.push({ tag, node: el, dropped: false });
    }
  }

  return root;
}

function appendInlineMarkdown(
  parent: Node,
  text: string,
  doc: Document,
  trusted: boolean,
  onCommand?: (uri: string) => void,
): void {
  // Match `code`, **bold**, *italic*, or [label](url)
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\([^)\n]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
    }
    const tok = m[0];
    if (tok.startsWith('`') && tok.endsWith('`')) {
      const code = doc.createElement('code');
      code.textContent = tok.slice(1, -1);
      parent.appendChild(code);
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      const strong = doc.createElement('strong');
      strong.textContent = tok.slice(2, -2);
      parent.appendChild(strong);
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      const em = doc.createElement('em');
      em.textContent = tok.slice(1, -1);
      parent.appendChild(em);
    } else if (tok.startsWith('[')) {
      const linkMatch = /^\[([^\]\n]+)\]\(([^)\n]+)\)$/.exec(tok);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = linkMatch[2];
        const a = doc.createElement('a');
        a.textContent = label;
        applySafeAttributes(a, 'a', [['href', href]], trusted, onCommand);
        parent.appendChild(a);
      } else {
        parent.appendChild(doc.createTextNode(tok));
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    parent.appendChild(doc.createTextNode(text.slice(last)));
  }
}

function renderSafeMarkdown(
  markdown: string,
  doc: Document,
  trusted: boolean,
  onCommand?: (uri: string) => void,
): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fenceMatch = /^```(.*)$/.exec(line.trim());
    if (fenceMatch) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```[ \t]*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      frag.appendChild(pre);
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const h = doc.createElement(`h${level}`);
      appendInlineMarkdown(h, headingMatch[2], doc, trusted, onCommand);
      frag.appendChild(h);
      i++;
      continue;
    }

    if (/^[ \t]*[-*]\s+/.test(line)) {
      const ul = doc.createElement('ul');
      while (i < lines.length && /^[ \t]*[-*]\s+/.test(lines[i])) {
        const li = doc.createElement('li');
        appendInlineMarkdown(li, lines[i].replace(/^[ \t]*[-*]\s+/, ''), doc, trusted, onCommand);
        ul.appendChild(li);
        i++;
      }
      frag.appendChild(ul);
      continue;
    }

    if (/^[ \t]*(?:---+|\*\*\*+)[ \t]*$/.test(line)) {
      frag.appendChild(doc.createElement('hr'));
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(?:#{1,6}\s|```|[ \t]*[-*]\s|[ \t]*(?:---+|\*\*\*+)[ \t]*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const p = doc.createElement('p');
    paraLines.forEach((pl, idx) => {
      if (idx > 0) p.appendChild(doc.createElement('br'));
      appendInlineMarkdown(p, pl, doc, trusted, onCommand);
    });
    frag.appendChild(p);
  }

  return frag;
}

/**
 * Safely renders an EditorHover payload (either allowlisted HTML when `hover.isHtml`
 * is true, or basic safe Markdown otherwise) into a DocumentFragment.
 */
export function renderHoverContent(
  doc: Document,
  hover: EditorHover,
  onCommand?: (uri: string) => void,
): DocumentFragment {
  const trusted = hover.trusted === true;
  if (hover.isHtml) {
    const ParserCtor = doc.defaultView?.DOMParser ?? globalThis.DOMParser;
    if (typeof ParserCtor === 'function') {
      const parsedDoc = new ParserCtor().parseFromString(hover.contents, 'text/html');
      const frag = doc.createDocumentFragment();
      for (let child = parsedDoc.body.firstChild; child; child = child.nextSibling) {
        const clean = sanitizeDomNode(child, doc, trusted, onCommand);
        if (clean) frag.appendChild(clean);
      }
      return frag;
    }
    return renderHtmlFallback(hover.contents, doc, trusted, onCommand);
  }

  return renderSafeMarkdown(hover.contents, doc, trusted, onCommand);
}
