const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// './ws' must not reach markdown-it, directly or through another module of the package.
function importsOf(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:from\s+|require\()\s*['"]([^'"]+)['"]/g)) {
    if (m[1].startsWith('.')) importsOf(path.resolve(path.dirname(file), m[1].endsWith('.js') ? m[1] : m[1] + '.js'), seen);
    else seen.add(m[1]);
  }
  return seen;
}

for (const kind of ['esm', 'cjs']) {
  test(`dist/${kind}/ws.js imports no markdown-it`, () => {
    const all = [...importsOf(path.resolve(__dirname, '..', 'dist', kind, 'ws.js'))];
    assert.deepStrictEqual(all.filter((x) => !x.startsWith('/')), []);
  });
}

test('the exports map resolves ".", "./ws" and "./check" for require and import', async () => {
  for (const sub of ['', '/ws', '/check']) {
    const name = 'markdown-it-fwmd' + sub;
    const viaRequire = require(name);
    const viaImport = await import(name);
    assert.deepStrictEqual(Object.keys(viaRequire).sort(), Object.keys(viaImport).filter((k) => k !== 'default' || sub === '').sort().filter((k) => k !== 'module.exports'));
  }
  assert.strictEqual(typeof require('markdown-it-fwmd/ws').resolveWritingSystem, 'function');
  assert.strictEqual(typeof require('markdown-it-fwmd/check').check, 'function');
});
