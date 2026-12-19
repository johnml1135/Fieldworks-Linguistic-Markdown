import assert from 'node:assert/strict';
import test from 'node:test';

import { TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import {
  createFwmdEditorState,
  isSlashMenuOpen,
  parseFwmd,
  slashMenuPluginKey,
} from '../dist/index.js';
import { FLOATING_SELECTORS, makePasteEvent, mountTestEditor } from './_dom-harness.mjs';

function findNodePos(doc, predicate) {
  let found = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (predicate(node, pos)) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

// ============================================================================
// 1. Alt+/ Menu Search (menu-search.ts)
// ============================================================================

test('menu-search: opens from Rich/Current/Menus, filters, wraps arrows, executes actions & LinkPopover focus, Escape/read-only', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: ar',
    'analysis: en',
    'writing-systems:',
    '  ar:',
    '    name: Arabic',
    '---',
    '',
    'Alpha beta gamma.',
  ].join('\n');
  const h = mountTestEditor(src);
  try {
    const pop = h.document.querySelector('.fwmd-menu-search-popover');
    const input = h.document.querySelector('.fwmd-menu-search-input');
    const list = h.document.querySelector('.fwmd-menu-search-list');
    const getTitles = () =>
      [...list.querySelectorAll('.fwmd-menu-search-item .fwmd-menu-search-title')].map(
        (el) => el.textContent,
      );
    const getSelectedIndex = () =>
      [...list.querySelectorAll('.fwmd-menu-search-item')].findIndex((el) =>
        el.classList.contains('is-selected'),
      );

    assert.ok(pop);
    assert.equal(pop.hidden, true);

    // 1. Open via Alt+/ in Rich mode & Escape closes without mutating
    h.setCursorAt('Alpha', 0);
    h.pressKey(h.pmEl(), '/', { altKey: true });
    assert.equal(pop.hidden, false);
    assert.equal(h.document.activeElement, input);
    h.pressKey(input, 'Escape');
    assert.equal(pop.hidden, true);
    assert.equal(h.editor.getText(), src);

    // 2. Open via clicking Menus toolbar button
    h.clickToolbar('Search menus');
    assert.equal(pop.hidden, false);
    assert.equal(h.document.activeElement, input);
    h.pressKey(input, 'Escape');
    assert.equal(pop.hidden, true);

    // 3. Open via Alt+/ from inside Current mode textarea
    h.clickMode('Current');
    assert.equal(h.editor.getMode(), 'current');
    const curTextarea = h.container.querySelector('.fwmd-current-source-input');
    assert.ok(curTextarea);
    curTextarea.focus();
    h.pressKey(curTextarea, '/', { altKey: true });
    assert.equal(pop.hidden, false);
    assert.equal(h.document.activeElement, input);
    h.pressKey(input, 'Escape');
    assert.equal(pop.hidden, true);
    h.clickMode('Rich');

    // 4. Filter queries
    h.pressKey(h.pmEl(), '/', { altKey: true });
    const queries = [
      ['table', (titles) => titles.some((t) => t.includes('Insert 3×3 table'))],
      ['gloss', (titles) => titles.some((t) => t.includes('Insert interlinear gloss'))],
      ['bold', (titles) => titles.includes('Bold')],
      ['source', (titles) => titles.some((t) => t.includes('Full Markdown source'))],
      ['link', (titles) => titles.includes('Link')],
      ['arabic', (titles) => titles.some((t) => /Arabic \(ar\)/i.test(t))],
    ];
    for (const [q, check] of queries) {
      h.typeIn(input, q);
      const titles = getTitles();
      assert.ok(check(titles), `Expected query "${q}" to match in [${titles.join(', ')}]`);
    }

    // Empty state
    h.typeIn(input, 'zzzz-no-match');
    assert.equal(getTitles().length, 0);
    assert.equal(list.querySelector('.fwmd-menu-search-empty')?.textContent, 'No matching actions');
    h.pressKey(input, 'ArrowDown');
    h.pressKey(input, 'ArrowUp');
    h.pressKey(input, 'Enter');
    assert.equal(pop.hidden, false);

    // ArrowDown / ArrowUp wrap-around
    h.typeIn(input, 'heading');
    const count = getTitles().length;
    assert.ok(count >= 4);
    assert.equal(getSelectedIndex(), 0);
    h.pressKey(input, 'ArrowUp');
    assert.equal(getSelectedIndex(), count - 1);
    h.pressKey(input, 'ArrowDown');
    assert.equal(getSelectedIndex(), 0);
    h.pressKey(input, 'ArrowDown');
    assert.equal(getSelectedIndex(), 1);
    h.pressKey(input, 'Escape');
    assert.equal(pop.hidden, true);

    // Execute Bold on selected word via Enter
    h.selectText('beta');
    h.pressKey(h.pmEl(), '/', { altKey: true });
    h.typeIn(input, 'bold');
    h.pressKey(input, 'Enter');
    assert.equal(pop.hidden, true);
    assert.ok(h.editor.getText().includes('**beta**'));

    // Execute Insert link when Aa row is collapsed -> LinkPopover opens AND retains focus on <input>
    const formatRow = h.container.querySelector('.fwmd-toolbar-format-row');
    assert.equal(formatRow.hidden, true, 'Aa format row must start collapsed');
    h.selectText('gamma');
    h.pressKey(h.pmEl(), '/', { altKey: true });
    h.typeIn(input, 'link');
    h.pressKey(input, 'Enter');
    assert.equal(pop.hidden, true);
    const linkPop = h.document.querySelector('.fwmd-link-popover');
    const linkInput = h.document.querySelector('.fwmd-link-input');
    assert.ok(linkPop, 'LinkPopover must open');
    assert.ok(linkInput, 'LinkPopover input must exist');
    assert.equal(h.document.activeElement, linkInput, 'LinkPopover input must retain focus');
    h.typeIn(linkInput, 'https://example.org');
    h.pressKey(linkInput, 'Enter');
    assert.equal(h.document.querySelector('.fwmd-link-popover'), null);
    assert.ok(h.editor.getText().includes('[gamma](https://example.org)'));

    // Execute Insert table via Enter
    h.setCursorAt('Alpha', 0);
    h.pressKey(h.pmEl(), '/', { altKey: true });
    h.typeIn(input, 'table');
    h.pressKey(input, 'Enter');
    assert.ok(h.editor.getText().includes('| --- | --- | --- |'));

    // Read-only blocks Alt+/
    h.editor.setEditable(false);
    h.pressKey(h.pmEl(), '/', { altKey: true });
    assert.equal(pop.hidden, true);
    h.editor.setEditable(true);

    // Execute View: Full Markdown source via Enter
    h.pressKey(h.pmEl(), '/', { altKey: true });
    h.typeIn(input, 'source');
    h.pressKey(input, 'Enter');
    assert.equal(h.editor.getMode(), 'source');
    h.clickMode('Rich');
    h.assertValidMarkdown('menu-search');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }
});

