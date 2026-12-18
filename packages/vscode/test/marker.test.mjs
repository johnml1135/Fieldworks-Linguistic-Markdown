import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './_load.mjs';

const { hasFwmdMarker } = loadTs('src/marker.ts');

test('hasFwmdMarker detects fwmd: 1 and fwmd: "1"', () => {
  assert.equal(hasFwmdMarker('---\nfwmd: 1\n---\n\nBody\n'), true);
  assert.equal(hasFwmdMarker('---\nfwmd: "1"\n---\n\nBody\n'), true);
  assert.equal(hasFwmdMarker("---\nfwmd: '1'\n---\n\nBody\n"), true);
});

test('hasFwmdMarker handles UTF-8 BOM and CRLF line endings', () => {
  assert.equal(hasFwmdMarker('\uFEFF---\r\nfwmd: 1\r\nvernacular: seh\r\n---\r\n\r\nHi\r\n'), true);
  assert.equal(hasFwmdMarker('\uFEFF---\r\nfwmd: "1"\r\n...\r\n'), true);
});

test('hasFwmdMarker rejects documents without fwmd: 1', () => {
  assert.equal(hasFwmdMarker(''), false);
  assert.equal(hasFwmdMarker('# Plain heading\n\nfwmd: 1\n'), false);
  assert.equal(hasFwmdMarker('---\ntitle: Plain\n---\n\nText\n'), false);
  assert.equal(hasFwmdMarker('---\nfwmd: 2\n---\n\nText\n'), false);
  assert.equal(hasFwmdMarker('---\nwriting-systems:\n  seh:\n    fwmd: 1\n---\n'), false);
});
