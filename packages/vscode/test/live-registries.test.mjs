import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './_load.mjs';

const {
  PickerRegistry,
  CustomBlockRegistry,
  getCustomTabUri,
  isFwmdCustomViewType,
  pickLiveViewType,
  isDiagnosticRevealSelection,
} = loadTs('src/live-registries.ts');
const { LiveSessionSync, computeMinimalTextChange } = loadTs('src/live-session-sync.ts');
const { hasMatchingCodeBlockFence } = loadTs('src/webview/custom-block-match.ts');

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

test('LiveSessionSync fast-path single step vs multi-step coalescing', () => {
  const sync = new LiveSessionSync('hello world');
  sync.markReady('hello world');

  // Single step with multiple non-contiguous changes uses fast-path exact changes
  const fastChanges = [
    { from: 0, to: 1, insert: 'H' },
    { from: 6, to: 7, insert: 'W' },
  ];
  sync.onWebviewChange('Hello World', fastChanges, 1);
  const fastPlan = sync.beginApply('hello world');
  assert.equal(fastPlan.kind, 'apply');
  assert.deepEqual(fastPlan.changes, fastChanges);
  const fastSettlement = sync.finishApply(true, 'Hello World', true);
  assert.equal(fastSettlement.action, null);
  assert.equal(fastSettlement.continueLoop, true);
  assert.equal(sync.hasPendingChanges, false);

  // Multiple queued steps coalesce via computeMinimalTextChange
  sync.onWebviewChange('Hello World!', [{ from: 11, to: 11, insert: '!' }], 2);
  sync.onWebviewChange('Hello World!!', [{ from: 12, to: 12, insert: '!' }], 3);
  const coalescedPlan = sync.beginApply('Hello World');
  assert.equal(coalescedPlan.kind, 'apply');
  assert.deepEqual(coalescedPlan.changes, [{ from: 11, to: 11, insert: '!!' }]);
  const coalescedSettlement = sync.finishApply(true, 'Hello World!!', true);
  assert.equal(coalescedSettlement.action, null);
  assert.equal(sync.hasPendingChanges, false);
});

test('LiveSessionSync suppresses own echo during and after applyEdit', () => {
  const sync = new LiveSessionSync('alpha');
  sync.markReady('alpha');

  sync.onWebviewChange('alpha beta', [{ from: 5, to: 5, insert: ' beta' }], 1);
  const plan = sync.beginApply('alpha');
  assert.equal(plan.kind, 'apply');

  // Host fires onDidChangeTextDocument for our own in-flight target
  const duringEcho = sync.onHostDocumentChanged('alpha beta', true);
  assert.deepEqual(duringEcho, { action: null, cancelDebounce: false });

  const settlement = sync.finishApply(true, 'alpha beta', true);
  assert.deepEqual(settlement, { action: null, continueLoop: true });

  // Late/duplicate host notification matching lastAppliedText is also suppressed
  const idleEcho = sync.onHostDocumentChanged('alpha beta', true);
  assert.deepEqual(idleEcho, { action: null, cancelDebounce: false });
});

test('LiveSessionSync reconciles external onHostDocumentChanged racing with in-flight applyEdit', () => {
  const sync = new LiveSessionSync('initial');
  sync.markReady('initial');

  // Webview queues an edit (version 1) and starts applying
  sync.onWebviewChange('webview-edit', [{ from: 0, to: 7, insert: 'webview-edit' }], 1);
  assert.equal(sync.beginApply('initial').kind, 'apply');
  assert.equal(sync.diagnosticsVersion, 0);

  // External host change arrives while applyEdit is still in flight
  const duringRace = sync.onHostDocumentChanged('external-edit', true);
  assert.deepEqual(duringRace, { action: null, cancelDebounce: true });
  // Version bumped for the external edit
  const externalVersion = sync.diagnosticsVersion;
  assert.equal(externalVersion, 2);

  // Even if applyEdit resolves with applied=true, finishApply must NOT clobber
  // external-edit or its version, and MUST emit setText to resync the webview
  const settlement = sync.finishApply(true, 'external-edit', true);
  assert.deepEqual(settlement, {
    action: { type: 'setText', text: 'external-edit', editable: true },
    continueLoop: false,
  });
  assert.equal(sync.diagnosticsVersion, externalVersion);
  assert.equal(sync.hasPendingChanges, false);

  // External change back to pre-apply text during in-flight apply must not be swallowed
  sync.onWebviewChange('webview-edit-2', [{ from: 0, to: 13, insert: 'webview-edit-2' }], 3);
  assert.equal(sync.beginApply('external-edit').kind, 'apply');
  const revertedBack = sync.onHostDocumentChanged('external-edit', true);
  assert.equal(revertedBack.cancelDebounce, true);
  const revertSettlement = sync.finishApply(false, 'external-edit', true);
  assert.deepEqual(revertSettlement, {
    action: { type: 'setText', text: 'external-edit', editable: true },
    continueLoop: false,
  });
});