// ============================================================================
// 2. / Slash Menu (slash-menu.ts)
// ============================================================================

test('slash-menu: triggers at empty start & after whitespace, ignores mid-word/code_block/readonly, navigates & executes', () => {
  const h = mountTestEditor('');
  try {
    h.editor.destroy();
    const hostEl = h.document.createElement('div');
    h.document.body.appendChild(hostEl);

    let editable = true;
    const initialDoc = parseFwmd('').doc;
    const view = new EditorView(hostEl, {
      state: createFwmdEditorState(initialDoc, {
        withUiPlugins: true,
        toolbar: 'none',
        isEditable: () => editable,
      }),
      editable: () => editable,
    });

    const slashEl = () => h.document.querySelector('.fwmd-slash-menu');
    const getItems = () => [...(slashEl()?.querySelectorAll('.fwmd-slash-item') ?? [])];

    // 1. Trigger at start of empty block by typing '/'
    view.dispatch(view.state.tr.insertText('/'));
    assert.equal(isSlashMenuOpen(view.state), true);
    assert.equal(slashEl().hidden, false);
    assert.ok(getItems().length >= 8);

    // Filter by typing 'gl' -> Interlinear gloss
    view.dispatch(view.state.tr.insertText('gl'));
    assert.equal(slashMenuPluginKey.getState(view.state)?.query, 'gl');
    assert.equal(getItems().length, 1);
    assert.equal(
      getItems()[0].querySelector('.fwmd-slash-title')?.textContent,
      'Interlinear gloss',
    );

    // Empty query result
    view.dispatch(view.state.tr.insertText('zzzz'));
    assert.equal(getItems().length, 0);
    assert.equal(
      slashEl().querySelector('.fwmd-slash-empty')?.textContent,
      'No matching commands',
    );

    // Backspace back to '/' and test ArrowDown / ArrowUp wrap-around + Enter execution
    view.dispatch(view.state.tr.delete(view.state.selection.from - 6, view.state.selection.from));
    assert.equal(slashMenuPluginKey.getState(view.state)?.query, '');
    const total = getItems().length;
    assert.equal(slashMenuPluginKey.getState(view.state)?.selectedIndex, 0);
    h.pressKey(view.dom, 'ArrowUp');
    assert.equal(slashMenuPluginKey.getState(view.state)?.selectedIndex, total - 1);
    assert.equal(getItems()[total - 1].getAttribute('aria-selected'), 'true');
    h.pressKey(view.dom, 'ArrowDown');
    assert.equal(slashMenuPluginKey.getState(view.state)?.selectedIndex, 0);

    // Filter to 'table' and press Enter -> deletes '/table' and inserts table
    view.dispatch(view.state.tr.insertText('table'));
    assert.equal(getItems()[0].querySelector('.fwmd-slash-title')?.textContent, 'Table');
    h.pressKey(view.dom, 'Enter');
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);
    assert.ok(findNodePos(view.state.doc, (n) => n.type.name === 'table'));

    // 2. Trigger after whitespace & Escape dismissal
    const para = view.state.schema.nodes.paragraph.create(null, view.state.schema.text('Hello /'));
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, para));
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)),
    );
    assert.equal(isSlashMenuOpen(view.state), true);
    assert.equal(slashEl().hidden, false);

    h.pressKey(view.dom, 'Escape');
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);
    assert.ok(view.state.doc.textContent.includes('Hello /'));

    // 3. Does NOT trigger mid-word ('foo/')
    const p2 = view.state.schema.nodes.paragraph.create(null, view.state.schema.text('foo/'));
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, p2));
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)),
    );
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    // 4. Does NOT trigger inside code_block
    const cb = view.state.schema.nodes.code_block.create(
      { info: 'js', fence: '```' },
      view.state.schema.text('/table'),
    );
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, cb));
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)),
    );
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    // 4b. Does NOT trigger inside inline code mark (`/`), and blur dismisses open menu
    const codeMark = view.state.schema.marks.code.create();
    const pCode = view.state.schema.nodes.paragraph.create(
      null,
      view.state.schema.text('/', [codeMark]),
    );
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, pCode));
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)),
    );
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    // 5. Does NOT trigger when read-only
    const p3 = view.state.schema.nodes.paragraph.create(null, view.state.schema.text('/'));
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, p3));
    const roPos = view.state.doc.content.size - 1;
    editable = false;
    view.setProps({ editable: () => false });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, roPos)));
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    // Re-enable editable -> opens, mousedown outside dismisses, click item executes
    editable = true;
    view.setProps({ editable: () => true });
    view.dispatch(view.state.tr.insertText('/h1', roPos - 1, roPos));
    assert.equal(isSlashMenuOpen(view.state), true);
    h.document.body.dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    // Blur dismisses open menu
    view.dispatch(view.state.tr.insertText(' /', view.state.selection.from));
    assert.equal(isSlashMenuOpen(view.state), true);
    view.dom.dispatchEvent(new h.window.FocusEvent('blur'));
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.equal(slashEl().hidden, true);

    view.dispatch(view.state.tr.insertText(' ', view.state.selection.from));
    view.dispatch(view.state.tr.insertText('/h2', view.state.selection.from));
    assert.equal(isSlashMenuOpen(view.state), true);
    h.clickButton(getItems()[0]);
    assert.equal(isSlashMenuOpen(view.state), false);
    assert.ok(findNodePos(view.state.doc, (n) => n.type.name === 'heading' && n.attrs.level === 2));

    view.destroy();
    hostEl.remove();
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }
});

