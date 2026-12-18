import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { TextSelection } from 'prosemirror-state';
import {
  addColumnAfter,
  addRowAfter,
  buildMenuActions,
  createFwmdEditorState,
  currentSourcePlugin,
  currentSourcePluginKey,
  deleteTable,
  filterMenuActions,
  filterSlashItems,
  formatShortcut,
  fwmdSchema,
  getActiveBlockType,
  getActiveLinkAttrs,
  getActiveTopLevelBlock,
  getActiveWritingSystemFromState,
  getAvailableWritingSystems,
  getSlashItems,
  insertExampleGroup,
  insertHorizontalRule,
  insertLanguageSection,
  insertTable,
  isInTable,
  isMarkActive,
  isSlashMenuOpen,
  parseFwmd,
  removeLink,
  serializeFwmd,
  setCurrentSourceModeMeta,
  setHeading,
  setLink,
  setParagraph,
  slashMenuPlugin,
  toggleBlockquote,
  toggleBold,
  toggleBulletList,
  toggleCode,
  toggleCodeBlock,
  toggleItalic,
  toggleOrderedList,
  toggleStrike,
  wsDecorationsPluginKey,
} from '@fwmd/editor';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');
const styleDir = path.resolve(__dirname, '../style');

function applyCmd(state, cmd) {
  let next = state;
  const ok = cmd(state, (tr) => {
    next = state.apply(tr);
  });
  return { ok, state: next };
}

function collectTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('security & boundary: zero window.prompt/alert/confirm and zero vscode/node:*/react imports', () => {
  const files = collectTsFiles(srcDir);
  assert.ok(files.length >= 15);
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const rel = path.relative(srcDir, f);
    assert.equal(
      /\b(?:window\.)?(?:prompt|alert|confirm)\s*\(/.test(content),
      false,
      `Forbidden blocking dialog in ${rel}`,
    );
    assert.equal(
      /\bfrom\s+['"](?:vscode|node:[^'"]+|react)['"]/.test(content),
      false,
      `Forbidden import in ${rel}`,
    );
  }
});

test('block commands: headings, paragraph, blockquote, lists, code block, hr & serializeFwmd round-trip', () => {
  const parsed = parseFwmd('Hello world.');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)));
  assert.equal(getActiveBlockType(state), 'paragraph');

  // Heading 2 -> Paragraph
  state = applyCmd(state, setHeading(2)).state;
  assert.equal(getActiveBlockType(state), 'heading2');
  assert.equal(serializeFwmd(state.doc, parsed).markdown, '## Hello world.');

  state = applyCmd(state, setParagraph()).state;
  assert.equal(getActiveBlockType(state), 'paragraph');

  // Blockquote toggle on/off
  state = applyCmd(state, toggleBlockquote()).state;
  assert.equal(getActiveBlockType(state), 'blockquote');
  assert.equal(serializeFwmd(state.doc, parsed).markdown, '> Hello world.');
  state = applyCmd(state, toggleBlockquote()).state;
  assert.equal(getActiveBlockType(state), 'paragraph');

  // Bullet -> Ordered -> Unwrap
  state = applyCmd(state, toggleBulletList()).state;
  assert.equal(serializeFwmd(state.doc, parsed).markdown, '- Hello world.');
  state = applyCmd(state, toggleOrderedList()).state;
  assert.equal(serializeFwmd(state.doc, parsed).markdown, '1. Hello world.');
  state = applyCmd(state, toggleOrderedList()).state;
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Hello world.');

  // Code block toggle
  state = applyCmd(state, toggleCodeBlock()).state;
  assert.equal(getActiveBlockType(state), 'code_block');
  assert.equal(serializeFwmd(state.doc, parsed).markdown, '```\nHello world.\n```');
  state = applyCmd(state, toggleCodeBlock()).state;
  assert.equal(getActiveBlockType(state), 'paragraph');

  // Horizontal rule
  state = applyCmd(state, insertHorizontalRule()).state;
  const hrMd = serializeFwmd(state.doc, parsed).markdown;
  assert.ok(hrMd.includes('---'));
  const reHr = parseFwmd(hrMd);
  assert.equal(reHr.ok, true);
});

