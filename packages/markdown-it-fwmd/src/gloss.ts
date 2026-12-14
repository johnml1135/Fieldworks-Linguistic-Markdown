// Gloss fence parsing and HTML rendering. Mirrors filters/fwmd.lua.
export interface Tier {
  marker: string;
  tag: string | null; // as written; null when the line has no suffix
  invalid: boolean; // the written tag is not BCP 47: render with no lang
  text: string;
  line: number;
  /** The marker token with its suffix (`\tx-seh`) in the tier line. */
  where: Where;
}
export interface Gloss {
  tiers: Tier[];
  txwords: string[];
  mbwords?: string[][];
  gewords?: string[][];
  pswords?: string[][];
}

const KNOWN = new Set(['tx', 'mb', 'ge', 'ps', 'ft', 'lt', 'nt']);
const SINGLE = new Set(['tx', 'mb', 'ge', 'ps']);
const VERNACULAR = new Set(['tx', 'mb']);
const isSep = (c: string) => c === '-' || c === '=';

export function validTag(tag: string): boolean {
  return /^(?:[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*|[xX](?:-[A-Za-z0-9]{1,8})+)$/.test(tag);
}

export function morphsOfToken(tok: string): string[] {
  const out: string[] = [];
  const n = tok.length;
  let i = 0;
  while (i < n) {
    while (i < n && isSep(tok[i])) i++;
    if (i >= n) break;
    const s = i;
    while (i < n && !isSep(tok[i])) i++;
    const e = i - 1;
    const from = s === 1 && isSep(tok[0]) ? 0 : s;
    const to = e < n - 1 && isSep(tok[e + 1]) ? e + 1 : e;
    out.push(tok.slice(from, to + 1));
  }
  return out;
}

export function wordsOfLine(text: string): string[][] {
  const words: string[][] = [];
  let cur: string[] | null = null;
  let prevJoin = false;
  for (const tok of text.split(/\s+/).filter(Boolean)) {
    const startsJoin = isSep(tok[0]);
    if (cur && !(prevJoin || startsJoin)) {
      words.push(cur);
      cur = null;
    }
    cur = cur || [];
    cur.push(...morphsOfToken(tok));
    prevJoin = isSep(tok[tok.length - 1]);
  }
  if (cur) words.push(cur);
  return words;
}

// Where in a gloss a problem is, for check mode columns: a token of a tier line (`start` and `end` index the
// tier line `raw` with the container prefix removed), or the opening fence line.
export type Where = { raw: string; start: number; end: number } | { fence: true };

// Where parseGloss reports problems (check mode). Lines are absolute 1-based file lines.
export interface GlossDiag {
  report(severity: 'error' | 'warning', code: string, line: number, message: string, where?: Where): void;
  declared(tag: string, line: number, where?: Where): void; // fwmd.ws.undeclared test for a tier tag
}

// Returns null when the gloss is structurally invalid (rendered as <pre class="gloss-invalid">).
// fenceLine is the 1-based line of the opening fence; tier lines are fenceLine + 1 + index.
// Reports each problem to diag in the same order as fwmd.lua.
export function parseGloss(
  text: string,
  defaults: { vernacular?: string; analysis?: string } = {},
  fenceLine = 0,
  diag?: GlossDiag,
): Gloss | null {
  const tiers: Tier[] = [];
  const seen = new Set<string>();
  let ok = true;
  const err = (code: string, line: number, msg: string, where?: Where) => diag?.report('error', code, line, msg, where);
  text.split(/\r?\n/).forEach((raw, idx) => {
    const lineno = fenceLine + idx + 1;
    if (!/\S/.test(raw)) return;
    const first = /\S+/.exec(raw)!;
    const firstTok: Where = { raw, start: first.index, end: first.index + first[0].length };
    const m = /^\\([A-Za-z]{2})(.*)$/.exec(raw);
    if (!m) {
      err('fwmd.gloss.bad-line', lineno, 'a gloss line must start with a tier marker such as \\tx-seh', firstTok);
      ok = false;
      return;
    }
    const mk = m[1];
    let tag: string | null = null;
    let body: string | null = null;
    const t = /^-(\S*)\s+(.*)$/.exec(m[2]);
    if (t) { tag = t[1]; body = t[2]; }
    else {
      const b = /^\s+(.*)$/.exec(m[2]);
      if (b) body = b[1]; else if (m[2] === '') body = '';
    }
    if (body === null) {
      err('fwmd.gloss.bad-line', lineno, 'malformed tier marker', firstTok);
      ok = false;
      return;
    }
    if (!KNOWN.has(mk)) {
      err('fwmd.gloss.unknown-tier', lineno, 'unknown tier marker \\' + mk, { raw, start: 0, end: 3 });
      ok = false;
      return;
    }
    const kind = VERNACULAR.has(mk) ? 'vernacular' : 'analysis';
    const dflt = defaults[kind];
    let invalid = false;
    const markerTok: Where = { raw, start: 0, end: tag !== null ? 4 + tag.length : 3 };
    const tagTok: Where = { raw, start: tag === '' ? 3 : 4, end: Math.max(4 + (tag || '').length, 4) };
    if (tag !== null && !validTag(tag)) {
      err('fwmd.lang.invalid-tag', lineno, 'not a BCP 47 tag: ' + tag, tagTok);
      invalid = true;
    } else if (tag !== null) {
      diag?.declared(tag, lineno, tagTok);
    } else if (!dflt) {
      err('fwmd.gloss.missing-lang', lineno,
        `tier \\${mk} has no language suffix and the front matter has no ${kind}:`, { raw, start: 0, end: 3 });
    }
    const key = SINGLE.has(mk) ? mk : mk + '-' + (tag ?? dflt ?? '').toLowerCase();
    if (seen.has(key)) {
      err('fwmd.gloss.duplicate-tier', lineno, `tier \\${mk} appears twice`, markerTok);
      ok = false;
    }
    seen.add(key);
    tiers.push({ marker: mk, tag, invalid, text: body.replace(/\s+$/, ''), line: lineno, where: markerTok });
  });
  if (!ok) return null;
  const by: { [k: string]: Tier } = {};
  for (const t of tiers) if (SINGLE.has(t.marker)) by[t.marker] = t;
  if (!by.tx) {
    err('fwmd.gloss.missing-tx', fenceLine, 'a gloss needs a \\tx tier', { fence: true });
    return null;
  }
  if (!by.mb !== !by.ge) {
    err('fwmd.gloss.missing-tier', (by.mb || by.ge).line, '\\mb and \\ge go together', (by.mb || by.ge).where);
    return null;
  }
  const g: Gloss = { tiers, txwords: by.tx.text.split(/\s+/).filter(Boolean) };
  if (by.ps && !by.mb) {
    err('fwmd.gloss.missing-tier', by.ps.line, '\\ps needs \\mb and \\ge: it aligns to the morphemes', by.ps.where);
    return null;
  }
  if (by.mb) {
    g.mbwords = wordsOfLine(by.mb.text);
    g.gewords = wordsOfLine(by.ge.text);
    if (by.ps) g.pswords = wordsOfLine(by.ps.text);
    const mismatch = (tier: Tier, name: string, words: string[][]): boolean => {
      if (words.length !== g.mbwords!.length) {
        err('fwmd.gloss.misaligned', tier.line, `${name} has ${words.length} words, \\mb has ${g.mbwords!.length}`, tier.where);
        return true;
      }
      for (let i = 0; i < words.length; i++) {
        if (words[i].length !== g.mbwords![i].length) {
          err('fwmd.gloss.misaligned', tier.line,
            `word ${i + 1}: ${name} has ${words[i].length} morphemes, \\mb has ${g.mbwords![i].length}`, tier.where);
          return true;
        }
      }
      return false;
    };
    if (g.mbwords.length !== g.txwords.length) {
      err('fwmd.gloss.misaligned', by.mb.line, `\\mb has ${g.mbwords.length} words, \\tx has ${g.txwords.length}`, by.mb.where);
      return null;
    }
    if (mismatch(by.ge, '\\ge', g.gewords)) return null;
    if (g.pswords && mismatch(by.ps, '\\ps', g.pswords)) return null;
  }
  return g;
}