test('LiveSessionSync reverts webview and clears queue when applyEdit is rejected', () => {
  const sync = new LiveSessionSync('read-only');
  sync.markReady('read-only');

  sync.onWebviewChange('attempted-edit', [{ from: 0, to: 9, insert: 'attempted-edit' }], 1);
  const plan = sync.beginApply('read-only');
  assert.equal(plan.kind, 'apply');

  // Webview queued another step while apply was in flight
  sync.onWebviewChange('attempted-edit-2', [{ from: 14, to: 14, insert: '-2' }], 2);

  const settlement = sync.finishApply(false, 'read-only', false);
  assert.deepEqual(settlement, {
    action: { type: 'setText', text: 'read-only', editable: false },
    continueLoop: false,
  });
  assert.equal(sync.hasPendingChanges, false);
});

test('LiveSessionSync flush-epoch coordination drops stale flushDone and accepts current epoch', async () => {
  const sync = new LiveSessionSync('doc');
  assert.equal(sync.shouldRequestFlush(true, true), false); // not ready yet

  sync.markReady('doc');
  assert.equal(sync.shouldRequestFlush(true, false), false);
  assert.equal(sync.shouldRequestFlush(true, true), true);
  assert.equal(sync.shouldRequestFlush(false, true), false);

  sync.onWebviewChange('doc2', [{ from: 3, to: 3, insert: '2' }], 1);
  assert.equal(sync.shouldRequestFlush(true, false), true); // hasPendingChanges

  let settled1;
  const p1 = new Promise((resolve) => {
    settled1 = resolve;
  });
  const req1 = sync.beginFlushRequest(settled1);

  // Host change bumps epoch and resolves in-flight waiter with undefined
  const hostResult = sync.onHostDocumentChanged('external', true);
  assert.equal(hostResult.action?.type, 'setText');
  assert.equal(await p1, undefined);
  assert.equal(sync.completeFlushRequest(req1.id, 'stale text'), false);

  // Fresh request in new epoch succeeds and updates pending text
  let settled2;
  const p2 = new Promise((resolve) => {
    settled2 = resolve;
  });
  const req2 = sync.beginFlushRequest(settled2);
  assert.equal(sync.completeFlushRequest(req2.id, 'flushed text'), true);
  assert.equal(await p2, 'flushed text');
  assert.equal(sync.hasPendingChanges, true);

  // Cancel prevents late completion
  const req3 = sync.beginFlushRequest(() => {});
  sync.cancelFlushRequest(req3.id);
  assert.equal(sync.completeFlushRequest(req3.id, 'too late'), false);
});

test('LiveSessionSync pins diagnosticsVersion while local edits are pending', () => {
  const sync = new LiveSessionSync('v0');
  sync.markReady('v0');
  assert.equal(sync.diagnosticsVersion, 0);

  // Local edit bumps latestWebviewVersion to 1 while appliedWebviewVersion remains 0
  sync.onWebviewChange('v1', [{ from: 1, to: 2, insert: '1' }], 1);
  assert.equal(sync.diagnosticsVersion, 0);

  // versionSync during pending local edits must not prematurely advance applied version
  assert.equal(sync.syncWebviewVersion(1), 0);

  // Applying and finishing unpins diagnosticsVersion to 1
  assert.equal(sync.beginApply('v0').kind, 'apply');
  sync.finishApply(true, 'v1', true);
  assert.equal(sync.diagnosticsVersion, 1);

  // Idle versionSync advances diagnosticsVersion
  assert.equal(sync.syncWebviewVersion(5), 5);
});

