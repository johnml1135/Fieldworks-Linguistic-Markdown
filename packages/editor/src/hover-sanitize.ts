import type { EditorHover } from './host.js';
import {
  applySafeLinkAttributes,
  HOVER_HTML_POLICY,
  sanitizeHtmlToFragment,
  type HtmlSanitizePolicy,
} from './html-sanitize.js';

function appendInlineMarkdown(
  parent: Node,
  text: string,
  doc: Document,
  policy: HtmlSanitizePolicy,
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
        applySafeLinkAttributes(a, href, policy);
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
  policy: HtmlSanitizePolicy,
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
      appendInlineMarkdown(h, headingMatch[2], doc, policy);
      frag.appendChild(h);
      i++;
      continue;
    }

    if (/^[ \t]*[-*]\s+/.test(line)) {
      const ul = doc.createElement('ul');
      while (i < lines.length && /^[ \t]*[-*]\s+/.test(lines[i])) {
        const li = doc.createElement('li');
        appendInlineMarkdown(li, lines[i].replace(/^[ \t]*[-*]\s+/, ''), doc, policy);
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
      appendInlineMarkdown(p, pl, doc, policy);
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
  const policy: HtmlSanitizePolicy = {
    ...HOVER_HTML_POLICY,
    allowCommandLinks: hover.trusted === true,
    onCommand,
  };
  if (hover.isHtml) {
    return sanitizeHtmlToFragment(doc, hover.contents, policy);
  }

  return renderSafeMarkdown(hover.contents, doc, policy);
}
