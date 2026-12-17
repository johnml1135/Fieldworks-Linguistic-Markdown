import assert from 'node:assert/strict';
import test from 'node:test';

import { EditorState, TextSelection } from 'prosemirror-state';
import {
  createWsResolver,
  diagnosticsPlugin,
  diagnosticsPluginKey,
  exampleNumbersPlugin,
  exitWritingSystem,
  fwmdSchema,
  getActiveWritingSystemFromState,
  getDiagnosticsAtPos,
  getExampleGroupNumber,
  getExampleNumber,
  insertGlossExample,
  parseFwmd,
  serializeFwmd,
  setDiagnosticsMeta,
  setWritingSystemsMeta,
  toggleWritingSystem,
  wsDecorationsPlugin,
  wsDecorationsPluginKey,
} from '@fwmd/editor';

function findTextOffset(doc, needle) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text) {
      const idx = node.text.indexOf(needle);
      if (idx >= 0) {
        found = pos + idx;
        return false;
      }
    }
    return true;
  });
  return found;
}

test('ws-resolve: front matter > host override > likely-script > script default, per property + fontSizeScale', () => {
  const meta = {
    fwmd: '1',
    vernacular: 'seh',
    analysis: 'en',
    'writing-systems': {
      SEH: { direction: 'ltr', name: 'Sena FM' },
    },
  };
  const hostWs = {
    seh: {
      name: 'Sena Host',
      font: 'Gentium Plus',
      direction: 'rtl',
      fontSizeScale: 1.25,
      keyboard: 'keyman:sena',
    },
    ar: {
      fontSizeScale: 1.35,
    },
  };

  const resolver = createWsResolver(meta, hostWs);
  const seh = resolver.resolve('seh');
  // Front matter wins for direction & name; host wins for font, fontSizeScale, keyboard
  assert.equal(seh.direction, 'ltr');
  assert.equal(seh.name, 'Sena FM');
  assert.equal(seh.font, 'Gentium Plus');
  assert.equal(seh.fontSizeScale, 1.25);
  assert.equal(seh.keyboard, 'keyman:sena');

  // Arabic resolves via langtags/script default + host fontSizeScale
  const ar = resolver.resolve('ar');
  assert.equal(ar.direction, 'rtl');
  assert.equal(ar.font, 'Scheherazade New');
  assert.equal(ar.fontSizeScale, 1.35);

  // Tamil resolves via likely-script -> Taml -> Noto Serif Tamil
  const ta = resolver.resolve('ta');
  assert.equal(ta.direction, 'ltr');
  assert.equal(ta.font, 'Noto Serif Tamil');

  // .v and .a resolve via meta.vernacular & meta.analysis, explicit dir beats all
  const viaV = resolver.resolveElement({ via: 'v', dir: 'rtl' });
  assert.equal(viaV.active?.lang, 'seh');
  assert.equal(viaV.active?.via, 'v');
  assert.equal(viaV.effectiveDir, 'rtl');

  const viaA = resolver.resolveElement({ via: 'a' });
  assert.equal(viaA.active?.lang, 'en');
  assert.equal(viaA.active?.via, 'a');
  assert.equal(viaA.effectiveDir, 'ltr');
});

test('commands & wsDecorationsPlugin: toggleWritingSystem, exitWritingSystem, insertGlossExample, active WS decoration', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    'See [ndapalita]{.v} and plain word.',
  ].join('\n');

  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = EditorState.create({
    schema: fwmdSchema,
    doc: parsed.doc,
    plugins: [
      wsDecorationsPlugin({
        initialHostWs: { seh: { font: 'Gentium Plus', fontSizeScale: 1.2 } },
      }),
    ],
  });

  // Base decoration on [ndapalita]{.v}
  const vPos = findTextOffset(state.doc, 'ndapalita');
  const pluginState0 = wsDecorationsPluginKey.getState(state);
  assert.ok(pluginState0);
  const vDecos = pluginState0.decorations.find(vPos, vPos + 1);
  assert.ok(vDecos.length >= 1);

  // Move caret inside [ndapalita]{.v} -> activeInfo & .fwmd-ws-active
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, vPos + 2)));
  const active1 = getActiveWritingSystemFromState(state);
  assert.equal(active1?.lang, 'seh');
  assert.equal(active1?.via, 'v');
  assert.equal(active1?.font, 'Gentium Plus');
  const activeDecos1 = wsDecorationsPluginKey
    .getState(state)
    .decorations.find(vPos, vPos + 9)
    .filter((d) => d.type?.attrs?.class?.includes('fwmd-ws-active'));
  assert.equal(activeDecos1.length, 1);

  // exitWritingSystem clears storedMarks so active WS becomes null
  let didExit = false;
  exitWritingSystem()(state, (tr) => {
    state = state.apply(tr);
    didExit = true;
  });
  assert.equal(didExit, true);
  assert.equal(getActiveWritingSystemFromState(state), null);

  // Select "plain" and toggleWritingSystem({ lang: 'ar' })
  const plainPos = findTextOffset(state.doc, 'plain');
  state = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, plainPos, plainPos + 'plain'.length)),
  );
  toggleWritingSystem({ lang: 'ar' })(state, (tr) => {
    state = state.apply(tr);
  });
  const ser1 = serializeFwmd(state.doc, parsed);
  assert.ok(ser1.markdown.includes('[plain]{lang=ar}'));

  // Toggle same again -> removes ws mark
  toggleWritingSystem({ lang: 'ar' })(state, (tr) => {
    state = state.apply(tr);
  });
  const ser2 = serializeFwmd(state.doc, parsed);
  assert.ok(ser2.markdown.includes('and plain word.'));

  // Update host WS via setWritingSystemsMeta
  state = state.apply(state.tr.setMeta(setWritingSystemsMeta, { seh: { font: 'Charis SIL' } }));
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, vPos + 2)));
  assert.equal(getActiveWritingSystemFromState(state)?.font, 'Charis SIL');

  // insertGlossExample inserts a valid gloss_block using front-matter defaults
  insertGlossExample()(state, (tr) => {
    state = state.apply(tr);
  });
  const ser3 = serializeFwmd(state.doc, parsed);
  assert.ok(ser3.markdown.includes('```{.gloss}\n\\tx-seh  word\n\\mb-seh  word\n\\ge-en   gloss'));
});

