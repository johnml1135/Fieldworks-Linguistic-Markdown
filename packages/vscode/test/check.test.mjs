import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { loadTs, pkgDir } from './_load.mjs';

const { FwmdCheckClient } = loadTs('src/check-client.ts');
const { toDiagnosticRange, toSeverityCode } = loadTs('src/diagnostics-map.ts');
const { stripBom } = loadTs('src/marker.ts');

test('toDiagnosticRange maps 1-based token and line spans to 0-based ranges', () => {
  const lines = ['first line', 'second [x]{lang="bad!tag"}', 'third', 'fourth'];
  const getLen = (i) => lines[i]?.length ?? 0;

  assert.deepEqual(
    toDiagnosticRange(
      { code: 'fwmd.lang.invalid-tag', severity: 'error', message: 'bad', line: 2, column: 18, endColumn: 25 },
      getLen,
      lines.length,
    ),
    { startLine: 1, startChar: 17, endLine: 1, endChar: 24 },
  );

  assert.deepEqual(
    toDiagnosticRange(
      { code: 'fwmd.example.empty', severity: 'error', message: 'empty', line: 2, endLine: 4 },
      getLen,
      lines.length,
    ),
    { startLine: 1, startChar: 0, endLine: 3, endChar: 6 },
  );

  assert.deepEqual(
    toDiagnosticRange(
      { code: 'fwmd.version.unsupported', severity: 'error', message: 'ver', line: 99 },
      getLen,
      lines.length,
    ),
    { startLine: 3, startChar: 0, endLine: 3, endChar: 6 },
  );
});

test('toSeverityCode maps error/warning/info to VS Code numeric severities', () => {
  assert.equal(toSeverityCode('error'), 0);
  assert.equal(toSeverityCode('warning'), 1);
  assert.equal(toSeverityCode('info'), 2);
});

test('FwmdCheckClient drops stale replies when superseded by a newer check', async () => {
  const created = [];
  class FakeWorker extends EventEmitter {
    terminated = false;
    posted = [];
    postMessage(m) {
      this.posted.push(m);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const client = new FwmdCheckClient(() => {
    const w = new FakeWorker();
    created.push(w);
    return w;
  });

  const p1 = client.check('old', undefined, 'doc1');
  const w1 = created[0];
  assert.equal(w1.posted.length, 1);

  const p2 = client.check('new', undefined, 'doc1');
  assert.equal(w1.terminated, true);
  assert.equal(await p1, undefined);

  const w2 = created[1];
  const req2 = w2.posted[0];
  // Stale id ignored
  w2.emit('message', { id: req2.id - 1, ok: true, diagnostics: [{ code: 'stale', severity: 'error', message: 'x', line: 1 }] });
  // Current id delivered
  w2.emit('message', { id: req2.id, ok: true, diagnostics: [{ code: 'fwmd.lang.no-vernacular', severity: 'error', message: 'ok', line: 1 }] });

  const res = await p2;
  assert.equal(res.length, 1);
  assert.equal(res[0].code, 'fwmd.lang.no-vernacular');

  client.release('doc1');
  assert.equal(w2.terminated, true);
  client.dispose();
});

test('dist/check-worker.cjs emits all fwmd.* diagnostics off-thread', async () => {
  const workerPath = resolve(pkgDir, 'dist', 'check-worker.cjs');
  const client = new FwmdCheckClient(() => new Worker(workerPath));

  const src = [
    '---',
    'fwmd: 1',
    'writing-systems:',
    '  seh:',
    '    keyboard: bad_kb',
    '---',
    '',
    'Text [word]{.v} and [link](/objects/not-a-guid).',
    '',
  ].join('\n');

  const diagnostics = await client.check(src, undefined, 'file:///test.fw.md');
  assert.ok(Array.isArray(diagnostics));
  const codes = new Set(diagnostics.map((d) => d.code));
  assert.ok(codes.has('fwmd.ws.bad-keyboard'));
  assert.ok(codes.has('fwmd.lang.no-vernacular'));
  assert.ok(codes.has('fwmd.link.bad-guid'));

  client.dispose();
});

test('FwmdCheckClient records synchronous throws and non-zero exits as failures', async () => {
  const throwingClient = new FwmdCheckClient(() => {
    throw new Error('worker spawn failed');
  });
  assert.equal(await throwingClient.check('---\nfwmd: 1\n---\n', undefined, 'd1'), undefined);
  assert.deepEqual(throwingClient.failures, ['worker spawn failed']);

  class CrashWorker extends EventEmitter {
    postMessage() {
      queueMicrotask(() => this.emit('exit', 2));
    }
    terminate() {}
  }
  const crashClient = new FwmdCheckClient(() => new CrashWorker());
  assert.equal(await crashClient.check('---\nfwmd: 1\n---\n', undefined, 'd2'), undefined);
  assert.deepEqual(crashClient.failures, ['checker worker exited with code 2']);
});

test('stripBom removes leading UTF-8 BOM before checking front matter', async () => {
  const workerPath = resolve(pkgDir, 'dist', 'check-worker.cjs');
  const client = new FwmdCheckClient(() => new Worker(workerPath));

  const raw = '\uFEFF---\nfwmd: 2\n---\n\n[word]{.v}\n';
  const diagnostics = await client.check(stripBom(raw), undefined, 'file:///bom.fw.md');
  assert.ok(Array.isArray(diagnostics));
  const codes = new Set(diagnostics.map((d) => d.code));
  assert.ok(codes.has('fwmd.version.unsupported'));
  assert.ok(codes.has('fwmd.lang.no-vernacular'));

  client.dispose();
});
