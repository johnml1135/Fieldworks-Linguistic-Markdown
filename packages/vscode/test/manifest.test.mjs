import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pkgDir } from './_load.mjs';

test('package.json declares Phase 1 extension metadata with zero extensionDependencies', () => {
  const pkg = JSON.parse(readFileSync(resolve(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'fwmd');
  assert.equal(pkg.publisher, 'johnml1135');
  assert.equal(pkg.main, './dist/extension.cjs');
  assert.equal(pkg.extensionDependencies, undefined);
  assert.ok(pkg.activationEvents.includes('onLanguage:markdown'));

  assert.equal(pkg.contributes['markdown.markdownItPlugins'], true);
  assert.deepEqual(pkg.contributes['markdown.previewStyles'], ['./media/fwmd-preview.css']);
  assert.equal(pkg.contributes.languages, undefined);
  assert.equal(existsSync(resolve(pkgDir, 'media/fwmd-preview.css')), true);

  assert.deepEqual(pkg.contributes.grammars, [
    {
      scopeName: 'fwmd.injection',
      injectTo: ['text.html.markdown'],
      path: './syntaxes/fwmd-injection.tmLanguage.json',
    },
  ]);
});

test('fwmd-injection.tmLanguage.json is valid JSON with expected injection structure', () => {
  const grammarPath = resolve(pkgDir, 'syntaxes/fwmd-injection.tmLanguage.json');
  const grammar = JSON.parse(readFileSync(grammarPath, 'utf8'));
  assert.equal(grammar.scopeName, 'fwmd.injection');
  assert.equal(
    grammar.injectionSelector,
    'L:text.html.markdown -markup.inline.raw -markup.fenced_code.block -markup.raw.block',
  );
  for (const key of ['gloss-fence', 'fenced-div', 'span', 'attributes']) {
    assert.ok(grammar.repository[key], `missing repository rule ${key}`);
  }
  const glossBegin = new RegExp(grammar.repository['gloss-fence'].begin);
  assert.ok(glossBegin.test('```{.gloss}'));
  assert.ok(glossBegin.test('````{.gloss #ex1}'));
  assert.ok(glossBegin.test('~~~~{.gloss}'));
  assert.equal(existsSync(resolve(pkgDir, '.vscodeignore')), true);
});
