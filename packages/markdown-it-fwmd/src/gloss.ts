// Gloss fence parsing and HTML rendering. Mirrors filters/fwmd.lua.
export interface Tier {
  marker: string;
  tag: string | null; // as written; null when the line has no suffix
  invalid: boolean; // the written tag is not BCP 47: render with no lang
  text: string;
  line: number;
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

// Returns null when the gloss is structurally invalid (rendered as <pre class="gloss-invalid">).
export function parseGloss(text: string, defaults: { vernacular?: string; analysis?: string } = {}): Gloss | null {
  const tiers: Tier[] = [];
  const seen = new Set<string>();
  let ok = true;
  text.split(/\r?\n/).forEach((raw, idx) => {
    if (!/\S/.test(raw)) return;
    const m = /^\\([A-Za-z]{2})(.*)$/.exec(raw);
    if (!m) { ok = false; return; }
    const mk = m[1];
    let tag: string | null = null;
    let body: string | null = null;
    const t = /^-(\S*)\s+(.*)$/.exec(m[2]);
    if (t) { tag = t[1]; body = t[2]; }
    else {
      const b = /^\s+(.*)$/.exec(m[2]);
      if (b) body = b[1]; else if (m[2] === '') body = '';
    }
    if (body === null || !KNOWN.has(mk)) { ok = false; return; }
    const invalid = tag !== null && !validTag(tag);
    const dflt = VERNACULAR.has(mk) ? defaults.vernacular : defaults.analysis;
    const key = SINGLE.has(mk) ? mk : mk + '-' + (tag || dflt || '').toLowerCase();
    if (seen.has(key)) ok = false;
    seen.add(key);
    tiers.push({ marker: mk, tag, invalid, text: body.replace(/\s+$/, ''), line: idx + 1 });
  });
  if (!ok) return null;
  const by: { [k: string]: Tier } = {};
  for (const t of tiers) if (SINGLE.has(t.marker)) by[t.marker] = t;
  if (!by.tx) return null;
  if (!by.mb !== !by.ge) return null;
  const g: Gloss = { tiers, txwords: by.tx.text.split(/\s+/).filter(Boolean) };
  if (by.ps && !by.mb) return null;
  if (by.mb) {
    g.mbwords = wordsOfLine(by.mb.text);
    g.gewords = wordsOfLine(by.ge.text);
    if (by.ps) g.pswords = wordsOfLine(by.ps.text);
    if (g.mbwords.length !== g.txwords.length || g.gewords.length !== g.mbwords.length) return null;
    for (let i = 0; i < g.mbwords.length; i++) {
      if (g.mbwords[i].length !== g.gewords[i].length) return null;
      if (g.pswords && g.pswords[i].length !== g.mbwords[i].length) return null;
    }
    if (g.pswords && g.pswords.length !== g.mbwords.length) return null;
  }
  return g;
}
