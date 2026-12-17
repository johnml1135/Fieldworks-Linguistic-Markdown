export type SingleTierMarker = 'tx' | 'mb' | 'ge' | 'ps';
export type FreeTierMarker = 'lt' | 'ft' | 'nt';
export type TierMarker = SingleTierMarker | FreeTierMarker;

export interface GlossMorpheme {
  mb: string;
  ge: string;
  ps?: string;
}

export interface GlossWord {
  tx: string;
  morphs: GlossMorpheme[];
}

export interface FreeTier {
  marker: FreeTierMarker;
  tag: string | null;
  invalidTag?: boolean;
  text: string;
}

export interface GlossModel {
  ok: true;
  words: GlossWord[];
  freeTiers: FreeTier[];
  tierOrder: SingleTierMarker[];
  hasMorphemes: boolean;
  hasPs: boolean;
  txTag: string | null;
  mbTag: string | null;
  geTag: string | null;
  psTag: string | null;
  txInvalidTag?: boolean;
  mbInvalidTag?: boolean;
  geInvalidTag?: boolean;
  psInvalidTag?: boolean;
}

export type GlossFailReason =
  | 'bad-line'
  | 'unknown-tier'
  | 'duplicate-tier'
  | 'missing-tx'
  | 'missing-tier'
  | 'misaligned';

export interface GlossParseError {
  ok: false;
  reason: GlossFailReason;
  message: string;
}

export type GlossParseResult = GlossModel | GlossParseError;

const KNOWN = new Set<string>(['tx', 'mb', 'ge', 'ps', 'ft', 'lt', 'nt']);
const SINGLE = new Set<string>(['tx', 'mb', 'ge', 'ps']);
const VERNACULAR = new Set<string>(['tx', 'mb']);
const isSep = (c: string): boolean => c === '-' || c === '=';

