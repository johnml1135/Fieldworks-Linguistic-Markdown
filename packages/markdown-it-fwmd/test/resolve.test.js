const test = require('node:test');
const assert = require('node:assert');
const { resolveWritingSystem, check, parseFrontMatter } = require('../dist/cjs/index');

const fm = {
  'writing-systems': {
    seh: { name: 'Sena', font: 'Charis SIL', keyboard: 'Sena Keyboard', direction: 'ltr' },
    AR: { direction: 'rtl' },
  },
};

test('front matter wins over defaults, per property', () => {
  assert.deepStrictEqual(resolveWritingSystem('seh', fm), {
    tag: 'seh', name: 'Sena', font: 'Charis SIL', direction: 'ltr', keyboard: 'Sena Keyboard',
  });
  // direction only in front matter: font still comes from the script
  assert.deepStrictEqual(resolveWritingSystem('ar', fm), { tag: 'ar', font: 'Scheherazade New', direction: 'rtl' });
  const override = { 'writing-systems': { he: { font: 'My Hebrew', direction: 'ltr' } } };
  assert.deepStrictEqual(resolveWritingSystem('he', override), { tag: 'he', font: 'My Hebrew', direction: 'ltr' });
});

test('tags match case-insensitively and are echoed as given', () => {
  const r = resolveWritingSystem('SEH', fm);
  assert.strictEqual(r.tag, 'SEH');
  assert.strictEqual(r.font, 'Charis SIL');
  assert.strictEqual(resolveWritingSystem('ar', fm).direction, resolveWritingSystem('Ar', fm).direction);
});

test('script defaults: explicit script, language script, unknown', () => {
  assert.deepStrictEqual(resolveWritingSystem('sr-Cyrl', null), { tag: 'sr-Cyrl', font: 'Charis SIL', direction: 'ltr' });
  assert.deepStrictEqual(resolveWritingSystem('he'), { tag: 'he', font: 'Ezra SIL', direction: 'rtl' });
  assert.deepStrictEqual(resolveWritingSystem('ar-Latn'), { tag: 'ar-Latn', font: 'Charis SIL', direction: 'ltr' });
  assert.deepStrictEqual(resolveWritingSystem('syr'), { tag: 'syr', direction: 'rtl' });
  assert.deepStrictEqual(resolveWritingSystem('seh'), { tag: 'seh' }); // no known script: nothing guessed
});

test('fonipa gives Doulos SIL, and beats the script font', () => {
  assert.deepStrictEqual(resolveWritingSystem('seh-fonipa'), { tag: 'seh-fonipa', font: 'Doulos SIL', direction: 'ltr' });
  assert.strictEqual(resolveWritingSystem('ar-fonipa').font, 'Doulos SIL');
  assert.strictEqual(resolveWritingSystem('ar-fonipa').direction, 'rtl');
});

test('check() reports code, severity and 1-based line counting front matter', () => {
  const src = '---\nfwmd: 1\nvernacular: seh\n---\n\n[x]{lang=a_b}\n';
  const d = check(src);
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].code, 'fwmd.lang.invalid-tag');
  assert.strictEqual(d[0].severity, 'error');
  assert.strictEqual(d[0].line, 6);
  assert.deepStrictEqual(check(src, { ignore: ['fwmd.lang.invalid-tag'] }), []);
  assert.deepStrictEqual(check('plain text\n'), []);
});

test('parseFrontMatter feeds resolveWritingSystem', () => {
  const src = '---\nfwmd: 1\nvernacular: seh\nwriting-systems:\n  seh:\n    font: Charis SIL\n---\n\ntext\n';
  const { frontMatter, lines } = parseFrontMatter(src);
  assert.strictEqual(lines, 7);
  assert.strictEqual(frontMatter.vernacular, 'seh');
  assert.strictEqual(resolveWritingSystem(frontMatter.vernacular, frontMatter).font, 'Charis SIL');
  assert.deepStrictEqual(parseFrontMatter('no front matter\n'), { frontMatter: null, lines: 0 });
});

test('malformed attributes are silent, as in Pandoc', () => {
  assert.deepStrictEqual(check('[d]{lang=q q} [e]{x=} [f]{.v lang}\n'), []);
});
