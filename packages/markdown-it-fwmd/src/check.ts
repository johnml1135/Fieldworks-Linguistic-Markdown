// check(): the FWMD checker for editors. Same codes, severities and lines as filters/fwmd.lua
// in check mode (spec "Check mode"); the spec is the single source of the rules.
import MarkdownIt from 'markdown-it';
import { Ctx, fwmdSyntax } from './plugin.js';
import { parseGloss, validTag } from './gloss.js';
import { parseKeyboard, scanKeyboards } from './ws.js';

type Token = MarkdownIt.Token;

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** 1-based line of the file, front matter included. */
  line: number;
  /** 1-based last line, only where the problem spans lines and the end is exact. */
  endLine?: number;
  /** 1-based column, only where exact. Not given by any rule yet. */
  column?: number;
}

export interface CheckOptions {
  /** Diagnostic codes to leave out of the result. */
  ignore?: string[];
}

let parser: MarkdownIt | undefined;

const hasClass = (t: Token, c: string) => (t.attrGet('class') || '').split(/\s+/).includes(c);
const isGloss = (t: Token) => t.type === 'fence' && hasClass(t, 'gloss');
const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

function letter(i: number): string {
  let s = '';
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(97 + r) + s;
    i = (i - r - 1) / 26;
  }
  return s;
}

