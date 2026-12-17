import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './_load.mjs';

const { WsRegistry, applyFontSizeScales } = loadTs('src/ws-registry.ts');

test('WsRegistry merges overrides case-insensitively and fires onDidChange', () => {
  const reg = new WsRegistry();
  let events = 0;
  reg.onDidChange(() => {
    events++;
  });

  const sub1 = reg.registerWritingSystems({
    getWritingSystems: () => ({
      SEH: { font: 'Andika', direction: 'ltr' },
      ar: { direction: 'rtl' },
    }),
  });
  assert.equal(events, 1);

  const sub2 = reg.registerWritingSystems({
    getWritingSystems: (uri) =>
      uri === 'file:///doc.fw.md' ? { seh: { font: 'Charis SIL', name: 'Sena' } } : undefined,
  });
  assert.equal(events, 2);

  assert.deepEqual(reg.getOverrides('file:///doc.fw.md'), {
    seh: { name: 'Sena', font: 'Charis SIL', direction: 'ltr' },
    ar: { direction: 'rtl' },
  });
  assert.deepEqual(reg.getOverrides('file:///other.fw.md'), {
    seh: { font: 'Andika', direction: 'ltr' },
    ar: { direction: 'rtl' },
  });

  sub2.dispose();
  assert.equal(events, 3);
  assert.deepEqual(reg.getOverrides('file:///doc.fw.md'), {
    seh: { font: 'Andika', direction: 'ltr' },
    ar: { direction: 'rtl' },
  });

  // Dispose is idempotent.
  sub2.dispose();
  assert.equal(events, 3);

  sub1.dispose();
  assert.equal(events, 4);
  assert.deepEqual(reg.getOverrides(), {});
  reg.dispose();
});

test('WsRegistry forwards provider onDidChange events', () => {
  const reg = new WsRegistry();
  let regChanges = 0;
  reg.onDidChange(() => {
    regChanges++;
  });

  let listener;
  let unsubscribed = false;
  const sub = reg.registerWritingSystems({
    getWritingSystems: () => ({ en: { font: 'Gentium Plus' } }),
    onDidChange(fn) {
      listener = fn;
      return {
        dispose() {
          unsubscribed = true;
        },
      };
    },
  });

  assert.equal(regChanges, 1);
  listener();
  assert.equal(regChanges, 2);

  sub.dispose();
  assert.equal(unsubscribed, true);
  assert.equal(regChanges, 3);
  reg.dispose();
});

test('WsRegistry isolates a throwing provider without breaking other providers', () => {
  const reg = new WsRegistry();
  reg.registerWritingSystems({
    getWritingSystems() {
      throw new Error('companion provider failed');
    },
  });
  reg.registerWritingSystems({
    getWritingSystems: () => ({ seh: { font: 'Andika' } }),
  });

  assert.deepEqual(reg.getOverrides('file:///doc.fw.md'), {
    seh: { font: 'Andika' },
  });
  reg.dispose();
});

test('WsRegistry preserves fontSizeScale and applyFontSizeScales merges config scales', () => {
  const reg = new WsRegistry();
  reg.registerWritingSystems({
    getWritingSystems: () => ({
      ar: { font: 'Scheherazade New', direction: 'rtl', fontSizeScale: 1.2 },
      seh: { font: 'Andika' },
    }),
  });

  const base = reg.getOverrides('file:///doc.fw.md');
  assert.equal(base.ar.fontSizeScale, 1.2);

  const merged = applyFontSizeScales(base, {
    AR: 1.35,
    ta: 1.1,
    invalidZero: 0,
    invalidNeg: -1,
    invalidStr: '1.5',
  });
  assert.deepEqual(merged, {
    ar: { font: 'Scheherazade New', direction: 'rtl', fontSizeScale: 1.35 },
    seh: { font: 'Andika' },
    ta: { fontSizeScale: 1.1 },
  });
  reg.dispose();
});
