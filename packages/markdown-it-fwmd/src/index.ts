// markdown-it-fwmd: FieldWorks Linguistic Markdown on top of markdown-it-attrs and
// markdown-it-bracketed-spans. Same output as filters/fwmd.lua; rules in spec/fwmd.md.
import type MarkdownIt from 'markdown-it';
import attrs from 'markdown-it-attrs';
import bracketedSpans from 'markdown-it-bracketed-spans';
import { Meta, splitFrontMatter } from './yaml';
type StateBlock = MarkdownIt.StateBlock;
type StateCore = MarkdownIt.StateCore;
type Token = MarkdownIt.Token;
import { Gloss, parseGloss, validTag } from './gloss';

interface Ctx {
  vernacular?: string;
  analysis?: string;
  ws: { [tag: string]: { font?: string; direction?: string } };
}

const RTL_SCRIPTS = new Set(['Arab', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm', 'Rohg', 'Mand', 'Samr']);
const RTL_LANGS = new Set(['ar', 'he', 'iw', 'fa', 'ur', 'ps', 'sd', 'yi', 'dv', 'ug', 'ckb', 'syr', 'arc']);

function scriptDirection(tag: string): string | undefined {
  const parts = tag.split('-');
  for (let i = 1; i < parts.length; i++) {
    if (parts[i] === 'x') break;
    if (/^[A-Za-z]{4}$/.test(parts[i])) {
      const s = parts[i][0].toUpperCase() + parts[i].slice(1).toLowerCase();
      return RTL_SCRIPTS.has(s) ? 'rtl' : undefined;
    }
  }
  return RTL_LANGS.has(parts[0].toLowerCase()) ? 'rtl' : undefined;
}

function resolveWs(ctx: Ctx, tag: string): { dir?: string; font?: string } {
  const fm = ctx.ws[tag] || {};
  let dir = fm.direction === 'ltr' || fm.direction === 'rtl' ? fm.direction : undefined;
  if (!dir) dir = scriptDirection(tag);
  return { dir, font: fm.font };
}

function str(v: string | Meta | undefined): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function readMeta(meta: Meta | null): Ctx {
  const ctx: Ctx = { ws: {} };
  if (!meta) return ctx;
  ctx.vernacular = str(meta['vernacular']);
  ctx.analysis = str(meta['analysis']);
  const ws = meta['writing-systems'];
  if (ws && typeof ws === 'object') {
    for (const [tag, p] of Object.entries(ws)) {
      if (typeof p === 'object') ctx.ws[tag] = { font: str(p['font']), direction: str(p['direction']) };
    }
  }
  return ctx;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function langAttrs(ctx: Ctx, tag: string | null | undefined): string {
  if (!tag) return '';
  const { dir, font } = resolveWs(ctx, tag);
  let s = ` lang="${esc(tag)}"`;
  if (dir) s += ` dir="${dir}"`;
  if (font) s += ` style="font-family: '${esc(font)}'"`;
  return s;
}

const FALLBACK: { [m: string]: 'vernacular' | 'analysis' } = {
  tx: 'vernacular', mb: 'vernacular', ge: 'analysis', ft: 'analysis', lt: 'analysis', nt: 'analysis',
};

function glossHtml(ctx: Ctx, g: Gloss, id: string | null, number: number): string {
  const out: string[] = [];
  out.push(`<div class="example"${id ? ` id="${esc(id)}"` : ''}>`);
  out.push(`<span class="example-number">(${number})</span>`);
  out.push('<table class="gloss">');
  let ncols = 0;
  if (g.mbwords) for (const w of g.mbwords) ncols += Math.max(w.length, 1);
  else ncols = g.txwords.length;
  for (const t of g.tiers) {
    const a = langAttrs(ctx, t.tag || ctx[FALLBACK[t.marker]]);
    let row = `<tr class="${t.marker}">`;
    if (t.marker === 'tx') {
      g.txwords.forEach((w, i) => {
        const span = g.mbwords ? Math.max(g.mbwords[i].length, 1) : 1;
        row += `<td${span > 1 ? ` colspan="${span}"` : ''}${a}>${esc(w)}</td>`;
      });
    } else if (t.marker === 'mb' || t.marker === 'ge') {
      for (const w of (t.marker === 'mb' ? g.mbwords : g.gewords)!) {
        for (const m of w) row += `<td${a}>${esc(m)}</td>`;
      }
    } else {
      row += `<td${ncols > 1 ? ` colspan="${ncols}"` : ''}${a}>${esc(t.text)}</td>`;
    }
    out.push(row + '</tr>');
  }
  out.push('</table></div>');
  return out.join('\n');
}

// ---- fenced divs: `::: {attrs}` ... `:::` -------------------------------------------------

const OPEN = /^(:{3,})\s*(?:\{(.*)\}|([^\s{}]+))\s*$/;
const CLOSE = /^:{3,}\s*$/;

function parseAttrBody(body: string): [string, string][] {
  const out: [string, string][] = [];
  const classes: string[] = [];
  const re = /(?:#([^\s}]+))|(?:\.([^\s}]+))|(?:([^\s=}]+)=(?:"([^"]*)"|(\S+)))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (m[1]) out.push(['id', m[1]]);
    else if (m[2]) classes.push(m[2]);
    else out.push([m[3], m[4] !== undefined ? m[4] : m[5]]);
  }
  if (classes.length) out.unshift(['class', classes.join(' ')]);
  return out;
}

function lineText(state: StateBlock, line: number): string {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
}

function divRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const m = OPEN.exec(lineText(state, startLine));
  if (!m) return false;
  let depth = 1;
  let line = startLine + 1;
  for (; line < endLine; line++) {
    const t = lineText(state, line);
    if (CLOSE.test(t)) { if (--depth === 0) break; }
    else if (OPEN.test(t)) depth++;
  }
  if (line >= endLine && depth > 0) return false; // unclosed: not a div
  if (silent) return true;
  const open = state.push('div_open', 'div', 1);
  open.block = true;
  open.map = [startLine, line + 1];
  const attrsList = m[2] !== undefined ? parseAttrBody(m[2]) : [['class', m[3]] as [string, string]];
  for (const [k, v] of attrsList) open.attrSet(k, v);
  const oldParent = state.parentType;
  const oldLine = state.lineMax;
  (state as any).parentType = 'div';
  state.lineMax = line;
  state.md.block.tokenize(state, startLine + 1, line);
  state.lineMax = oldLine;
  (state as any).parentType = oldParent;
  const close = state.push('div_close', 'div', -1);
  close.block = true;
  state.line = line + 1;
  return true;
}

// ---- the core rule ------------------------------------------------------------------------

const HTML5_ATTRS = new Set([
  'class', 'id', 'lang', 'dir', 'style', 'title', 'href', 'src', 'alt', 'rel', 'target', 'hreflang', 'width', 'height',
  'colspan', 'rowspan', 'align', 'hidden', 'tabindex', 'translate', 'name', 'type', 'start', 'value', 'open',
]);

function dataPrefix(tok: Token): void {
  if (!tok.attrs) return;
  for (const a of tok.attrs) {
    if (!HTML5_ATTRS.has(a[0]) && !a[0].startsWith('data-') && !a[0].startsWith('aria-')) a[0] = 'data-' + a[0];
  }
}

function resolveToken(ctx: Ctx, tok: Token): void {
  const cls = (tok.attrGet('class') || '').split(/\s+/).filter(Boolean);
  const hasV = cls.includes('v');
  const hasA = cls.includes('a');
  let tag = tok.attrGet('lang');
  const drop = (c: string) => {
    const rest = cls.filter((x) => x !== c);
    tok.attrs = (tok.attrs || []).filter((a) => a[0] !== 'class');
    if (rest.length) tok.attrPush(['class', rest.join(' ')]);
  };
  if ((hasV || hasA) && tag) return;
  if (hasV && hasA) return;
  if (hasV) {
    if (!ctx.vernacular) return;
    tag = ctx.vernacular;
    drop('v');
  } else if (hasA) {
    if (!ctx.analysis) return;
    tag = ctx.analysis;
    drop('a');
  }
  if (!tag || !validTag(tag)) return;
  tok.attrSet('lang', tag);
  const { dir, font } = resolveWs(ctx, tag);
  if (dir && tok.attrGet('dir') === null) tok.attrSet('dir', dir);
  if (font) {
    const prior = tok.attrGet('style');
    tok.attrSet('style', `font-family: '${font}'` + (prior ? '; ' + prior : ''));
  }
}

function fwmdCore(state: StateCore): void {
  const env = state.env as { fwmd?: Ctx };
  const ctx = env.fwmd || { ws: {} };
  const tokens = state.tokens;
  const numbers: { [id: string]: number } = {};
  const isGloss = (t: Token) => t.type === 'fence' && (t.attrGet('class') || '').split(/\s+/).includes('gloss');
  let n = 0;
  for (const t of tokens) {
    if (isGloss(t)) {
      n++;
      const id = t.attrGet('id');
      if (id) numbers[id] = n;
    }
  }
  n = 0;
  for (const t of tokens) {
    if (isGloss(t)) {
      n++;
      const g = parseGloss(t.content.replace(/\n$/, ''));
      const id = t.attrGet('id');
      t.type = 'html_block';
      t.tag = '';
      t.attrs = null;
      t.info = '';
      t.content = g
        ? glossHtml(ctx, g, id, n) + '\n'
        : `<pre class="gloss-invalid"${id ? ` id="${esc(id)}"` : ''}><code>${esc(t.content)}</code></pre>\n`;
      continue;
    }
    if (t.type === 'div_open') { resolveToken(ctx, t); dataPrefix(t); }
    if (t.type === 'inline' && t.children) {
      const ch = t.children;
      for (let i = 0; i < ch.length; i++) {
        const c = ch[i];
        if (c.type === 'span_open') { resolveToken(ctx, c); dataPrefix(c); }
        else if (c.type === 'link_open') {
          dataPrefix(c);
          const href = c.attrGet('href') || '';
          if (href.startsWith('#') && numbers[href.slice(1)] !== undefined) {
            let j = i + 1;
            while (j < ch.length && ch[j].type !== 'link_close') j++;
            const text = new state.Token('text', '', 0);
            text.content = `(${numbers[href.slice(1)]})`;
            ch.splice(i + 1, j - i - 1, text);
          }
        } else if (c.type === 'image') dataPrefix(c);
      }
    }
  }
}

function frontMatterRule(state: StateCore): void {
  const { meta, body } = splitFrontMatter(state.src);
  if (!meta) { (state.env as any).fwmd = { ws: {} }; return; }
  state.src = body;
  (state.env as any).fwmd = readMeta(meta);
}

export default function fwmd(md: MarkdownIt): void {
  md.use(attrs).use(bracketedSpans);
  md.block.ruler.before('fence', 'fwmd_div', divRule, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.core.ruler.before('normalize', 'fwmd_front_matter', frontMatterRule);
  md.core.ruler.after('curly_attributes', 'fwmd', fwmdCore);
}