export function isValidBcp47Tag(tag: string): boolean {
  return /^(?:[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*|[xX](?:-[A-Za-z0-9]{1,8})+)$/.test(tag);
}

/** Splits a single whitespace-delimited token into morphemes per Leipzig rule 2 (`-` and `=`). */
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

/** Splits a gloss tier line body into words of morphemes per Leipzig rule 2. */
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

interface ParsedLineTier {
  marker: TierMarker;
  tag: string | null;
  invalidTag: boolean;
  text: string;
}

/**
 * Parses raw FWMD gloss fence content (`\tx`, `\mb`, `\ge`, `\ps`, `\lt`, `\ft`, `\nt`)
 * matching `spec/fwmd.md` L2 and `markdown-it-fwmd` `parseGloss`.
 */
export function parseGlossTiers(
  raw: string,
  defaults: { vernacular?: string; analysis?: string } = {},
): GlossParseResult {
  const seen = new Set<string>();
  const singleByMarker: Partial<Record<SingleTierMarker, ParsedLineTier>> = {};
  const tierOrder: SingleTierMarker[] = [];
  const freeTiers: FreeTier[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (!/\S/.test(line)) continue;
    const m = /^\\([A-Za-z]{2})(.*)$/.exec(line);
    if (!m) {
      return {
        ok: false,
        reason: 'bad-line',
        message: 'A gloss line must start with a tier marker such as \\tx-seh',
      };
    }

    const mk = m[1];
    let tag: string | null = null;
    let body: string | null = null;
    const t = /^-(\S*)\s+(.*)$/.exec(m[2]);
    if (t) {
      tag = t[1];
      body = t[2];
    } else {
      const b = /^\s+(.*)$/.exec(m[2]);
      if (b) body = b[1];
      else if (m[2] === '') body = '';
    }

    if (body === null) {
      return { ok: false, reason: 'bad-line', message: 'Malformed tier marker' };
    }
    if (!KNOWN.has(mk)) {
      return { ok: false, reason: 'unknown-tier', message: `Unknown tier marker \\${mk}` };
    }

    const marker = mk as TierMarker;
    const kind = VERNACULAR.has(marker) ? 'vernacular' : 'analysis';
    const dflt = defaults[kind];
    const invalidTag = tag !== null && !isValidBcp47Tag(tag);

    const key = SINGLE.has(marker) ? marker : `${marker}-${(tag ?? dflt ?? '').toLowerCase()}`;
    if (seen.has(key)) {
      return { ok: false, reason: 'duplicate-tier', message: `Tier \\${marker} appears twice` };
    }
    seen.add(key);

    const text = body.replace(/\s+$/, '');
    if (SINGLE.has(marker)) {
      const sm = marker as SingleTierMarker;
      singleByMarker[sm] = { marker: sm, tag, invalidTag, text };
      tierOrder.push(sm);
    } else {
      freeTiers.push({
        marker: marker as FreeTierMarker,
        tag,
        ...(invalidTag ? { invalidTag: true } : {}),
        text,
      });
    }
  }

  const tx = singleByMarker.tx;
  const mb = singleByMarker.mb;
  const ge = singleByMarker.ge;
  const ps = singleByMarker.ps;

  if (!tx) {
    return { ok: false, reason: 'missing-tx', message: 'A gloss needs a \\tx tier' };
  }
  if (!mb !== !ge) {
    return { ok: false, reason: 'missing-tier', message: '\\mb and \\ge go together' };
  }
  if (ps && !mb) {
    return {
      ok: false,
      reason: 'missing-tier',
      message: '\\ps needs \\mb and \\ge: it aligns to the morphemes',
    };
  }

  const txWords = tx.text.split(/\s+/).filter(Boolean);
  const words: GlossWord[] = [];

  if (mb && ge) {
    const mbWords = wordsOfLine(mb.text);
    const geWords = wordsOfLine(ge.text);
    const psWords = ps ? wordsOfLine(ps.text) : undefined;

    if (mbWords.length !== txWords.length) {
      return {
        ok: false,
        reason: 'misaligned',
        message: `\\mb has ${mbWords.length} words, \\tx has ${txWords.length}`,
      };
    }
    if (geWords.length !== mbWords.length) {
      return {
        ok: false,
        reason: 'misaligned',
        message: `\\ge has ${geWords.length} words, \\mb has ${mbWords.length}`,
      };
    }
    if (psWords && psWords.length !== mbWords.length) {
      return {
        ok: false,
        reason: 'misaligned',
        message: `\\ps has ${psWords.length} words, \\mb has ${mbWords.length}`,
      };
    }

    for (let i = 0; i < txWords.length; i++) {
      const mList = mbWords[i];
      const gList = geWords[i];
      const pList = psWords ? psWords[i] : undefined;
      if (gList.length !== mList.length) {
        return {
          ok: false,
          reason: 'misaligned',
          message: `Word ${i + 1}: \\ge has ${gList.length} morphemes, \\mb has ${mList.length}`,
        };
      }
      if (pList && pList.length !== mList.length) {
        return {
          ok: false,
          reason: 'misaligned',
          message: `Word ${i + 1}: \\ps has ${pList.length} morphemes, \\mb has ${mList.length}`,
        };
      }

      const morphs: GlossMorpheme[] = [];
      for (let j = 0; j < mList.length; j++) {
        morphs.push({
          mb: mList[j],
          ge: gList[j],
          ...(pList ? { ps: pList[j] } : {}),
        });
      }
      words.push({ tx: txWords[i], morphs });
    }
  } else {
    for (const w of txWords) {
      words.push({ tx: w, morphs: [] });
    }
  }

  return {
    ok: true,
    words,
    freeTiers,
    tierOrder,
    hasMorphemes: !!(mb && ge),
    hasPs: !!ps,
    txTag: tx.tag,
    mbTag: mb ? mb.tag : null,
    geTag: ge ? ge.tag : null,
    psTag: ps ? ps.tag : null,
    ...(tx.invalidTag ? { txInvalidTag: true } : {}),
    ...(mb?.invalidTag ? { mbInvalidTag: true } : {}),
    ...(ge?.invalidTag ? { geInvalidTag: true } : {}),
    ...(ps?.invalidTag ? { psInvalidTag: true } : {}),
  };
}

function tierPrefix(marker: TierMarker, tag: string | null): string {
  return tag !== null ? `\\${marker}-${tag}` : `\\${marker}`;
}

/** Ensures morphemes in a multi-morpheme word remain joined under Leipzig rule 2. */
function normalizeWordTokens(rawTokens: readonly string[]): string[] {
  const cleaned = rawTokens.map((t) => {
    const trimmed = t.trim().replace(/\s+/g, '');
    return trimmed.length > 0 ? trimmed : '?';
  });
  for (let j = 0; j < cleaned.length - 1; j++) {
    const cur = cleaned[j];
    const next = cleaned[j + 1];
    if (!isSep(cur[cur.length - 1]) && !isSep(next[0])) {
      cleaned[j] = `${cur}-`;
    }
  }
  return cleaned;
}

/**
 * Serializes a `GlossModel` back to cleanly space-padded `\tx` / `\mb` / `\ge` / `\ps` /
 * `\lt` / `\ft` / `\nt` lines preserving exact tier markers and `-<tag>` suffixes.
 */
export function serializeGlossTiers(model: GlossModel): string {
  const prefixes: string[] = [];
  const activeSingle: SingleTierMarker[] =
    model.tierOrder.length > 0
      ? model.tierOrder
      : model.hasMorphemes
        ? model.hasPs
          ? ['tx', 'mb', 'ge', 'ps']
          : ['tx', 'mb', 'ge']
        : ['tx'];

  const tagForSingle = (mk: SingleTierMarker): string | null => {
    switch (mk) {
      case 'tx':
        return model.txTag;
      case 'mb':
        return model.mbTag;
      case 'ge':
        return model.geTag;
      case 'ps':
        return model.psTag;
    }
  };

  for (const mk of activeSingle) {
    if ((mk === 'mb' || mk === 'ge') && !model.hasMorphemes) continue;
    if (mk === 'ps' && (!model.hasMorphemes || !model.hasPs)) continue;
    prefixes.push(tierPrefix(mk, tagForSingle(mk)));
  }
  for (const ft of model.freeTiers) {
    prefixes.push(tierPrefix(ft.marker, ft.tag));
  }

  const maxPrefix = prefixes.reduce((max, p) => Math.max(max, p.length), 0);
  const bodyCol = maxPrefix + 2;

  const txTokens: string[] = [];
  const mbWordTokens: string[][] = [];
  const geWordTokens: string[][] = [];
  const psWordTokens: string[][] = [];
  const wordWidths: number[] = [];
  const morphColWidths: number[][] = [];

  for (const w of model.words) {
    const txTok = w.tx.trim().replace(/\s+/g, '') || '?';
    txTokens.push(txTok);

    if (model.hasMorphemes) {
      const mList = normalizeWordTokens(w.morphs.map((m) => m.mb));
      const gList = normalizeWordTokens(w.morphs.map((m) => m.ge));
      const pList = model.hasPs ? normalizeWordTokens(w.morphs.map((m) => m.ps ?? '?')) : [];

      mbWordTokens.push(mList);
      geWordTokens.push(gList);
      if (model.hasPs) psWordTokens.push(pList);

      const cols: number[] = [];
      for (let j = 0; j < mList.length; j++) {
        cols.push(Math.max(mList[j].length, gList[j].length, model.hasPs ? pList[j].length : 0));
      }
      morphColWidths.push(cols);

      const morphSpan = cols.reduce((sum, c) => sum + c, 0) + Math.max(0, cols.length - 1);
      wordWidths.push(Math.max(txTok.length, morphSpan));
    }
  }

  const formatMorphLine = (words: readonly string[][]): string => {
    const out: string[] = [];
    for (let i = 0; i < words.length; i++) {
      const toks = words[i];
      const cols = morphColWidths[i];
      const isLastWord = i === words.length - 1;
      const parts: string[] = [];
      let used = 0;
      for (let j = 0; j < toks.length; j++) {
        const isLastMorph = j === toks.length - 1;
        if (isLastWord && isLastMorph) {
          parts.push(toks[j]);
        } else {
          const padded = toks[j].padEnd(cols[j]);
          parts.push(padded);
          used += cols[j];
          if (!isLastMorph) used += 1;
        }
      }
      let wordStr = parts.join(' ');
      if (!isLastWord) {
        const morphSpan = cols.reduce((sum, c) => sum + c, 0) + Math.max(0, cols.length - 1);
        const extra = Math.max(0, wordWidths[i] - morphSpan);
        wordStr += ' '.repeat(extra + 2);
      }
      out.push(wordStr);
    }
    return out.join('');
  };

  const formatTxLine = (): string => {
    if (!model.hasMorphemes) {
      return txTokens.join(' ');
    }
    const out: string[] = [];
    for (let i = 0; i < txTokens.length; i++) {
      const isLast = i === txTokens.length - 1;
      out.push(isLast ? txTokens[i] : txTokens[i].padEnd(wordWidths[i] + 2));
    }
    return out.join('');
  };

  const lines: string[] = [];
  for (const mk of activeSingle) {
    if ((mk === 'mb' || mk === 'ge') && !model.hasMorphemes) continue;
    if (mk === 'ps' && (!model.hasMorphemes || !model.hasPs)) continue;
    const prefix = tierPrefix(mk, tagForSingle(mk)).padEnd(bodyCol);
    let body = '';
    if (mk === 'tx') body = formatTxLine();
    else if (mk === 'mb') body = formatMorphLine(mbWordTokens);
    else if (mk === 'ge') body = formatMorphLine(geWordTokens);
    else if (mk === 'ps') body = formatMorphLine(psWordTokens);
    lines.push(`${prefix}${body}`);
  }

  for (const ft of model.freeTiers) {
    const prefix = tierPrefix(ft.marker, ft.tag).padEnd(bodyCol);
    lines.push(`${prefix}${ft.text.replace(/\s+$/, '')}`);
  }

  return lines.join('\n');
}