test('example-numbers plugin: numbers top-level (1), groups (2a)/(2b), skips invalid, renumbers on delete', () => {
  const src = [
    '```{.gloss #g1}',
    '\\tx-seh  mwana',
    "\\ft-en   'child'",
    '```',
    '',
    '```{.gloss #g-bad}',
    'not a valid gloss',
    '```',
    '',
    '::: {.example #grp}',
    '',
    '```{.gloss #g2a}',
    '\\tx-seh  bukhu',
    '```',
    '',
    '```{.gloss #g2b-bad}',
    '\\mb-seh  x',
    '```',
    '',
    '```{.gloss #g2b}',
    '\\tx-seh  izolo',
    '```',
    '',
    ':::',
    '',
    '::: {.example #grp-empty}',
    '',
    '```{.gloss #g-only-bad}',
    'bad',
    '```',
    '',
    ':::',
    '',
    '```{.gloss #g3}',
    '\\tx-seh  msika',
    '```',
  ].join('\n');

  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = EditorState.create({
    schema: fwmdSchema,
    doc: parsed.doc,
    plugins: [exampleNumbersPlugin()],
  });

  const glossPositions = [];
  const divPositions = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'gloss_block') glossPositions.push({ id: node.attrs.id, pos, node });
    if (node.type.name === 'fenced_div') divPositions.push({ id: node.attrs.id, pos, node });
  });

  const byId = Object.fromEntries(glossPositions.map((g) => [g.id, g.pos]));
  const divById = Object.fromEntries(divPositions.map((d) => [d.id, d.pos]));

  assert.equal(getExampleNumber(state, byId.g1), '(1)');
  assert.equal(getExampleNumber(state, byId['g-bad']), null);
  assert.equal(getExampleGroupNumber(state, divById.grp), '(2)');
  assert.equal(getExampleNumber(state, byId.g2a), '(2a)');
  assert.equal(getExampleNumber(state, byId['g2b-bad']), null);
  assert.equal(getExampleNumber(state, byId.g2b), '(2b)');
  assert.equal(getExampleGroupNumber(state, divById['grp-empty']), null);
  assert.equal(getExampleNumber(state, byId['g-only-bad']), null);
  assert.equal(getExampleNumber(state, byId.g3), '(3)');

  // Delete g1 -> grp becomes (1), g2a becomes (1a), g2b becomes (1b), g3 becomes (2)
  state = state.apply(state.tr.delete(byId.g1, byId.g1 + glossPositions[0].node.nodeSize));
  const afterPos = {};
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'gloss_block' && node.attrs.id) afterPos[node.attrs.id] = pos;
  });
  assert.equal(getExampleNumber(state, afterPos.g2a), '(1a)');
  assert.equal(getExampleNumber(state, afterPos.g2b), '(1b)');
  assert.equal(getExampleNumber(state, afterPos.g3), '(2)');
});

test('diagnostics plugin: maps MD offsets via SourceMap, tracks edits via tr.mapping, drops stale versions', () => {
  const src = [
    'First paragraph here.',
    '',
    'Second paragraph with [badtag]{lang=q q} and [word]{lang=xyz}.',
  ].join('\n');

  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = EditorState.create({
    schema: fwmdSchema,
    doc: parsed.doc,
    plugins: [diagnosticsPlugin()],
  });

  const mdFrom = src.indexOf('word');
  const mdTo = mdFrom + 'word'.length;

  state = state.apply(
    state.tr.setMeta(setDiagnosticsMeta, {
      version: 2,
      sourceMap: parsed.sourceMap,
      diagnostics: [
        {
          code: 'fwmd.ws.undeclared',
          severity: 'warning',
          message: 'Undeclared writing system xyz',
          from: mdFrom,
          to: mdTo,
        },
      ],
    }),
  );

  const initialPm = findTextOffset(state.doc, 'word');
  const found0 = getDiagnosticsAtPos(state, initialPm, initialPm + 4);
  assert.equal(found0.length, 1);
  assert.equal(found0[0].from, initialPm);
  assert.equal(found0[0].to, initialPm + 4);

  // Edit in First paragraph: insert 10 chars -> squiggle shifts forward by 10 via tr.mapping
  const editPos = findTextOffset(state.doc, 'paragraph');
  state = state.apply(state.tr.insertText('edited ', editPos, editPos));
  const shiftedPm = findTextOffset(state.doc, 'word');
  assert.equal(shiftedPm, initialPm + 7);
  const found1 = getDiagnosticsAtPos(state, shiftedPm, shiftedPm + 4);
  assert.equal(found1.length, 1);
  assert.equal(found1[0].from, shiftedPm);
  assert.equal(found1[0].to, shiftedPm + 4);

  // Stale version (1 < 2) must be dropped, keeping existing mapped diagnostics intact
  state = state.apply(
    state.tr.setMeta(setDiagnosticsMeta, {
      version: 1,
      sourceMap: parsed.sourceMap,
      diagnostics: [],
    }),
  );
  assert.equal(diagnosticsPluginKey.getState(state)?.version, 2);
  assert.equal(getDiagnosticsAtPos(state, shiftedPm, shiftedPm + 4).length, 1);
});
