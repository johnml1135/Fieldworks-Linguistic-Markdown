export type AttrPair = [string, string];

export interface FwmdAttrs {
  id: string | null;
  classes: string[];
  lang: string | null;
  via: 'v' | 'a' | null;
  dir: string | null;
  guid: string | null;
  extraAttrs: AttrPair[];
}

const RESERVED_BASE = new Set(['id', 'class', 'lang', 'dir']);
const RESERVED_WITH_GUID = new Set(['id', 'class', 'lang', 'dir', 'guid']);

/** Extracts structured FWMD attributes from markdown-it `[key, value][]` tuples. */
export function extractFwmdAttrs(
  pairs: AttrPair[] | null | undefined,
  options: { withVia?: boolean; withGuid?: boolean; omit?: readonly string[] } = {},
): FwmdAttrs {
  const { withVia = true, withGuid = false, omit = [] } = options;
  const reserved = withGuid ? RESERVED_WITH_GUID : RESERVED_BASE;
  const omitSet = omit.length > 0 ? new Set(omit) : null;
  let id: string | null = null;
  let classes: string[] = [];
  let lang: string | null = null;
  let dir: string | null = null;
  let guid: string | null = null;
  const extraAttrs: AttrPair[] = [];

  if (pairs) {
    for (const [k, v] of pairs) {
      if (omitSet && omitSet.has(k)) continue;
      if (k === 'id') id = v;
      else if (k === 'class') classes = v.split(/\s+/).filter(Boolean);
      else if (k === 'lang' && !withGuid) lang = v;
      else if (k === 'dir' && !withGuid) dir = v;
      else if (k === 'guid' && withGuid) guid = v;
      else if (!reserved.has(k)) extraAttrs.push([k, v]);
    }
  }

  let via: 'v' | 'a' | null = null;
  if (withVia) {
    const hasV = classes.includes('v');
    const hasA = classes.includes('a');
    if (hasV && !hasA && !lang) {
      via = 'v';
      classes = classes.filter((c) => c !== 'v');
    } else if (hasA && !hasV && !lang) {
      via = 'a';
      classes = classes.filter((c) => c !== 'a');
    }
  }

  return { id, classes, lang, via, dir, guid, extraAttrs };
}

const BARE_VALUE = /^[^\s"'=}]+$/;

/** Formats an attribute value as bare when safe (spec R-L0-1), else double-quoted. */
export function formatAttrValue(v: string): string {
  if (v.length > 0 && BARE_VALUE.test(v)) return v;
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface AttrBlockInput {
  id?: string | null;
  classes?: readonly string[];
  via?: 'v' | 'a' | null;
  lang?: string | null;
  dir?: string | null;
  guid?: string | null;
  extraAttrs?: readonly AttrPair[];
}

/** Formats `{#id .class lang=...}` or returns `''` when empty. */
export function formatAttrBlock(attrs: AttrBlockInput): string {
  const parts: string[] = [];
  if (attrs.id) parts.push(`#${attrs.id}`);
  if (attrs.classes) {
    for (const c of attrs.classes) {
      if (c) parts.push(`.${c}`);
    }
  }
  if (attrs.via === 'v' || attrs.via === 'a') parts.push(`.${attrs.via}`);
  if (attrs.lang) parts.push(`lang=${formatAttrValue(attrs.lang)}`);
  if (attrs.dir) parts.push(`dir=${formatAttrValue(attrs.dir)}`);
  if (attrs.guid) parts.push(`guid=${formatAttrValue(attrs.guid)}`);
  if (attrs.extraAttrs) {
    for (const [k, v] of attrs.extraAttrs) {
      parts.push(`${k}=${formatAttrValue(v)}`);
    }
  }
  return parts.length > 0 ? `{${parts.join(' ')}}` : '';
}

/** Builds minimal HTML DOM attributes for ProseMirror `toDOM`. */
export function toDomFwmdAttrs(attrs: AttrBlockInput, baseClass?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const cls: string[] = [];
  if (baseClass) cls.push(baseClass);
  if (attrs.classes) {
    for (const c of attrs.classes) {
      if (c) cls.push(c);
    }
  }
  if (attrs.via) {
    cls.push(`fwmd-${attrs.via}`);
    out['data-via'] = attrs.via;
  }
  if (cls.length > 0) out['class'] = cls.join(' ');
  if (attrs.id) out['id'] = attrs.id;
  if (attrs.lang) out['lang'] = attrs.lang;
  if (attrs.dir) out['dir'] = attrs.dir;
  if (attrs.lang || attrs.dir || attrs.via) {
    out['style'] = 'unicode-bidi: isolate';
  }
  if (attrs.guid) out['data-guid'] = attrs.guid;
  if (attrs.extraAttrs) {
    for (const [k, v] of attrs.extraAttrs) {
      const key = k.startsWith('data-') || k.startsWith('aria-') ? k : `data-${k}`;
      out[key] = v;
    }
  }
  return out;
}
