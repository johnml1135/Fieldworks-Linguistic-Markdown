import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './_load.mjs';

const {
  PickerRegistry,
  CustomBlockRegistry,
  isDiagnosticRevealSelection,
  computeMinimalTextChange,
} = loadTs('src/live-registries.ts');

test('PickerRegistry register, resolve, dispose, and throwing provider isolation', async () => {
  const reg = new PickerRegistry();
  assert.equal(reg.has('link'), false);
  assert.equal(await reg.resolve({ kind: 'link' }, { documentUri: 'file:///a.fw.md' }), null);

  const sub1 = reg.register('link', (req) => ({
    href: `entry:${req.query ?? ''}`,
    text: 'Entry',
  }));
  assert.equal(reg.has('link'), true);
  assert.deepEqual(
    await reg.resolve({ kind: 'link', query: 'house' }, { documentUri: 'file:///a.fw.md' }),
    { href: 'entry:house', text: 'Entry' },
  );

  // Later registration takes precedence and restores earlier on dispose
  const sub2 = reg.register('link', async () => {
    throw new Error('companion picker failed');
  });
  assert.equal(await reg.resolve({ kind: 'link' }, { documentUri: 'file:///a.fw.md' }), null);

  sub2.dispose();
  // Idempotent dispose
  sub2.dispose();
  assert.deepEqual(
    await reg.resolve({ kind: 'link', query: 'tree' }, { documentUri: 'file:///a.fw.md' }),
    { href: 'entry:tree', text: 'Entry' },
  );

  // Synchronous throw is also isolated
  const sub3 = reg.register('morpheme', () => {
    throw new Error('sync boom');
  });
  assert.equal(
    await reg.resolve({ kind: 'morpheme', word: 'abc' }, { documentUri: 'file:///a.fw.md' }),
    null,
  );
  sub3.dispose();
  sub1.dispose();
  assert.equal(reg.has('link'), false);
  reg.dispose();
});

test('CustomBlockRegistry register, resolve, languages, and throwing renderer isolation', async () => {
  const reg = new CustomBlockRegistry();
  let changes = 0;
  reg.onDidChange(() => {
    changes++;
  });

  const sub1 = reg.register('Motif', (req) => ({
    text: `motif:${req.body.trim()}`,
  }));
  assert.equal(changes, 1);
  assert.deepEqual(reg.languages(), ['motif']);

  const sub2 = reg.register('motif', () => {
    throw new Error('renderer crashed');
  });
  assert.equal(changes, 2);

  // Throwing renderer is skipped and falls back to earlier renderer
  assert.deepEqual(
    await reg.resolve({
      language: 'MOTIF',
      info: 'motif',
      body: '  hello  ',
      editable: true,
      documentUri: 'file:///a.fw.md',
    }),
    { text: 'motif:hello' },
  );

  sub2.dispose();
  sub1.dispose();
  assert.deepEqual(reg.languages(), []);
  assert.equal(changes, 4);
  reg.dispose();
});

test('isDiagnosticRevealSelection checks exact non-empty range matches', () => {
  const diags = [
    { start: { line: 4, character: 2 }, end: { line: 4, character: 10 } },
    { range: { start: { line: 8, character: 0 }, end: { line: 8, character: 15 } } },
  ];

  assert.equal(
    isDiagnosticRevealSelection(
      { start: { line: 4, character: 2 }, end: { line: 4, character: 10 } },
      diags,
    ),
    true,
  );
  assert.equal(
    isDiagnosticRevealSelection(
      { start: { line: 8, character: 0 }, end: { line: 8, character: 15 } },
      diags,
    ),
    true,
  );
  assert.equal(
    isDiagnosticRevealSelection(
      { start: { line: 4, character: 2 }, end: { line: 4, character: 9 } },
      diags,
    ),
    false,
  );
  assert.equal(
    isDiagnosticRevealSelection(
      { start: { line: 4, character: 2 }, end: { line: 4, character: 2 } },
      diags,
    ),
    false,
  );
  assert.equal(
    isDiagnosticRevealSelection(
      { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      [{ start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }],
    ),
    false,
  );
});

test('computeMinimalTextChange handles identical strings, middle edits, and surrogate pairs', () => {
  assert.equal(computeMinimalTextChange('hello', 'hello'), null);

  const edit = computeMinimalTextChange('abc def ghi', 'abc XYZ ghi');
  assert.deepEqual(edit, { from: 4, to: 7, insert: 'XYZ' });

  // Surrogate pair boundary: changing from 'a😀b' to 'a😁b' must replace whole surrogate pair
  const before = 'a😀b';
  const after = 'a😁b';
  const emojiEdit = computeMinimalTextChange(before, after);
  assert.ok(emojiEdit);
  const reconstructed = before.slice(0, emojiEdit.from) + emojiEdit.insert + before.slice(emojiEdit.to);
  assert.equal(reconstructed, after);
});