export function check(src: string, options: CheckOptions = {}): Diagnostic[] {
  parser = parser || new MarkdownIt({ html: true }).use(fwmdSyntax);
  const env: { fwmd?: Ctx } = {};
  const tokens = parser.parse(src, env);
  const ctx: Ctx = env.fwmd || { ws: {}, offset: 0 };
  const out: Diagnostic[] = [];
  const report = (severity: Diagnostic['severity'], code: string, line: number, message: string, endLine?: number) => {
    const d: Diagnostic = { code, severity, message, line };
    if (endLine !== undefined && endLine > line) d.endLine = endLine;
    out.push(d);
  };
  const lineOf = (t: Token) => ctx.offset + (t.map ? t.map[0] : 0) + 1;
  const endOf = (t: Token) => ctx.offset + (t.map ? t.map[1] : 1);
  const eq = (a?: string, b?: string) => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
  const wsDeclared = Object.keys(ctx.ws).length > 0;
  const declared = (tag: string, line: number) => {
    if (wsDeclared && !ctx.ws[tag.toLowerCase()] && !eq(tag, ctx.vernacular) && !eq(tag, ctx.analysis)) {
      report('warning', 'fwmd.ws.undeclared', line, `writing system ${tag} is not in writing-systems`);
    }
  };
  const diag = { report: (s: 'error' | 'warning', c: string, l: number, m: string) => report(s, c, l, m), declared };

  if (ctx.version !== undefined && ctx.version !== '1') {
    report('error', 'fwmd.version.unsupported', 1, `fwmd: ${ctx.version} is not supported (expected 1)`);
  }

  for (const k of scanKeyboards(src.split(/\r?\n/).slice(0, ctx.offset))) {
    if (!parseKeyboard(k.value)) {
      report('warning', 'fwmd.ws.bad-keyboard', k.line, `keyboard of ${k.tag} is not keyman:<id> or system:<layout>: ${k.value}`);
    }
  }

  // pass 1: parse every gloss once, number examples, collect ids
  const seenIds = new Set<string>();
  const numbers: { [id: string]: string } = {};
  const registered = new Set<Token>();
  const register = (id: string | null, label: string | undefined, line: number) => {
    if (!id) return;
    if (seenIds.has(id)) report('error', 'fwmd.gloss.duplicate-id', line, `duplicate id ${id}`);
    seenIds.add(id);
    if (label) numbers[id] = label;
  };
  const parse = (t: Token) => parseGloss(t.content.replace(/\n$/, ''), ctx, lineOf(t), diag);
  let n = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'div_open' && hasClass(t, 'example')) {
      let j = i + 1;
      while (j < tokens.length && !(tokens[j].type === 'div_close' && tokens[j].level === t.level)) j++;
      const members = tokens.slice(i + 1, j).filter((x) => isGloss(x) && x.level === t.level + 1);
      if (members.length === 0) {
        report('error', 'fwmd.example.empty', lineOf(t), 'an .example group has no gloss block', endOf(t));
        continue;
      }
      const parsed = members.map((m) => ({ m, g: parse(m) }));
      const num = parsed.some((p) => p.g) ? String(++n) : undefined;
      register(t.attrGet('id'), num, lineOf(t));
      let k = 0;
      for (const { m, g } of parsed) {
        registered.add(m);
        register(m.attrGet('id'), g ? num! + letter(++k) : undefined, lineOf(m));
      }
    } else if (isGloss(t) && !registered.has(t)) {
      const g = parse(t);
      register(t.attrGet('id'), g ? String(++n) : undefined, lineOf(t));
    }
  }

  // pass 2: spans, divs and links in document order
  const resolve = (t: Token, line: number) => {
    const hasV = hasClass(t, 'v');
    const hasA = hasClass(t, 'a');
    let tag = t.attrGet('lang');
    if ((hasV || hasA) && tag !== null) {
      report('error', 'fwmd.lang.duplicate', line, '.v/.a and lang= on the same element');
      return;
    } else if (hasV && hasA) {
      report('error', 'fwmd.lang.duplicate', line, '.v and .a on the same element');
      return;
    } else if (hasV) {
      if (!ctx.vernacular) {
        report('error', 'fwmd.lang.no-vernacular', line, '.v used but front matter has no vernacular:');
        return;
      }
      tag = ctx.vernacular;
    } else if (hasA) {
      if (!ctx.analysis) {
        report('error', 'fwmd.lang.no-analysis', line, '.a used but front matter has no analysis:');
        return;
      }
      tag = ctx.analysis;
    }
    if (tag === null) return;
    if (!validTag(tag)) report('error', 'fwmd.lang.invalid-tag', line, `not a BCP 47 tag: ${tag}`);
    else declared(tag, line);
  };

  let blockStart = 1; // table cells have no map of their own: use the row's
  for (const t of tokens) {
    if (t.map && t.type !== 'inline') blockStart = lineOf(t);
    if (t.type === 'div_open') resolve(t, lineOf(t));
    if (t.type !== 'inline' || !t.children) continue;
    const ch = t.children;
    let line = t.map ? lineOf(t) : blockStart;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (c.type === 'softbreak' || c.type === 'hardbreak') line++;
      else if (c.type === 'span_open') resolve(c, line);
      else if (c.type === 'link_open') {
        const guid = c.attrGet('guid');
        if (guid !== null && !GUID.test(guid)) {
          report('error', 'fwmd.link.bad-guid', line, `guid= is not a GUID: ${guid}`);
        }
        const href = c.attrGet('href') || '';
        const oid = /^\/objects\/(.*)$/.exec(href);
        if (oid && !GUID.test(oid[1])) report('error', 'fwmd.link.bad-guid', line, `/objects/ path is not a GUID: ${oid[1]}`);
        if (href.length > 1 && href.startsWith('#') && numbers[href.slice(1)] === undefined) {
          let text = '';
          for (let j = i + 1; j < ch.length && ch[j].type !== 'link_close'; j++) text += ch[j].content;
          if (/^\(\d+[a-z]*\)$/.test(text)) report('error', 'fwmd.ref.unknown', line, `no gloss example has id ${href.slice(1)}`);
        }
      }
    }
  }

  const ignore = new Set(options.ignore || []);
  return out
    .map((d, seq) => ({ d, seq }))
    .sort((a, b) => a.d.line - b.d.line || a.seq - b.seq)
    .map((x) => x.d)
    .filter((d) => !ignore.has(d.code));
}
