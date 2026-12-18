import { redo, undo } from 'prosemirror-history';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  exitWritingSystem,
  getAvailableWritingSystems,
  insertExampleGroup,
  insertGlossExample,
  insertHorizontalRule,
  insertLanguageSection,
  insertTable,
  isInTable,
  setHeading,
  setParagraph,
  toggleBlockquote,
  toggleBold,
  toggleBulletList,
  toggleCode,
  toggleCodeBlock,
  toggleItalic,
  toggleOrderedList,
  toggleStrike,
  toggleWritingSystem,
} from '../commands.js';
import type { EditorMode, WritingSystemOverride } from '../host.js';
import { getMetaFromState, wsDecorationsPluginKey } from './ws-decorations.js';

export type MenuActionCategory =
  | 'Formatting'
  | 'Writing Systems'
  | 'Insert'
  | 'Table'
  | 'View'
  | 'Document';

export interface MenuAction {
  id: string;
  title: string;
  category: MenuActionCategory;
  shortcut?: string;
  keywords?: readonly string[];
  enabled?: boolean;
  run: () => void;
}

export interface MenuActionContext {
  state: EditorState;
  dispatch: (tr: Transaction) => void;
  view?: EditorView;
  hostWs?: Record<string, WritingSystemOverride>;
  mode: EditorMode;
  setMode: (mode: EditorMode) => void;
  toggleFormatRow: () => void;
  toggleMetaDrawer: () => void;
  openLink?: () => void;
}