// ============================================================================
// 3. Full 3-way Mode Transition Matrix (Rich <-> Current <-> Source)
// ============================================================================

test('modes: 3-way transition matrix across 11 block/inline contexts', () => {
  const docSrc = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    '## Section Heading',
    '',
    'Plain paragraph with [ndapalita]{.v} and [meaning]{.a}.',
    '',
    '```{.gloss #g1}',
    '\\tx-seh  mwana',
    '\\mb-seh  mwana',
    '\\ge-en   child',
    "\\ft-en   'child'",
    '```',
    '',
    '| ColA | ColB |',
    '| --- | --- |',
    '| Cell1 | Cell2 |',
    '',
    '::: {lang=ar}',
    '',
    'Arabic fenced div text.',
    '',
    ':::',
    '',
    '- Bullet item one',
    '',
    '> Blockquote line.',
  ].join('\n');

  const h = mountTestEditor(docSrc);
  try {
    const targets = [
      { name: 'heading', needle: 'Section Heading', expectCurrent: '## Section Heading' },
      { name: 'paragraph', needle: 'Plain paragraph', expectCurrent: 'Plain paragraph' },
      { name: '.v span', needle: 'ndapalita', expectCurrent: '[ndapalita]{.v}' },
      { name: '.a span', needle: 'meaning', expectCurrent: '[meaning]{.a}' },
      { name: 'front_matter fallback', needle: 'vernacular: seh', expectCurrent: '## Section Heading' },
      { name: 'gloss_block', needle: 'mwana', expectCurrent: '\\tx-seh  mwana' },
      { name: 'table cell', needle: 'Cell1', expectCurrent: '| ColA | ColB |' },
      { name: 'fenced_div', needle: 'Arabic fenced div', expectCurrent: '::: {lang=ar}' },
      { name: 'bullet_list', needle: 'Bullet item', expectCurrent: '- Bullet item one' },
      { name: 'blockquote', needle: 'Blockquote line', expectCurrent: '> Blockquote line.' },
    ];

    const verifyCurrentTextarea = (expectedSnippet, ctx) => {
      const ta = h.container.querySelector('.fwmd-current-source-input');
      assert.ok(ta, `Current textarea missing for ${ctx}`);
      assert.ok(
        ta.value.includes(expectedSnippet),
        `Expected Current textarea for ${ctx} to include "${expectedSnippet}", got:\n${ta.value}`,
      );
    };

    for (const t of targets) {
      // Rich -> Current -> Rich
      h.setCursorAt(t.needle, 1);
      h.clickMode('Current');
      assert.equal(h.editor.getMode(), 'current', t.name);
      verifyCurrentTextarea(t.expectCurrent, `${t.name} R->C`);
      h.clickMode('Rich');
      assert.equal(h.editor.getMode(), 'rich', t.name);

      // Rich -> Source -> Current -> Rich on 3 representative non-empty contexts (+ empty = 4 total)
      if (t.name === 'heading' || t.name === 'gloss_block' || t.name === 'fenced_div') {
        h.setCursorAt(t.needle, 1);
        h.clickMode('Source');
        assert.equal(h.editor.getMode(), 'source', t.name);
        assert.ok(h.container.querySelector('.fwmd-full-source'), t.name);
        h.clickMode('Current');
        assert.equal(h.editor.getMode(), 'current', t.name);
        assert.ok(h.container.querySelector('.fwmd-current-source-input'), t.name);
        h.clickMode('Rich');
        assert.equal(h.editor.getMode(), 'rich', t.name);
      }
    }

    h.assertValidMarkdown('3-way matrix');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }

  // 11. Empty paragraph: Rich <-> Current <-> Rich + Rich -> Source -> Current -> Rich
  const hEmpty = mountTestEditor('');
  try {
    hEmpty.clickMode('Current');
    assert.equal(hEmpty.editor.getMode(), 'current');
    assert.equal(hEmpty.container.querySelector('.fwmd-current-source-input')?.value, '');
    hEmpty.clickMode('Rich');
    assert.equal(hEmpty.editor.getMode(), 'rich');

    hEmpty.clickMode('Source');
    assert.equal(hEmpty.editor.getMode(), 'source');
    assert.ok(hEmpty.container.querySelector('.fwmd-full-source'));
    hEmpty.clickMode('Current');
    assert.equal(hEmpty.editor.getMode(), 'current');
    hEmpty.clickMode('Rich');
    assert.equal(hEmpty.editor.getMode(), 'rich');
    assert.deepEqual(hEmpty.uncaughtErrors, []);
  } finally {
    hEmpty.destroy();
  }
});