test('inline mark commands: bold, italic, strike, code, setLink, removeLink', () => {
  const parsed = parseFwmd('Click here today.');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  const from = 1 + 'Click '.length;
  const to = from + 'here'.length;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));

  state = applyCmd(state, toggleBold()).state;
  assert.equal(isMarkActive(state, fwmdSchema.marks.strong), true);

  state = applyCmd(state, toggleItalic()).state;
  assert.equal(isMarkActive(state, fwmdSchema.marks.em), true);

  state = applyCmd(state, toggleStrike()).state;
  assert.equal(isMarkActive(state, fwmdSchema.marks.strike), true);
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Click ***~~here~~*** today.');

  // Remove bold/italic/strike, apply code
  state = applyCmd(state, toggleBold()).state;
  state = applyCmd(state, toggleItalic()).state;
  state = applyCmd(state, toggleStrike()).state;
  state = applyCmd(state, toggleCode()).state;
  assert.equal(isMarkActive(state, fwmdSchema.marks.code), true);
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Click `here` today.');
  state = applyCmd(state, toggleCode()).state;

  // Link add, read, update, remove
  state = applyCmd(state, setLink('/lexicon/palit(2)')).state;
  assert.equal(isMarkActive(state, fwmdSchema.marks.link), true);
  assert.deepEqual(getActiveLinkAttrs(state), { href: '/lexicon/palit(2)' });
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Click [here](/lexicon/palit(2)) today.');

  // Collapse caret inside link and update href
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from + 2)));
  assert.deepEqual(getActiveLinkAttrs(state), { href: '/lexicon/palit(2)' });
  state = applyCmd(state, setLink('https://example.org')).state;
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Click [here](https://example.org) today.');

  // Remove link
  state = applyCmd(state, removeLink()).state;
  assert.equal(getActiveLinkAttrs(state), null);
  assert.equal(serializeFwmd(state.doc, parsed).markdown, 'Click here today.');
});

test('table commands: insertTable(3,3), isInTable, addRowAfter, addColumnAfter, deleteTable & valid pipe table', () => {
  const parsed = parseFwmd('');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  assert.equal(isInTable(state), false);

  state = applyCmd(state, insertTable(3, 3)).state;
  assert.equal(isInTable(state), true);
  // Caret starts in first header cell
  assert.equal(state.selection.$from.node(state.selection.$from.depth - 1).type.name, 'table_header');

  // Type into first cell, add row & col
  state = state.apply(state.tr.insertText('Form'));
  state = applyCmd(state, addRowAfter).state;
  state = applyCmd(state, addColumnAfter).state;

  const tableMd = serializeFwmd(state.doc, parsed).markdown;
  assert.ok(tableMd.includes('| Form |'));
  assert.ok(tableMd.includes('| --- | --- | --- | --- |'));
  const reparsed = parseFwmd(tableMd);
  assert.equal(reparsed.ok, true);
  if (reparsed.ok) {
    const tbl = reparsed.doc.child(0);
    assert.equal(tbl.type.name, 'table');
    assert.equal(tbl.childCount, 4); // 3 + 1 added row
    assert.equal(tbl.child(0).childCount, 4); // 3 + 1 added col
  }

  state = applyCmd(state, deleteTable).state;
  assert.equal(isInTable(state), false);
});

test('FWMD sections: insertExampleGroup & insertLanguageSection serialize cleanly with R-L0-2 blank lines', () => {
  const src = '---\nfwmd: 1\nvernacular: seh\nanalysis: en\n---\n\nIntro.';
  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)));

  // Insert language section (.v)
  state = applyCmd(state, insertLanguageSection({ via: 'v' })).state;
  state = state.apply(state.tr.insertText('Ndapalita.'));
  // Move back to Intro paragraph and insert example group
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)));
  state = applyCmd(state, insertExampleGroup()).state;

  const md = serializeFwmd(state.doc, parsed).markdown;
  assert.ok(md.includes('::: {.example}\n\n```{.gloss}\n\\tx-seh  word'));
  assert.ok(md.includes('\n\n:::\n\n::: {.v}\n\nNdapalita.\n\n:::'));

  const reparsed = parseFwmd(md);
  assert.equal(reparsed.ok, true);
});

