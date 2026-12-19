import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isValidBcp47Tag,
  morphsOfToken,
  parseGlossTiers,
  serializeGlossTiers,
  wordsOfLine,
} from '@fwmd/editor';
import {
  morphsOfToken as fwmdMorphsOfToken,
  validTag as fwmdValidTag,
  wordsOfLine as fwmdWordsOfLine,
} from 'markdown-it-fwmd/gloss';

test('parseGlossTiers & serializeGlossTiers: tx-only gloss', () => {
  const raw = [
    '\\tx-seh  ndapalita bukhu',
    "\\ft-en   'I bought a book.'",
  ].join('\n');

  const parsed = parseGlossTiers(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.hasMorphemes, false);
  assert.equal(parsed.hasPs, false);
  assert.equal(parsed.words.length, 2);
  assert.deepEqual(parsed.words.map((w) => w.tx), ['ndapalita', 'bukhu']);
  assert.equal(parsed.freeTiers.length, 1);
  assert.equal(parsed.freeTiers[0].marker, 'ft');

  const ser = serializeGlossTiers(parsed);
  const reparsed = parseGlossTiers(ser);
  assert.equal(reparsed.ok, true);
  if (!reparsed.ok) return;
  assert.deepEqual(reparsed.words, parsed.words);
  assert.deepEqual(reparsed.freeTiers, parsed.freeTiers);
});

test('parseGlossTiers & serializeGlossTiers: tx + mb + ge with Leipzig rule 2 joined tokens', () => {
  const raw = [
    '\\tx-seh  ndapalita mwana',
    '\\mb-seh  nda- pa- lit -a mw=ana',
    '\\ge-en   1SG- PST- buy -FV CL1=child',
    "\\ft-en   'I bought a child.'",
  ].join('\n');

  const parsed = parseGlossTiers(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.hasMorphemes, true);
  assert.equal(parsed.hasPs, false);
  assert.equal(parsed.words.length, 2);
  assert.deepEqual(parsed.words[0], {
    tx: 'ndapalita',
    morphs: [
      { mb: 'nda-', ge: '1SG-' },
      { mb: 'pa-', ge: 'PST-' },
      { mb: 'lit', ge: 'buy' },
      { mb: '-a', ge: '-FV' },
    ],
  });
  assert.deepEqual(parsed.words[1], {
    tx: 'mwana',
    morphs: [
      { mb: 'mw=', ge: 'CL1=' },
      { mb: 'ana', ge: 'child' },
    ],
  });

  const ser = serializeGlossTiers(parsed);
  // Verify space-padded column alignment in serialized plain text
  const lines = ser.split('\n');
  assert.equal(lines.length, 4);
  for (const line of lines) {
    assert.equal(line.endsWith(' '), false, `Line should not have trailing spaces: ${JSON.stringify(line)}`);
  }
  assert.ok(lines[0].startsWith('\\tx-seh  ndapalita'));
  assert.ok(lines[1].startsWith('\\mb-seh  nda- pa-  lit -a'));
  assert.ok(lines[2].startsWith('\\ge-en   1SG- PST- buy -FV'));

  const reparsed = parseGlossTiers(ser);
  assert.equal(reparsed.ok, true);
  if (!reparsed.ok) return;
  assert.deepEqual(reparsed.words, parsed.words);
  assert.deepEqual(reparsed.freeTiers, parsed.freeTiers);
});

test('parseGlossTiers & serializeGlossTiers: tx + mb + ge + ps and repeatable ft/lt/nt tags', () => {
  const raw = [
    '\\tx-seh  ndapalita bukhu izolo',
    '\\mb-seh  nda-pa-lit-a bukhu izolo',
    '\\ge-en   1SG-PST-buy-FV book yesterday',
    '\\ps-en   pro-tns-v-sfx n adv',
    "\\lt-en   'I-PST-buy-FV book yesterday'",
    "\\ft-en   'I bought a book yesterday.'",
    "\\ft-pt   'Comprei um livro ontem.'",
    "\\nt-en   'Checked with speaker'",
    "\\nt-pt   'Verificado com falante'",
  ].join('\n');

  const parsed = parseGlossTiers(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.hasMorphemes, true);
  assert.equal(parsed.hasPs, true);
  assert.equal(parsed.words.length, 3);
  assert.equal(parsed.words[0].morphs.length, 4);
  assert.equal(parsed.freeTiers.length, 5);
  assert.deepEqual(
    parsed.freeTiers.map((f) => `${f.marker}-${f.tag}`),
    ['lt-en', 'ft-en', 'ft-pt', 'nt-en', 'nt-pt'],
  );

  // Simulate editing a ps morpheme without trailing hyphen; serializer must preserve joinability
  parsed.words[0].morphs[0].ps = 'PRO';
  const ser = serializeGlossTiers(parsed);
  const reparsed = parseGlossTiers(ser);
  assert.equal(reparsed.ok, true);
  if (!reparsed.ok) return;
  assert.equal(reparsed.words[0].morphs.length, 4);
  assert.equal(reparsed.words[0].morphs[0].ps, 'PRO-');
  assert.deepEqual(reparsed.freeTiers, parsed.freeTiers);
});