test('modes: Current editing edge cases (split, transform, same-length+undo, Escape/Ctrl+Enter, sync getText, merge conflict)', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  let h;
  try {
    h = mountTestEditor('Initial cat text.');
    const curTa = () => h.container.querySelector('.fwmd-current-source-input');
    const curErr = () => h.container.querySelector('.fwmd-current-source-error');

    // 1. Split 1 paragraph into 2 paragraphs via \n\n and switch to Rich
    h.clickMode('Current');
    h.typeIn(curTa(), 'First part.\n\nSecond part.');
    h.clickMode('Rich');
    assert.equal(h.editor.getMode(), 'rich');
    assert.equal(h.editor.getText(), 'First part.\n\nSecond part.');

    // 2. Transform paragraph -> heading -> bullet list -> table -> gloss block
    h.setCursorAt('First part', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), '### New');
    h.clickMode('Rich');
    assert.ok(h.pmEl().querySelector('h3'));
    assert.ok(h.editor.getText().includes('### New'));

    h.setCursorAt('New', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), '- Item 1\n- Item 2');
    h.clickMode('Rich');
    assert.equal(h.pmEl().querySelectorAll('ul li').length, 2);

    h.setCursorAt('Item 1', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), '| H1 | H2 |\n| --- | --- |\n| V1 | V2 |');
    h.clickMode('Rich');
    assert.ok(h.pmEl().querySelector('table'));

    h.setCursorAt('V1', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), '```{.gloss}\n\\tx  w1\n\\ge  g1\n```');
    h.clickMode('Rich');
    assert.ok(h.pmEl().querySelector('.fwmd-gloss'));

    // 3. Same-length edit (cat -> dog) + Undo + re-edit (dog -> cat)
    h.setCursorAt('Second part', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), 'cat');
    h.pressKey(curTa(), 'Escape');
    assert.equal(h.editor.getMode(), 'rich');
    assert.ok(h.editor.getText().endsWith('cat'));

    t.mock.timers.tick(600);
    h.setCursorAt('cat', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), 'dog');
    h.pressKey(curTa(), 'Enter', { ctrlKey: true });
    assert.equal(h.editor.getMode(), 'rich');
    assert.ok(h.editor.getText().endsWith('dog'));

    h.clickToolbar('Undo');
    assert.ok(h.editor.getText().endsWith('cat'));

    h.setCursorAt('cat', 0);
    h.clickMode('Current');
    assert.equal(curTa().value, 'cat');
    h.typeIn(curTa(), 'dog');
    h.clickMode('Rich');
    assert.ok(h.editor.getText().endsWith('dog'));

    h.setCursorAt('dog', 0);
    h.clickMode('Current');
    assert.equal(curTa().value, 'dog');
    h.typeIn(curTa(), 'cat');
    h.clickMode('Rich');
    assert.ok(h.editor.getText().endsWith('cat'));

    // 4. editor.getText() while actively typing in Current flushes live edit synchronously
    h.setCursorAt('cat', 0);
    h.clickMode('Current');
    h.typeIn(curTa(), 'live flushed');
    assert.ok(h.editor.getText().endsWith('live flushed'));
    assert.equal(h.editor.getMode(), 'current');

    // 5. Typing invalid merge conflict keeps error visible and stays in Current
    h.typeIn(curTa(), '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> c');
    h.clickMode('Source');
    assert.equal(h.editor.getMode(), 'current');
    assert.equal(curErr().hidden, false);

    h.typeIn(curTa(), 'recovered');
    h.pressKey(curTa(), 'Escape');
    assert.equal(h.editor.getMode(), 'rich');
    assert.ok(h.editor.getText().endsWith('recovered'));
    h.assertValidMarkdown('current edge cases');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    t.mock.timers.reset();
    h?.destroy();
  }
});

test('modes: Current mode clearing a block completely keeps error visible and stays in Current', () => {
  const h = mountTestEditor('Non-empty block.');
  try {
    h.clickMode('Current');
    const curTa = h.container.querySelector('.fwmd-current-source-input');
    const curErr = h.container.querySelector('.fwmd-current-source-error');
    h.typeIn(curTa, '');
    h.clickMode('Rich');
    assert.equal(h.editor.getMode(), 'current');
    assert.equal(curErr.hidden, false);
  } finally {
    h.destroy();
  }
});

test('modes: Source immediate switch before 150ms debounce emits onChange + nativeSource commits Current first', () => {
  const h = mountTestEditor('Before edit.');
  try {
    h.clickMode('Source');
    assert.equal(h.editor.getMode(), 'source');
    const srcTa = h.container.querySelector('.fwmd-full-source');
    assert.ok(srcTa);

    const beforeCount = h.changes.length;
    h.typeIn(srcTa, '# Immediate Heading\n\nUpdated body.');
    h.clickMode('Rich');
    assert.equal(h.editor.getMode(), 'rich');
    assert.ok(h.changes.length > beforeCount, 'onChange must fire synchronously on Source->Rich');
    assert.equal(h.changes.at(-1).text, '# Immediate Heading\n\nUpdated body.');
    assert.equal(h.editor.getText(), '# Immediate Heading\n\nUpdated body.');
    assert.equal(h.pmEl().querySelector('h1')?.textContent, 'Immediate Heading');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }

  const hNative = mountTestEditor('Native source test.', { nativeSource: true });
  try {
    hNative.clickMode('Current');
    assert.equal(hNative.editor.getMode(), 'current');
    const curTa = hNative.container.querySelector('.fwmd-current-source-input');
    hNative.typeIn(curTa, 'Committed before native source.');
    hNative.clickMode('Source');
    assert.equal(hNative.nativeSourceCalls, 1);
    assert.equal(hNative.editor.getMode(), 'current');
    assert.equal(hNative.editor.getText(), 'Committed before native source.');
    assert.deepEqual(hNative.uncaughtErrors, []);
  } finally {
    hNative.destroy();
  }
});

// ============================================================================
// 4. FLEx GlossNodeView interactive DOM editing (gloss-nodeview.ts)
// ============================================================================