test('getAvailableWritingSystems deduplicates case-insensitively and resolves defaults', () => {
  const meta = {
    fwmd: '1',
    vernacular: 'seh',
    analysis: 'en',
    'writing-systems': {
      SEH: { name: 'Sena', direction: 'ltr' },
      ar: { name: 'Arabic', direction: 'rtl' },
    },
  };
  const list = getAvailableWritingSystems(meta, {
    AR: { font: 'Amiri' },
    ta: { name: 'Tamil' },
  });

  assert.deepEqual(
    list.map((w) => w.tag),
    ['seh', 'en', 'ar', 'ta'],
  );
  assert.equal(list[0].via, 'v');
  assert.equal(list[0].name, 'Sena');
  assert.equal(list[1].via, 'a');
  assert.equal(list[2].direction, 'rtl');
  assert.equal(list[2].font, 'Amiri');
  assert.equal(list[3].name, 'Tamil');
  assert.equal(list[3].font, 'Noto Serif Tamil');
});

test('slash-items & slashMenuPlugin: filtering and trigger detection', () => {
  const src = '---\nfwmd: 1\nvernacular: seh\nanalysis: en\nwriting-systems:\n  ar: {name: Arabic}\n---\n\n';
  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  const items = getSlashItems(state);
  assert.ok(items.some((i) => i.id === 'gloss'));
  assert.ok(items.some((i) => i.id === 'example_group'));
  assert.ok(items.some((i) => i.id === 'table'));
  assert.ok(items.some((i) => i.id === 'section_v'));
  assert.ok(items.some((i) => i.id === 'section_lang_ar'));

  assert.deepEqual(
    filterSlashItems(items, 'gloss').map((i) => i.id),
    ['gloss'],
  );
  assert.ok(filterSlashItems(items, 'h2').some((i) => i.id === 'heading2'));
  assert.ok(filterSlashItems(items, 'arabic').some((i) => i.id === 'section_lang_ar'));

  // Slash trigger detection
  let slashState = createFwmdEditorState(parsed.doc);
  // Recreate with slashMenuPlugin enabled
  slashState = slashState.reconfigure({
    plugins: [...slashState.plugins, slashMenuPlugin({ isEditable: () => true })],
  });
  assert.equal(isSlashMenuOpen(slashState), false);
  const bodyPos = 2; // inside empty paragraph after front_matter (size 1)
  slashState = slashState.apply(slashState.tr.insertText('/glo', bodyPos, bodyPos));
  assert.equal(isSlashMenuOpen(slashState), true);
  slashState = slashState.apply(slashState.tr.insertText(' '));
  assert.equal(isSlashMenuOpen(slashState), false);
});

test('no \\XY or raw \\XY strings exist anywhere in packages/editor/src or style', () => {
  const files = [...collectTsFiles(srcDir), path.join(styleDir, 'fwmd-editor.css')];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const rel = path.relative(path.resolve(srcDir, '..'), f);
    assert.equal(content.includes('\\XY'), false, `Found forbidden \\XY in ${rel}`);
  }
});

test('buildMenuActions & filterMenuActions match table, gloss, source, bold, and Arabic', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: ta',
    'analysis: en',
    'writing-systems:',
    '  ar: {name: Arabic, direction: rtl}',
    '---',
    '',
    'Body paragraph.',
  ].join('\n');
  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  let chosenMode = 'rich';
  let formatToggles = 0;
  let metaToggles = 0;

  const actions = buildMenuActions({
    state,
    dispatch(tr) {
      state = state.apply(tr);
    },
    mode: 'rich',
    setMode(m) {
      chosenMode = m;
    },
    toggleFormatRow() {
      formatToggles++;
    },
    toggleMetaDrawer() {
      metaToggles++;
    },
  });

  assert.ok(filterMenuActions(actions, 'table').some((a) => a.id === 'ins-table'));
  assert.ok(filterMenuActions(actions, 'gloss').some((a) => a.id === 'ins-gloss'));
  assert.ok(filterMenuActions(actions, 'source').some((a) => a.id === 'view-source'));
  assert.ok(filterMenuActions(actions, 'bold').some((a) => a.id === 'fmt-bold'));
  assert.ok(filterMenuActions(actions, 'arabic').some((a) => a.id === 'ws-lang-ar'));
  assert.ok(filterMenuActions(actions, 'arabic').some((a) => a.id === 'ins-section-ar'));

  // Execute View: Source & toggleFormatRow & toggleMetaDrawer
  filterMenuActions(actions, 'full markdown source')[0].run();
  assert.equal(chosenMode, 'source');
  filterMenuActions(actions, 'formatting row')[0].run();
  assert.equal(formatToggles, 1);
  filterMenuActions(actions, 'metadata')[0].run();
  assert.equal(metaToggles, 1);
});

