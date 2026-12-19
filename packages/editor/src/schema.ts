import { Schema, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import { type AttrPair, toDomFwmdAttrs } from './attrs.js';
import { CUSTOM_BLOCK_HTML_POLICY, sanitizeUrl } from './html-sanitize.js';

type DomAttrReader = { getAttribute?: (name: string) => string | null };

function parseClassesAttr(el: DomAttrReader): string[] {
  const raw = el.getAttribute?.('class') ?? '';
  return raw ? raw.split(/\s+/).filter(Boolean) : [];
}

function parseWsDomAttrs(dom: unknown) {
  const el = dom as DomAttrReader;
  const lang = el.getAttribute?.('lang')?.trim() || null;
  const rawDir = el.getAttribute?.('dir')?.trim().toLowerCase() || null;
  const dir = rawDir === 'ltr' || rawDir === 'rtl' || rawDir === 'auto' ? rawDir : null;
  const id = el.getAttribute?.('id')?.trim() || null;
  const rawClasses = parseClassesAttr(el);
  const dataVia = el.getAttribute?.('data-via')?.trim().toLowerCase() || null;
  const roleAttr = el.getAttribute?.('role')?.trim().toLowerCase() || null;

  let via: 'v' | 'a' | null =
    dataVia === 'v' || dataVia === 'a'
      ? dataVia
      : roleAttr === 'v' || roleAttr === 'a'
        ? roleAttr
        : null;

  if (!via && !lang) {
    const hasV = rawClasses.includes('fwmd-v') || rawClasses.includes('v');
    const hasA = rawClasses.includes('fwmd-a') || rawClasses.includes('a');
    if (hasV && !hasA) via = 'v';
    else if (hasA && !hasV) via = 'a';
  }

  const classes = rawClasses.filter(
    (c) => c !== 'fwmd-v' && c !== 'fwmd-a' && !(via && c === via),
  );

  if (!lang && !via && !dir && !id && classes.length === 0) {
    return false;
  }
  return { lang, via, dir, id, classes };
}

const tables = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM(dom) {
        const el = dom as { style?: { textAlign?: string }; getAttribute?: (name: string) => string | null };
        const align = el.style?.textAlign || el.getAttribute?.('align');
        return align === 'left' || align === 'center' || align === 'right' ? align : null;
      },
      setDOMAttr(value, attrs) {
        if (value === 'left' || value === 'center' || value === 'right') {
          attrs.style = attrs.style ? `${attrs.style}; text-align: ${value}` : `text-align: ${value}`;
        }
      },
    },
  },
});

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: 'front_matter? block+',
  },

  front_matter: {
    atom: true,
    code: true,
    selectable: false,
    attrs: {
      raw: { default: '' },
    },
    parseDOM: [{ tag: 'div[data-fwmd-front-matter]' }],
    toDOM() {
      return ['div', { class: 'fwmd-front-matter', 'data-fwmd-front-matter': 'true' }];
    },
  },

  paragraph: {
    content: 'inline*',
    group: 'block',
    parseDOM: [{ tag: 'p' }],
    toDOM() {
      return ['p', 0];
    },
  },

  heading: {
    content: 'inline*',
    group: 'block',
    defining: true,
    attrs: {
      level: { default: 1 },
      id: { default: null },
      classes: { default: [] as string[] },
      extraAttrs: { default: [] as AttrPair[] },
    },
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      attrs: { level },
    })),
    toDOM(node) {
      const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1));
      const domAttrs = toDomFwmdAttrs({
        id: node.attrs.id,
        classes: node.attrs.classes,
        extraAttrs: node.attrs.extraAttrs,
      });
      return Object.keys(domAttrs).length > 0 ? [`h${level}`, domAttrs, 0] : [`h${level}`, 0];
    },
  },

  blockquote: {
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM() {
      return ['blockquote', 0];
    },
  },

  horizontal_rule: {
    group: 'block',
    parseDOM: [{ tag: 'hr' }],
    toDOM() {
      return ['hr'];
    },
  },

  ordered_list: {
    content: 'list_item+',
    group: 'block',
    attrs: {
      order: { default: 1 },
      tight: { default: true },
    },
    parseDOM: [
      {
        tag: 'ol',
        getAttrs(dom) {
          const el = dom as { getAttribute?: (name: string) => string | null };
          const start = el.getAttribute?.('start');
          return { order: start ? +start : 1 };
        },
      },
    ],
    toDOM(node) {
      return node.attrs.order === 1 ? ['ol', 0] : ['ol', { start: String(node.attrs.order) }, 0];
    },
  },

  bullet_list: {
    content: 'list_item+',
    group: 'block',
    attrs: {
      tight: { default: true },
      bullet: { default: '-' },
    },
    parseDOM: [{ tag: 'ul' }],
    toDOM() {
      return ['ul', 0];
    },
  },

  list_item: {
    content: 'block+',
    defining: true,
    parseDOM: [{ tag: 'li' }],
    toDOM() {
      return ['li', 0];
    },
  },

  ...tables,

  fenced_div: {
    content: 'block+',
    group: 'block',
    defining: true,
    attrs: {
      id: { default: null },
      classes: { default: [] as string[] },
      lang: { default: null },
      via: { default: null },
      dir: { default: null },
      extraAttrs: { default: [] as AttrPair[] },
      fence: { default: ':::' },
    },
    parseDOM: [{ tag: 'div[data-fwmd-div]' }],
    toDOM(node) {
      const domAttrs = toDomFwmdAttrs(
        {
          id: node.attrs.id,
          classes: node.attrs.classes,
          lang: node.attrs.lang,
          via: node.attrs.via,
          dir: node.attrs.dir,
          extraAttrs: node.attrs.extraAttrs,
        },
        'fwmd-div',
      );
      domAttrs['data-fwmd-div'] = 'true';
      return ['div', domAttrs, 0];
    },
  },

  gloss_block: {
    group: 'block',
    atom: true,
    attrs: {
      id: { default: null },
      classes: { default: ['gloss'] as string[] },
      extraAttrs: { default: [] as AttrPair[] },
      info: { default: '' },
      fence: { default: '```' },
      raw: { default: '' },
    },
    parseDOM: [{ tag: 'pre.fwmd-gloss' }],
    toDOM(node) {
      const domAttrs = toDomFwmdAttrs(
        {
          id: node.attrs.id,
          classes: node.attrs.classes,
          extraAttrs: node.attrs.extraAttrs,
        },
        'fwmd-gloss',
      );
      return ['pre', domAttrs, ['code', String(node.attrs.raw || '')]];
    },
  },

  code_block: {
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    attrs: {
      info: { default: '' },
      fence: { default: '```' },
      id: { default: null },
      classes: { default: [] as string[] },
      extraAttrs: { default: [] as AttrPair[] },
    },
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
    toDOM(node) {
      const domAttrs = toDomFwmdAttrs({
        id: node.attrs.id,
        classes: node.attrs.classes,
        extraAttrs: node.attrs.extraAttrs,
      });
      if (node.attrs.info) domAttrs['data-info'] = String(node.attrs.info);
      return ['pre', domAttrs, ['code', 0]];
    },
  },

  raw_html_block: {
    group: 'block',
    atom: true,
    attrs: {
      raw: { default: '' },
    },
    parseDOM: [{ tag: 'pre.fwmd-raw-html' }],
    toDOM(node) {
      return ['pre', { class: 'fwmd-raw-html' }, String(node.attrs.raw || '')];
    },
  },

  raw_html_inline: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: {
      raw: { default: '' },
    },
    parseDOM: [{ tag: 'span.fwmd-raw-html-inline' }],
    toDOM(node) {
      return ['span', { class: 'fwmd-raw-html-inline' }, String(node.attrs.raw || '')];
    },
  },

  image: {
    group: 'inline',
    inline: true,
    atom: true,
    draggable: true,
    attrs: {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
      id: { default: null },
      classes: { default: [] as string[] },
      guid: { default: null },
      extraAttrs: { default: [] as AttrPair[] },
    },
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs(dom) {
          const el = dom as DomAttrReader;
          const safeSrc = sanitizeUrl(
            el.getAttribute?.('src') ?? '',
            'src',
            CUSTOM_BLOCK_HTML_POLICY,
          );
          if (!safeSrc) return false;
          return {
            src: safeSrc,
            alt: el.getAttribute?.('alt') ?? '',
            title: el.getAttribute?.('title') || null,
            id: el.getAttribute?.('id') || null,
            classes: parseClassesAttr(el),
            guid: el.getAttribute?.('data-guid') || el.getAttribute?.('guid') || null,
          };
        },
      },
    ],
    toDOM(node) {
      const domAttrs = toDomFwmdAttrs({
        id: node.attrs.id,
        classes: node.attrs.classes,
        guid: node.attrs.guid,
        extraAttrs: node.attrs.extraAttrs,
      });
      domAttrs['src'] = String(node.attrs.src || '');
      domAttrs['alt'] = String(node.attrs.alt || '');
      if (node.attrs.title) domAttrs['title'] = String(node.attrs.title);
      return ['img', domAttrs];
    },
  },

  hard_break: {
    group: 'inline',
    inline: true,
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM() {
      return ['br'];
    },
  },

  text: {
    group: 'inline',
  },
};

