// Writing-system resolution (spec L1). Steps 1 (front matter), 3 (likely script) and 4 (script defaults).
// This module (and yaml.ts) must never import markdown-it: it is the './ws' entry point of the package.
import { Meta, splitFrontMatter } from './yaml.js';

export interface WsProps { name?: string; font?: string; direction?: string; keyboard?: string }
export interface ResolvedWs { tag: string; name?: string; font?: string; direction?: 'ltr' | 'rtl'; keyboard?: string }

// Step 4 of the resolution order: script defaults from a small built-in table.
const RTL_SCRIPTS = new Set(['Arab', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm', 'Rohg', 'Mand', 'Samr']);
const LANG_SCRIPT: { [lang: string]: string } = {
  ar: 'Arab', fa: 'Arab', ur: 'Arab', ps: 'Arab', sd: 'Arab', ug: 'Arab', ckb: 'Arab',
  he: 'Hebr', iw: 'Hebr', yi: 'Hebr', dv: 'Thaa', syr: 'Syrc', arc: 'Syrc',
};
const SCRIPT_FONT: { [script: string]: string } = {
  Arab: 'Scheherazade New', Hebr: 'Ezra SIL', Ethi: 'Abyssinica SIL',
  Deva: 'Annapurna SIL', Latn: 'Charis SIL', Cyrl: 'Charis SIL',
};
const IPA_FONT = 'Doulos SIL';

// The script (explicit subtag, else the language's) and whether the tag has the fonipa variant.
function scriptOf(tag: string): { script?: string; ipa: boolean } {
  const parts = tag.split('-');
  let script: string | undefined;
  let ipa = false;
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    if (p.toLowerCase() === 'x') break;
    if (!script && /^[A-Za-z]{4}$/.test(p)) script = p[0].toUpperCase() + p.slice(1).toLowerCase();
    else if (p.toLowerCase() === 'fonipa') ipa = true;
  }
  if (!script) script = LANG_SCRIPT[parts[0].toLowerCase()];
  return { script, ipa };
}

// Per property: front matter entry first, then the script defaults. direction is undefined when unknown.
export function resolveWs(entries: { [lowerTag: string]: WsProps }, tag: string): ResolvedWs {
  const fm = entries[tag.toLowerCase()] || {};
  const { script, ipa } = scriptOf(tag);
  let direction: 'ltr' | 'rtl' | undefined = fm.direction === 'ltr' || fm.direction === 'rtl' ? fm.direction : undefined;
  if (!direction) direction = script ? (RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr') : ipa ? 'ltr' : undefined;
  let font = fm.font;
  if (!font) font = ipa ? IPA_FONT : script ? SCRIPT_FONT[script] : undefined;
  const out: ResolvedWs = { tag };
  if (fm.name) out.name = fm.name;
  if (font) out.font = font;
  if (direction) out.direction = direction;
  if (fm.keyboard) out.keyboard = fm.keyboard;
  return out;
}

const scalar = (v: unknown): string | undefined =>
  typeof v === 'string' ? (v === '' ? undefined : v) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined;

// The writing-systems entries of parsed front matter (any YAML object), keys lower-cased.
export function wsEntries(frontMatter: unknown): { [lowerTag: string]: WsProps } {
  const out: { [lowerTag: string]: WsProps } = {};
  const fm = frontMatter as { [k: string]: unknown } | null | undefined;
  const map = fm && typeof fm === 'object' ? fm['writing-systems'] : undefined;
  if (map && typeof map === 'object') {
    for (const [tag, p] of Object.entries(map as { [k: string]: unknown })) {
      if (p && typeof p === 'object') {
        const q = p as { [k: string]: unknown };
        out[tag.toLowerCase()] = {
          name: scalar(q['name']), font: scalar(q['font']), keyboard: scalar(q['keyboard']), direction: scalar(q['direction']),
        };
      }
    }
  }
  return out;
}

/**
 * The writing system an editor should use for a BCP 47 tag: name, font, direction and keyboard.
 * frontMatter is the parsed YAML front matter object (or null). Tags match case-insensitively.
 * Per property the front matter entry wins, then the built-in script defaults; a property with
 * neither is left out (spec L1, "Writing-system resolution", steps 1 and 4).
 */
export function resolveWritingSystem(tag: string, frontMatter?: unknown): ResolvedWs {
  return resolveWs(wsEntries(frontMatter), tag);
}

/**
 * The parsed YAML front matter of a document (null when there is none), for resolveWritingSystem().
 * check() does not return it. `lines` is how many lines the front matter takes.
 */
export function parseFrontMatter(src: string): { frontMatter: Meta | null; lines: number } {
  const { meta, lines } = splitFrontMatter(src);
  return { frontMatter: meta, lines };
}
export type { Meta } from './yaml.js';
