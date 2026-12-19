import assert from 'node:assert/strict';
import test from 'node:test';

import { highlightFwmd, highlightGlossBody, highlightYaml } from '@fwmd/editor';

function stripHighlightTags(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

test('highlightFwmd & highlightYaml: XSS escaping and exact 1:1 character preservation', () => {
  const sample = [
    '---',
    'fwmd: 1 # version',
    'vernacular: ta',
    'writing-systems:',
    '  ar: {name: Arabic, direction: rtl}',
    '---',
    '',
    '# Heading with <script>alert("xss")</script> & [தமிழ்]{.v}',
    '',
    '> Quoted *italic* and **bold** and ~~strike~~ and `code`.',
    '',
    '- Item with [palit](/lexicon/palit){.name guid=7d2c9a10-3e4f-4a5b-8c6d-7e8f9a0b1c2d}',
    '',
    '::: {lang=ta}',
    '',
    'தமிழ் உரை.',
    '',
    ':::',
    '',
    '```{.gloss #ex1}',
    '\\tx-ta   தமிழ்',
    '\\mb-ta   தமிழ்',
    '\\ge-en   Tamil',
    '```',
    '',
    '```motif-query',
    'SELECT: headword',
    '# comment',
    '```',
  ].join('\n');

  const html = highlightFwmd(sample);
  // XSS safety: <script> must be escaped, never emitted as an HTML tag
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;script&gt;'));

  // Exact 1:1 text alignment between <pre> and <textarea>
  assert.equal(stripHighlightTags(html), sample);

  // Expected token classes
  assert.ok(html.includes('fwmd-syn-fence'));
  assert.ok(html.includes('fwmd-syn-key'));
  assert.ok(html.includes('fwmd-syn-val'));
  assert.ok(html.includes('fwmd-syn-comment'));
  assert.ok(html.includes('fwmd-syn-heading'));
  assert.ok(html.includes('fwmd-syn-ws'));
  assert.ok(html.includes('fwmd-syn-attr'));
  assert.ok(html.includes('fwmd-syn-guid'));
  assert.ok(html.includes('fwmd-syn-url'));
  assert.ok(html.includes('fwmd-syn-div'));
  assert.ok(html.includes('fwmd-syn-tier'));
  assert.ok(html.includes('fwmd-syn-code'));
  assert.ok(html.includes('fwmd-syn-strong'));
  assert.ok(html.includes('fwmd-syn-em'));
  assert.ok(html.includes('fwmd-syn-strike'));
});

test('highlightYaml & highlightGlossBody preserve CRLF and exact lengths', () => {
  const yaml = '---\r\nfwmd: 1\r\nvernacular: seh\r\n---';
  const yamlHtml = highlightYaml(yaml);
  assert.equal(stripHighlightTags(yamlHtml), yaml);
  assert.ok(yamlHtml.includes('fwmd-syn-key'));

  const gloss = '\\tx-ta  வணக்கம்\n\\mb-ta  வணக்கம்\n\\ge-en  hello';
  const glossHtml = highlightGlossBody(gloss);
  assert.equal(stripHighlightTags(glossHtml), gloss);
  assert.ok(glossHtml.includes('fwmd-syn-tier'));
});

test('highlightFwmd & highlightYaml highlight YAML front matter even with a leading UTF-8 BOM', () => {
  const bomDoc = '\uFEFF---\nfwmd: 1\nvernacular: ta\n---\n\n# Heading';
  const fwmdHtml = highlightFwmd(bomDoc);
  assert.equal(stripHighlightTags(fwmdHtml), bomDoc);
  assert.ok(fwmdHtml.includes('<span class="fwmd-syn-fence">---</span>'));
  assert.ok(fwmdHtml.includes('<span class="fwmd-syn-key">fwmd</span>'));
  assert.ok(fwmdHtml.includes('<span class="fwmd-syn-heading"># Heading</span>'));

  const bomYaml = '\uFEFF---\nfwmd: 1\n---';
  const yamlHtml = highlightYaml(bomYaml);
  assert.equal(stripHighlightTags(yamlHtml), bomYaml);
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-fence">---</span>'));
});

test('highlightYaml & highlightFwmd handle YAML flow maps with } inside comments and quoted # values', () => {
  const yaml = [
    '---',
    'fwmd: 1',
    'title: "Part #1" # scalar comment with }',
    'writing-systems:',
    '  ar: {name: Arabic, direction: rtl} # note with } and { braces',
    '  ta: {name: "Tamil #1", font: "Test}Font"} # trailing } comment',
    '  en: {name: English # unclosed flow map }',
    '---',
  ].join('\n');

  const yamlHtml = highlightYaml(yaml);
  assert.equal(stripHighlightTags(yamlHtml), yaml);
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-comment"># note with } and { braces</span>'));
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-comment"># trailing } comment</span>'));
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-comment"># unclosed flow map }</span>'));
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-val">&quot;Tamil #1&quot;</span>'));
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-val">&quot;Test}Font&quot;</span>'));
  assert.ok(yamlHtml.includes('<span class="fwmd-syn-val">&quot;Part #1&quot; </span>'));

  const doc = `${yaml}\n\nBody paragraph.`;
  const fwmdHtml = highlightFwmd(doc);
  assert.equal(stripHighlightTags(fwmdHtml), doc);
});