test('gloss-nodeview: cell editing, paste cleaning, blank restore, Source<->Grid toggle, and read-only', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    '```{.gloss #g1}',
    '\\tx-seh  mwana',
    '\\mb-seh  mw-ana',
    '\\ge-en   CL1-child',
    '\\ps-en   n-n',
    "\\ft-en   'a child'",
    '```',
  ].join('\n');

  const h = mountTestEditor(src);
  try {
    const glossEl = h.pmEl().querySelector('.fwmd-gloss');
    assert.ok(glossEl);

    const txCell = () => glossEl.querySelector('.fwmd-flex-tx .fwmd-flex-cell-input');
    const mbCell = () => glossEl.querySelector('.fwmd-flex-mb .fwmd-flex-cell-input');
    const geCell = () => glossEl.querySelector('.fwmd-flex-ge .fwmd-flex-cell-input');
    const psCell = () => glossEl.querySelector('.fwmd-flex-ps .fwmd-flex-cell-input');
    const ftCell = () => glossEl.querySelector('.fwmd-flex-free-val');
    const toggleBtn = () => glossEl.querySelector('.fwmd-gloss-raw-toggle');

    const editCell = (el, val) => {
      el.focus();
      el.textContent = val;
      el.dispatchEvent(new h.window.Event('input', { bubbles: true }));
      el.dispatchEvent(new h.window.Event('blur', { bubbles: true }));
    };

    editCell(txCell(), 'nyumba');
    editCell(mbCell(), 'ny-umba');
    editCell(geCell(), 'CL9-house');
    editCell(psCell(), 'pre-n');
    editCell(ftCell(), "'a house'");

    const md = h.editor.getText();
    assert.ok(md.includes('nyumba'));
    assert.ok(md.includes('ny-umba'));
    assert.ok(md.includes('CL9-house'));
    assert.ok(md.includes('pre-n'));
    assert.ok(md.includes("'a house'"));
    h.assertValidMarkdown('gloss cell edits');

    // Paste with \n and spaces into \tx/\mb vs \ft
    txCell().focus();
    txCell().textContent = '';
    txCell().dispatchEvent(makePasteEvent(h.window, 'ka\n la '));
    assert.equal(txCell().textContent, 'kala');

    mbCell().focus();
    mbCell().textContent = '';
    mbCell().dispatchEvent(makePasteEvent(h.window, 'ka-\n la '));
    assert.equal(mbCell().textContent, 'ka-la');

    ftCell().focus();
    ftCell().textContent = '';
    ftCell().dispatchEvent(makePasteEvent(h.window, "'the\nhouse'"));
    assert.equal(ftCell().textContent, "'the house'");

    // Blank out tx / mb on blur -> restores previous non-empty value
    txCell().focus();
    txCell().textContent = '   ';
    txCell().dispatchEvent(new h.window.Event('input', { bubbles: true }));
    txCell().dispatchEvent(new h.window.Event('blur', { bubbles: true }));
    assert.equal(txCell().textContent, 'kala');

    mbCell().focus();
    mbCell().textContent = '';
    mbCell().dispatchEvent(new h.window.Event('input', { bubbles: true }));
    mbCell().dispatchEvent(new h.window.Event('blur', { bubbles: true }));
    assert.equal(mbCell().textContent, 'ka-la');
    h.assertValidMarkdown('gloss blank restore');

    // Click Source <-> Grid toggle on gloss block
    assert.equal(toggleBtn().textContent, 'Source');
    h.clickButton(toggleBtn());
    assert.equal(toggleBtn().textContent, 'Grid');
    const rawTa = glossEl.querySelector('.fwmd-gloss-raw');
    assert.ok(rawTa);
    h.typeIn(
      rawTa,
      ['\\tx-seh  bukhu', '\\mb-seh  bukhu', '\\ge-en   book', '\\ps-en   n', "\\ft-en   'book'"].join(
        '\n',
      ),
    );
    h.clickButton(toggleBtn());
    assert.equal(toggleBtn().textContent, 'Source');
    assert.equal(txCell().textContent, 'bukhu');
    assert.equal(geCell().textContent, 'book');
    assert.ok(h.editor.getText().includes('\\tx-seh  bukhu'));

    // Read-only disables contentEditable and hides Source toggle button
    h.editor.setEditable(false);
    assert.equal(toggleBtn().hidden, true);
    const cells = [...glossEl.querySelectorAll('.fwmd-flex-cell-input')];
    assert.ok(cells.length > 0);
    assert.ok(cells.every((c) => c.contentEditable === 'false'));
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }
});

test('gloss-nodeview: keyboard navigation (Tab/Shift+Tab/Arrows/Escape) and Mod+Z/Mod+Y undo/redo in grid & raw', (t) => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    '```{.gloss #g1}',
    '\\tx-seh  mwana',
    '\\mb-seh  mw-ana',
    '\\ge-en   CL1-child',
    '\\ps-en   n-n',
    "\\ft-en   'a child'",
    '```',
  ].join('\n');

  t.mock.timers.enable({ apis: ['Date'] });
  let h;
  try {
    h = mountTestEditor(src);
    const glossEl = h.pmEl().querySelector('.fwmd-gloss');
    assert.ok(glossEl);

    const txCell = () => glossEl.querySelector('.fwmd-flex-tx .fwmd-flex-cell-input');
    const mbCells = () => [...glossEl.querySelectorAll('.fwmd-flex-mb .fwmd-flex-cell-input')];
    const geCells = () => [...glossEl.querySelectorAll('.fwmd-flex-ge .fwmd-flex-cell-input')];
    const psCells = () => [...glossEl.querySelectorAll('.fwmd-flex-ps .fwmd-flex-cell-input')];
    const ftCell = () => glossEl.querySelector('.fwmd-flex-free-val');
    const toggleBtn = () => glossEl.querySelector('.fwmd-gloss-raw-toggle');

    const isCellSelected = (el) => {
      const sel = h.document.getSelection();
      return Boolean(sel && sel.rangeCount > 0 && el.contains(sel.anchorNode));
    };

    // Tab / Shift+Tab across cells
    txCell().focus();
    const initRange = h.document.createRange();
    initRange.selectNodeContents(txCell());
    initRange.collapse(false);
    const sel = h.document.getSelection();
    sel.removeAllRanges();
    sel.addRange(initRange);
    assert.equal(isCellSelected(txCell()), true);

    h.pressKey(txCell(), 'Tab');
    assert.equal(isCellSelected(mbCells()[0]), true);
    h.pressKey(mbCells()[0], 'Tab');
    assert.equal(isCellSelected(geCells()[0]), true);
    h.pressKey(geCells()[0], 'Tab');
    assert.equal(isCellSelected(psCells()[0]), true);
    h.pressKey(psCells()[0], 'Tab');
    assert.equal(isCellSelected(mbCells()[1]), true);

    h.pressKey(mbCells()[1], 'Tab', { shiftKey: true });
    assert.equal(isCellSelected(psCells()[0]), true);
    h.pressKey(psCells()[0], 'Tab', { shiftKey: true });
    assert.equal(isCellSelected(geCells()[0]), true);
    h.pressKey(geCells()[0], 'Tab', { shiftKey: true });
    assert.equal(isCellSelected(mbCells()[0]), true);
    h.pressKey(mbCells()[0], 'Tab', { shiftKey: true });
    assert.equal(isCellSelected(txCell()), true);

    // ArrowDown / ArrowUp across tiers (tx -> mb -> ge -> ps -> ft and back)
    h.pressKey(txCell(), 'ArrowDown');
    assert.equal(isCellSelected(mbCells()[0]), true);
    h.pressKey(mbCells()[0], 'ArrowDown');
    assert.equal(isCellSelected(geCells()[0]), true);
    h.pressKey(geCells()[0], 'ArrowDown');
    assert.equal(isCellSelected(psCells()[0]), true);
    h.pressKey(psCells()[0], 'ArrowDown');
    assert.equal(isCellSelected(ftCell()), true);

    h.pressKey(ftCell(), 'ArrowUp');
    assert.equal(isCellSelected(psCells()[1]), true);
    h.pressKey(psCells()[1], 'ArrowUp');
    assert.equal(isCellSelected(geCells()[1]), true);
    h.pressKey(geCells()[1], 'ArrowUp');
    assert.equal(isCellSelected(mbCells()[1]), true);
    h.pressKey(mbCells()[1], 'ArrowUp');
    assert.equal(isCellSelected(txCell()), true);

    // Escape exits cell focus cleanly to ProseMirror view
    h.pressKey(txCell(), 'Escape');
    assert.equal(h.document.activeElement, h.pmEl());

    // Mod+Z / Mod+Y inside GlossNodeView grid cell
    txCell().focus();
    txCell().textContent = 'nyumba';
    txCell().dispatchEvent(new h.window.Event('input', { bubbles: true }));
    assert.ok(h.editor.getText().includes('nyumba'));

    h.pressKey(txCell(), 'z', { ctrlKey: true });
    assert.equal(txCell().textContent, 'mwana');
    assert.ok(h.editor.getText().includes('mwana'));
    assert.equal(h.editor.getText().includes('nyumba'), false);

    h.pressKey(txCell(), 'y', { ctrlKey: true });
    assert.equal(txCell().textContent, 'nyumba');
    assert.ok(h.editor.getText().includes('nyumba'));

    // Mod+Z / Mod+Y inside GlossNodeView raw textarea
    t.mock.timers.tick(600);
    h.clickButton(toggleBtn());
    const rawTa = glossEl.querySelector('.fwmd-gloss-raw');
    assert.ok(rawTa);
    h.typeIn(
      rawTa,
      ['\\tx-seh  bukhu', '\\mb-seh  bukhu', '\\ge-en   book', '\\ps-en   n', "\\ft-en   'book'"].join(
        '\n',
      ),
    );
    assert.ok(h.editor.getText().includes('bukhu'));

    h.pressKey(rawTa, 'z', { ctrlKey: true });
    assert.ok(rawTa.value.includes('nyumba'));
    assert.ok(h.editor.getText().includes('nyumba'));
    assert.equal(h.editor.getText().includes('bukhu'), false);

    h.pressKey(rawTa, 'y', { ctrlKey: true });
    assert.ok(rawTa.value.includes('bukhu'));
    assert.ok(h.editor.getText().includes('bukhu'));

    h.assertValidMarkdown('gloss nav & undo/redo');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    t.mock.timers.reset();
    h?.destroy();
  }
});

