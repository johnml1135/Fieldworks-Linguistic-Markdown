const test = require('node:test');
const assert = require('node:assert');

function runGlossSuite(label, load) {
  test(`${label}: validTag accepts BCP 47 and private-use tags and rejects malformed tags`, async () => {
    const { validTag } = await load();
    for (const ok of ['en', 'seh', 'sr-Cyrl', 'seh-fonipa', 'zh-Hans-CN', 'x-foo', 'X-a-123']) {
      assert.strictEqual(validTag(ok), true, ok);
    }
    for (const bad of ['', 'a', 'abcd', 'a_b', 'x', 'x-', 'en-123456789', '123', 'en-']) {
      assert.strictEqual(validTag(bad), false, bad);
    }
  });

  test(`${label}: morphsOfToken splits morphemes and preserves separator-only tokens`, async () => {
    const { morphsOfToken } = await load();
    assert.deepStrictEqual(morphsOfToken('lit'), ['lit']);
    assert.deepStrictEqual(morphsOfToken('nda-'), ['nda-']);
    assert.deepStrictEqual(morphsOfToken('-a'), ['-a']);
    assert.deepStrictEqual(morphsOfToken('=cl'), ['=cl']);
    assert.deepStrictEqual(morphsOfToken('nda-pa-lit-a'), ['nda-', 'pa-', 'lit-', 'a']);
    assert.deepStrictEqual(morphsOfToken('mw=ana'), ['mw=', 'ana']);
    assert.deepStrictEqual(morphsOfToken('-lit-'), ['-lit-']);
    assert.deepStrictEqual(morphsOfToken('---'), ['---']);
    assert.deepStrictEqual(morphsOfToken('='), ['=']);
    assert.deepStrictEqual(morphsOfToken('-'), ['-']);
    assert.deepStrictEqual(morphsOfToken(''), []);
  });

  test(`${label}: wordsOfLine handles spaces, tabs, Leipzig joiners, and separator-only tokens`, async () => {
    const { wordsOfLine } = await load();
    assert.deepStrictEqual(wordsOfLine(''), []);
    assert.deepStrictEqual(wordsOfLine('  \t  '), []);
    assert.deepStrictEqual(wordsOfLine('nda-\tpa-  lit\t-a'), [['nda-', 'pa-', 'lit', '-a']]);
    assert.deepStrictEqual(wordsOfLine('nda-pa-lit-a\tmw=ana'), [['nda-', 'pa-', 'lit-', 'a'], ['mw=', 'ana']]);
    assert.deepStrictEqual(wordsOfLine('a =b c- d'), [['a', '=b'], ['c-', 'd']]);
    assert.deepStrictEqual(wordsOfLine('---'), [['---']]);
    assert.deepStrictEqual(wordsOfLine('='), [['=']]);
  });

  test(`${label}: parseGloss and parseGlossDetailed parse full gloss with ps/lt/ft/nt`, async () => {
    const { parseGloss, parseGlossDetailed } = await load();
    const body = [
      '\\tx-seh  ndapalita   mwana',
      '\\mb-seh  nda- pa- lit -a   mw=ana',
      '\\ge-en   1SG- PST- buy -FV  CL1=child',
      '\\ps-en   pro- tam- v   -suf n=n',
      '\\lt-en   I bought child',
      '\\ft-en   I bought the child.',
      '\\ft-pt   Comprei a crianca.',
      '\\nt      Note text',
      '',
    ].join('\n');
    const diags = [];
    const declared = [];
    const diag = {
      report: (severity, code, line, message, where) => diags.push({ severity, code, line, message, where }),
      declared: (tag, line, where) => declared.push({ tag, line, where }),
    };
    const res = parseGlossDetailed(body, { vernacular: 'seh', analysis: 'en' }, 10, diag);
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(res.gloss.txwords, ['ndapalita', 'mwana']);
    assert.deepStrictEqual(res.gloss.mbwords, [['nda-', 'pa-', 'lit', '-a'], ['mw=', 'ana']]);
    assert.deepStrictEqual(res.gloss.gewords, [['1SG-', 'PST-', 'buy', '-FV'], ['CL1=', 'child']]);
    assert.deepStrictEqual(res.gloss.pswords, [['pro-', 'tam-', 'v', '-suf'], ['n=', 'n']]);
    assert.strictEqual(res.gloss.tiers.length, 8);
    assert.deepStrictEqual(diags, []);
    assert.strictEqual(declared.length, 7);
    assert.deepStrictEqual(parseGloss(body, { vernacular: 'seh', analysis: 'en' }, 10), res.gloss);
  });

  test(`${label}: parseGlossDetailed handles separator-only \\mb tokens without empty words`, async () => {
    const { parseGlossDetailed } = await load();
    const res = parseGlossDetailed('\\tx-seh foobar\n\\mb-seh --- =\n\\ge-en  --- =\n');
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(res.gloss.mbwords, [['---', '=']]);
    const single = parseGlossDetailed('\\tx-seh foo\n\\mb-seh ---\n\\ge-en  ---\n');
    assert.strictEqual(single.ok, true);
    assert.deepStrictEqual(single.gloss.mbwords, [['---']]);
  });

  test(`${label}: parseGlossDetailed reports all structural and line-level error codes`, async () => {
    const { parseGlossDetailed, parseGloss } = await load();

    const collect = (text, defaults = { vernacular: 'seh', analysis: 'en' }) => {
      const diags = [];
      const diag = {
        report: (severity, code, line, message, where) => diags.push({ severity, code, line, message, where }),
        declared: () => {},
      };
      const res = parseGlossDetailed(text, defaults, 1, diag);
      return { res, diags, legacy: parseGloss(text, defaults, 1) };
    };

    // bad-line (not starting with \XX)
    let out = collect('not a tier\n\\tx-seh a\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'bad-line');
    assert.strictEqual(out.res.code, 'fwmd.gloss.bad-line');
    assert.strictEqual(out.res.line, 2);
    assert.strictEqual(out.legacy, null);

    // bad-line (malformed tier marker: no whitespace after marker/tag)
    out = collect('\\tx-seh\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'bad-line');
    assert.strictEqual(out.diags[0].code, 'fwmd.gloss.bad-line');

    out = collect('\\txfoo\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'bad-line');

    // unknown-tier
    out = collect('\\xx-en hello\n\\tx-seh a\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'unknown-tier');
    assert.strictEqual(out.res.code, 'fwmd.gloss.unknown-tier');

    // duplicate-tier (single and free tier with default tag)
    out = collect('\\tx-seh a\n\\tx-seh b\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'duplicate-tier');
    assert.strictEqual(out.res.code, 'fwmd.gloss.duplicate-tier');

    out = collect('\\tx-seh a\n\\ft hello\n\\ft-EN hi\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'duplicate-tier');

    // missing-tx
    out = collect('\\ft-en only free\n');
    assert.strictEqual(out.res.ok, false);
    assert.strictEqual(out.res.reason, 'missing-tx');
    assert.strictEqual(out.res.code, 'fwmd.gloss.missing-tx');
    assert.deepStrictEqual(out.res.where, { fence: true });

    // missing-tier: mb without ge, ge without mb, ps without mb
    for (const bad of ['\\tx-seh a\n\\mb-seh a\n', '\\tx-seh a\n\\ge-en a\n', '\\tx-seh a\n\\ps-en n\n']) {
      out = collect(bad);
      assert.strictEqual(out.res.ok, false);
      assert.strictEqual(out.res.reason, 'missing-tier');
      assert.strictEqual(out.res.code, 'fwmd.gloss.missing-tier');
    }

    // misaligned: mb vs tx words, ge vs mb words, ge vs mb morphs, ps vs mb words, ps vs mb morphs
    const misTests = [
      '\\tx-seh a b\n\\mb-seh a\n\\ge-en A\n',
      '\\tx-seh a\n\\mb-seh a\n\\ge-en A B\n',
      '\\tx-seh a\n\\mb-seh a-b\n\\ge-en A\n',
      '\\tx-seh a\n\\mb-seh a\n\\ge-en A\n\\ps-en N V\n',
      '\\tx-seh a\n\\mb-seh a-b\n\\ge-en A-B\n\\ps-en N\n',
    ];
    for (const bad of misTests) {
      out = collect(bad);
      assert.strictEqual(out.res.ok, false);
      assert.strictEqual(out.res.reason, 'misaligned');
      assert.strictEqual(out.res.code, 'fwmd.gloss.misaligned');
    }

    // non-fatal diagnostics: invalid-tag (empty and bad) and missing-lang
    out = collect('\\tx a\n\\ft-a_b x\n\\nt- note\n', {});
    assert.strictEqual(out.res.ok, true);
    assert.deepStrictEqual(out.diags.map((d) => d.code), [
      'fwmd.gloss.missing-lang',
      'fwmd.lang.invalid-tag',
      'fwmd.lang.invalid-tag',
    ]);
    assert.strictEqual(out.res.gloss.tiers[1].invalid, true);
    assert.strictEqual(out.res.gloss.tiers[2].invalid, true);
    assert.strictEqual(out.res.gloss.tiers[2].text, 'note');

    // bare tier with empty body (\tx)
    out = collect('\\tx\n', { vernacular: 'seh' });
    assert.strictEqual(out.res.ok, true);
    assert.deepStrictEqual(out.res.gloss.txwords, []);
  });
}

runGlossSuite('cjs', () => require('markdown-it-fwmd/gloss'));
runGlossSuite('esm', () => import('markdown-it-fwmd/gloss'));