test('parseGlossTiers & serializeGlossTiers: RTL Arabic gloss round-trips cleanly', () => {
  const raw = [
    '\\tx-ar   قَرَأْتُ كِتَابًا',
    '\\mb-ar   قرأ-ت كتاب-ا',
    '\\ge-en   read-PST.1SG book-ACC',
    "\\ft-en   'I read a book.'",
  ].join('\n');

  const parsed = parseGlossTiers(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.txTag, 'ar');
  assert.equal(parsed.words.length, 2);
  assert.equal(parsed.words[0].morphs.length, 2);

  const ser = serializeGlossTiers(parsed);
  const reparsed = parseGlossTiers(ser);
  assert.equal(reparsed.ok, true);
  if (!reparsed.ok) return;
  assert.deepEqual(reparsed.words, parsed.words);
  assert.deepEqual(reparsed.freeTiers, parsed.freeTiers);
});

test('parseGlossTiers: invalid glosses return structured errors', () => {
  const cases = [
    ['missing-tx', '\\mb-seh  a\n\\ge-en   b'],
    ['missing-tier', '\\tx-seh  a\n\\mb-seh  a'],
    ['missing-tier', '\\tx-seh  a\n\\ps-en   n'],
    ['misaligned', '\\tx-seh  a b\n\\mb-seh  a\n\\ge-en   x'],
    ['misaligned', '\\tx-seh  a\n\\mb-seh  a-b\n\\ge-en   x'],
    ['misaligned', '\\tx-seh  a\n\\mb-seh  a-b\n\\ge-en   x-y\n\\ps-en   n'],
    ['bad-line', 'not a tier line'],
    ['unknown-tier', '\\tx-seh  a\n\\zz-en   b'],
    ['duplicate-tier', '\\tx-seh  a\n\\tx-seh  b'],
    ['duplicate-tier', '\\tx-seh  a\n\\ft   one\n\\ft-en two'],
  ];

  for (const [expectedReason, raw] of cases) {
    const res = parseGlossTiers(raw, { vernacular: 'seh', analysis: 'en' });
    assert.equal(res.ok, false, `Expected failure (${expectedReason}) for:\n${raw}`);
    if (!res.ok) {
      assert.equal(res.reason, expectedReason);
    }
  }
});

test('gloss-model shares validTag, morphsOfToken, and wordsOfLine with markdown-it-fwmd/gloss', () => {
  assert.equal(isValidBcp47Tag, fwmdValidTag);
  assert.equal(morphsOfToken, fwmdMorphsOfToken);
  assert.equal(wordsOfLine, fwmdWordsOfLine);

  assert.deepEqual(morphsOfToken('---'), ['---']);
  assert.deepEqual(morphsOfToken('='), ['=']);
  assert.deepEqual(wordsOfLine('a =b c- d'), [['a', '=b'], ['c-', 'd']]);
});

test('parseGlossTiers preserves invalidTag flags, tierOrder, and separator-only morphemes', () => {
  const raw = [
    '\\ge-not_bcp  1SG- PST-',
    '\\mb-123      nda- pa-',
    '\\tx-seh      ndapa',
    '\\ft-bad_tag  Note',
  ].join('\n');

  const parsed = parseGlossTiers(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.deepEqual(parsed.tierOrder, ['ge', 'mb', 'tx']);
  assert.equal(parsed.txInvalidTag, undefined);
  assert.equal(parsed.mbInvalidTag, true);
  assert.equal(parsed.geInvalidTag, true);
  assert.equal(parsed.freeTiers[0].invalidTag, true);

  const sepOnly = parseGlossTiers('\\tx-seh foobar\n\\mb-seh --- =\n\\ge-en  --- =');
  assert.equal(sepOnly.ok, true);
  if (!sepOnly.ok) return;
  assert.deepEqual(sepOnly.words, [{ tx: 'foobar', morphs: [{ mb: '---', ge: '---' }, { mb: '=', ge: '=' }] }]);
});