test('gloss-nodeview: openPicker slot updates mb/ge/ps, handles null, and hides picker button when read-only', async () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    '```{.gloss #g1}',
    '\\tx-seh  mwana',
    '\\mb-seh  mwana',
    '\\ge-en   child',
    '\\ps-en   noun',
    "\\ft-en   'child'",
    '```',
  ].join('\n');

  const pickerRequests = [];
  let nextResult = { text: 'உலகம்', gloss: 'world', pos: 'n' };

  const h = mountTestEditor(src, {
    openPicker: async (req) => {
      pickerRequests.push(req);
      return nextResult;
    },
  });
  try {
    const glossEl = h.pmEl().querySelector('.fwmd-gloss');
    const mbCell = () => glossEl.querySelector('.fwmd-flex-mb .fwmd-flex-cell-input');
    const geCell = () => glossEl.querySelector('.fwmd-flex-ge .fwmd-flex-cell-input');
    const psCell = () => glossEl.querySelector('.fwmd-flex-ps .fwmd-flex-cell-input');

    const mbPicker = () => glossEl.querySelector('.fwmd-flex-mb .fwmd-flex-picker-btn');
    const gePicker = () => glossEl.querySelector('.fwmd-flex-ge .fwmd-flex-picker-btn');
    const psPicker = () => glossEl.querySelector('.fwmd-flex-ps .fwmd-flex-picker-btn');

    assert.equal(mbPicker()?.textContent, '▾');
    assert.equal(gePicker()?.textContent, '▾');
    assert.equal(psPicker()?.textContent, '▾');

    // Click mb picker
    h.clickButton(mbPicker());
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(pickerRequests[0], {
      kind: 'morpheme',
      word: 'mwana',
      morpheme: 'mwana',
      lang: 'seh',
    });
    assert.equal(mbCell().textContent, 'உலகம்');
    assert.equal(geCell().textContent, 'world');
    assert.equal(psCell().textContent, 'n');
    assert.ok(h.editor.getText().includes('உலகம்'));
    assert.ok(h.editor.getText().includes('world'));
    h.assertValidMarkdown('picker mb');

    // Click ge picker
    nextResult = { text: 'கல்', gloss: 'stone', pos: 'n' };
    h.clickButton(gePicker());
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(pickerRequests[1], {
      kind: 'gloss',
      word: 'mwana',
      morpheme: 'உலகம்',
      lang: 'en',
    });
    assert.equal(mbCell().textContent, 'கல்');
    assert.equal(geCell().textContent, 'stone');

    // Click ps picker
    nextResult = { gloss: 'rock', pos: 'v' };
    h.clickButton(psPicker());
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(pickerRequests[2], {
      kind: 'gloss',
      word: 'mwana',
      morpheme: 'கல்',
      lang: 'en',
    });
    assert.equal(geCell().textContent, 'rock');
    assert.equal(psCell().textContent, 'v');

    // Returning null makes zero changes
    nextResult = null;
    const beforeMd = h.editor.getText();
    const beforeChanges = h.changes.length;
    h.clickButton(gePicker());
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(pickerRequests.length, 4);
    assert.equal(h.editor.getText(), beforeMd);
    assert.equal(h.changes.length, beforeChanges);
    assert.equal(geCell().textContent, 'rock');

    // Read-only hides picker buttons
    h.editor.setEditable(false);
    assert.equal(glossEl.querySelectorAll('.fwmd-flex-picker-btn').length, 0);
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }
});

// ============================================================================
// 4b. CustomBlockNodeView (custom-block-nodeview.ts) & FrontMatterNodeView
// ============================================================================