const marks: Record<string, MarkSpec> = {
  ws: {
    excludes: '',
    inclusive: true,
    attrs: {
      lang: { default: null },
      via: { default: null },
      dir: { default: null },
      id: { default: null },
      classes: { default: [] as string[] },
      extraAttrs: { default: [] as AttrPair[] },
    },
    parseDOM: [
      { tag: 'span[data-fwmd-ws]', getAttrs: parseWsDomAttrs },
      { tag: 'span[lang]', getAttrs: parseWsDomAttrs },
      { tag: 'span.fwmd-v', getAttrs: parseWsDomAttrs },
      { tag: 'span.fwmd-a', getAttrs: parseWsDomAttrs },
    ],
    toDOM(mark) {
      const domAttrs = toDomFwmdAttrs({
        lang: mark.attrs.lang,
        via: mark.attrs.via,
        dir: mark.attrs.dir,
        id: mark.attrs.id,
        classes: mark.attrs.classes,
        extraAttrs: mark.attrs.extraAttrs,
      });
      domAttrs['data-fwmd-ws'] = 'true';
      return ['span', domAttrs, 0];
    },
  },

  link: {
    inclusive: false,
    attrs: {
      href: { default: '' },
      title: { default: null },
      id: { default: null },
      classes: { default: [] as string[] },
      guid: { default: null },
      extraAttrs: { default: [] as AttrPair[] },
    },
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs(dom) {
          const el = dom as DomAttrReader;
          const safeHref = sanitizeUrl(
            el.getAttribute?.('href') ?? '',
            'href',
            CUSTOM_BLOCK_HTML_POLICY,
          );
          if (!safeHref) return false;
          return {
            href: safeHref,
            title: el.getAttribute?.('title') || null,
            id: el.getAttribute?.('id') || null,
            classes: parseClassesAttr(el),
            guid: el.getAttribute?.('data-guid') || el.getAttribute?.('guid') || null,
          };
        },
      },
    ],
    toDOM(mark) {
      const domAttrs = toDomFwmdAttrs({
        id: mark.attrs.id,
        classes: mark.attrs.classes,
        guid: mark.attrs.guid,
        extraAttrs: mark.attrs.extraAttrs,
      });
      domAttrs['href'] = String(mark.attrs.href || '');
      if (mark.attrs.title) domAttrs['title'] = String(mark.attrs.title);
      return ['a', domAttrs, 0];
    },
  },

  em: {
    parseDOM: [{ tag: 'em' }, { tag: 'i' }],
    toDOM() {
      return ['em', 0];
    },
  },

  strong: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b' }],
    toDOM() {
      return ['strong', 0];
    },
  },

  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }],
    toDOM() {
      return ['s', 0];
    },
  },

  code: {
    code: true,
    excludes: 'em strong strike code',
    parseDOM: [{ tag: 'code' }],
    toDOM() {
      return ['code', 0];
    },
  },
};

export const fwmdSchema = new Schema({ nodes, marks });