test('ws-decorations: non-empty selection spanning an entire .v or .a mark reports active WS', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: ta',
    'analysis: en',
    '---',
    '',
    'From [விலிருந்து]{.v} and [gloss]{.a} here.',
  ].join('\n');
  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  const fullText = state.doc.textContent;
  const vWord = 'விலிருந்து';
  const vIdx = fullText.indexOf(vWord);
  // Paragraph starts at pos 2 (after front_matter size 1 + paragraph open 1)
  const pmVFrom = 2 + vIdx;
  const pmVTo = pmVFrom + vWord.length;

  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pmVFrom, pmVTo)));
  const activeV = getActiveWritingSystemFromState(state);
  assert.equal(activeV?.via, 'v');
  assert.equal(activeV?.lang, 'ta');

  const aWord = 'gloss';
  const aIdx = fullText.indexOf(aWord);
  const pmAFrom = 2 + aIdx;
  const pmATo = pmAFrom + aWord.length;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pmAFrom, pmATo)));
  const activeA = getActiveWritingSystemFromState(state);
  assert.equal(activeA?.via, 'a');
  assert.equal(activeA?.lang, 'en');

  // Mixed selection ("From விலிருந்து") must not highlight .v
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, pmVTo)));
  assert.equal(getActiveWritingSystemFromState(state), null);
});

test('current-source plugin: getActiveTopLevelBlock skips front_matter and tracks mode switches', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: ta',
    '---',
    '',
    'First block.',
    '',
    'Second block.',
  ].join('\n');
  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  let state = createFwmdEditorState(parsed.doc);
  state = state.reconfigure({
    plugins: [
      ...state.plugins,
      currentSourcePlugin({
        initialMode: 'rich',
        isEditable: () => true,
        getSerialized: () => parsed,
      }),
    ],
  });

  // In rich mode, activeBlock is null
  assert.equal(currentSourcePluginKey.getState(state)?.mode, 'rich');
  assert.equal(currentSourcePluginKey.getState(state)?.activeBlock, null);

  // Move caret into Second block and switch to 'current' mode
  const secondPos = 1 + state.doc.child(1).nodeSize + 2;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, secondPos)));
  state = state.apply(state.tr.setMeta(setCurrentSourceModeMeta, 'current'));

  const ps = currentSourcePluginKey.getState(state);
  assert.equal(ps?.mode, 'current');
  assert.equal(ps?.activeBlock?.index, 2);
  assert.equal(ps?.activeBlock?.node.textContent, 'Second block.');
  assert.equal(getActiveTopLevelBlock(state)?.index, 2);

  // Switch back to 'rich' -> clears activeBlock
  state = state.apply(state.tr.setMeta(setCurrentSourceModeMeta, 'rich'));
  assert.equal(currentSourcePluginKey.getState(state)?.activeBlock, null);
});

test('formatShortcut formats Mod safely without navigator in headless Node', () => {
  assert.equal(formatShortcut('Mod+B'), 'Ctrl+B');
  assert.equal(formatShortcut('Mod+Shift+G'), 'Ctrl+Shift+G');
});

