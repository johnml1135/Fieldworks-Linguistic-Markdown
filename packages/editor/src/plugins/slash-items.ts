import type { Command, EditorState } from 'prosemirror-state';
import {
  getAvailableWritingSystems,
  insertExampleGroup,
  insertGlossExample,
  insertHorizontalRule,
  insertLanguageSection,
  insertTable,
  setHeading,
  setParagraph,
  toggleBlockquote,
  toggleBulletList,
  toggleCodeBlock,
  toggleOrderedList,
} from '../commands.js';
import type { WritingSystemOverride } from '../host.js';
import { getMetaFromState, wsDecorationsPluginKey } from './ws-decorations.js';

export interface SlashItem {
  id: string;
  title: string;
  description: string;
  keywords: readonly string[];
  group: 'Basic' | 'Linguistics' | 'Blocks';
  shortcut?: string;
  run: Command;
}

export function getSlashItems(
  state: EditorState,
  hostWs?: Record<string, WritingSystemOverride>,
): SlashItem[] {
  const meta = getMetaFromState(state);
  const overrides = hostWs ?? wsDecorationsPluginKey.getState(state)?.hostWs;
  const availableWs = getAvailableWritingSystems(meta, overrides);

  const items: SlashItem[] = [
    {
      id: 'heading1',
      title: 'Heading 1',
      description: 'Large section heading',
      keywords: ['h1', '#', 'title', 'heading'],
      group: 'Basic',
      shortcut: 'Mod+Alt+1',
      run: setHeading(1),
    },
    {
      id: 'heading2',
      title: 'Heading 2',
      description: 'Medium section heading',
      keywords: ['h2', '##', 'subtitle', 'heading'],
      group: 'Basic',
      shortcut: 'Mod+Alt+2',
      run: setHeading(2),
    },
    {
      id: 'heading3',
      title: 'Heading 3',
      description: 'Small section heading',
      keywords: ['h3', '###', 'heading'],
      group: 'Basic',
      shortcut: 'Mod+Alt+3',
      run: setHeading(3),
    },
    {
      id: 'paragraph',
      title: 'Paragraph',
      description: 'Plain body text',
      keywords: ['p', 'text', 'plain', 'paragraph'],
      group: 'Basic',
      shortcut: 'Mod+Alt+0',
      run: setParagraph(),
    },
    {
      id: 'bullet_list',
      title: 'Bullet list',
      description: 'Unordered list',
      keywords: ['ul', 'list', 'bullet', '-'],
      group: 'Basic',
      shortcut: 'Mod+Shift+8',
      run: toggleBulletList(),
    },
    {
      id: 'ordered_list',
      title: 'Numbered list',
      description: 'Ordered list',
      keywords: ['ol', 'list', 'numbered', 'ordered', '1.'],
      group: 'Basic',
      shortcut: 'Mod+Shift+9',
      run: toggleOrderedList(),
    },
    {
      id: 'table',
      title: 'Table',
      description: 'Insert 3×3 Markdown table',
      keywords: ['table', 'grid', '3x3', 'pipe'],
      group: 'Blocks',
      run: insertTable(3, 3),
    },
    {
      id: 'gloss',
      title: 'Interlinear gloss',
      description: 'FLEx-style interlinear gloss block (\\tx, \\mb, \\ge)',
      keywords: ['gloss', 'interlinear', 'flex', 'tx', 'mb', 'ge', 'example'],
      group: 'Linguistics',
      shortcut: 'Mod+Shift+G',
      run: insertGlossExample(),
    },
    {
      id: 'example_group',
      title: 'Example group',
      description: 'Numbered sub-example group (::: {.example})',
      keywords: ['example', 'group', 'subexample', ':::', 'a', 'b'],
      group: 'Linguistics',
      run: insertExampleGroup(),
    },
    {
      id: 'section_v',
      title: 'Language section (Vernacular .v)',
      description: 'Fenced section using document vernacular language',
      keywords: ['language', 'section', 'div', 'vernacular', '.v', ':::'],
      group: 'Linguistics',
      run: insertLanguageSection({ via: 'v' }),
    },
  ];

  for (const ws of availableWs) {
    if (ws.via === 'v') continue;
    const label = ws.name ? `${ws.name} (${ws.tag})` : ws.tag;
    items.push({
      id: `section_lang_${ws.tag}`,
      title: `Language section: ${label}`,
      description: `Fenced section in ${ws.tag}${ws.direction === 'rtl' ? ' (RTL)' : ''}`,
      keywords: ['language', 'section', 'div', ws.tag, ...(ws.name ? [ws.name] : [])],
      group: 'Linguistics',
      run: insertLanguageSection(ws.via ? { via: ws.via } : { lang: ws.tag }),
    });
  }

  items.push(
    {
      id: 'blockquote',
      title: 'Blockquote',
      description: 'Quoted passage',
      keywords: ['quote', 'blockquote', '>'],
      group: 'Blocks',
      run: toggleBlockquote(),
    },
    {
      id: 'divider',
      title: 'Divider',
      description: 'Horizontal rule (---)',
      keywords: ['hr', 'rule', 'divider', 'line', '---'],
      group: 'Blocks',
      run: insertHorizontalRule(),
    },
    {
      id: 'code_block',
      title: 'Code block',
      description: 'Fenced code or Motif query block',
      keywords: ['code', 'pre', 'fence', 'motif', '```'],
      group: 'Blocks',
      run: toggleCodeBlock(),
    },
  );

  return items;
}

export function filterSlashItems(items: readonly SlashItem[], query: string): SlashItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((item) => {
    if (item.title.toLowerCase().includes(q)) return true;
    if (item.description.toLowerCase().includes(q)) return true;
    return item.keywords.some((kw) => kw.toLowerCase().includes(q));
  });
}