test('custom-block-nodeview: host.renderCustomBlock lifecycle, editability, stopEvent, and fallback', () => {
  const src = 'Intro paragraph.\n\n```motif-query\nSELECT *\n```\n';
  const renderCalls = [];
  const updateCalls = [];
  let destroyCalls = 0;
  let customClicks = 0;
  let capturedCtx = null;

  const h = mountTestEditor(src, {
    renderCustomBlock(ctx) {
      renderCalls.push({
        info: ctx.info,
        language: ctx.language,
        body: ctx.body,
        editable: ctx.editable,
      });
      capturedCtx = ctx;
      const box = document.createElement('div');
      box.className = 'test-custom-widget';
      const label = document.createElement('span');
      label.className = 'test-custom-body';
      label.textContent = ctx.body;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Run query';
      btn.addEventListener('click', () => {
        customClicks++;
      });
      box.appendChild(label);
      box.appendChild(btn);
      return {
        dom: box,
        update(body, editable) {
          updateCalls.push({ body, editable });
          label.textContent = body;
        },
        destroy() {
          destroyCalls++;
        },
      };
    },
  });

  try {
    assert.equal(renderCalls.length, 1);
    assert.deepEqual(renderCalls[0], {
      info: 'motif-query',
      language: 'motif-query',
      body: 'SELECT *',
      editable: true,
    });

    const customWrap = h.pmEl().querySelector('.fwmd-custom-block');
    assert.ok(customWrap);
    assert.equal(customWrap.getAttribute('data-language'), 'motif-query');
    assert.ok(customWrap.querySelector('.test-custom-widget'));
    assert.equal(h.pmEl().querySelector('.fwmd-code-block-wrap'), null);

    // ctx.updateBody updates doc & emits onChange
    const changesBefore = h.changes.length;
    capturedCtx.updateBody('SELECT 1');
    assert.ok(h.editor.getText().includes('SELECT 1'));
    assert.equal(h.changes.length, changesBefore + 1);
    assert.deepEqual(updateCalls.at(-1), { body: 'SELECT 1', editable: true });

    // stopEvent lets Mod+Z / Mod+Y through to ProseMirror
    const widgetBtn = customWrap.querySelector('button');
    h.pressKey(widgetBtn, 'z', { ctrlKey: true });
    assert.ok(h.editor.getText().includes('SELECT *'));
    assert.deepEqual(updateCalls.at(-1), { body: 'SELECT *', editable: true });

    h.pressKey(widgetBtn, 'y', { ctrlKey: true });
    assert.ok(h.editor.getText().includes('SELECT 1'));
    assert.deepEqual(updateCalls.at(-1), { body: 'SELECT 1', editable: true });

    // stopEvent stops normal clicks inside custom block (widget handles click; PM doesn't select node)
    h.setCursorAt('Intro', 2);
    h.clickButton(widgetBtn);
    assert.equal(customClicks, 1);
    assert.equal(customWrap.classList.contains('ProseMirror-selectednode'), false);

    // setEditable(false) invokes update(body, false) and blocks subsequent updateBody mutations
    h.editor.setEditable(false);
    assert.deepEqual(updateCalls.at(-1), { body: 'SELECT 1', editable: false });
    const changesRoBefore = h.changes.length;
    capturedCtx.updateBody('SELECT 2');
    assert.equal(h.changes.length, changesRoBefore);
    assert.ok(h.editor.getText().includes('SELECT 1'));
    assert.equal(h.editor.getText().includes('SELECT 2'), false);

    // editor.destroy() invokes custom renderer destroy()
    assert.equal(destroyCalls, 0);
    h.editor.destroy();
    assert.equal(destroyCalls, 1);
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }

  // Fallback renderer when renderCustomBlock returns null
  const hNull = mountTestEditor('```motif-query\nSELECT *\n```', {
    renderCustomBlock: () => null,
  });
  try {
    assert.equal(hNull.pmEl().querySelector('.fwmd-custom-block'), null);
    const fallback = hNull.pmEl().querySelector('.fwmd-code-block-wrap');
    assert.ok(fallback);
    assert.equal(fallback.querySelector('.fwmd-code-badge')?.textContent, 'motif-query');
    assert.equal(fallback.querySelector('pre.fwmd-code-pre code')?.textContent, 'SELECT *');
    assert.deepEqual(hNull.uncaughtErrors, []);
  } finally {
    hNull.destroy();
  }

  // Fallback renderer when renderCustomBlock is omitted
  const hOmit = mountTestEditor('```motif-query\nSELECT *\n```');
  try {
    const fallback = hOmit.pmEl().querySelector('.fwmd-code-block-wrap');
    assert.ok(fallback);
    assert.equal(fallback.querySelector('pre.fwmd-code-pre code')?.textContent, 'SELECT *');
    assert.deepEqual(hOmit.uncaughtErrors, []);
  } finally {
    hOmit.destroy();
  }
});