test('LiveSessionSync hover command allowlist and pure JSON argument decoding', () => {
  const sync = new LiveSessionSync('doc');
  const arrayUri = 'command:vern.showAnalysis?%5B%22word%22%2C2%5D';
  const objUri = 'command:vern.inspect?%7B%22id%22%3A7%7D';
  const noArgsUri = 'command:vern.ping';
  const badJsonUri = 'command:vern.broken?%7Bbad';
  const emptyCmdUri = 'command:?%5B%5D';
  const disallowedUri = 'command:evil.run?%5B%5D';

  sync.setAllowedHoverCommands([arrayUri, objUri, noArgsUri, badJsonUri, emptyCmdUri]);

  assert.deepEqual(sync.resolveHoverCommand(arrayUri), {
    commandId: 'vern.showAnalysis',
    args: ['word', 2],
  });
  assert.deepEqual(sync.resolveHoverCommand(objUri), {
    commandId: 'vern.inspect',
    args: [{ id: 7 }],
  });
  assert.deepEqual(sync.resolveHoverCommand(noArgsUri), {
    commandId: 'vern.ping',
    args: [],
  });
  assert.equal(sync.resolveHoverCommand(badJsonUri), null);
  assert.equal(sync.resolveHoverCommand(emptyCmdUri), null);
  assert.equal(sync.resolveHoverCommand(disallowedUri), null);

  sync.clearAllowedHoverCommands();
  assert.equal(sync.resolveHoverCommand(arrayUri), null);
});

test('getCustomTabUri, isFwmdCustomViewType, and pickLiveViewType support fw.md and plain .md', () => {
  assert.equal(
    getCustomTabUri(
      { viewType: 'fwmd.liveEditor', uri: { toString: () => 'file:///a.fw.md' } },
      'fwmd.liveEditor',
    ),
    'file:///a.fw.md',
  );
  assert.equal(
    getCustomTabUri(
      { viewType: 'fwmd.liveEditorMarkdown', uri: { toString: () => 'file:///b.md' } },
      ['fwmd.liveEditor', 'fwmd.liveEditorMarkdown'],
    ),
    'file:///b.md',
  );
  assert.equal(isFwmdCustomViewType('fwmd.liveEditor'), true);
  assert.equal(isFwmdCustomViewType('fwmd.liveEditorMarkdown'), true);
  assert.equal(isFwmdCustomViewType('default'), false);
  assert.equal(pickLiveViewType({ path: '/notes/sample.fw.md' }), 'fwmd.liveEditor');
  assert.equal(pickLiveViewType({ path: '/notes/README.md' }), 'fwmd.liveEditorMarkdown');
  assert.equal(
    getCustomTabUri({ uri: { toString: () => 'file:///a.fw.md' } }, 'fwmd.liveEditor'),
    undefined,
  );
  assert.equal(
    getCustomTabUri(
      { viewType: 'other.editor', uri: { toString: () => 'file:///a.fw.md' } },
      'fwmd.liveEditor',
    ),
    undefined,
  );
});

test('hasMatchingCodeBlockFence detects fenced blocks matching newly registered languages', () => {
  const langs = new Set(['motif', 'chart']);
  assert.equal(hasMatchingCodeBlockFence('# Title\n\n```Motif\nbody\n```', langs), true);
  assert.equal(hasMatchingCodeBlockFence('~~~{.chart #c1}\ndata\n~~~', langs), true);
  assert.equal(hasMatchingCodeBlockFence('```javascript\nconsole.log(1)\n```', langs), false);
  assert.equal(hasMatchingCodeBlockFence('Inline `motif` code only', langs), false);
});