test('fenced_div decorations emit semantic Option B classes and data-fwmd-label', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: ta',
    'writing-systems:',
    '  ta: {name: Tamil, direction: ltr}',
    '  ar: {name: Arabic, direction: rtl}',
    '---',
    '',
    '::: {lang=ta}',
    '',
    'Tamil section.',
    '',
    ':::',
    '',
    '::: {lang=ar dir=rtl}',
    '',
    'Arabic section.',
    '',
    ':::',
    '',
    '::: {field=title}',
    '',
    'Entry Title',
    '',
    ':::',
    '',
    '::: {field=description}',
    '',
    ':::',
    '',
    '::: {.example #ex-grp}',
    '',
    '```{.gloss}',
    '\\tx-ta  word',
    '```',
    '',
    ':::',
  ].join('\n');

  const parsed = parseFwmd(src);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const state = createFwmdEditorState(parsed.doc);
  const decos = wsDecorationsPluginKey.getState(state).decorations;

  const divAttrs = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'fenced_div') {
      const matched = decos
        .find(pos, pos + node.nodeSize)
        .filter((d) => d.from === pos && d.to === pos + node.nodeSize);
      assert.equal(matched.length, 1);
      divAttrs.push(matched[0].type.attrs);
    }
  });

  assert.equal(divAttrs.length, 5);

  // Tamil lang div
  assert.ok(divAttrs[0].class.includes('fwmd-div-lang'));
  assert.equal(divAttrs[0].class.includes('is-rtl'), false);
  assert.equal(divAttrs[0]['data-fwmd-label'], 'TAMIL · TA');

  // Arabic RTL div
  assert.ok(divAttrs[1].class.includes('fwmd-div-lang'));
  assert.ok(divAttrs[1].class.includes('is-rtl'));
  assert.equal(divAttrs[1]['data-fwmd-label'], 'ARABIC · AR · RTL');

  // field=title
  assert.ok(divAttrs[2].class.includes('fwmd-div-field'));
  assert.ok(divAttrs[2].class.includes('fwmd-div-field-title'));
  assert.equal(divAttrs[2].class.includes('fwmd-div-empty'), false);
  assert.equal(divAttrs[2]['data-fwmd-label'], 'title');

  // empty field=description
  assert.ok(divAttrs[3].class.includes('fwmd-div-field'));
  assert.ok(divAttrs[3].class.includes('fwmd-div-empty'));
  assert.equal(divAttrs[3]['data-fwmd-label'], 'description');
  assert.equal(divAttrs[3]['data-fwmd-placeholder'], 'Add a description…');

  // .example group has no label
  assert.ok(divAttrs[4].class.includes('fwmd-div-example'));
  assert.equal(divAttrs[4]['data-fwmd-label'], undefined);
});

test('current-source plugin: same-length edits produce distinct widget keys and expose destroy hook', () => {
  const src1 = '---\nfwmd: 1\n---\n\nfoo';
  const parsed1 = parseFwmd(src1);
  assert.equal(parsed1.ok, true);
  if (!parsed1.ok) return;

  let activeSerialized = parsed1;
  const plugin = currentSourcePlugin({
    initialMode: 'current',
    isEditable: () => true,
    getSerialized: () => activeSerialized,
  });

  let state = createFwmdEditorState(parsed1.doc);
  state = state.reconfigure({ plugins: [...state.plugins, plugin] });
  const decos1 = plugin.props.decorations.call(plugin, state);
  const w1 = decos1.find().find((d) => d.spec?.key);
  assert.ok(w1, 'expected widget decoration for foo');
  assert.equal(typeof w1.type.spec.destroy, 'function', 'widget must wire destroy callback');

  // Same-length replacement 'foo' -> 'bar'
  const src2 = '---\nfwmd: 1\n---\n\nbar';
  const parsed2 = parseFwmd(src2);
  assert.equal(parsed2.ok, true);
  if (!parsed2.ok) return;

  const pPos = 1; // after front_matter (nodeSize 1)
  const tr = state.tr.replaceWith(
    pPos,
    pPos + state.doc.child(1).nodeSize,
    parsed2.doc.child(1),
  );
  activeSerialized = parsed2;
  state = state.apply(tr);
  const decos2 = plugin.props.decorations.call(plugin, state);
  const w2 = decos2.find().find((d) => d.spec?.key);
  assert.ok(w2, 'expected widget decoration for bar');
  assert.notEqual(w1.spec.key, w2.spec.key, 'same-length edits must produce distinct widget keys');
});
