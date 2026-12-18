import assert from 'node:assert/strict';
import test from 'node:test';
import MarkdownIt from 'markdown-it';
import { loadTs } from './_load.mjs';

const { createFwmdMarkdownExtender } = loadTs('src/preview.ts');

test('ordinary markdown without fwmd: 1 is 100% untouched', () => {
  const plainMd = new MarkdownIt({ html: true });
  const extendedMd = new MarkdownIt({ html: true });
  const extend = createFwmdMarkdownExtender(() => ({
    en: { font: 'Should Not Apply' },
  }));
  extend(extendedMd);

  const sample = '---\ntitle: Ordinary\n---\n\nHere is [foo]{.bar} and # Heading {.cls}\n';
  assert.equal(extendedMd.render(sample), plainMd.render(sample));
  assert.ok(!extendedMd.render(sample).includes('<span'));
  assert.ok(extendedMd.render(sample).includes('title: Ordinary'));
});

test('fwmd: 1 renders dual fonts, RTL direction, and aligned gloss tables', () => {
  const md = new MarkdownIt({ html: true });
  createFwmdMarkdownExtender(() => undefined)(md);

  const doc = [
    '---',
    'fwmd: 1',
    'vernacular: ar',
    'analysis: en',
    'writing-systems:',
    '  ar:',
    '    font: Scheherazade New',
    '    direction: rtl',
    '  en:',
    '    font: Charis SIL',
    '    direction: ltr',
    '---',
    '',
    'The word [كتاب]{.v} means [book]{.a}.',
    '',
    '```{.gloss}',
    '\\tx كتاب',
    '\\mb كتاب',
    '\\ge book',
    '\\ft A book.',
    '```',
    '',
  ].join('\n');

  const html = md.render(doc);
  assert.match(html, /<span lang="ar" dir="rtl" style="font-family: 'Scheherazade New'">كتاب<\/span>/);
  assert.match(html, /<span lang="en" dir="ltr" style="font-family: 'Charis SIL'">book<\/span>/);
  assert.match(html, /<div class="example">/);
  assert.match(html, /<table class="gloss">/);
  assert.match(html, /<tr class="tx"><td lang="ar" dir="rtl" style="font-family: 'Scheherazade New'">كتاب<\/td><\/tr>/);
  assert.match(html, /<tr class="ge"><td lang="en" dir="ltr" style="font-family: 'Charis SIL'">book<\/td><\/tr>/);
  assert.match(html, /<tr class="ft">/);
});

test('writing-system overrides fill omitted properties while front matter wins', () => {
  const md = new MarkdownIt({ html: true });
  createFwmdMarkdownExtender((uri) =>
    uri === 'file:///guide.fw.md'
      ? {
          seh: { font: 'Andika', direction: 'ltr' },
          en: { font: 'Should Lose To Front Matter' },
        }
      : undefined,
  )(md);

  const doc = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    'writing-systems:',
    '  en:',
    '    font: Gentium Plus',
    '---',
    '',
    '[nyumba]{.v} [house]{.a}',
    '',
  ].join('\n');

  const html = md.render(doc, { currentDocument: 'file:///guide.fw.md' });
  assert.match(html, /<span lang="seh" dir="ltr" style="font-family: 'Andika'">nyumba<\/span>/);
  assert.match(html, /<span lang="en" dir="ltr" style="font-family: 'Gentium Plus'">house<\/span>/);
});

test('preserves custom renderer rules like scroll-sync data-line with front matter offset', () => {
  const md = new MarkdownIt({ html: true });
  const origParaOpen =
    md.renderer.rules.paragraph_open ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.paragraph_open = (tokens, idx, options, env, self) => {
    const tok = tokens[idx];
    if (tok.map) tok.attrSet('data-line', String(tok.map[0]));
    return origParaOpen(tokens, idx, options, env, self);
  };

  const extend = createFwmdMarkdownExtender(() => undefined);
  extend(md);
  extend(md); // idempotent

  const doc = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    '---',
    '',
    'Line five paragraph with [nyumba]{.v}.',
    '',
  ].join('\n');

  const html = md.render(doc);
  assert.match(html, /<p data-line="5">/);
  assert.match(html, /lang="seh"/);
});

test('forwards validateLink, normalizeLink, and normalizeLinkText to fwmdParser', () => {
  const md = new MarkdownIt({ html: true, linkify: true });
  md.validateLink = (url) => url.startsWith('https:') || url.startsWith('command:');
  md.normalizeLink = (url) => url.replace(/^custom:/, 'command:');
  md.normalizeLinkText = (text) => `[norm:${text}]`;
  createFwmdMarkdownExtender(() => undefined)(md);

  const doc = [
    '---',
    'fwmd: 1',
    '---',
    '',
    '[open](custom:fwmd.open) and https://example.org',
    '',
  ].join('\n');

  const html = md.render(doc);
  assert.match(html, /href="command:fwmd\.open"/);
  assert.match(html, />\[norm:https:\/\/example\.org\]</);
});
