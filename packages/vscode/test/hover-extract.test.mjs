import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './_load.mjs';

const { extractHoverInfo } = loadTs('src/hover-extract.ts');

test('extractHoverInfo preserves isHtml, trusted, and exact command URI allowlist', () => {
  const cmdUri = 'command:vern.showAnalysis?%5B%22word%22%5D';
  const html = `<div><table><tr><td>root</td></tr></table><a href="${cmdUri}">Open in panel</a></div>`;

  const res = extractHoverInfo(
    [
      {
        range: { start: 10, end: 15 },
        contents: [{ value: html, supportHtml: true, isTrusted: true }],
      },
    ],
    (pos) => Number(pos),
  );

  assert.ok(res.hover);
  assert.equal(res.hover.isHtml, true);
  assert.equal(res.hover.trusted, true);
  assert.deepEqual(res.hover.range, { from: 10, to: 15 });
  assert.equal(res.allowedCommands.has(cmdUri), true);
});

test('extractHoverInfo enforces enabledCommands and strips untrusted command: URIs', () => {
  const allowedUri = 'command:vern.showAnalysis?%5B1%5D';
  const blockedUri = 'command:vscode.openFolder?%5B%5D';
  const untrustedUri = 'command:evil.run?%5B%5D';

  const res = extractHoverInfo(
    [
      {
        contents: [
          {
            value: `<a href="${allowedUri}">ok</a> <a href="${blockedUri}">blocked</a>`,
            supportHtml: true,
            isTrusted: { enabledCommands: ['vern.showAnalysis'] },
          },
          {
            value: `<a href="${untrustedUri}">untrusted</a>`,
            supportHtml: true,
            isTrusted: false,
          },
        ],
      },
    ],
    () => 0,
  );

  assert.equal(res.allowedCommands.has(allowedUri), true);
  assert.equal(res.allowedCommands.has(blockedUri), false);
  assert.equal(res.allowedCommands.has(untrustedUri), false);
  assert.equal(res.hover?.contents.includes(untrustedUri), false);
});

test('extractHoverInfo handles unquoted href=command:... attributes for trusted and untrusted hovers', () => {
  const unquotedAllowed = 'command:vern.showAnalysis?%5B%5D';
  const unquotedUntrusted = 'command:evil.run?%5B%5D';

  const res = extractHoverInfo(
    [
      {
        contents: [
          {
            value: `<a href=${unquotedAllowed}>Inspect</a>`,
            supportHtml: true,
            isTrusted: true,
          },
          {
            value: `<a href=${unquotedUntrusted} class="x">Evil</a>`,
            supportHtml: true,
            isTrusted: false,
          },
        ],
      },
    ],
    () => 0,
  );

  assert.equal(res.allowedCommands.has(unquotedAllowed), true);
  assert.equal(res.allowedCommands.has(unquotedUntrusted), false);
  assert.equal(res.hover?.contents.includes(unquotedUntrusted), false);
  assert.equal(res.hover?.contents.includes('class="x"'), true);
});

test('extractHoverInfo decodes HTML-entity-encoded command URIs and strips encoded untrusted links', () => {
  const decodedAllowed = 'command:vern.showAnalysis?%5B%22a&b%22%5D';
  const encodedAllowed = '&#99;ommand:vern.showAnalysis?%5B%22a&amp;b%22%5D';
  const hexEncodedUntrusted = '&#x63;ommand:evil.run?%5B%5D';
  const colonEncodedUntrusted = 'command&colon;evil.steal?%5B%5D';
  const mdEncodedUntrusted = '[Click](&#99;ommand:evil.md?%5B%5D)';

  const res = extractHoverInfo(
    [
      {
        contents: [
          {
            value: `<a href="${encodedAllowed}">Open</a> <a href=&#99;ommand:vern.blocked?%5B%5D>Blocked</a>`,
            supportHtml: true,
            isTrusted: { enabledCommands: ['vern.showAnalysis'] },
          },
          {
            value: `<a href="${hexEncodedUntrusted}">Hex</a> <a href=${colonEncodedUntrusted}>Colon</a> ${mdEncodedUntrusted}`,
            supportHtml: true,
            isTrusted: false,
          },
        ],
      },
    ],
    () => 0,
  );

  assert.equal(res.allowedCommands.has(decodedAllowed), true);
  assert.equal(res.allowedCommands.has('command:vern.blocked?%5B%5D'), false);
  assert.equal(res.allowedCommands.has('command:evil.run?%5B%5D'), false);
  assert.equal(res.hover?.contents.includes('evil.run'), false);
  assert.equal(res.hover?.contents.includes('evil.steal'), false);
  assert.equal(res.hover?.contents.includes('evil.md'), false);
  assert.equal(res.hover?.contents.includes('Click'), true);
});

test('extractHoverInfo strips angle-bracket and entity-encoded command autolinks from untrusted parts in mixed-trust hovers', () => {
  const trustedUri = 'command:vern.showAnalysis?%5B%22word%22%5D';
  const res = extractHoverInfo(
    [
      {
        contents: [
          {
            value: `[Inspect](${trustedUri})`,
            isTrusted: true,
          },
          {
            value:
              'Before <command:evil.run?%5B%5D> <&#99;ommand:evil.dec> <&#x63;ommand:evil.hex> ' +
              '<command&colon;evil.colon> [Angled](<command:evil.md>) <https://example.com> <span>ok</span>',
            isTrusted: false,
          },
          'Plain string <command:evil.str> and [Run](command:evil.strMd)',
        ],
      },
    ],
    () => 0,
  );

  assert.ok(res.hover);
  assert.equal(res.hover.trusted, true);
  assert.equal(res.allowedCommands.has(trustedUri), true);
  assert.equal(res.allowedCommands.size, 1);
  assert.equal(res.hover.contents.includes('command:evil'), false);
  assert.equal(res.hover.contents.includes('evil.run'), false);
  assert.equal(res.hover.contents.includes('evil.dec'), false);
  assert.equal(res.hover.contents.includes('evil.hex'), false);
  assert.equal(res.hover.contents.includes('evil.colon'), false);
  assert.equal(res.hover.contents.includes('evil.md'), false);
  assert.equal(res.hover.contents.includes('evil.str'), false);
  assert.equal(res.hover.contents.includes('evil.strMd'), false);
  assert.equal(res.hover.contents.includes('<https://example.com>'), true);
  assert.equal(res.hover.contents.includes('<span>ok</span>'), true);
  assert.equal(res.hover.contents.includes('Angled'), true);
  assert.equal(res.hover.contents.includes('Run'), true);
});

test('extractHoverInfo skips empty/whitespace parts and extracts first non-empty range', () => {
  const emptyRes = extractHoverInfo(
    [
      {
        contents: ['', '   \n\t  ', { value: '   ' }, { value: '<command:evil.only>', isTrusted: false }],
      },
    ],
    () => 0,
  );
  assert.equal(emptyRes.hover, null);
  assert.equal(emptyRes.allowedCommands.size, 0);

  const rangeRes = extractHoverInfo(
    [
      { contents: ['   ', 'First'] },
      { range: { start: 3, end: 8 }, contents: [{ value: 'Second' }] },
      { range: { start: 10, end: 20 }, contents: [{ value: 'Third' }] },
    ],
    (pos) => Number(pos) * 2,
  );
  assert.ok(rangeRes.hover);
  assert.deepEqual(rangeRes.hover.range, { from: 6, to: 16 });
  assert.equal(rangeRes.hover.contents, 'First\n\nSecond\n\nThird');
});