test('front-matter-nodeview: toolbar none expand/collapse, YAML edit, Mod+Z undo, and read-only', () => {
  const src = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    'Body paragraph.',
  ].join('\n');

  const h = mountTestEditor(src, { toolbar: 'none' });
  try {
    assert.equal(h.container.querySelector('.fwmd-toolbar'), null);
    const fmCard = h.pmEl().querySelector('.fwmd-frontmatter');
    assert.ok(fmCard);
    const strip = fmCard.querySelector('.fwmd-fm-strip');
    const summary = fmCard.querySelector('.fwmd-fm-summary');
    const toggleBtn = fmCard.querySelector('.fwmd-fm-toggle');
    const editorWrap = fmCard.querySelector('.fwmd-fm-editor');
    const fmTa = fmCard.querySelector('.fwmd-fm-textarea');

    assert.equal(editorWrap.hidden, true);
    assert.equal(fmCard.classList.contains('is-expanded'), false);
    assert.ok(summary.textContent.includes('Vernacular: seh · Analysis: en'));
    assert.equal(toggleBtn.textContent, 'Edit metadata ▾');

    // Expand & collapse
    h.clickButton(strip);
    assert.equal(editorWrap.hidden, false);
    assert.equal(fmCard.classList.contains('is-expanded'), true);
    assert.equal(toggleBtn.textContent, 'Edit metadata ▴');

    h.clickButton(strip);
    assert.equal(editorWrap.hidden, true);
    assert.equal(fmCard.classList.contains('is-expanded'), false);
    assert.equal(toggleBtn.textContent, 'Edit metadata ▾');

    // Expand, edit YAML textarea, and undo via Mod+Z
    h.clickButton(strip);
    const origYaml = fmTa.value;
    const nextYaml = origYaml.replace('vernacular: seh', 'vernacular: ar');
    h.typeIn(fmTa, nextYaml);
    assert.ok(summary.textContent.includes('Vernacular: ar · Analysis: en'));
    assert.ok(h.editor.getText().includes('vernacular: ar'));

    h.pressKey(fmTa, 'z', { ctrlKey: true });
    assert.equal(fmTa.value, origYaml);
    assert.ok(summary.textContent.includes('Vernacular: seh · Analysis: en'));
    assert.ok(h.editor.getText().includes('vernacular: seh'));

    h.pressKey(fmTa, 'y', { ctrlKey: true });
    assert.equal(fmTa.value, nextYaml);
    assert.ok(h.editor.getText().includes('vernacular: ar'));

    // Read-only shows View metadata and sets textarea readOnly
    h.editor.setEditable(false);
    assert.equal(toggleBtn.textContent, 'View metadata ▴');
    assert.equal(fmTa.readOnly, true);

    h.clickButton(strip);
    assert.equal(editorWrap.hidden, true);
    assert.equal(toggleBtn.textContent, 'View metadata ▾');
    h.assertValidMarkdown('front-matter nodeview');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }
});

// ============================================================================
// 5. Meta YAML drawer & Lifecycle / zero-leak cleanup
// ============================================================================

test('meta-drawer: edits vernacular/analysis live with WS resolution update & inserts FM when absent', () => {
  const srcWithFm = [
    '---',
    'fwmd: 1',
    'vernacular: seh',
    'analysis: en',
    '---',
    '',
    'Text [salama]{.v} here.',
  ].join('\n');

  const h = mountTestEditor(srcWithFm);
  try {
    h.clickToolbar('Document metadata');
    const drawer = h.container.querySelector('.fwmd-toolbar-meta-drawer');
    const summary = h.container.querySelector('.fwmd-meta-summary');
    const metaTa = h.container.querySelector('.fwmd-meta-textarea');
    assert.equal(drawer.hidden, false);
    assert.ok(summary.textContent.includes('Vernacular: seh · Analysis: en'));

    h.typeIn(metaTa, '---\nfwmd: 1\nvernacular: ar\nanalysis: en\n---');
    assert.ok(summary.textContent.includes('Vernacular: ar · Analysis: en'));

    const vSpan = h.pmEl().querySelector('.fwmd-ws-span');
    assert.equal(vSpan?.getAttribute('lang'), 'ar');
    assert.equal(vSpan?.getAttribute('dir'), 'rtl');

    h.setCursorAt('salama', 2);
    const activeWs = h.editor.getActiveWritingSystem();
    assert.equal(activeWs?.lang, 'ar');
    assert.equal(activeWs?.via, 'v');
    assert.equal(activeWs?.dir, 'rtl');
    h.assertValidMarkdown('meta drawer update');
    assert.deepEqual(h.uncaughtErrors, []);
  } finally {
    h.destroy();
  }

  const hNoFm = mountTestEditor('Plain body without front matter.');
  try {
    hNoFm.clickToolbar('Document metadata');
    const metaTa = hNoFm.container.querySelector('.fwmd-meta-textarea');
    const summary = hNoFm.container.querySelector('.fwmd-meta-summary');
    hNoFm.typeIn(metaTa, '---\nfwmd: 1\nvernacular: ar\nanalysis: en\n---');
    assert.ok(summary.textContent.includes('Vernacular: ar · Analysis: en'));
    assert.ok(hNoFm.editor.getText().startsWith('---\nfwmd: 1\nvernacular: ar\nanalysis: en\n---'));
    hNoFm.assertValidMarkdown('meta drawer insert');
    assert.deepEqual(hNoFm.uncaughtErrors, []);
  } finally {
    hNoFm.destroy();
  }
});

test('lifecycle: repeated 3x mount + open menus/tooltips/popovers/Current/Source + destroy leaves zero floating DOM leaks', async (t) => {
  const floatingSelectors = [...FLOATING_SELECTORS, '.fwmd-menu-search-popover'];

  const src = 'Hello / and word with typo.';

  for (let round = 0; round < 3; round++) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let h;
    try {
      h = mountTestEditor(src, {
        getHover: async () => ({ contents: 'Hover **info**' }),
        getCodeActions: async () => [{ title: 'Fix typo', edits: [] }],
      });
      const from = src.indexOf('typo');
      h.editor.setDiagnostics([
        {
          id: 'd1',
          severity: 'warning',
          message: 'Typo warning',
          from,
          to: from + 4,
        },
      ]);

      h.clickToolbar('Block type');
      h.pressKey(h.pmEl(), '/', { altKey: true });
      h.clickToolbar('Formatting options');
      h.clickToolbar('Link');
      h.selectText('Hello');
      h.setCursorAt('/', 1);
      h.setCursorAt('typo', 1);
      h.pressKey(h.pmEl(), '.', { ctrlKey: true, code: 'Period' });
      await Promise.resolve();
      h.pmEl().dispatchEvent(
        new h.window.MouseEvent('mousemove', { bubbles: true, clientX: 45, clientY: 85 }),
      );
      t.mock.timers.tick(260);
      await Promise.resolve();
      h.clickMode('Current');
      h.clickMode('Source');

      h.editor.destroy();
      h.flushRaf();

      for (const sel of floatingSelectors) {
        const leftover = h.document.body.querySelectorAll(sel);
        assert.equal(
          leftover.length,
          0,
          `Round ${round + 1}: expected 0 leftover "${sel}" elements in document.body, found ${leftover.length}`,
        );
      }
      assert.deepEqual(h.uncaughtErrors, [], `Round ${round + 1}: unexpected uncaught errors`);
    } finally {
      t.mock.timers.reset();
      h?.destroy();
    }
  }
});
