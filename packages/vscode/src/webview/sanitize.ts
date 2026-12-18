const ALLOWED_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'template',
  'noscript',
]);

const ALLOWED_ATTRS = new Set([
  'alt',
  'class',
  'colspan',
  'dir',
  'href',
  'lang',
  'rowspan',
  'scope',
  'src',
  'title',
]);

function isSafeUrl(attrName: string, rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  // Strip control characters and whitespace when checking protocol prefix
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (normalized.startsWith('javascript:') || normalized.startsWith('vbscript:')) {
    return false;
  }
  if (normalized.startsWith('data:')) {
    if (attrName === 'src') {
      return /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(normalized);
    }
    return false;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(normalized)) {
    return (
      normalized.startsWith('https:') ||
      normalized.startsWith('http:') ||
      (attrName === 'href' && normalized.startsWith('mailto:'))
    );
  }
  return true;
}

function cloneSanitizedNode(source: Node, targetDoc: Document): Node | null {
  if (source.nodeType === Node.TEXT_NODE) {
    return targetDoc.createTextNode(source.textContent ?? '');
  }
  if (source.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const srcEl = source as Element;
  const tag = srcEl.tagName.toLowerCase();
  if (DROP_WITH_CONTENT.has(tag)) {
    return null;
  }

  if (!ALLOWED_TAGS.has(tag)) {
    const frag = targetDoc.createDocumentFragment();
    for (const child of Array.from(srcEl.childNodes)) {
      const sanitized = cloneSanitizedNode(child, targetDoc);
      if (sanitized) frag.appendChild(sanitized);
    }
    return frag;
  }

  const outEl = targetDoc.createElement(tag);
  for (const attr of Array.from(srcEl.attributes)) {
    const name = attr.name.toLowerCase();
    if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) continue;
    if ((name === 'href' || name === 'src') && !isSafeUrl(name, attr.value)) continue;
    outEl.setAttribute(name, attr.value);
  }

  if (tag === 'a' && outEl.hasAttribute('href')) {
    outEl.setAttribute('rel', 'noopener noreferrer');
  }

  for (const child of Array.from(srcEl.childNodes)) {
    const sanitized = cloneSanitizedNode(child, targetDoc);
    if (sanitized) outEl.appendChild(sanitized);
  }
  return outEl;
}

/**
 * Parses HTML in an inert DOMParser document and copies only allowlisted tags,
 * attributes, and safe URLs into `target`.
 */
export function renderSanitizedHtml(target: HTMLElement, html: string): void {
  const doc = target.ownerDocument;
  target.textContent = '';
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const child of Array.from(parsed.body.childNodes)) {
    const safe = cloneSanitizedNode(child, doc);
    if (safe) target.appendChild(safe);
  }
}