export function buildMenuActions(ctx: MenuActionContext): MenuAction[] {
  const { state, dispatch, view, mode } = ctx;
  const isRichOrCurrent = mode !== 'source';
  const meta = getMetaFromState(state);
  const overrides = ctx.hostWs ?? wsDecorationsPluginKey.getState(state)?.hostWs;
  const availableWs = getAvailableWritingSystems(meta, overrides);
  const inTable = isRichOrCurrent && isInTable(state);

  const runPm = (cmd: (s: EditorState, d: (tr: Transaction) => void, v?: EditorView) => boolean) => {
    cmd(state, dispatch, view);
    view?.focus();
  };

  const actions: MenuAction[] = [
    // Formatting
    {
      id: 'fmt-bold',
      title: 'Bold',
      category: 'Formatting',
      shortcut: 'Mod+B',
      keywords: ['strong', 'weight'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleBold()),
    },
    {
      id: 'fmt-italic',
      title: 'Italic',
      category: 'Formatting',
      shortcut: 'Mod+I',
      keywords: ['em', 'emphasis'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleItalic()),
    },
    {
      id: 'fmt-strike',
      title: 'Strikethrough',
      category: 'Formatting',
      shortcut: 'Mod+Shift+X',
      keywords: ['strike', 'del'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleStrike()),
    },
    {
      id: 'fmt-code',
      title: 'Inline code',
      category: 'Formatting',
      shortcut: 'Mod+`',
      keywords: ['code', 'monospace'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleCode()),
    },
    ...(ctx.openLink
      ? [
          {
            id: 'fmt-link',
            title: 'Link',
            category: 'Formatting' as const,
            keywords: ['url', 'href', 'lexicon'],
            enabled: isRichOrCurrent,
            run: () => ctx.openLink?.(),
          },
        ]
      : []),
    {
      id: 'fmt-paragraph',
      title: 'Paragraph',
      category: 'Formatting',
      shortcut: 'Mod+Alt+0',
      keywords: ['text', 'body', 'normal'],
      enabled: isRichOrCurrent,
      run: () => runPm(setParagraph()),
    },
    {
      id: 'fmt-h1',
      title: 'Heading 1',
      category: 'Formatting',
      shortcut: 'Mod+Alt+1',
      keywords: ['h1', 'title'],
      enabled: isRichOrCurrent,
      run: () => runPm(setHeading(1)),
    },
    {
      id: 'fmt-h2',
      title: 'Heading 2',
      category: 'Formatting',
      shortcut: 'Mod+Alt+2',
      keywords: ['h2', 'subtitle'],
      enabled: isRichOrCurrent,
      run: () => runPm(setHeading(2)),
    },
    {
      id: 'fmt-h3',
      title: 'Heading 3',
      category: 'Formatting',
      shortcut: 'Mod+Alt+3',
      keywords: ['h3'],
      enabled: isRichOrCurrent,
      run: () => runPm(setHeading(3)),
    },
    {
      id: 'fmt-h4',
      title: 'Heading 4',
      category: 'Formatting',
      shortcut: 'Mod+Alt+4',
      keywords: ['h4'],
      enabled: isRichOrCurrent,
      run: () => runPm(setHeading(4)),
    },
    {
      id: 'fmt-quote',
      title: 'Quote',
      category: 'Formatting',
      keywords: ['blockquote', '>'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleBlockquote()),
    },
    {
      id: 'fmt-codeblock',
      title: 'Code block',
      category: 'Formatting',
      keywords: ['pre', 'fence', 'motif'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleCodeBlock()),
    },
    {
      id: 'fmt-bullet',
      title: 'Bullet list',
      category: 'Formatting',
      shortcut: 'Mod+Shift+8',
      keywords: ['ul', 'list', 'unordered'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleBulletList()),
    },
    {
      id: 'fmt-ordered',
      title: 'Numbered list',
      category: 'Formatting',
      shortcut: 'Mod+Shift+9',
      keywords: ['ol', 'ordered', 'list'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleOrderedList()),
    },
    {
      id: 'fmt-divider',
      title: 'Divider',
      category: 'Formatting',
      keywords: ['hr', 'horizontal rule', '---'],
      enabled: isRichOrCurrent,
      run: () => runPm(insertHorizontalRule()),
    },
    {
      id: 'fmt-undo',
      title: 'Undo',
      category: 'Formatting',
      shortcut: 'Mod+Z',
      enabled: isRichOrCurrent && undo(state),
      run: () => runPm(undo),
    },
    {
      id: 'fmt-redo',
      title: 'Redo',
      category: 'Formatting',
      shortcut: 'Mod+Y',
      enabled: isRichOrCurrent && redo(state),
      run: () => runPm(redo),
    },
    {
      id: 'fmt-row-toggle',
      title: 'Toggle formatting row',
      category: 'Formatting',
      keywords: ['aa', 'toolbar', 'options'],
      enabled: isRichOrCurrent,
      run: () => ctx.toggleFormatRow(),
    },

    // Writing systems
    {
      id: 'ws-vernacular',
      title: 'Vernacular',
      category: 'Writing Systems',
      shortcut: 'Mod+Shift+V',
      keywords: ['.v', 'language', 'span'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleWritingSystem({ via: 'v' })),
    },
    {
      id: 'ws-analysis',
      title: 'Analysis',
      category: 'Writing Systems',
      shortcut: 'Mod+Shift+A',
      keywords: ['.a', 'language', 'span'],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleWritingSystem({ via: 'a' })),
    },
  ];

  for (const ws of availableWs) {
    const label = ws.name ? `${ws.name} (${ws.tag})` : ws.tag;
    actions.push({
      id: `ws-lang-${ws.tag}`,
      title: `Writing system: ${label}`,
      category: 'Writing Systems',
      keywords: ['language', 'span', ws.tag, ...(ws.name ? [ws.name] : [])],
      enabled: isRichOrCurrent,
      run: () => runPm(toggleWritingSystem(ws.via ? { via: ws.via } : { lang: ws.tag })),
    });
  }

  actions.push({
    id: 'ws-exit',
    title: 'Exit writing-system span',
    category: 'Writing Systems',
    shortcut: 'Mod+Shift+Space',
    keywords: ['plain', 'exit', 'leave', 'esc'],
    enabled: isRichOrCurrent,
    run: () => runPm(exitWritingSystem()),
  });

  // Insert & Table
  actions.push({
    id: 'ins-table',
    title: 'Insert 3×3 table',
    category: 'Table',
    keywords: ['table', 'grid'],
    enabled: isRichOrCurrent,
    run: () => runPm(insertTable(3, 3)),
  });

  if (inTable) {
    actions.push(
      {
        id: 'tbl-row-above',
        title: 'Add row above',
        category: 'Table',
        keywords: ['table', 'row', 'insert'],
        enabled: true,
        run: () => runPm(addRowBefore),
      },
      {
        id: 'tbl-row-below',
        title: 'Add row below',
        category: 'Table',
        keywords: ['table', 'row', 'insert'],
        enabled: true,
        run: () => runPm(addRowAfter),
      },
      {
        id: 'tbl-row-del',
        title: 'Delete row',
        category: 'Table',
        keywords: ['table', 'row', 'remove'],
        enabled: true,
        run: () => runPm(deleteRow),
      },
      {
        id: 'tbl-col-left',
        title: 'Add column left',
        category: 'Table',
        keywords: ['table', 'column', 'insert'],
        enabled: true,
        run: () => runPm(addColumnBefore),
      },
      {
        id: 'tbl-col-right',
        title: 'Add column right',
        category: 'Table',
        keywords: ['table', 'column', 'insert'],
        enabled: true,
        run: () => runPm(addColumnAfter),
      },
      {
        id: 'tbl-col-del',
        title: 'Delete column',
        category: 'Table',
        keywords: ['table', 'column', 'remove'],
        enabled: true,
        run: () => runPm(deleteColumn),
      },
      {
        id: 'tbl-delete',
        title: 'Delete table',
        category: 'Table',
        keywords: ['table', 'remove'],
        enabled: true,
        run: () => runPm(deleteTable),
      },
    );
  }

  actions.push(
    {
      id: 'ins-gloss',
      title: 'Insert interlinear gloss',
      category: 'Insert',
      shortcut: 'Mod+Shift+G',
      keywords: ['gloss', 'interlinear', 'flex', 'tx', 'mb', 'ge'],
      enabled: isRichOrCurrent,
      run: () => runPm(insertGlossExample()),
    },
    {
      id: 'ins-example-group',
      title: 'Insert example group',
      category: 'Insert',
      keywords: ['example', 'group', 'subexample', ':::'],
      enabled: isRichOrCurrent,
      run: () => runPm(insertExampleGroup()),
    },
    {
      id: 'ins-section-v',
      title: 'Insert language section: Vernacular (.v)',
      category: 'Insert',
      keywords: ['section', 'div', 'vernacular', '.v'],
      enabled: isRichOrCurrent,
      run: () => runPm(insertLanguageSection({ via: 'v' })),
    },
    {
      id: 'ins-section-a',
      title: 'Insert language section: Analysis (.a)',
      category: 'Insert',
      keywords: ['section', 'div', 'analysis', '.a'],
      enabled: isRichOrCurrent,
      run: () => runPm(insertLanguageSection({ via: 'a' })),
    },
  );

  for (const ws of availableWs) {
    const label = ws.name ? `${ws.name} (${ws.tag})` : ws.tag;
    actions.push({
      id: `ins-section-${ws.tag}`,
      title: `Insert language section: ${label}`,
      category: 'Insert',
      keywords: ['section', 'div', 'language', ws.tag, ...(ws.name ? [ws.name] : [])],
      enabled: isRichOrCurrent,
      run: () => runPm(insertLanguageSection({ lang: ws.tag })),
    });
  }

  // View & Document
  actions.push(
    {
      id: 'view-rich',
      title: 'View: Rich (WYSIWYG)',
      category: 'View',
      keywords: ['mode', 'wysiwyg', 'rich'],
      enabled: true,
      run: () => ctx.setMode('rich'),
    },
    {
      id: 'view-current',
      title: 'View: Current paragraph Markdown',
      category: 'View',
      keywords: ['mode', 'current', 'markdown', 'block'],
      enabled: true,
      run: () => ctx.setMode('current'),
    },
    {
      id: 'view-source',
      title: 'View: Full Markdown source',
      category: 'View',
      keywords: ['mode', 'source', 'markdown', 'raw'],
      enabled: true,
      run: () => ctx.setMode('source'),
    },
    {
      id: 'doc-meta',
      title: 'Toggle metadata',
      category: 'Document',
      keywords: ['front matter', 'yaml', 'meta', 'fwmd'],
      enabled: isRichOrCurrent,
      run: () => ctx.toggleMetaDrawer(),
    },
  );

  return actions;
}

export function filterMenuActions(actions: readonly MenuAction[], query: string): MenuAction[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const enabled = actions.filter((a) => a.enabled !== false);
  if (tokens.length === 0) return enabled;

  return enabled.filter((a) => {
    const haystack = [
      a.title,
      a.category,
      a.shortcut ?? '',
      ...(a.keywords ?? []),
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
